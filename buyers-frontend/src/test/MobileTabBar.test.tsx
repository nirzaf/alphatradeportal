import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import MobileTabBar from "@/components/layout/MobileTabBar";
import { CartProvider } from "@/contexts/CartContext";
import { useState } from "react";

afterEach(cleanup);

function MobileNavigationHarness() {
  const [view, setView] = useState<"catalog" | "buyer">("catalog");
  const [cartOpen, setCartOpen] = useState(false);

  return (
    <>
      <MobileTabBar
        view={view}
        setView={setView}
        onOpenBuyerSection={() => setView("buyer")}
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
        <CartProvider products={[]}>
          <MobileNavigationHarness />
        </CartProvider>
      </LanguageProvider>,
    );

    expect(screen.getByRole("navigation", { name: "Portal navigation" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
    expect(screen.getByTestId("view").textContent).toBe("catalog");

    fireEvent.click(screen.getByRole("button", { name: "My orders" }));
    expect(screen.getByTestId("view").textContent).toBe("buyer");

    fireEvent.click(screen.getByRole("button", { name: "Catalog" }));
    expect(screen.getByTestId("view").textContent).toBe("catalog");

    fireEvent.click(screen.getByRole("button", { name: "Cart" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
