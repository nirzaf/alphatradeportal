import { describe, expect, it, vi } from "vitest";
const transport = vi.hoisted(() => ({ request: vi.fn(), requestFile: vi.fn() }));
vi.mock("@alphatrade/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alphatrade/shared/api")>()),
  ...transport,
}));
import {
  createTarget,
  exportSales,
  getSales,
  getSalesOrders,
  getSalesOptions,
  patchTarget,
  reverseAdjustment,
} from "@/api/sales";
import { readSalesQuery } from "@/components/dashboard/sales/salesState";
import { salesErrorKey } from "@/hooks/useSalesData";
import { RequestError } from "@alphatrade/shared/api";
describe("owning sales client", () => {
  it("labels a server-side command validation rejection as a rejected request, not a bad filter", () => {
    expect(salesErrorKey(new RequestError("private details", 422, "VALIDATION_ERROR"))).toBe(
      "salesActionRejected",
    );
  });
  it.each([
    [422, "REPORT_PERIOD_TOO_LARGE", "salesTargetPeriodTooFar"],
    [422, "SALES_RECIPIENT_INELIGIBLE", "salesEligibleOwner"],
    [409, "SALES_TARGET_EXISTS", "salesTargetExists"],
    [409, "SALES_TARGET_PERIOD_CLOSED", "salesClosed"],
    [409, "SALES_ATTRIBUTION_LOCKED", "salesFrozen"],
    [409, "SALES_ATTRIBUTION_VERSION_CONFLICT", "salesConflict"],
    [422, "ORDER_LINE_MISMATCH", "salesAdjustmentLineInvalid"],
    [409, "FULFILLMENT_UNKNOWN", "salesAdjustmentFulfillmentUnknown"],
    [409, "SALES_ADJUSTMENT_LIMIT_EXCEEDED", "salesAdjustmentLimitExceeded"],
    [409, "SALES_ADJUSTMENT_ALREADY_REVERSED", "salesAdjustmentAlreadyReversed"],
    [409, "SALES_OPERATION_CONFLICT", "salesOperationConflict"],
    [404, "SALES_TARGET_NOT_FOUND", "salesMutationMissing"],
    [403, "INSUFFICIENT_PERMISSION", "accessForbidden"],
    [408, null, "salesUnknownOutcome"],
  ])("classifies an authoritative HTTP %s %s sales response", (status, code, key) => {
    expect(salesErrorKey(new RequestError("Private details", status, code))).toBe(key);
  });
  it.each([
    ["reason", "salesReasonInvalid"],
    ["period_start", "salesTargetPeriodInvalid"],
    ["value_target", "salesTargetValueInvalid"],
    ["value_reduction", "salesAdjustmentValueInvalid"],
    ["selling_units_reduction", "salesAdjustmentUnitsInvalid"],
    ["__proto__", "salesActionRejected"],
  ])("maps only a known sales mutation field %s", (field, key) => {
    expect(
      salesErrorKey(
        new RequestError("Private details", 422, "VALIDATION_ERROR", { errors: [{ field }] }),
      ),
    ).toBe(key);
  });
  it("uses repeated status filters and signals without numeric conversion", () => {
    const signal = new AbortController().signal;
    const f = readSalesQuery(
      new URLSearchParams(
        "salesBasis=order_activity&salesStatus=submitted&salesStatus=delivered&salesOwner=17",
      ),
      "2026-10-29",
    ).filters;
    void getSales(f, signal);
    const [path, options] = transport.request.mock.calls.at(-1)!;
    const url = new URL(path, "http://test");
    expect(url.searchParams.getAll("status")).toEqual(["delivered", "submitted"]);
    expect(options.signal).toBe(signal);
    void getSalesOrders(f, signal);
    expect(transport.request.mock.calls.at(-1)![0]).toContain("/sales/orders?");
  });
  it("exports full matches through authenticated file transport without page or buyer identity", () => {
    const signal = new AbortController().signal;
    const f = readSalesQuery(
      new URLSearchParams("salesPage=4&salesSegmentMode=value&salesSegment=Wholesale"),
      "2026-10-29",
    ).filters;
    void exportSales(f, "staff_summary", signal);
    const [path, options] = transport.requestFile.mock.calls.at(-1)!;
    const url = new URL(path, "http://test");
    expect(url.searchParams.has("page")).toBe(false);
    expect(url.searchParams.has("limit")).toBe(false);
    expect(url.searchParams.has("include_buyer_identity")).toBe(false);
    expect(url.searchParams.get("segment")).toBe("Wholesale");
    expect(options).toEqual({ signal, cache: "no-store" });
  });
  it("scopes segment options to historical non-LKR report facts without self-filtering", () => {
    const signal = new AbortController().signal;
    const filters = readSalesQuery(
      new URLSearchParams(
        "salesBasis=order_activity&salesFrom=2025-01-01&salesTo=2025-01-31&salesCurrency=USD&salesOwner=17&salesStatus=approved&salesSegmentMode=value&salesSegment=hardware",
      ),
      "2026-10-29",
    ).filters;
    void getSalesOptions("tools", 2, signal, filters);
    const [path, options] = transport.request.mock.calls.at(-1)!;
    const query = new URL(path, "http://test").searchParams;
    expect(Object.fromEntries(query)).toMatchObject({
      date_from: "2025-01-01",
      date_to: "2025-01-31",
      currency: "USD",
      basis: "order_activity",
      sales_owner_id: "17",
      status: "approved",
      segment_mode: "all",
      search: "tools",
      page: "2",
      limit: "25",
    });
    expect(query.has("segment")).toBe(false);
    expect(options.signal).toBe(signal);
  });
  it("retains operation IDs, version/null semantics and prevents automatic command retry", () => {
    const create = {
      user_id: 17,
      period_kind: "monthly" as const,
      period_start: "2026-10-01",
      currency: "LKR" as const,
      value_target: "250.00",
      quantity_target_pieces: 20,
      reason: "Agreed October sales target",
      operation_id: "46b2cf57-e212-4fa3-b4bc-1a0419340695",
    };
    void createTarget(create);
    expect(JSON.parse(transport.request.mock.calls.at(-1)![1].body)).toEqual(create);
    expect(transport.request.mock.calls.at(-1)![1].noAutomaticRetry).toBe(true);
    void patchTarget(1, {
      expected_version: 3,
      value_target: null,
      quantity_target_pieces: 20,
      reason: "Replace with quantity goal",
    });
    expect(JSON.parse(transport.request.mock.calls.at(-1)![1].body)).toMatchObject({
      expected_version: 3,
      value_target: null,
    });
    void reverseAdjustment(1, 3, {
      reason: "Reverse incorrect performance reduction",
      operation_id: create.operation_id,
    });
    expect(transport.request.mock.calls.at(-1)![0]).toBe(
      "/admin/orders/1/sales-adjustments/3/reversal",
    );
  });
});
