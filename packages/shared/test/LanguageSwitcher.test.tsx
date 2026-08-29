import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LanguageProvider, LanguageSwitcher } from "../src/i18n";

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
});
