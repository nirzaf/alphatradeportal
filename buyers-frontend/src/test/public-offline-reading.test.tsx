import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import PublicOfflineGuide from "@/pwa/PublicOfflineGuideView";
import { savePublicGuide } from "@/pwa/publicOfflineGuide";

const content = {
  delivery_enabled: true,
  pickup_enabled: false,
  delivery_headline: "Public delivery",
  delivery_coverage: "Islandwide",
  delivery_metro_dispatch: "Metro dispatch",
  delivery_outstation_dispatch: "Other districts",
  delivery_self_pickup: "Weekdays",
  localized: {
    delivery_headline: { en: "Public delivery", ta: "பொது விநியோகம்", si: "පොදු බෙදාහැරීම" },
  },
};
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("opens only the public guide and restores focus when closed", async () => {
  expect(savePublicGuide(content, Date.now())).toBe(true);
  render(
    <LanguageProvider fixedLanguage="en">
      <PublicOfflineGuide />
    </LanguageProvider>,
  );
  const trigger = screen.getByRole("button", { name: "Read saved delivery guide" });
  fireEvent.click(trigger);
  expect(screen.getByText(/may be out of date/i)).toBeTruthy();
  expect(screen.getByText(/Saved .* UTC/)).toBeTruthy();
  expect(screen.getByText("Islandwide")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /order|checkout|login/i })).toBeNull();
  expect(document.activeElement?.textContent).toBe("Public delivery");
  fireEvent.click(screen.getByRole("button", { name: "Close delivery guide" }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Read saved delivery guide" }),
    ),
  );
});

it("does not offer an expired guide", () => {
  expect(savePublicGuide(content, Date.now() - 24 * 60 * 60 * 1000 - 1)).toBe(false);
  render(
    <LanguageProvider fixedLanguage="en">
      <PublicOfflineGuide />
    </LanguageProvider>,
  );
  expect(screen.queryByRole("button", { name: "Read saved delivery guide" })).toBeNull();
});

it.each([
  ["ta", "பொது விநியோகம்"],
  ["si", "පොදු බෙදාහැරීම"],
] as const)("renders approved %s content", (language, title) => {
  expect(savePublicGuide(content, Date.now())).toBe(true);
  render(
    <LanguageProvider fixedLanguage={language}>
      <PublicOfflineGuide />
    </LanguageProvider>,
  );
  fireEvent.click(screen.getByRole("button"));
  expect(screen.getByRole("heading", { name: title })).toBeTruthy();
});
