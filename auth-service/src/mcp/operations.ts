import { readFileSync } from "node:fs";
import { z } from "zod";
import type * as ZodCore from "zod/v4/core";

export type OpenApiParameter = {
  name: string;
  in: "path" | "query" | "header" | "cookie";
  required?: boolean;
  schema?: Record<string, unknown>;
  description?: string;
};

export type McpOperation = {
  operationId: string;
  toolName: string;
  method: string;
  path: string;
  summary: string;
  description: string;
  parameters: OpenApiParameter[];
  requestBodySchema?: Record<string, unknown>;
  requestBodyRequired: boolean;
  inputSchema: ReturnType<typeof z.fromJSONSchema>;
  readOnly: boolean;
};

type OpenApiOperation = {
  operationId?: string;
  summary?: string;
  description?: string;
  parameters?: OpenApiParameter[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: Record<string, unknown> }>;
  };
};
type OpenApiDocument = {
  paths: Record<string, Record<string, OpenApiOperation>>;
  components?: { schemas?: Record<string, Record<string, unknown>> };
};

/** Explicit reviewed surface. A new route is not exposed until this list and its tests change. */
export const SUPER_ADMIN_OPERATION_IDS = [
  "permission_catalog_api_v1_super_admin_access_permissions_get",
  "list_access_roles_api_v1_super_admin_access_roles_get",
  "new_access_role_api_v1_super_admin_access_roles_post",
  "get_access_role_api_v1_super_admin_access_roles__role_id__get",
  "patch_access_role_api_v1_super_admin_access_roles__role_id__patch",
  "archive_access_role_api_v1_super_admin_access_roles__role_id__archive_post",
  "audit_logs_api_v1_super_admin_audit_logs_get",
  "export_audit_logs_api_v1_super_admin_audit_logs_export_get",
  "backup_jobs_api_v1_super_admin_backups_jobs_get",
  "backup_job_api_v1_super_admin_backups_jobs__job_id__get",
  "start_backup_operation_api_v1_super_admin_backups_operations__operation__post",
  "backup_summary_api_v1_super_admin_backups_summary_get",
  "cockpit_summary_api_v1_super_admin_cockpit_summary_get",
  "mail_transactions_api_v1_super_admin_communications_transactions_get",
  "communication_usage_api_v1_super_admin_communications_usage_get",
  "database_entities_api_v1_super_admin_database_entities_get",
  "database_records_api_v1_super_admin_database_entities__entity_key__records_get",
  "list_feedback_api_v1_super_admin_feedback_get",
  "get_feedback_api_v1_super_admin_feedback__feedback_id__get",
  "update_feedback_api_v1_super_admin_feedback__feedback_id__patch",
  "delete_feedback_api_v1_super_admin_feedback__feedback_id__delete",
  "get_feedback_attachment_api_v1_super_admin_feedback__feedback_id__attachments__attachment_id__get",
  "image_enhancement_audit_api_v1_super_admin_image_enhancements_audit_get",
  "reprocess_image_enhancements_api_v1_super_admin_image_enhancements_reprocess_post",
  "image_enhancement_usage_api_v1_super_admin_image_enhancements_usage_get",
  "logs_api_v1_super_admin_logs_get",
  "export_logs_api_v1_super_admin_logs_export_get",
  "log_sources_api_v1_super_admin_logs_sources_get",
  "retry_outbox_api_v1_super_admin_maintenance_outbox_retry_post",
  "list_eligible_orders_api_v1_super_admin_orders_get",
  "override_order_decision_api_v1_super_admin_orders__order_id__override_decision_post",
  "list_recovery_points_api_v1_super_admin_recovery_points_get",
  "validate_staged_restore_api_v1_super_admin_restores__job_id__validate_post",
  "stage_recovery_point_api_v1_super_admin_restores__recovery_point_id__stage_post",
  "get_settings_api_v1_super_admin_settings_get",
  "patch_settings_api_v1_super_admin_settings_patch",
  "system_health_api_v1_super_admin_system_health_get",
  "list_users_api_v1_super_admin_users_get",
  "bulk_update_status_api_v1_super_admin_users_bulk_status_post",
  "get_user_access_api_v1_super_admin_users__user_id__access_get",
  "put_user_access_api_v1_super_admin_users__user_id__access_put",
  "super_user_activity_api_v1_super_admin_users__user_id__activity_get",
  "reset_user_mfa_api_v1_super_admin_users__user_id__mfa_reset_post",
  "emergency_password_reset_api_v1_super_admin_users__user_id__password_reset_post",
  "update_user_role_api_v1_super_admin_users__user_id__role_patch",
  "super_user_security_api_v1_super_admin_users__user_id__security_get",
  "super_user_sessions_api_v1_super_admin_users__user_id__sessions_get",
  "revoke_user_sessions_api_v1_super_admin_users__user_id__sessions_revoke_post",
  "super_revoke_user_session_api_v1_super_admin_users__user_id__sessions__session_id__revoke_post",
  "update_user_status_api_v1_super_admin_users__user_id__status_patch",
  "system_logs_by_correlation_api_v1_system_logs__correlation_id__get",
  "my_access_api_v1_users_me_access_get",
  "own_security_activity_api_v1_users_me_activity_get",
  "update_profile_api_v1_users_me_profile_patch",
  "own_security_api_v1_users_me_security_get",
  "own_sessions_api_v1_users_me_sessions_get",
  "revoke_own_other_sessions_api_v1_users_me_sessions_revoke_others_post",
  "revoke_own_session_api_v1_users_me_sessions__session_id__revoke_post",
] as const;

