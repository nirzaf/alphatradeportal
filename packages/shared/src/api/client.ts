import { authClient } from "../auth/auth-client";
import { clearAccessToken, getAccessToken } from "../auth/token-manager";
import { expireSupportSession, isSupportSession } from "../auth/support-session";
import { resetSessionQueryCache } from "../query/session-cache";
import { API_BASE_URL } from "./base-url";
import { recordApiFailure } from "../diagnostics/clientDiagnostics";
import { persistActiveNotificationIntent } from "../auth/notification-intent";
import { beginUpdateWrite } from "../pwa/update-registry";
import { parseRetryAfterSeconds, RequestError } from "./request-error";
export { RequestError, type RequestFieldError } from "./request-error";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const REQUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;

function safeRequestId(value: string | null | undefined): string | null {
  const candidate = value?.trim() ?? "";
  return REQUEST_ID_RE.test(candidate) ? candidate : null;
}

function responseRequestId(response: Response): string | null {
  return (
    safeRequestId(response.headers.get("x-request-id")) ??
    safeRequestId(response.headers.get("x-correlation-id"))
  );
}

async function parseError(response: Response, fallback: string) {
  const decodedBody: unknown = await response.json().catch(() => null);
  const body = isRecord(decodedBody) ? decodedBody : {};
  const nestedDetail = isRecord(body.detail) ? body.detail : null;
  const message = typeof body.message === "string" ? body.message : null;
  const nestedMessage = typeof nestedDetail?.message === "string" ? nestedDetail.message : null;
  const detail = typeof body.detail === "string" ? body.detail : null;
  const displayMessage = message ?? nestedMessage ?? detail ?? fallback;
  const code =
    typeof body.code === "string"
      ? body.code
      : typeof nestedDetail?.code === "string"
        ? nestedDetail.code
        : typeof body.detail === "string" && /^[A-Z][A-Z0-9_]+$/.test(body.detail)
          ? body.detail
          : null;
  const data = isRecord(body.data) ? body.data : null;
  const bodyRequestId = typeof body.request_id === "string" ? safeRequestId(body.request_id) : null;
  const requestId = bodyRequestId ?? responseRequestId(response);
  const errors = Array.isArray(body.errors)
    ? body.errors
    : Array.isArray(data?.errors)
      ? data.errors
      : Array.isArray(nestedDetail?.errors)
        ? nestedDetail.errors
        : null;
  const details = errors ? { ...(nestedDetail ?? data ?? {}), errors } : (nestedDetail ?? data);
  return new RequestError(
    displayMessage,
    response.status,
    code,
    details,
    requestId,
    parseRetryAfterSeconds(response.headers.get("retry-after")),
  );
}

export function isAbortError(cause: unknown, signal?: AbortSignal | null): boolean {
  if (signal?.aborted) return true;
  if (cause instanceof DOMException && cause.name === "AbortError") return true;
  if (cause instanceof Error) {
    const msg = cause.message.toLowerCase();
    if (
      cause.name === "AbortError" ||
      msg.includes("abort") ||
      msg.includes("cancelled") ||
      msg.includes("canceled")
    ) {
      return true;
    }
  }
  return false;
}

export type RequestOptions = RequestInit & {
  /** Keep non-critical telemetry from changing the authenticated app session. */
  suppressUnauthorizedRedirect?: boolean;
  /** Security commands retain their operation ID and require deliberate retry. */
  noAutomaticRetry?: boolean;
  /** Only /users/me may set this while AuthContext rehydrates a detected identity change. */
  allowAuthPrincipalTransition?: boolean;
};

type TransportPolicy = {
  fallbackMessage: string;
  defaultHeaders?: Record<string, string>;
  method?: string;
  body?: BodyInit | null;
  allowUnauthorizedSuppression?: boolean;
};
type UpdateWork = Awaited<ReturnType<typeof beginUpdateWrite>>;
type ExecutedResponse = { response: Response; updateWork?: UpdateWork };

