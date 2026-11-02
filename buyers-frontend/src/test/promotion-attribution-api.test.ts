import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deletePromotionObservation,
  getPromotionConsent,
  isPromotionConsent,
  isPromotionConsentRead,
  isPromotionIntent,
  isPromotionObservationIntent,
  preparePromotionConsent,
  preparePromotionObservation,
  recordPromotionObservation,
  setPromotionConsent,
} from "@/api/promotionAttribution";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@alphatrade/shared/api", () => ({ request }));

describe("promotion attribution API", () => {
  beforeEach(() => request.mockReset());

  it("uses consent state and the server-issued intents for every mutation", () => {
    const epoch = "22345678-1234-4234-8234-123456789abc";
    const version = "32345678-1234-4234-8234-123456789abc";
    getPromotionConsent();
    preparePromotionConsent(true, {
      consented: false,
      consent_epoch: null,
      withdrawal_version: version,
      state_proof: "state-proof",
      state_proof_expires_in: 900,
    });
    setPromotionConsent(true, "consent-token");
    preparePromotionObservation("revision", 12345, epoch);
    recordPromotionObservation("revision", "observation", 12345, epoch, "observation-token");
    deletePromotionObservation("observation", epoch);
    expect(request.mock.calls).toEqual([
      ["/analytics/promotion-consent", { signal: undefined, cache: "no-store" }],
      [
        "/analytics/promotion-consent/intents",
        {
          method: "POST",
          body: JSON.stringify({
            consented: true,
            expected_epoch: null,
            expected_withdrawal_version: version,
            state_proof: "state-proof",
          }),
          cache: "no-store",
          noAutomaticRetry: true,
        },
      ],
      [
        "/analytics/promotion-consent",
        {
          method: "PUT",
          body: '{"consented":true,"intent_token":"consent-token"}',
          cache: "no-store",
          noAutomaticRetry: true,
        },
      ],
      [
        "/analytics/promotion-observations/intents",
        {
          method: "POST",
          body: '{"revision_id":"revision","age_ms":12345}',
          headers: { "X-Promotion-Consent-Epoch": epoch },
          cache: "no-store",
          noAutomaticRetry: true,
        },
      ],
      [
        "/analytics/promotion-observations",
        {
          method: "POST",
          body: '{"revision_id":"revision","observation_id":"observation","intent_token":"observation-token","age_ms":12345}',
          headers: { "X-Promotion-Consent-Epoch": epoch },
          cache: "no-store",
          noAutomaticRetry: true,
        },
      ],
      [
        "/analytics/promotion-observations/observation",
        {
          method: "DELETE",
          headers: { "X-Promotion-Consent-Epoch": epoch },
          cache: "no-store",
          noAutomaticRetry: true,
        },
      ],
    ]);
  });

  it.each(["", "invalid", undefined, null])(
    "rejects an invalid epoch before preparing, recording or deleting",
    (epoch) => {
      expect(() => preparePromotionObservation("revision", 100, epoch as string)).toThrow();
      expect(() =>
        recordPromotionObservation("revision", "observation", 100, epoch as string, "token"),
      ).toThrow();
      expect(() => deletePromotionObservation("observation", epoch as string)).toThrow();
      expect(request).not.toHaveBeenCalled();
    },
  );

  it.each([-1, 0.5, 30 * 24 * 60 * 60 * 1000, Number.POSITIVE_INFINITY])(
    "rejects an out-of-range or non-integer observation age",
    (age) => {
      const epoch = "22345678-1234-4234-8234-123456789abc";
      expect(() => preparePromotionObservation("revision", age, epoch)).toThrow();
      expect(() =>
        recordPromotionObservation("revision", "observation", age, epoch, "token"),
      ).toThrow();
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("fails closed for incomplete consent state and malformed intent responses", () => {
    expect(isPromotionConsent({ consented: false, consent_epoch: null })).toBe(false);
    expect(
      isPromotionConsent({ consented: false, consent_epoch: null, withdrawal_version: null }),
    ).toBe(true);
    expect(
      isPromotionConsentRead({ consented: false, consent_epoch: null, withdrawal_version: null }),
    ).toBe(false);
    expect(isPromotionIntent({ intent_token: "token", expires_in: 901 })).toBe(false);
    expect(isPromotionIntent({ intent_token: "", expires_in: 900 })).toBe(false);
    expect(isPromotionObservationIntent({ intent_token: "token", expires_in: 900 })).toBe(false);
    expect(
      isPromotionObservationIntent({
        intent_token: "token",
        expires_in: 900,
        observation_id: "42345678-1234-4234-8234-123456789abc",
      }),
    ).toBe(true);
  });
});
