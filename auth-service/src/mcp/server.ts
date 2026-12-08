import { createHash, randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/server";
import type { McpOperation } from "./operations.js";
import { SUPER_ADMIN_MCP_OPERATIONS } from "./operations.js";
import { createBackendSessionToken, verifyMcpCredential, type McpDatabase } from "./credential.js";
import type { AuthService } from "../auth-factory.js";

const MAX_INPUT_BYTES = 1024 * 1024;
const MAX_JSON_RESPONSE_BYTES = 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const SENSITIVE_KEY =
  /(?:password|passwd|token|otp|secret|authorization|cookie|api[_-]?key|credential|private[_-]?key|signed[_-]?url|presigned)/i;
const SECRET_ASSIGNMENT =
  /\b(bearer|authorization|api[_-]?key|client[_-]?secret|password|passwd|token|otp|secret)\s*([:=])\s*[^\s,;]+/gi;
const AUTHORIZATION_BEARER = /\b(authorization\s*[:=]\s*["']?)bearer\s+[^\s"',;]+/gi;
const BEARER_TOKEN = /\bbearer\s+[^\s"',;]+/gi;
const SIGNED_QUERY_VALUE =
  /([?&](?:token|signature|sig|x-amz-signature|x-amz-credential|key)=)[^&#]+/gi;
const REQUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const FORBIDDEN_HEADERS = new Set([
  "authorization",
  "cookie",
  "host",
  "content-length",
  "connection",
  "transfer-encoding",
]);
const REQUIRED_WRITE_CONFIRMATION = "CONFIRM ";

type JsonRecord = Record<string, unknown>;
type McpAuth = {
  auth: AuthService;
  database: McpDatabase;
  accessToken: string;
  backendBaseUrl: string;
  fetchImpl?: typeof fetch;
  upstreamTimeoutMs?: number;
};

type WriteReservation = {
  id: string;
  identifier: string;
  fingerprint: string;
  requestId: string;
  auditId: number;
};

type StoredIdempotency = {
  auth_user_id?: unknown;
  session_id?: unknown;
  operation_id?: unknown;
  fingerprint?: unknown;
  request_id?: unknown;
  state?: unknown;
  outcome?: unknown;
  status?: unknown;
  error_code?: unknown;
};

function record(value: unknown): JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function safeRequestId(value: unknown): string | null {
  return typeof value === "string" && REQUEST_ID_RE.test(value) ? value : null;
}

function sanitizeString(value: string): string {
  return value
    .replace(AUTHORIZATION_BEARER, "$1[REDACTED]")
    .replace(BEARER_TOKEN, "Bearer [REDACTED]")
    .replace(SECRET_ASSIGNMENT, "$1$2[REDACTED]")
    .replace(SIGNED_QUERY_VALUE, "$1[REDACTED]");
}

export function redactMcpOutput(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactMcpOutput);
  if (typeof value === "string") return sanitizeString(value);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value as JsonRecord).map(([key, child]) => [
      key,
      SENSITIVE_KEY.test(key) ? "[REDACTED]" : redactMcpOutput(child),
    ]),
  );
}

function apiBaseUrl(base: string): URL {
  const value = new URL(base);
  if (
    !["http:", "https:"].includes(value.protocol) ||
    value.username ||
    value.password ||
    value.search ||
    value.hash
  )
    throw new Error("MCP_BACKEND_URL_INVALID");
  const path = value.pathname.replace(/\/+$/, "");
  value.pathname = path.endsWith("/api/v1") ? `${path}/` : `${path}/api/v1/`;
  return value;
}

function pathForOperation(operation: McpOperation, input: JsonRecord): string {
  const pathValues = record(input.path);
  return operation.path.replace(/\{([A-Za-z0-9_]+)\}/g, (_placeholder, name: string) => {
    const value = pathValues[name];
    if ((typeof value !== "string" && typeof value !== "number") || !String(value).trim())
      throw new Error("MCP_PATH_PARAMETER_REQUIRED");
    const text = String(value);
    if ([".", ".."].includes(text) || /[/\\?#%\p{Cc}]/u.test(text))
      throw new Error("MCP_PATH_PARAMETER_INVALID");
    return encodeURIComponent(text);
  });
}

function queryValues(operation: McpOperation, input: JsonRecord): URLSearchParams {
  const query = record(input.query);
  const params = new URLSearchParams();
  for (const parameter of operation.parameters.filter((item) => item.in === "query")) {
    const value = query[parameter.name];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) params.append(parameter.name, String(item));
    } else if (typeof value === "object") {
      params.set(parameter.name, JSON.stringify(value));
    } else {
      params.set(parameter.name, String(value));
    }
  }
  return params;
}

function callerHeaders(operation: McpOperation, input: JsonRecord): Headers {
  const supplied = record(input.headers);
  const headers = new Headers();
  for (const parameter of operation.parameters.filter((item) => item.in === "header")) {
    const raw = supplied[parameter.name];
    if (raw === undefined || raw === null) continue;
    const name = parameter.name.toLowerCase();
    if (!HEADER_NAME_RE.test(parameter.name) || FORBIDDEN_HEADERS.has(name)) continue;
    if (Array.isArray(raw)) headers.set(parameter.name, raw.map(String).join(","));
    else if (typeof raw === "object") headers.set(parameter.name, JSON.stringify(raw));
    else headers.set(parameter.name, String(raw));
  }
  return headers;
}

async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
  const statedLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(statedLength) && statedLength > maxBytes)
    throw new Error("MCP_RESPONSE_TOO_LARGE");
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("MCP_RESPONSE_TOO_LARGE");
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function safeApiError(
  response: Response,
  body: unknown,
  write: boolean,
): {
  ok: false;
  status: number;
  request_id: string | null;
  outcome: "unknown" | "rejected";
  error: { code: string; message: string };
} {
  const value = record(body);
  const detail = record(value.detail);
  const candidate =
    typeof value.code === "string"
      ? value.code
      : typeof detail.code === "string"
        ? detail.code
        : typeof value.detail === "string" && /^[A-Z][A-Z0-9_]{1,79}$/.test(value.detail)
          ? value.detail
          : null;
  const code =
    candidate && /^[A-Z][A-Z0-9_]{1,79}$/.test(candidate) ? candidate : "REQUEST_REJECTED";
  const requestId =
    safeRequestId(value.request_id) ??
    safeRequestId(response.headers.get("x-request-id")) ??
    safeRequestId(response.headers.get("x-correlation-id"));
  const uncertain = write && (response.status >= 500 || response.status === 408);
  const message = uncertain
    ? "The write outcome could not be confirmed. Check the current record and audit history before trying again."
    : response.status === 401
      ? "Your Super Admin session is no longer valid. Re-authenticate and review the action."
      : response.status === 403
        ? "The current Super Admin session is not authorized for this operation."
        : response.status === 404
          ? "The requested record is unavailable or no longer exists. Refresh the relevant list and review the target."
          : response.status === 409
            ? "The record changed or the action conflicts with current state. Refresh it and review before continuing."
            : response.status === 422
              ? "The submitted values did not pass validation. Correct the indicated fields and review the action."
              : response.status === 429
                ? "The service is rate limiting requests. Wait for the server's retry interval, then review before retrying."
                : "The service rejected the request. Review the current record and request reference.";
  return {
    ok: false,
    status: response.status,
    request_id: requestId,
    outcome: uncertain ? "unknown" : "rejected",
    error: { code, message },
  };
}

function mcpResult(structuredContent: JsonRecord, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }],
    structuredContent,
    ...(isError ? { isError: true } : {}),
  };
}

