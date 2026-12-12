import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@alphatrade/shared";
import { afterEach, expect, it, vi } from "vitest";
import { CatalogCategories } from "@/components/catalog/CatalogDiscovery";
import { CatalogMenu } from "@/components/catalog/CatalogMenu";
import { CategoryIcon } from "@/components/catalog/CategoryIcon";

afterEach(cleanup);

it.each([
  ["en", "STATIONARY"],
  ["ta", "எழுதுபொருட்கள்"],
  ["si", "ලිපි ද්‍රව්‍ය"],
] as const)("keeps the same artwork and original category selection in %s", (lang, label) => {
  const select = vi.fn();
  render(
    <LanguageProvider fixedLanguage={lang}>
      <CatalogCategories
        categories={["STATIONARY", "TOYS"]}
        counts={{ TOYS: 20, STATIONARY: 1 }}
        hierarchy={[
          { id: 41, name: "TOYS" },
          { id: 99, name: "STATIONARY", localized: { ta: "எழுதுபொருட்கள்", si: "ලිපි ද්‍රව්‍ය" } },
        ]}
        onSelect={select}
        onOpenFilters={vi.fn()}
      />
    </LanguageProvider>,
  );
  const tile = screen.getByRole("button", { name: label });
  expect(tile.querySelector("svg")?.getAttribute("data-category-icon")).toBe("stationery");
  fireEvent.click(tile);
  expect(select).toHaveBeenCalledExactlyOnceWith("STATIONARY");
});
it("uses a decorative fallback and handles both catalogue spellings", () => {
  const { container, rerender } = render(<CategoryIcon name="Stationery" />);
  expect(container.querySelector("svg")?.dataset.categoryIcon).toBe("stationery");
  rerender(<CategoryIcon name="Other goods" />);
  expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(container.querySelector("svg")?.dataset.categoryIcon).toBeUndefined();
});

it("keeps icons on menu roots and selects the exact nested category", () => {
  const select = vi.fn();
  render(
    <LanguageProvider fixedLanguage="en">
      <CatalogMenu
        categories={[]}
        counts={{ TOYS: 10, STATIONARY: 1 }}
        hierarchy={[
          { id: 1, name: "STATIONARY" },
          { id: 2, name: "Pens", parentId: 1 },
          { id: 3, name: "Gel pens", parentId: 2 },
          { id: 4, name: "TOYS" },
        ]}
        onSelect={select}
      />
    </LanguageProvider>,
  );
  const trigger = screen.getByRole("button", { name: "Browse categories" });
  fireEvent.click(trigger);
  const menu = within(screen.getAllByRole("list")[0]);
  expect(menu.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "TOYS",
    "STATIONARY",
    "Pens",
    "Gel pens",
  ]);
  const root = menu.getByRole("button", { name: "STATIONARY" });
  expect(root.querySelector("svg")?.dataset.categoryIcon).toBe("stationery");
  const item = menu.getByRole("button", { name: "Gel pens" });
  expect(item.querySelector("svg")).toBeNull();
  fireEvent.click(item);
  expect(select).toHaveBeenCalledExactlyOnceWith("Gel pens");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByRole("button", { name: "TOYS" }));
  expect(select).toHaveBeenLastCalledWith("TOYS");
});

it("restores keyboard focus on Escape and dismisses the menu without changing filters", () => {
  const select = vi.fn();
  render(
    <LanguageProvider fixedLanguage="en">
      <CatalogMenu
        categories={["All products", "Favourites", "SPORTS EQUIPMENTS"]}
        counts={{}}
        onSelect={select}
      />
      <button type="button">Outside</button>
    </LanguageProvider>,
  );
  const trigger = screen.getByRole("button", { name: "Browse categories" });
  fireEvent.click(trigger);
  const sport = within(screen.getByRole("list")).getByRole("button", { name: "SPORTS EQUIPMENTS" });
  sport.focus();
  fireEvent.keyDown(sport, { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole("list")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
  expect(screen.queryByRole("list")).toBeNull();
  fireEvent.click(trigger);
  fireEvent.blur(trigger, { relatedTarget: screen.getByRole("button", { name: "Outside" }) });
  expect(screen.queryByRole("list")).toBeNull();
  expect(select).not.toHaveBeenCalled();
});