const OPERATION_ID_SET = new Set<string>(SUPER_ADMIN_OPERATION_IDS);
const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const IDEMPOTENCY_KEY_PATTERN =
  "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$";

function loadOpenApiDocument(): OpenApiDocument {
  const file = new URL("../../../docs/openapi.json", import.meta.url);
  return JSON.parse(readFileSync(file, "utf8")) as OpenApiDocument;
}

function remapReferences(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(remapReferences);
  if (typeof value !== "object" || value === null) return value;
  const entries = Object.entries(value as Record<string, unknown>).map(([key, child]) => [
    key,
    key === "$ref" && typeof child === "string"
      ? child.replace(/^#\/components\/schemas\//, "#/$defs/")
      : remapReferences(child),
  ]);
  return Object.fromEntries(entries);
}

function groupSchema(parameters: OpenApiParameter[], location: OpenApiParameter["in"]) {
  const selected = parameters.filter((parameter) => parameter.in === location);
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const parameter of selected) {
    properties[parameter.name] = remapReferences(parameter.schema ?? {});
    if (parameter.required) required.push(parameter.name);
  }
  return {
    schema: {
      type: "object",
      properties,
      ...(required.length ? { required } : {}),
      additionalProperties: false,
    },
    required: required.length > 0,
    hasProperties: selected.length > 0,
  };
}

function toolName(operationId: string): string {
  const shortName = operationId.replace(/_api_v1_(?:super_admin|system|users)_.*$/, "");
  return `alphatrade_${shortName}`;
}