async function beginAudit(
  database: McpDatabase,
  identity: { authUserId: string; portalUserId: number },
  operation: McpOperation,
  requestId: string,
) {
  const row = (
    await database.query<{ id: number }>(
      `INSERT INTO auth_audit_logs
         (auth_user_id,portal_user_id,actor_user_id,event_type,outcome,metadata,created_at)
       VALUES ($1,$2,$2,'mcp_tool_invocation','started',$3::jsonb,NOW())
       RETURNING id`,
      [
        identity.authUserId,
        identity.portalUserId,
        JSON.stringify({
          operation_id: operation.operationId,
          tool_name: operation.toolName,
          request_id: requestId,
        }),
      ],
    )
  ).rows[0];
  if (!row) throw new Error("MCP_AUDIT_UNAVAILABLE");
  return row.id;
}

async function finishAudit(
  database: McpDatabase,
  auditId: number,
  operation: McpOperation,
  requestId: string,
  status: number | null,
  outcome: "success" | "rejected" | "unknown",
) {
  await database.query(`UPDATE auth_audit_logs SET outcome=$2, metadata=$3::jsonb WHERE id=$1`, [
    auditId,
    outcome,
    JSON.stringify({
      operation_id: operation.operationId,
      tool_name: operation.toolName,
      request_id: requestId,
      status,
    }),
  ]);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as JsonRecord).sort(([left], [right]) =>
      left.localeCompare(right),
    );
    return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function writeFingerprint(operation: McpOperation, input: JsonRecord): string {
  const { confirm_action: _confirmation, idempotency_key: _key, ...command } = input;
  return sha256(canonicalJson({ operation_id: operation.operationId, command }));
}

