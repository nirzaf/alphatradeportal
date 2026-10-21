export {
  AuthProvider,
  PhoneVerificationRequiredError,
  SessionEstablishmentError,
  useAuth,
} from "../contexts/AuthContext";
export {
  authClient,
  completeStaffPassword,
  registerBuyer,
  requestBuyerEmailVerification,
  requestPhonePasswordReset,
  resetPasswordByPhone,
  sendPhoneOtp,
  verifyPhoneOtp,
} from "./auth-client";
export { isEmailIdentifier, normalizeSriLankanMobile } from "./phone";
export { clearAccessToken, getAccessToken, getAccessTokenClaims } from "./token-manager";
export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./password-policy";
export { initializeSupportSession } from "./support-session";
export {
  clearPendingNotificationIntent,
  persistActiveNotificationIntent,
  readPendingNotificationIntent,
  setActiveNotificationIntent,
  type PendingNotificationIntent,
} from "./notification-intent";
export { startSupportSession, type SupportPortal } from "../api/support";
