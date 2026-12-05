import { describe, expect, it } from "vitest";
import { RequestError } from "@alphatrade/shared/api";
import {
  sellingUnitCorrectionOutcomeMayBeUnknown,
  sellingUnitRecoveryConditionForCode,
} from "@/components/dashboard/catalog/sellingUnitRecovery";

describe("selling-unit recovery identity", () => {
  it.each([
    ["SELLING_UNIT_CORRECTION_NOT_INITIALIZED", "not_initialized"],
    ["SELLING_UNIT_CORRECTION_LEDGER_UNVERIFIED", "ledger_unverified"],
    ["SELLING_UNIT_CORRECTION_STOCK_NOT_FREE", "stock_not_free"],
    ["SELLING_UNIT_CORRECTION_IN_FLIGHT", "in_flight"],
    ["INVENTORY_UNIT_ACTIVE_PRICE_RULE", "active_price_rule"],
    ["SELLING_UNIT_CORRECTION_PRICE_REVIEW_STALE", "price_review_stale"],
    ["SELLING_UNIT_CORRECTION_INVENTORY_STALE", "inventory_review_stale"],
    ["PRODUCT_EDIT_CONFLICT", "product_review_stale"],
  ] as const)("maps %s to stable recovery identity %s", (code, condition) => {
    expect(sellingUnitRecoveryConditionForCode(code)).toBe(condition);
  });

  it("falls back for unknown codes and preserves unknown-write precedence", () => {
    expect(sellingUnitRecoveryConditionForCode("UNKNOWN_CODE")).toBeNull();
    expect(sellingUnitRecoveryConditionForCode(null)).toBeNull();
    expect(sellingUnitCorrectionOutcomeMayBeUnknown(new RequestError("timeout", 408))).toBe(true);
    expect(sellingUnitCorrectionOutcomeMayBeUnknown(new RequestError("limited", 429))).toBe(true);
    expect(sellingUnitCorrectionOutcomeMayBeUnknown(new RequestError("server", 503))).toBe(true);
    expect(sellingUnitCorrectionOutcomeMayBeUnknown(new RequestError("rejected", 409))).toBe(false);
    expect(sellingUnitCorrectionOutcomeMayBeUnknown(new Error("unexpected"))).toBe(true);
  });
});
