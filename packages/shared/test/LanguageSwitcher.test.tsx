import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ErrorBoundary from "../src/components/common/ErrorBoundary";
import { LanguageProvider, LanguageSwitcher, translate } from "../src/i18n";

function BrokenView(): never {
  throw new Error("private render detail");
}

describe("LanguageSwitcher", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("alpha-language", "en");
  });

  afterEach(cleanup);

  it("supports the compact branded language identifiers with a full accessible name", () => {
    render(
      <LanguageProvider>
        <LanguageSwitcher compact />
      </LanguageProvider>,
    );

    const select = screen.getByRole("combobox", { name: "Language: English" });

    expect(select.className).toContain("w-[3.25rem]");
    expect(Array.from((select as HTMLSelectElement).options).map((option) => option.text)).toEqual([
      "EN",
      "த",
      "සි",
    ]);

    fireEvent.change(select, { target: { value: "ta" } });

    expect(screen.getByRole("combobox", { name: "மொழி: தமிழ்" })).toBeTruthy();
  });

  it("renders safe unexpected-error guidance in the selected locale", () => {
    localStorage.setItem("alpha-language", "ta");
    render(
      <LanguageProvider>
        <ErrorBoundary>
          <BrokenView />
        </ErrorBoundary>
      </LanguageProvider>,
    );

    expect(screen.getByText(translate("ta", "unexpectedErrorBody"))).toBeTruthy();
    expect(screen.queryByText("private render detail")).toBeNull();
  });
});
