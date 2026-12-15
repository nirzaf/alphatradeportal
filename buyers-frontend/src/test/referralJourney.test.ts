import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useReferralJourney } from "@/analytics/useReferralJourney";
import { buyerProductIntent, productReturnPath } from "@/productIntent";
import { recordReferralProgress } from "@/api/promotionAttribution";

vi.mock("@/api/promotionAttribution", () => ({
  recordReferralProgress: vi.fn().mockResolvedValue(undefined),
}));
const send = vi.mocked(recordReferralProgress);
afterEach(() => {
  vi.clearAllMocks();
  history.replaceState(null, "", "/");
});

it.each([
  "",
  "product=-1",
  "product=0",
  "product=01",
  "product=1.2",
  "product=1e2",
  "product=9007199254740992",
  "product=3&product=4",
  "product=/elsewhere",
])("does not retain invalid or ambiguous destinations %s", (search) => {
  expect(buyerProductIntent(new URLSearchParams(search))).toBeNull();
});

it("round trips a single safe product without external redirects, identifiers or private fragments", () => {
  history.replaceState(
    null,
    "",
    "/?product=201&source=facebook&fbclid=unused&next=https://invalid.example#ignored",
  );
  expect(productReturnPath()).toBe("/?auth=login&product=201&source=facebook");
  expect(productReturnPath(true)).toBe("/reset-password?product=201&source=facebook");
});

it("measures a tab journey only with a current buyer and consent and deduplicates each step", () => {
  const { result, rerender } = renderHook(
    ({ id, epoch, opened }: { id?: number; epoch?: string; opened?: number }) =>
      useReferralJourney(12, id, epoch, opened, false),
    { initialProps: {} },
  );
  act(() => {
    result.current("registration_started");
    result.current("otp_completed");
  });
  rerender({ id: 5, opened: 12 });
  expect(send).not.toHaveBeenCalled();
  rerender({ id: 5, opened: 12, epoch: "first" });
  expect(send).toHaveBeenCalledWith(
    {
      product_id: 12,
      journey_id: expect.any(String),
      stages: [
        "facebook_product_visit",
        "registration_started",
        "otp_completed",
        "registration_completed",
        "product_reopened",
      ],
    },
    "first",
  );
  act(() => {
    result.current("referral_cart_added", [11]);
    result.current("referral_cart_added", [12]);
    result.current("referral_cart_added", [12]);
    result.current("referral_checkout_started", [12]);
    result.current("delivery_completed", [12]);
    result.current("referral_order_submitted", [12]);
  });
  expect(send).toHaveBeenCalledTimes(5);
  expect(new Set(send.mock.calls.map(([payload]) => payload.journey_id)).size).toBe(1);
  expect(send.mock.calls.flatMap(([payload]) => payload.stages)).toHaveLength(9);
});
it.each(["signout", "restricted", "withdraw", "changed"])(
  "never replays stages on %s",
  (change) => {
    const { result, rerender } = renderHook(
      ({ id, epoch, restricted }: { id?: number; epoch?: string; restricted?: boolean }) =>
        useReferralJourney(45, id, epoch, undefined, Boolean(restricted)),
      {
        initialProps: { id: 2, epoch: "first" } as {
          id?: number;
          epoch?: string;
          restricted?: boolean;
        },
      },
    );
    expect(send).toHaveBeenCalledTimes(1);
    rerender({
      id: change === "signout" ? undefined : change === "changed" ? 3 : 2,
      epoch: change === "withdraw" ? undefined : "first",
      restricted: change === "restricted",
    });
    rerender({ id: 2, epoch: "second" });
    act(() => result.current("delivery_completed"));
    expect(send).toHaveBeenCalledTimes(1);
  },
);
