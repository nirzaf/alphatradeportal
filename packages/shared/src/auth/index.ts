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
export { resolveAuthBaseURL } from "./base-url";
export { otpFeedback, type OtpFeedbackKey } from "./otp-feedback";
export { isAuthServiceUnavailable } from "./auth-feedback";
export { clearAccessToken, getAccessToken, getAccessTokenClaims } from "./token-manager";
export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./password-policy";
export {
  initializeSupportSession,
  isSupportSession,
  SUPPORT_SESSION_CHANGED,
} from "./support-session";
export {
  clearPendingNotificationIntent,
  persistActiveNotificationIntent,
  readPendingNotificationIntent,
  setActiveNotificationIntent,
  type PendingNotificationIntent,
} from "./notification-intent";
export { startSupportSession, type SupportPortal } from "../api/support";
