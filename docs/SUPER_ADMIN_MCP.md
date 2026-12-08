# Super Admin MCP Server

> **Last code audit:** 2026-12-08

This guide documents the AlphaTrade MCP server owned by `auth-service`. Its tools
call a fixed set of existing, authenticated APIs. It does not provide database,
shell, arbitrary HTTP, or account-impersonation tools. The implementation in this
checkout is local until it passes the release gates and is deployed.

## Configure access in Super Admin

After this feature is deployed, sign in to the Super Admin portal and open
**Administration → MCP access**. The panel is tied to the current elevated Super
Admin identity. It can list credential metadata, create a credential, and revoke
credentials belonging to that same identity.

To create one:

1. Choose **Create credential**, enter a descriptive device/client label, and
   type `CREATE MCP ACCESS TOKEN`.
2. Complete the fresh Super Admin email verification when prompted.
3. Copy the bearer credential once, then store it in the MCP client's secure
   environment or secret manager. The portal cannot reveal it again.
4. Copy the generated remote-server Codex configuration and set
   `ALPHA_TRADE_MCP_TOKEN` in Codex's process environment.
5. Keep Codex tool approvals enabled. Review write tool names and inputs before
   approving any action.

Credentials are cryptographically random, stored by SHA-256 digest, tied to the
issuing Super Admin account and browser session, and expire at the earlier of the
session expiry or the Super Admin elevation expiry. They stop working immediately
when revoked, when the session or elevation becomes invalid, when the account is
disabled, or when its session cutoff changes. Each credential is limited to 60
requests per minute. Token creation and revocation require a recent 15-minute
Super Admin email step-up and exact typed confirmation; both actions are audited.
The credential list contains metadata only.

The MCP access UI and service use existing auth and audit tables; they add no
database migration. MCP operations are attributed to the same Super Admin and
pass through the existing FastAPI route permissions, current-session checks,
independent approvals, and domain rules. The MCP layer does not grant additional
permissions. Every write tool also requires the exact text
`CONFIRM <tool_name>` in its `confirm_action` input; the underlying API's own
reason, version, review, and confirmation requirements remain in force. An
uncertain write response is reported as unknown and is never retried
automatically.

Each write also requires an `idempotency_key` UUID. The service keeps a
24-hour retry-safety record with a hashed identifier, command fingerprint,
operation and issuing identity/session, status, outcome, and request reference;
it does not store the command body or response. A PostgreSQL transaction lock
serializes use of the same key before dispatch. Repeating a completed command
never sends a second write and returns no saved response; refresh the affected
record instead. An unknown outcome remains fenced under that key until it
expires, so reconcile the record and audit history before deciding on a new
command. After a known rejection, correct and review the command before using a
new key. Upstream timeouts cover response-body reads and produce
`MCP_UPSTREAM_TIMEOUT`; the write remains classified as unknown.

## Codex setup

