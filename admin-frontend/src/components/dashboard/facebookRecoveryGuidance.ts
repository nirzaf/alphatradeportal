import { RequestError } from "@alphatrade/shared/api";
import type { TranslationKey } from "@alphatrade/shared";

const callbackMessages: Record<string, TranslationKey> = {
  invalid_state: "facebookOAuthInvalidState",
  authorization_denied: "facebookOAuthDenied",
  not_configured: "facebookNotConfigured",
  page_discovery_limited: "facebookPageDiscoveryLimited",
  no_eligible_pages: "facebookNoEligiblePages",
  session_expired: "facebookOAuthSessionExpired",
  provider_connection_failed: "facebookOAuthProviderFailed",
};

const codeMessages: Record<string, TranslationKey> = {
  FACEBOOK_NOT_CONFIGURED: "facebookNotConfigured",
  FACEBOOK_OAUTH_ALREADY_PENDING: "facebookOAuthAlreadyPending",
  FACEBOOK_OAUTH_HANDOFF_EXPIRED: "facebookOAuthHandoffExpired",
  FACEBOOK_OAUTH_SESSION_EXPIRED: "facebookOAuthSessionExpired",
  FACEBOOK_OAUTH_CANDIDATES_UNAVAILABLE: "facebookOAuthCandidatesUnavailable",
  FACEBOOK_PAGE_NOT_AVAILABLE: "facebookOAuthPageNoLongerAvailable",
  FACEBOOK_PAGE_NOT_CONNECTED: "facebookOAuthPageNoLongerAvailable",
};

export function facebookOAuthCallbackMessage(value: string | null): TranslationKey {
  return value
    ? (callbackMessages[value] ?? "facebookOAuthProviderFailed")
    : "facebookOAuthProviderFailed";
}

export function facebookOAuthErrorMessage(error: unknown): TranslationKey {
  if (!(error instanceof RequestError)) return "facebookOAuthProviderFailed";
  if (error.code && codeMessages[error.code]) return codeMessages[error.code];
  if (error.status === 401) return "facebookOAuthSessionExpired";
  if (error.status === 403) return "accessForbidden";
  return "facebookOAuthProviderFailed";
}

// Mirror the server's five-minute preview window from the start of the read.
// The signed token stays opaque and the server remains the final authority.
export function facebookPreviewExpiresAt(): number {
  return Date.now() + 300_000;
}

export function isFacebookPreflightRejection(error: unknown): error is RequestError {
  return (
    error instanceof RequestError &&
    error.status === 409 &&
    [
      "FACEBOOK_PREVIEW_STALE",
      "FACEBOOK_RETRY_NOT_AVAILABLE",
      "FACEBOOK_PAGE_RECONNECT_REQUIRED",
      "FACEBOOK_RETRY_WAIT",
      "FACEBOOK_PUBLICATION_ALREADY_ATTEMPTED",
    ].includes(error.code ?? "")
  );
}

export function facebookPreviewErrorMessage(error: unknown): TranslationKey {
  if (!(error instanceof RequestError)) return "facebookActionFailed";
  switch (error.code) {
    case "FACEBOOK_PREVIEW_STALE":
      return "facebookPreviewStale";
    case "FACEBOOK_PAGE_NOT_CONNECTED":
    case "FACEBOOK_PAGE_TOKEN_UNAVAILABLE":
      return "facebookHealthReconnectRequired";
    case "PROMOTION_PRODUCT_NOT_ACTIVE":
    case "PROMOTION_PRODUCT_NOT_FOUND":
      return "promotionProductUnavailable";
    case "PROMOTION_REVISION_NOT_FOUND":
    case "PROMOTION_VERSION_CONFLICT":
    case "PROMOTION_REVISION_NOT_DRAFT":
      return "promotionRevisionChanged";
    default:
      return error.status === 401 || error.status === 403
        ? facebookOAuthErrorMessage(error)
        : "facebookActionFailed";
  }
}
