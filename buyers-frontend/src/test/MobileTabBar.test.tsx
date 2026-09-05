import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import MobileTabBar from "@/components/layout/MobileTabBar";
import { CartProvider } from "@/contexts/CartContext";
import { useState } from "react";
import { MemoryRouter, useSearchParams } from "react-router-dom";

afterEach(cleanup);

function MobileNavigationHarness() {
  const [params] = useSearchParams();
  const view = params.get("view") === "buyer" ? "buyer" : "catalog";
  const setView = () => undefined;
  const [cartOpen, setCartOpen] = useState(false);

  return (
    <>
      <MobileTabBar
        view={view}
        setView={setView}
        onOpenBuyerSection={setView}
        setCartOpen={setCartOpen}
      />
      <output data-testid="view">{view}</output>
      {cartOpen && <div role="dialog">Cart</div>}
    </>
  );
}

describe("buyer mobile navigation", () => {
  it("switches between catalog and dashboard and opens the cart", () => {
    render(
      <LanguageProvider>
        <MemoryRouter>
          <CartProvider products={[]}>
            <MobileNavigationHarness />
          </CartProvider>
        </MemoryRouter>
      </LanguageProvider>,
    );

    expect(screen.getByRole("navigation", { name: "Portal navigation" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
    expect(screen.getByTestId("view").textContent).toBe("catalog");

    fireEvent.click(screen.getByRole("link", { name: "My orders" }));
    expect(screen.getByTestId("view").textContent).toBe("buyer");

    fireEvent.click(screen.getByRole("link", { name: "Catalog" }));
    expect(screen.getByTestId("view").textContent).toBe("catalog");

    fireEvent.click(screen.getByRole("button", { name: "Cart" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
