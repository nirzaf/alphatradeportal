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
import { ErrorBoundary } from "../src";
import { LanguageProvider, useLanguage } from "../src/i18n";

function TranslationProbe() {
  const { t } = useLanguage();
  return <span>{t("typeConfirmation", { phrase: "APPLY SETTINGS" })}</span>;
}

function BrokenView(): never {
  throw new Error("render failed");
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

  it("retains the server request ID for support diagnostics", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({
        detail: "INTERNAL_SERVER_ERROR",
        message: "Please try again.",
        request_id: "corr-a1b2c3d4",
      }),
      { status: 500, headers: { "content-type": "application/json" } },
    )));
    await expect(request("/catalog")).rejects.toMatchObject({
      status: 500,
      code: "INTERNAL_SERVER_ERROR",
      requestId: "corr-a1b2c3d4",
    });
  });

  it("isolates unexpected render failures behind an actionable reference", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <LanguageProvider>
        <ErrorBoundary><BrokenView /></ErrorBoundary>
      </LanguageProvider>,
    );
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Something went wrong")).toBeTruthy();
    expect(screen.getByText(/Reference: client-/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload page" })).toBeTruthy();
  });

  it("loads localized privileged confirmation text", () => {
    render(<LanguageProvider><TranslationProbe /></LanguageProvider>);
    expect(screen.getByText("Type APPLY SETTINGS to confirm")).toBeTruthy();
  });
});
