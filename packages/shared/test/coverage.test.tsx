import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/auth/auth-client", () => ({
  authClient: { signOut: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../src/auth/token-manager", () => ({
  clearAccessToken: vi.fn(),
  getAccessToken: vi.fn().mockResolvedValue("test-token"),
}));

import { RequestError, request } from "../src/api/client";
import { LanguageProvider, useLanguage } from "../src/i18n";

function TranslationProbe() {
  const { t } = useLanguage();
  return <span>{t("typeConfirmation", { phrase: "APPLY SETTINGS" })}</span>;
}

describe("shared control-plane support", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("preserves structured API error codes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ detail: "SUPER_ADMIN_STEP_UP_REQUIRED" }),
      { status: 403, headers: { "content-type": "application/json" } },
    )));
    await expect(request("/super-admin/settings")).rejects.toMatchObject({
      status: 403,
      code: "SUPER_ADMIN_STEP_UP_REQUIRED",
      kind: "validation",
    });
    expect(new RequestError("offline")).toMatchObject({ code: null, kind: "network" });
  });

  it("prefers an actionable API message while retaining the machine code", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ detail: "VALIDATION_ERROR", message: "Price must be greater than zero." }),
      { status: 422, headers: { "content-type": "application/json" } },
    )));
    await expect(request("/admin/products")).rejects.toMatchObject({
      message: "Price must be greater than zero.",
      code: "VALIDATION_ERROR",
    });
  });

  it("reads nested validation messages and codes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ detail: { message: "Category is inactive.", code: "CATEGORY_INACTIVE" } }),
      { status: 422, headers: { "content-type": "application/json" } },
    )));
    await expect(request("/admin/products")).rejects.toMatchObject({
      message: "Category is inactive.",
      code: "CATEGORY_INACTIVE",
    });
  });

  it("loads localized privileged confirmation text", () => {
    render(<LanguageProvider><TranslationProbe /></LanguageProvider>);
    expect(screen.getByText("Type APPLY SETTINGS to confirm")).toBeTruthy();
  });
});