function headerValue(headers: RequestInit["headers"], wanted: string) {
  if (headers instanceof Headers) return headers.get(wanted);
  const entries = Array.isArray(headers) ? headers : Object.entries(headers ?? {});
  const entry = entries.find(([name]) => name.toLowerCase() === wanted.toLowerCase());
  return entry?.[1] ?? null;
}

async function consumeResponse<T>(
  response: Response,
  updateWork: UpdateWork | undefined,
  consume: () => Promise<T>,
): Promise<T> {
  try {
    const value = await consume();
    updateWork?.complete();
    return value;
  } catch (cause) {
    updateWork?.outcomeUnknown();
    if (!updateWork && isAbortError(cause)) throw cause;
    throw new RequestError(
      "The server response could not be read.",
      response.status,
      "RESPONSE_UNREADABLE",
      null,
      responseRequestId(response),
    );
  }
}

function mergeHeaders(
  defaultHeaders: Record<string, string>,
  callerHeaders?: HeadersInit,
): Record<string, string> {
  const headers = { ...defaultHeaders };
  const applyHeader = (name: string, value: string) => {
    for (const existingName of Object.keys(headers)) {
      if (existingName.toLowerCase() === name.toLowerCase()) delete headers[existingName];
    }
    headers[name] = value;
  };

  if (callerHeaders instanceof Headers) {
    callerHeaders.forEach(applyHeader);
  } else if (Array.isArray(callerHeaders)) {
    for (const [name, value] of callerHeaders) applyHeader(name, value);
  } else if (callerHeaders) {
    for (const [name, value] of Object.entries(callerHeaders)) applyHeader(name, value);
  }
  return headers;
}

