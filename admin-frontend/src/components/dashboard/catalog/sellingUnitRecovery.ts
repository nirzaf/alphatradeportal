import { RequestError } from "@alphatrade/shared/api";

export type SellingUnitRecoveryCondition =
  | "not_initialized"
  | "readiness_unknown"
  | "ready_to_review"
  | "already_current"
  | "ledger_unverified"
  | "stock_not_free"
  | "in_flight"
  | "active_price_rule"
  | "price_review_stale"
  | "inventory_review_stale"
  | "product_review_stale"
  | "correction_outcome_unknown";

const recoveryConditionByCode: Readonly<Record<string, SellingUnitRecoveryCondition>> = {
  SELLING_UNIT_CORRECTION_NOT_INITIALIZED: "not_initialized",
  SELLING_UNIT_CORRECTION_LEDGER_UNVERIFIED: "ledger_unverified",
  SELLING_UNIT_CORRECTION_STOCK_NOT_FREE: "stock_not_free",
  SELLING_UNIT_CORRECTION_IN_FLIGHT: "in_flight",
  INVENTORY_UNIT_ACTIVE_PRICE_RULE: "active_price_rule",
  SELLING_UNIT_CORRECTION_PRICE_REVIEW_STALE: "price_review_stale",
  SELLING_UNIT_CORRECTION_INVENTORY_STALE: "inventory_review_stale",
  PRODUCT_EDIT_CONFLICT: "product_review_stale",
  EXPECTED_UPDATED_AT_REQUIRED: "product_review_stale",
};

export function sellingUnitRecoveryConditionForCode(
  code: string | null | undefined,
): SellingUnitRecoveryCondition | null {
  return code ? (recoveryConditionByCode[code] ?? null) : null;
}

export function sellingUnitCorrectionOutcomeMayBeUnknown(error: unknown): boolean {
  if (!(error instanceof RequestError)) return true;
  return error.status <= 0 || error.status === 408 || error.status === 429 || error.status >= 500;
}