function idempotencyIdentifier(
  identity: { authUserId: string; sessionId: string },
  operation: McpOperation,
  key: string,
): string {
  return `mcp-idempotency:${sha256(`${identity.authUserId}\0${identity.sessionId}\0${operation.operationId}\0${key}`)}`;
}

function parseIdempotencyValue(value: unknown): StoredIdempotency | null {
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as StoredIdempotency)
      : null;
  } catch {
    return null;
  }
}

async function reserveWrite(
  database: McpDatabase,
  identity: { authUserId: string; sessionId: string; portalUserId: number },
  operation: McpOperation,
  input: JsonRecord,
  requestId: string,
): Promise<
  | { kind: "reserved"; reservation: WriteReservation }
  | { kind: "replay"; value: StoredIdempotency }
  | { kind: "key_reused" }
  | { kind: "invalid_record" }
> {
  const key = input.idempotency_key;
  if (
    typeof key !== "string" ||
    !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/.test(
      key,
    )
  )
    return { kind: "invalid_record" };
  const identifier = idempotencyIdentifier(identity, operation, key);
  const id = randomUUID();
  const fingerprint = writeFingerprint(operation, input);
  const recordValue = JSON.stringify({
    auth_user_id: identity.authUserId,
    session_id: identity.sessionId,
    operation_id: operation.operationId,
    fingerprint,
    request_id: requestId,
    state: "started",
    outcome: "unknown",
  });
  const client = await database.connect?.();
  if (!client) throw new Error("MCP_IDEMPOTENCY_TRANSACTION_UNAVAILABLE");
  let row: { id: string; value: string; audit_id: number | null } | undefined;
  let previousRecord: { id: string; value: string } | undefined;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [identifier]);
    previousRecord = (
      await client.query<{ id: string; value: string }>(
        `SELECT id,value FROM auth_verifications
         WHERE identifier=$1 AND expires_at>NOW()
         ORDER BY created_at DESC LIMIT 1`,
        [identifier],
      )
    ).rows[0];
    if (!previousRecord) {
      row = (
        await client.query<{
          id: string;
          value: string;
          audit_id: number | null;
        }>(
          `WITH reserved AS (
             INSERT INTO auth_verifications
               (id,identifier,value,expires_at,created_at,updated_at)
             VALUES ($1,$2,$3,NOW()+INTERVAL '24 hours',NOW(),NOW())
             RETURNING id,value
           ), audited AS (
             INSERT INTO auth_audit_logs
               (auth_user_id,portal_user_id,actor_user_id,event_type,outcome,metadata,created_at)
             SELECT $4,$5,$5,'mcp_tool_invocation','started',$6::jsonb,NOW()
             FROM reserved RETURNING id
           )
           SELECT reserved.id,reserved.value,audited.id AS audit_id
           FROM reserved CROSS JOIN audited`,
          [
            id,
            identifier,
            recordValue,
            identity.authUserId,
            identity.portalUserId,
            JSON.stringify({
              operation_id: operation.operationId,
              tool_name: operation.toolName,
              request_id: requestId,
            }),
          ],
        )
      ).rows[0];
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (previousRecord) {
    const previous = parseIdempotencyValue(previousRecord.value);
    if (!previous) return { kind: "invalid_record" };
    if (
      previous.auth_user_id !== identity.authUserId ||
      previous.session_id !== identity.sessionId ||
      previous.operation_id !== operation.operationId ||
      previous.fingerprint !== fingerprint
    )
      return { kind: "key_reused" };
    return { kind: "replay", value: previous };
  }
  if (!row) return { kind: "invalid_record" };
  const auditId = Number(row.audit_id);
  if (Number.isSafeInteger(auditId) && auditId > 0)
    return {
      kind: "reserved",
      reservation: { id: row.id, identifier, fingerprint, requestId, auditId },
    };
  return { kind: "invalid_record" };
}