async function executeRequest(
  path: string,
  options: RequestOptions | undefined,
  policy: TransportPolicy,
  retried: boolean,
): Promise<ExecutedResponse> {
  const {
    suppressUnauthorizedRedirect,
    allowAuthPrincipalTransition,
    noAutomaticRetry,
    ...fetchOptions
  } = options ?? {};
  const method = String(policy.method || fetchOptions.method || "GET").toUpperCase();
  const mutating = !["GET", "HEAD", "OPTIONS"].includes(method) && path !== "/app-updates/request";
  const updateWork = mutating
    ? await beginUpdateWrite(
        method,
        path,
        headerValue(fetchOptions.headers, "Idempotency-Key"),
        fetchOptions.signal,
      )
    : undefined;
  const allowPrincipalTransitionForRequest =
    allowAuthPrincipalTransition === true && path === "/users/me";
  let token: string | null;
  let support: boolean;
  try {
    token = allowPrincipalTransitionForRequest
      ? await getAccessToken(retried, true)
      : await getAccessToken(retried);
    support = isSupportSession();
    if (support && !token) {
      expireSupportSession();
      throw new RequestError("Support session ended", 401);
    }
  } catch (error) {
    updateWork?.complete();
    throw error;
  }
  const requestOptions: RequestInit = {
    ...fetchOptions,
    credentials: support ? "omit" : "include",
    headers: mergeHeaders(
      {
        ...(policy.defaultHeaders ?? {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      fetchOptions.headers,
    ),
  };
  if (policy.method) requestOptions.method = policy.method;
  if (policy.body !== undefined) requestOptions.body = policy.body;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, requestOptions);
  } catch (cause) {
    if (isAbortError(cause, fetchOptions.signal)) {
      updateWork?.outcomeUnknown();
      throw cause instanceof DOMException && cause.name === "AbortError"
        ? cause
        : new DOMException("The user aborted a request.", "AbortError");
    }
    updateWork?.outcomeUnknown();
    const error = new RequestError("Network request failed");
    recordApiFailure({ method, path, name: error.name, stack: error.stack });
    throw error;
  }

  if (response.status === 401 && support) {
    updateWork?.complete();
    expireSupportSession();
    await resetSessionQueryCache();
    throw new RequestError(
      "Support session ended",
      401,
      null,
      null,
      responseRequestId(response),
      parseRetryAfterSeconds(response.headers.get("retry-after")),
    );
  }
  if (response.status === 401 && !retried && !noAutomaticRetry) {
    updateWork?.complete();
    return executeRequest(path, options, policy, true);
  }
  if (response.status === 401) {
    updateWork?.complete();
    const requestId = responseRequestId(response);
    recordApiFailure({
      method,
      path,
      status: 401,
      code: "UNAUTHORIZED",
      requestId,
      name: "RequestError",
    });
    if (!(policy.allowUnauthorizedSuppression && suppressUnauthorizedRedirect)) {
      persistActiveNotificationIntent(path);
      await resetSessionQueryCache();
      clearAccessToken();
      await authClient.signOut().catch(() => undefined);
      window.location.href = "/";
    }
    throw new RequestError(
      "Unauthorized",
      401,
      null,
      null,
      requestId,
      parseRetryAfterSeconds(response.headers.get("retry-after")),
    );
  }
  if (response.status === 403 && path !== "/users/me/access")
    window.dispatchEvent(new Event("atc:access-denied"));
  if (!response.ok) {
    let error: RequestError;
    try {
      error = await parseError(response, policy.fallbackMessage);
    } catch (cause) {
      updateWork?.outcomeUnknown();
      throw cause;
    }
    if (error.status >= 500 || error.status === 408) updateWork?.outcomeUnknown();
    else updateWork?.complete();
    recordApiFailure({
      method,
      path,
      status: error.status,
      code: error.code,
      requestId: error.requestId,
      name: error.name,
      stack: error.stack,
    });
    throw error;
  }
  return { response, updateWork };
}

export async function request<T>(
  path: string,
  options?: RequestOptions,
  retried = false,
): Promise<T> {
  const executed = await executeRequest(
    path,
    options,
    {
      fallbackMessage: "Request failed",
      defaultHeaders: { "Content-Type": "application/json" },
      allowUnauthorizedSuppression: true,
    },
    retried,
  );
  return consumeResponse(executed.response, executed.updateWork, async () => {
    if (executed.response.status === 204 || executed.response.status === 205) return undefined as T;
    return (await executed.response.json()) as T;
  });
}

export async function requestStream(
  path: string,
  options?: RequestOptions,
  retried = false,
): Promise<Response> {
  return executeRequest(
    path,
    options,
    {
      fallbackMessage: "Notification stream request failed",
      defaultHeaders: { Accept: "text/event-stream" },
      allowUnauthorizedSuppression: true,
    },
    retried,
  ).then(({ response }) => response);
}

export type FileResponse = {
  blob: Blob;
  filename: string | null;
  requestId?: string | null;
};

function responseFilename(response: Response): string | null {
  const disposition = response.headers.get("content-disposition");
  if (!disposition) return null;
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) return decodeURIComponent(utf8Match[1]);
  return disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? null;
}

export async function requestFile(
  path: string,
  options?: RequestInit,
  retried = false,
): Promise<FileResponse> {
  const executed = await executeRequest(
    path,
    options,
    { fallbackMessage: "File request failed" },
    retried,
  );
  return consumeResponse(executed.response, executed.updateWork, async () => ({
    blob: await executed.response.blob(),
    filename: responseFilename(executed.response),
    requestId: responseRequestId(executed.response),
  }));
}

export async function requestFormData<T>(
  path: string,
  body: FormData,
  options?: RequestInit,
  retried = false,
): Promise<T> {
  const executed = await executeRequest(
    path,
    options,
    { fallbackMessage: "Upload failed", method: "POST", body },
    retried,
  );
  return consumeResponse(executed.response, executed.updateWork, async () => {
    if (executed.response.status === 204 || executed.response.status === 205) return undefined as T;
    return (await executed.response.json()) as T;
  });
}
