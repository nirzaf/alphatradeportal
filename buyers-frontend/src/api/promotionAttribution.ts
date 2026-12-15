import { request } from "@alphatrade/shared/api";
import type { components } from "@alphatrade/shared";

export type PromotionConsent = components["schemas"]["PromotionConsent"];
export type PromotionConsentRead = components["schemas"]["PromotionConsentRead"];
export type PromotionIntent = components["schemas"]["PromotionIntentResult"];
export type PromotionObservationIntent = components["schemas"]["PromotionObservationIntentResult"];

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxIntentLifetimeSeconds = 15 * 60;
const maxObservationAgeMs = 30 * 24 * 60 * 60 * 1000;

function requireObservationAge(ageMs: number) {
  if (!Number.isSafeInteger(ageMs) || ageMs < 0 || ageMs >= maxObservationAgeMs)
    throw new Error("INVALID_PROMOTION_OBSERVATION_AGE");
}

export function isPromotionConsentEpoch(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function isPromotionConsent(value: unknown): value is PromotionConsent {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return (
    (result.withdrawal_version === null || isPromotionConsentEpoch(result.withdrawal_version)) &&
    (result.consented === true
      ? isPromotionConsentEpoch(result.consent_epoch)
      : result.consented === false && result.consent_epoch === null)
  );
}

export function isPromotionIntent(value: unknown): value is PromotionIntent {
  if (!value || typeof value !== "object") return false;
  const intent = value as Record<string, unknown>;
  return (
    typeof intent.intent_token === "string" &&
    intent.intent_token.length > 0 &&
    intent.intent_token.length <= 2048 &&
    typeof intent.expires_in === "number" &&
    Number.isInteger(intent.expires_in) &&
    intent.expires_in > 0 &&
    intent.expires_in <= maxIntentLifetimeSeconds
  );
}

export function isPromotionConsentRead(value: unknown): value is PromotionConsentRead {
  if (!isPromotionConsent(value)) return false;
  const read = value as Partial<PromotionConsentRead>;
  return (
    typeof read.state_proof === "string" &&
    read.state_proof.length > 0 &&
    read.state_proof.length <= 2048 &&
    typeof read.state_proof_expires_in === "number" &&
    Number.isInteger(read.state_proof_expires_in) &&
    read.state_proof_expires_in > 0 &&
    read.state_proof_expires_in <= maxIntentLifetimeSeconds
  );
}

export function isPromotionObservationIntent(value: unknown): value is PromotionObservationIntent {
  return (
    isPromotionIntent(value) &&
    isPromotionConsentEpoch((value as PromotionObservationIntent).observation_id)
  );
}

function epochHeader(epoch: string) {
  if (!isPromotionConsentEpoch(epoch)) throw new Error("INVALID_PROMOTION_CONSENT_EPOCH");
  return { "X-Promotion-Consent-Epoch": epoch };
}

export function getPromotionConsent(signal?: AbortSignal) {
  return request<PromotionConsentRead>("/analytics/promotion-consent", {
    signal,
    cache: "no-store",
  });
}

export function preparePromotionConsent(consented: boolean, state: PromotionConsentRead) {
  if (!isPromotionConsentRead(state)) throw new Error("INVALID_PROMOTION_CONSENT_STATE");
  const body: components["schemas"]["PromotionConsentIntentRequest"] = {
    consented,
    expected_epoch: state.consent_epoch,
    expected_withdrawal_version: state.withdrawal_version,
    state_proof: state.state_proof,
  };
  return request<PromotionIntent>("/analytics/promotion-consent/intents", {
    method: "POST",
    body: JSON.stringify(body),
    cache: "no-store",
    noAutomaticRetry: true,
  });
}

export function setPromotionConsent(consented: boolean, intentToken: string) {
  const body: components["schemas"]["PromotionConsentUpdate"] = {
    consented,
    intent_token: intentToken,
  };
  return request<PromotionConsent>("/analytics/promotion-consent", {
    method: "PUT",
    body: JSON.stringify(body),
    cache: "no-store",
    noAutomaticRetry: true,
  });
}

export function preparePromotionObservation(
  revisionId: string,
  ageMs: number,
  consentEpoch: string,
) {
  requireObservationAge(ageMs);
  const body: components["schemas"]["PromotionObservationIntentRequest"] = {
    revision_id: revisionId,
    age_ms: ageMs,
  };
  return request<PromotionObservationIntent>("/analytics/promotion-observations/intents", {
    method: "POST",
    body: JSON.stringify(body),
    headers: epochHeader(consentEpoch),
    cache: "no-store",
    noAutomaticRetry: true,
  });
}

export function recordPromotionObservation(
  revisionId: string,
  observationId: string,
  ageMs: number,
  consentEpoch: string,
  intentToken: string,
) {
  requireObservationAge(ageMs);
  const body: components["schemas"]["PromotionObservation"] = {
    revision_id: revisionId,
    observation_id: observationId,
    intent_token: intentToken,
    age_ms: ageMs,
  };
  return request<components["schemas"]["PromotionObservationResult"]>(
    "/analytics/promotion-observations",
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: epochHeader(consentEpoch),
      cache: "no-store",
      noAutomaticRetry: true,
    },
  );
}

export function deletePromotionObservation(observationId: string, consentEpoch: string) {
  return request<void>(`/analytics/promotion-observations/${encodeURIComponent(observationId)}`, {
    method: "DELETE",
    headers: epochHeader(consentEpoch),
    cache: "no-store",
    noAutomaticRetry: true,
  });
}

export type ReferralProgress = components["schemas"]["ReferralProgress"];
export type ReferralStage = ReferralProgress["stages"][number];

export function recordReferralProgress(progress: ReferralProgress, epoch: string) {
  return request<void>("/analytics/referral-progress", {
    method: "POST",
    headers: epochHeader(epoch),
    body: JSON.stringify(progress),
    noAutomaticRetry: true,
    suppressUnauthorizedRedirect: true,
  });
}