async function releaseWriteReservation(database: McpDatabase, reservation: WriteReservation) {
  await database.query(`DELETE FROM auth_verifications WHERE id=$1 AND identifier=$2`, [
    reservation.id,
    reservation.identifier,
  ]);
}

async function finishWriteAndAudit(
  database: McpDatabase,
  auditId: number,
  operation: McpOperation,
  reservation: WriteReservation,
  status: number | null,
  outcome: "success" | "rejected" | "unknown",
  errorCode: string | null,
) {
  const row = (
    await database.query<{ audit_id: number | null; idempotency_id: string | null }>(
      `WITH audit AS (
         UPDATE auth_audit_logs SET outcome=$2,metadata=$3::jsonb WHERE id=$1 RETURNING id
       ), idempotency AS (
         UPDATE auth_verifications
         SET value=(value::jsonb || jsonb_build_object(
               'state',$4::text,'outcome',$4::text,'status',$5::integer,
               'request_id',$6::text,'error_code',$7::text
             ))::text,
             updated_at=NOW()
         WHERE id=$8 AND identifier=$9 AND expires_at>NOW()
         RETURNING id
       )
       SELECT (SELECT id FROM audit) AS audit_id,
              (SELECT id FROM idempotency) AS idempotency_id`,
      [
        auditId,
        outcome,
        JSON.stringify({
          operation_id: operation.operationId,
          tool_name: operation.toolName,
          request_id: reservation.requestId,
          status,
        }),
        outcome,
        status,
        reservation.requestId,
        errorCode,
        reservation.id,
        reservation.identifier,
      ],
    )
  ).rows[0];
  if (!row?.audit_id || !row.idempotency_id) throw new Error("MCP_WRITE_RECEIPT_UNCONFIRMED");
}

