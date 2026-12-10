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
