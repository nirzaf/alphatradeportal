import { describe, expect, it } from "vitest";
import { readAdminQuery, updateAdminQuery } from "@/components/dashboard/adminDashboardQuery";
import {
  colomboToday,
  exactNumber,
  periodEnd,
  periodStart,
  readSalesQuery,
  salesFilterIssue,
  validDate,
  validMoney,
  validPieces,
  visualPercent,
} from "@/components/dashboard/sales/salesState";
describe("Group 2 exact display and business-date state", () => {
  it("keeps aggregate decimals and integers exact beyond JS safe integers", () => {
    expect(exactNumber("900719925474099312345.67")).toBe("900,719,925,474,099,312,345.67");
    expect(exactNumber("9007199254740993")).toBe("9,007,199,254,740,993");
    expect(exactNumber("0", "en", 2)).toBe("0.00");
    expect(exactNumber(null)).toBe("—");
    expect(exactNumber("NaN")).toBe("—");
  });
  it("resolves Colombo dates independently of operator timezone and uses Monday/calendar boundaries", () => {
    expect(colomboToday(new Date("2026-10-31T18:30:00Z"))).toBe("2026-11-01");
    expect(periodStart("weekly", "2027-01-01")).toBe("2026-12-28");
    expect(periodEnd("weekly", "2026-12-28")).toBe("2027-01-04");
    expect(periodEnd("monthly", "2028-02-01")).toBe("2028-03-01");
    expect(validDate("2026-02-29")).toBe(false);
  });
  it("keeps new section/deep links and unrelated state", () => {
    const params = new URLSearchParams(
      "section=sales&salesTab=targets&targetKind=weekly&targetPeriod=2026-12-28&salesOwner=17&salesStatus=approved&salesStatus=submitted&salesPage=4&buyerId=8",
    );
    const state = readAdminQuery(params);
    expect(state.section).toBe("sales");
    expect(state.tab).toBe("targets");
    expect(state.filters.status).toEqual(["approved", "submitted"]);
    expect(state.filters.page).toBe(4);
    expect(state.targetPeriod).toBe("2026-12-28");
    const updated = updateAdminQuery(params, { salesPage: 1, salesOwner: 19 });
    expect(new URLSearchParams(updated).get("buyerId")).toBe("8");
    expect(new URLSearchParams(updated).has("salesPage")).toBe(false);
  });
  it("validates invalid/incompatible deep links without silently turning them into successful zero reports", () => {
    const state = readSalesQuery(
      new URLSearchParams("salesFrom=2026-02-30&salesTo=2026-03-01&salesPage=-1"),
      "2026-10-29",
    );
    expect(state.filters.page).toBe(1);
    expect(salesFilterIssue(state.filters)).toBe("salesInvalidPeriod");
    const f = readSalesQuery(new URLSearchParams("salesStatus=cancelled"), "2026-10-29").filters;
    expect(f.status).toEqual(["cancelled"]);
    expect(salesFilterIssue(f)).toBe("salesIncompatible");
    expect(
      salesFilterIssue({ ...f, status: [], date_from: "2026-01-01", date_to: "2027-01-02" }),
    ).toBe("salesInvalidPeriod");
    expect(salesFilterIssue({ ...f, status: [], sales_owner_id: 17, unassigned_only: true })).toBe(
      "salesIncompatible",
    );
  });
  it("rejects rounding, nonfinite and oversized goals while keeping excess percentages as text", () => {
    for (const invalid of ["NaN", "Infinity", "1.234", "-1", "0", "1e3", "1000000000000"])
      expect(validMoney(invalid)).toBe(false);
    expect(validMoney("999999999999.99")).toBe(true);
    expect(validMoney("0.00", false)).toBe(true);
    expect(validPieces("2147483647")).toBe(true);
    for (const invalid of ["2147483648", "1.5", "0", "true"])
      expect(validPieces(invalid)).toBe(false);
    expect(visualPercent("130.00")).toBe(100);
    expect(exactNumber("130.00")).toBe("130.00");
  });
});
