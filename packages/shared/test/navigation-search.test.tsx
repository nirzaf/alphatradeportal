import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { matchesSection, NavigationSearch } from "../src/components/common/NavigationSearch";
import { LanguageProvider } from "../src/i18n";

afterEach(cleanup);

function SearchMenu({ onOpen }: { onOpen: () => void }) {
  const [value, setValue] = useState("");
  const matches = ["Sales reports", "Sales orders"].filter((label) => matchesSection(label, value));
  return (
    <NavigationSearch
      value={value}
      onChange={setValue}
      count={matches.length}
      onSingleMatch={onOpen}
    />
  );
}

describe("Navigation search", () => {
  it("opens only a single match on Enter and leaves composing text alone", () => {
    const open = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <SearchMenu onOpen={open} />
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox", { name: "Find a section" });
    fireEvent.change(search, { target: { value: "sales" } });
    expect(screen.getByRole("status").textContent).toBe("Matching sections: 2");
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.change(search, { target: { value: "  REP   Sales " } });
    expect(screen.getByRole("status").textContent).toBe("Matching sections: 1");
    fireEvent.keyDown(search, { key: "Enter", isComposing: true });
    expect(open).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("announces an empty result, restores focus on clear and lets a second Escape close the drawer", () => {
    const close = vi.fn();
    const open = vi.fn();
    render(
      <LanguageProvider fixedLanguage="ta">
        <div onKeyDown={close}>
          <SearchMenu onOpen={open} />
        </div>
      </LanguageProvider>,
    );
    const search = screen.getByRole("searchbox", { name: "பிரிவைத் தேடவும்" });
    fireEvent.change(search, { target: { value: "unknown" } });
    expect(screen.getByRole("status").textContent).toContain("பொருந்தும் பிரிவுகள் இல்லை");
    fireEvent.click(screen.getByRole("button", { name: "தேடலை அழிக்கவும்" }));
    expect(document.activeElement).toBe(search);
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.change(search, { target: { value: "orders" } });
    fireEvent.keyDown(search, { key: "Escape" });
    expect(close).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
  });
});