function createInputSchema(
  operation: OpenApiOperation,
  method: string,
  definitions: Record<string, Record<string, unknown>>,
) {
  const parameters = (operation.parameters ?? []).filter((parameter) => parameter.in !== "cookie");
  const path = groupSchema(parameters, "path");
  const query = groupSchema(parameters, "query");
  const headers = groupSchema(
    parameters.filter((parameter) => parameter.name.toLowerCase() !== "idempotency-key"),
    "header",
  );
  const content = operation.requestBody?.content ?? {};
  const requestBodySchema = content["application/json"]?.schema;
  if (operation.requestBody && !requestBodySchema)
    throw new Error(`MCP_OPERATION_CONTENT_UNSUPPORTED:${operation.operationId}`);
  const readOnly = method === "get";
  const properties: Record<string, unknown> = {
    ...(path.hasProperties ? { path: path.schema } : {}),
    ...(query.hasProperties ? { query: query.schema } : {}),
    ...(headers.hasProperties ? { headers: headers.schema } : {}),
    ...(requestBodySchema ? { body: remapReferences(requestBodySchema) } : {}),
    ...(readOnly
      ? {}
      : {
          confirm_action: {
            type: "string",
            const: `CONFIRM ${toolName(operation.operationId ?? "")}`,
            description: "Type the exact confirmation shown for this write tool.",
          },
          idempotency_key: {
            type: "string",
            pattern: IDEMPOTENCY_KEY_PATTERN,
            description:
              "A UUID for this write. Generate it once and reuse it for retries; do not use a new key until the prior outcome is reconciled.",
          },
        }),
  };
  const required = [
    ...(path.required ? ["path"] : []),
    ...(query.required ? ["query"] : []),
    ...(headers.required ? ["headers"] : []),
    ...(operation.requestBody?.required && requestBodySchema ? ["body"] : []),
    ...(!readOnly ? ["confirm_action", "idempotency_key"] : []),
  ];
  const jsonSchema: ZodCore.JSONSchema.JSONSchema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: properties as ZodCore.JSONSchema.JSONSchema["properties"],
    ...(required.length ? { required } : {}),
    additionalProperties: false,
    $defs: remapReferences(definitions) as ZodCore.JSONSchema.JSONSchema["$defs"],
  };
  return {
    inputSchema: z.fromJSONSchema(jsonSchema),
    requestBodySchema,
    requestBodyRequired: operation.requestBody?.required === true,
    readOnly,
  };
}

export function createOperationRegistry(document = loadOpenApiDocument()): McpOperation[] {
  const definitions = document.components?.schemas ?? {};
  const found = new Map<string, McpOperation>();
  for (const [path, pathItem] of Object.entries(document.paths)) {
    const inScope =
      path.startsWith("/api/v1/super-admin/") ||
      path === "/api/v1/system/logs/{correlation_id}" ||
      path.startsWith("/api/v1/users/me/");
    if (!inScope) continue;
    for (const [rawMethod, operation] of Object.entries(pathItem)) {
      const method = rawMethod.toLowerCase();
      if (!HTTP_METHODS.has(method)) continue;
      const operationId = operation.operationId;
      if (!operationId || !OPERATION_ID_SET.has(operationId)) continue;
      const schema = createInputSchema(operation, method, definitions);
      found.set(operationId, {
        operationId,
        toolName: toolName(operationId),
        method: method.toUpperCase(),
        path,
        summary: operation.summary?.trim() || operationId,
        description: operation.description?.trim() || operation.summary?.trim() || operationId,
        parameters: (operation.parameters ?? []).filter((parameter) => parameter.in !== "cookie"),
        requestBodySchema: schema.requestBodySchema,
        requestBodyRequired: schema.requestBodyRequired,
        inputSchema: schema.inputSchema,
        readOnly: schema.readOnly,
      });
    }
  }
  const missing = SUPER_ADMIN_OPERATION_IDS.filter((operationId) => !found.has(operationId));
  if (missing.length) throw new Error(`MCP_OPERATION_REGISTRY_STALE:${missing.join(",")}`);
  const duplicates = new Set<string>();
  for (const operation of found.values()) {
    if (duplicates.has(operation.toolName))
      throw new Error(`MCP_TOOL_NAME_DUPLICATE:${operation.toolName}`);
    duplicates.add(operation.toolName);
  }
  return [...found.values()].sort((left, right) => left.toolName.localeCompare(right.toolName));
}

export const SUPER_ADMIN_MCP_OPERATIONS = createOperationRegistry();
export const MCP_MAX_REQUEST_BODY_BYTES = 1024 * 1024;
export const MCP_MAX_RESPONSE_BYTES = MAX_RESPONSE_BYTES;