async function executeOperation(context: McpAuth, operation: McpOperation, inputValue: unknown) {
  const rawInput = record(inputValue);
  const write = !operation.readOnly;
  if (write && rawInput.confirm_action !== `${REQUIRED_WRITE_CONFIRMATION}${operation.toolName}`)
    return mcpResult(
      {
        ok: false,
        status: 422,
        request_id: null,
        outcome: "rejected",
        error: {
          code: "MCP_CONFIRMATION_REQUIRED",
          message: `Type CONFIRM ${operation.toolName} after reviewing this write operation.`,
        },
      },
      true,
    );
  let serializedInput: string;
  try {
    serializedInput = JSON.stringify(rawInput);
  } catch {
    serializedInput = "";
  }
  if (!serializedInput || new TextEncoder().encode(serializedInput).byteLength > MAX_INPUT_BYTES)
    return mcpResult(
      {
        ok: false,
        status: 413,
        request_id: null,
        outcome: "rejected",
        error: { code: "MCP_INPUT_TOO_LARGE", message: "The tool input exceeds its size limit." },
      },
      true,
    );
  const parsedInput = operation.inputSchema.safeParse(inputValue);
  if (!parsedInput.success)
    return mcpResult(
      {
        ok: false,
        status: 422,
        request_id: null,
        outcome: "rejected",
        error: {
          code: "MCP_INPUT_INVALID",
          message: "The supplied fields do not match this tool's documented input schema.",
        },
      },
      true,
    );
  const input = record(parsedInput.data);

  let active: Awaited<ReturnType<typeof verifyMcpCredential>>;
  try {
    active = await verifyMcpCredential(context.database, context.accessToken);
  } catch {
    return mcpResult(
      {
        ok: false,
        status: 503,
        request_id: null,
        outcome: write ? "unknown" : "rejected",
        error: {
          code: "MCP_AUTH_STORE_UNAVAILABLE",
          message: "Current access could not be verified.",
        },
      },
      true,
    );
  }
  if (!active)
    return mcpResult(
      {
        ok: false,
        status: 401,
        request_id: null,
        outcome: "rejected",
        error: {
          code: "MCP_ACCESS_EXPIRED",
          message:
            "This MCP credential is expired or revoked. Create a new credential in Super Admin.",
        },
      },
      true,
    );

  const requestId = randomUUID();
  let reservation: WriteReservation | null = null;
  if (write) {
    let reserved: Awaited<ReturnType<typeof reserveWrite>>;
    try {
      reserved = await reserveWrite(context.database, active.identity, operation, input, requestId);
    } catch {
      return mcpResult(
        {
          ok: false,
          status: 503,
          request_id: requestId,
          outcome: "rejected",
          error: {
            code: "MCP_IDEMPOTENCY_STORE_UNAVAILABLE",
            message:
              "The operation was not sent because its retry-safety record could not be created.",
          },
        },
        true,
      );
    }
    if (reserved.kind === "key_reused")
      return mcpResult(
        {
          ok: false,
          status: 409,
          request_id: null,
          outcome: "rejected",
          error: {
            code: "MCP_IDEMPOTENCY_KEY_REUSED",
            message:
              "This key is already bound to a different command. Reconcile the first command before creating a new key.",
          },
        },
        true,
      );
    if (reserved.kind === "invalid_record")
      return mcpResult(
        {
          ok: false,
          status: 503,
          request_id: requestId,
          outcome: "unknown",
          error: {
            code: "MCP_IDEMPOTENCY_RECORD_INVALID",
            message:
              "The retry-safety record could not be verified. Check the target and audit history before continuing.",
          },
        },
        true,
      );
    if (reserved.kind === "replay") {
      const previousOutcome =
        reserved.value.outcome === "success" || reserved.value.outcome === "rejected"
          ? reserved.value.outcome
          : "unknown";
      const previousRequestId = safeRequestId(reserved.value.request_id);
      if (previousOutcome === "success")
        return mcpResult({
          ok: true,
          status: typeof reserved.value.status === "number" ? reserved.value.status : 200,
          request_id: previousRequestId,
          duplicate: true,
          result: null,
          message:
            "This command was already completed. No second write was sent; refresh the record to review its current state.",
        });
      return mcpResult(
        {
          ok: false,
          status:
            previousOutcome === "unknown"
              ? 409
              : typeof reserved.value.status === "number"
                ? reserved.value.status
                : 409,
          request_id: previousRequestId,
          outcome: previousOutcome,
          error: {
            code:
              previousOutcome === "rejected"
                ? "MCP_DUPLICATE_WRITE_SUPPRESSED"
                : "MCP_WRITE_OUTCOME_UNCONFIRMED",
            message:
              previousOutcome === "rejected"
                ? "This command was already rejected. Correct it and use a new key only after reviewing the rejection."
                : "This command may already have run. No second write was sent; refresh the record and inspect audit history before deciding what to do next.",
          },
        },
        true,
      );
    }
    reservation = reserved.reservation;
  }

  let auditId: number;
  if (reservation) {
    auditId = reservation.auditId;
  } else {
    try {
      auditId = await beginAudit(context.database, active.identity, operation, requestId);
    } catch {
      return mcpResult(
        {
          ok: false,
          status: 503,
          request_id: requestId,
          outcome: "rejected",
          error: {
            code: "MCP_AUDIT_UNAVAILABLE",
            message: "The operation was not sent because its audit record could not be created.",
          },
        },
        true,
      );
    }
  }

  let status: number | null = null;
  let dispatched = false;
  let timedOut = false;
  let outcome: "success" | "rejected" | "unknown";
  let result: JsonRecord;
  try {
    const backendToken = await createBackendSessionToken(
      context.auth,
      context.database,
      active.identity,
    );
    const backendBase = apiBaseUrl(context.backendBaseUrl);
    const routePath = pathForOperation(operation, input).replace(/^\/api\/v1\//, "");
    const url = new URL(routePath, backendBase);
    for (const [key, value] of queryValues(operation, input)) url.searchParams.append(key, value);
    const headers = callerHeaders(operation, input);
    const idempotencyHeader = operation.parameters.find(
      (parameter) =>
        parameter.in === "header" && parameter.name.toLowerCase() === "idempotency-key",
    );
    if (write && idempotencyHeader && typeof input.idempotency_key === "string")
      headers.set(idempotencyHeader.name, input.idempotency_key);
    headers.set("Authorization", `Bearer ${backendToken}`);
    headers.set("Accept", "application/json, application/octet-stream, image/*");
    headers.set("X-Request-ID", requestId);
    const body = input.body;
    if (body !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, context.upstreamTimeoutMs ?? 30_000);
    try {
      dispatched = true;
      const response = await (context.fetchImpl ?? fetch)(url, {
        method: operation.method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal: controller.signal,
      });
      status = response.status;
      const contentType =
        response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
      const responseBytes = await readBounded(
        response,
        operation.operationId.includes("feedback_attachment")
          ? MAX_ATTACHMENT_BYTES
          : MAX_JSON_RESPONSE_BYTES,
      );
      if (!response.ok) {
        let errorBody: unknown = null;
        if (contentType.includes("json")) {
          try {
            errorBody = JSON.parse(new TextDecoder().decode(responseBytes));
          } catch {
            errorBody = null;
          }
        }
        const safe = safeApiError(response, errorBody, write);
        outcome = safe.outcome;
        result = safe;
      } else if (!responseBytes.byteLength) {
        outcome = "success";
        result = {
          ok: true,
          status,
          request_id: safeRequestId(response.headers.get("x-request-id")) ?? requestId,
          result: null,
        };
      } else if (contentType.includes("json")) {
        const decoded = JSON.parse(new TextDecoder().decode(responseBytes)) as unknown;
        outcome = "success";
        result = {
          ok: true,
          status,
          request_id:
            safeRequestId(record(decoded).request_id) ??
            safeRequestId(response.headers.get("x-request-id")) ??
            requestId,
          result: redactMcpOutput(decoded),
        };
      } else {
        outcome = "success";
        result = {
          ok: true,
          status,
          request_id: safeRequestId(response.headers.get("x-request-id")) ?? requestId,
          result: {
            media_type: contentType || "application/octet-stream",
            base64: Buffer.from(responseBytes).toString("base64"),
            size_bytes: responseBytes.byteLength,
          },
        };
      }
    } finally {
      clearTimeout(timeout);
    }
  } catch (cause) {
    const code = timedOut
      ? "MCP_UPSTREAM_TIMEOUT"
      : cause instanceof Error && cause.message === "MCP_RESPONSE_TOO_LARGE"
        ? "MCP_RESPONSE_TOO_LARGE"
        : cause instanceof Error && cause.message === "MCP_PATH_PARAMETER_REQUIRED"
          ? "MCP_PATH_PARAMETER_REQUIRED"
          : cause instanceof Error && cause.message === "MCP_PATH_PARAMETER_INVALID"
            ? "MCP_PATH_PARAMETER_INVALID"
            : cause instanceof Error && cause.message === "MCP_SESSION_EXPIRED"
              ? "MCP_ACCESS_EXPIRED"
              : "MCP_UPSTREAM_UNAVAILABLE";
    outcome = write && dispatched ? "unknown" : "rejected";
    result = {
      ok: false,
      status: cause instanceof Error && cause.message === "MCP_RESPONSE_TOO_LARGE" ? 413 : 503,
      request_id: requestId,
      outcome,
      error: {
        code,
        message:
          outcome === "unknown"
            ? "The write outcome could not be confirmed. Refresh the current record and check audit history before trying again."
            : "The operation could not be completed. Check the current record and request reference.",
      },
    };
  }

  if (write && !dispatched && reservation) {
    await releaseWriteReservation(context.database, reservation).catch(() => undefined);
  }

  try {
    if (write && reservation && dispatched) {
      const errorCode =
        typeof record(result.error).code === "string" ? String(record(result.error).code) : null;
      await finishWriteAndAudit(
        context.database,
        auditId,
        operation,
        reservation,
        status,
        outcome,
        errorCode,
      );
    } else {
      await finishAudit(context.database, auditId, operation, requestId, status, outcome);
    }
  } catch {
    return mcpResult(
      {
        ok: false,
        status: status ?? 503,
        request_id: requestId,
        outcome: write ? "unknown" : "rejected",
        error: {
          code: "MCP_AUDIT_OUTCOME_UNCONFIRMED",
          message:
            "The operation response was received, but audit finalization could not be confirmed. Refresh the record and inspect audit history before any further write.",
        },
      },
      true,
    );
  }
  return mcpResult(result, result.ok !== true);
}

export function registerSuperAdminMcpTools(server: McpServer, context: McpAuth) {
  for (const operation of SUPER_ADMIN_MCP_OPERATIONS) {
    const write = !operation.readOnly;
    const description = [
      operation.description || operation.summary,
      `API: ${operation.method} ${operation.path}`,
      write
        ? `Privileged write. Requires confirm_action="CONFIRM ${operation.toolName}" and the backend's own confirmation, permission, version, and approval fields.`
        : "Read operation. Results are permission-checked by the existing API and sensitive fields are redacted.",
      "Uses the issuing Super Admin identity and the existing session/elevation; no SQL, shell, or arbitrary endpoint access is available.",
    ].join(" ");
    server.registerTool(
      operation.toolName,
      {
        title: operation.summary,
        description,
        inputSchema: operation.inputSchema,
        annotations: {
          readOnlyHint: operation.readOnly,
          destructiveHint: write,
          openWorldHint: false,
        },
      },
      async (input) => executeOperation(context, operation, input),
    );
  }
  return server;
}

export function createSuperAdminMcpServer(context: McpAuth): McpServer {
  const server = new McpServer(
    { name: "AlphaTrade Super Admin", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  return registerSuperAdminMcpTools(server, context);
}

export const MCP_SERVER_LIMITS = {
  inputBytes: MAX_INPUT_BYTES,
  jsonResponseBytes: MAX_JSON_RESPONSE_BYTES,
  attachmentBytes: MAX_ATTACHMENT_BYTES,
} as const;