The portal generates this remote Streamable HTTP configuration with the correct
server URL. Codex documents `bearer_token_env_var` and per-server tool approval
settings in its [configuration reference](https://developers.openai.com/codex/config-reference/).
Store the token in Codex's secure environment rather than in the TOML file:

```toml
[mcp_servers.alphatrade]
url = "https://api.example.com/api/auth/mcp"
bearer_token_env_var = "ALPHA_TRADE_MCP_TOKEN"
default_tools_approval_mode = "prompt"
```

Replace the example URL with the URL displayed by the Super Admin panel. Restart
Codex after setting the environment variable and adding this entry. Consult the
[Codex MCP guide](https://developers.openai.com/codex/mcp/) for client-specific
connection behavior.

For a local STDIO bridge, build the auth-service package and register the
existing bridge in Codex:

```toml
[mcp_servers.alphatrade-local]
command = "bun"
args = ["run", "mcp:stdio"]
cwd = "/absolute/path/to/alphatradeportal/auth-service"
default_tools_approval_mode = "prompt"
```

Make `ALPHA_TRADE_MCP_URL` and `ALPHA_TRADE_MCP_TOKEN_FILE` available to the
Codex process through a protected environment. The token file must be readable
only by its owner (mode `0600`). The bridge requires HTTPS except for loopback
development URLs. Keep the secret out of source files, shell history, screenshots,
agent prompts, and logs.

## Tool coverage matrix

The reviewed registry is an explicit allowlist derived from checked-in OpenAPI.
Tests require a one-to-one match between this allowlist and registered tools;
unreviewed or removed API operations are not automatically exposed. The API
continues to enforce the actual permission and record scope on every call.

| Tool                                      | Method | Existing API path                                                        |
| ----------------------------------------- | ------ | ------------------------------------------------------------------------ |
| `alphatrade_archive_access_role`          | POST   | `/api/v1/super-admin/access/roles/{role_id}/archive`                     |
| `alphatrade_audit_logs`                   | GET    | `/api/v1/super-admin/audit-logs`                                         |
| `alphatrade_backup_job`                   | GET    | `/api/v1/super-admin/backups/jobs/{job_id}`                              |
| `alphatrade_backup_jobs`                  | GET    | `/api/v1/super-admin/backups/jobs`                                       |
| `alphatrade_backup_summary`               | GET    | `/api/v1/super-admin/backups/summary`                                    |
| `alphatrade_bulk_update_status`           | POST   | `/api/v1/super-admin/users/bulk-status`                                  |
| `alphatrade_cockpit_summary`              | GET    | `/api/v1/super-admin/cockpit/summary`                                    |
| `alphatrade_communication_usage`          | GET    | `/api/v1/super-admin/communications/usage`                               |
| `alphatrade_database_entities`            | GET    | `/api/v1/super-admin/database/entities`                                  |
| `alphatrade_database_records`             | GET    | `/api/v1/super-admin/database/entities/{entity_key}/records`             |
| `alphatrade_delete_feedback`              | DELETE | `/api/v1/super-admin/feedback/{feedback_id}`                             |
| `alphatrade_emergency_password_reset`     | POST   | `/api/v1/super-admin/users/{user_id}/password-reset`                     |
| `alphatrade_export_audit_logs`            | GET    | `/api/v1/super-admin/audit-logs/export`                                  |
| `alphatrade_export_logs`                  | GET    | `/api/v1/super-admin/logs/export`                                        |
| `alphatrade_get_access_role`              | GET    | `/api/v1/super-admin/access/roles/{role_id}`                             |
| `alphatrade_get_feedback`                 | GET    | `/api/v1/super-admin/feedback/{feedback_id}`                             |
| `alphatrade_get_feedback_attachment`      | GET    | `/api/v1/super-admin/feedback/{feedback_id}/attachments/{attachment_id}` |
| `alphatrade_get_settings`                 | GET    | `/api/v1/super-admin/settings`                                           |
| `alphatrade_get_user_access`              | GET    | `/api/v1/super-admin/users/{user_id}/access`                             |
| `alphatrade_image_enhancement_audit`      | GET    | `/api/v1/super-admin/image-enhancements/audit`                           |
| `alphatrade_image_enhancement_usage`      | GET    | `/api/v1/super-admin/image-enhancements/usage`                           |
| `alphatrade_list_access_roles`            | GET    | `/api/v1/super-admin/access/roles`                                       |
| `alphatrade_list_eligible_orders`         | GET    | `/api/v1/super-admin/orders`                                             |
| `alphatrade_list_feedback`                | GET    | `/api/v1/super-admin/feedback`                                           |
| `alphatrade_list_recovery_points`         | GET    | `/api/v1/super-admin/recovery-points`                                    |
| `alphatrade_list_users`                   | GET    | `/api/v1/super-admin/users`                                              |
| `alphatrade_log_sources`                  | GET    | `/api/v1/super-admin/logs/sources`                                       |
| `alphatrade_logs`                         | GET    | `/api/v1/super-admin/logs`                                               |
| `alphatrade_mail_transactions`            | GET    | `/api/v1/super-admin/communications/transactions`                        |
| `alphatrade_my_access`                    | GET    | `/api/v1/users/me/access`                                                |
| `alphatrade_new_access_role`              | POST   | `/api/v1/super-admin/access/roles`                                       |
| `alphatrade_override_order_decision`      | POST   | `/api/v1/super-admin/orders/{order_id}/override-decision`                |
| `alphatrade_own_security`                 | GET    | `/api/v1/users/me/security`                                              |
| `alphatrade_own_security_activity`        | GET    | `/api/v1/users/me/activity`                                              |
| `alphatrade_own_sessions`                 | GET    | `/api/v1/users/me/sessions`                                              |
| `alphatrade_patch_access_role`            | PATCH  | `/api/v1/super-admin/access/roles/{role_id}`                             |
| `alphatrade_patch_settings`               | PATCH  | `/api/v1/super-admin/settings`                                           |
| `alphatrade_permission_catalog`           | GET    | `/api/v1/super-admin/access/permissions`                                 |
| `alphatrade_put_user_access`              | PUT    | `/api/v1/super-admin/users/{user_id}/access`                             |
| `alphatrade_reprocess_image_enhancements` | POST   | `/api/v1/super-admin/image-enhancements/reprocess`                       |
| `alphatrade_reset_user_mfa`               | POST   | `/api/v1/super-admin/users/{user_id}/mfa-reset`                          |
| `alphatrade_retry_outbox`                 | POST   | `/api/v1/super-admin/maintenance/outbox/retry`                           |
| `alphatrade_revoke_own_other_sessions`    | POST   | `/api/v1/users/me/sessions/revoke-others`                                |
| `alphatrade_revoke_own_session`           | POST   | `/api/v1/users/me/sessions/{session_id}/revoke`                          |
| `alphatrade_revoke_user_sessions`         | POST   | `/api/v1/super-admin/users/{user_id}/sessions/revoke`                    |
| `alphatrade_stage_recovery_point`         | POST   | `/api/v1/super-admin/restores/{recovery_point_id}/stage`                 |
| `alphatrade_start_backup_operation`       | POST   | `/api/v1/super-admin/backups/operations/{operation}`                     |
| `alphatrade_super_revoke_user_session`    | POST   | `/api/v1/super-admin/users/{user_id}/sessions/{session_id}/revoke`       |
| `alphatrade_super_user_activity`          | GET    | `/api/v1/super-admin/users/{user_id}/activity`                           |
| `alphatrade_super_user_security`          | GET    | `/api/v1/super-admin/users/{user_id}/security`                           |
| `alphatrade_super_user_sessions`          | GET    | `/api/v1/super-admin/users/{user_id}/sessions`                           |
| `alphatrade_system_health`                | GET    | `/api/v1/super-admin/system/health`                                      |
| `alphatrade_system_logs_by_correlation`   | GET    | `/api/v1/system/logs/{correlation_id}`                                   |
| `alphatrade_update_feedback`              | PATCH  | `/api/v1/super-admin/feedback/{feedback_id}`                             |
| `alphatrade_update_profile`               | PATCH  | `/api/v1/users/me/profile`                                               |
| `alphatrade_update_user_role`             | PATCH  | `/api/v1/super-admin/users/{user_id}/role`                               |
| `alphatrade_update_user_status`           | PATCH  | `/api/v1/super-admin/users/{user_id}/status`                             |
| `alphatrade_validate_staged_restore`      | POST   | `/api/v1/super-admin/restores/{job_id}/validate`                         |

This covers user status, roles and access; self and user account security;
eligible order decisions; runtime settings; the curated database inspector;
application logs and audit; system health; communication usage/transactions;
backup and staged recovery; maintenance outbox retry; image-enhancement audit and
reprocessing; feedback; and self-service account/profile/session operations.
Cross-portal support impersonation is intentionally excluded: it creates a
separate target grant and must continue through the existing Super Admin browser
workflow. The MCP credential never acts as another user.

## Request and response behavior

Inputs are generated from each reviewed OpenAPI operation's path, query, header,
and JSON body schema. Write inputs additionally require a top-level
`idempotency_key` UUID and `confirm_action`. Pagination is the existing
endpoint's pagination contract; the MCP server does not invent a second cursor
model. Requests and responses are size bounded, backend calls have a timeout,
and the server does not automatically retry. Credential-like output keys and
common secret assignments are redacted.
Audit records contain operation name, outcome, status, and request reference, not
the request body or response data. Errors include a stable code, HTTP status,
safe next-step text, request reference when available, and a `rejected` versus
`unknown` write outcome. A timeout or interrupted write must be reconciled using
the owning API's status/read path before another attempt.

## Source and verification

The allowlist, typed tools, credential routes, HTTP transport and STDIO bridge
are in `auth-service/src/mcp/`. The configuration UI is
`super-admin-frontend/src/components/McpAccessPanel.tsx`. Focused tests are
`auth-service/test/mcp-access.test.ts`,
`auth-service/test/mcp-operations.test.ts`, and
`super-admin-frontend/src/test/McpAccessPanel.test.tsx`.

This guide describes the current local implementation only. Passing local checks
does not mean the MCP service is deployed, connected to Codex, or accepted for
production use.
