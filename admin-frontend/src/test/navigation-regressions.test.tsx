import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BrowserRouter, useLocation, useSearchParams } from "react-router-dom";
import { readAdminQuery, updateAdminQuery } from "@/components/dashboard/adminDashboardQuery";

function AdminHistoryProbe() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          setSearchParams(
            (current) => {
              const next = new URLSearchParams(current);
              next.set("section", "catalog");
              next.set("productId", "7");
              return next;
            },
            { replace: false },
          )
        }
      >
        Open catalog product
      </button>
      <output>{`${location.pathname}${location.search}:${searchParams.toString()}`}</output>
    </div>
  );
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("Admin navigation regressions", () => {
  it("[NAV-ADMIN-001] validates every query-owned page, ID, filter, and review value", () => {
    const query = readAdminQuery(
      new URLSearchParams(
        "section=buyers&buyerSearch=Acme&buyerStatus=pending_approval&buyerPage=2&orderSearch=AT-2&orderStatus=approved&orderPage=3&catalogSearch=tea&catalogCategory=Beverages&catalogStock=in&catalogActivity=all&catalogPage=4&productId=7&mediaAssetId=8&reviewImageId=9&reviewIntent=reject",
      ),
    );

    expect(query).toMatchObject({
      section: "buyers",
      buyerSearch: "Acme",
      buyerStatus: "pending_approval",
      buyerPage: 2,
      orderSearch: "AT-2",
      orderStatus: "approved",
      orderPage: 3,
      catalogSearch: "tea",
      catalogCategory: "Beverages",
      catalogStock: true,
      catalogActivity: "all",
      catalogPage: 4,
      productId: 7,
      mediaAssetId: 8,
      reviewImageId: 9,
      reviewIntent: "reject",
    });

    expect(
      readAdminQuery(
        new URLSearchParams(
          "section=nope&buyerPage=0&orderPage=-1&catalogPage=1.5&productId=0&mediaAssetId=NaN&reviewImageId=-3&reviewIntent=delete&catalogActivity=invalid",
        ),
      ),
    ).toMatchObject({
      section: "overview",
      buyerPage: 1,
      orderPage: 1,
      catalogPage: 1,
      productId: null,
      mediaAssetId: null,
      reviewImageId: null,
      reviewIntent: null,
      catalogActivity: "active",
    });
  });

  it("[NAV-ADMIN-002 NAV-ADMIN-005] rehydrates a selected resource through real Router history", async () => {
    window.history.replaceState(null, "", "/?section=overview&keep=1");
    render(
      <BrowserRouter>
        <AdminHistoryProbe />
      </BrowserRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open catalog product" }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("section")).toBe("catalog");
      expect(params.get("productId")).toBe("7");
      expect(params.get("keep")).toBe("1");
    });

    window.history.back();
    await waitFor(() => expect(window.location.search).toBe("?section=overview&keep=1"));
    window.history.forward();
    await waitFor(() => expect(window.location.search).toContain("productId=7"));
  });

  it("[NAV-ADMIN-007] resets only the associated page while preserving unrelated query state", () => {
    const query = updateAdminQuery(
      "?section=orders&orderPage=4&orderSearch=old&catalogPage=3&catalogSearch=tea&keep=1",
      { orderSearch: "new", orderPage: 1 },
    );
    const params = new URLSearchParams(query);

    expect(params.get("orderSearch")).toBe("new");
    expect(params.get("orderPage")).toBeNull();
    expect(params.get("catalogPage")).toBe("3");
    expect(params.get("catalogSearch")).toBe("tea");
    expect(params.get("keep")).toBe("1");
  });
});
