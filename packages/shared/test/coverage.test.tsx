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

  it("loads localized privileged confirmation text", () => {
    render(<LanguageProvider><TranslationProbe /></LanguageProvider>);
    expect(screen.getByText("Type APPLY SETTINGS to confirm")).toBeTruthy();
  });
});
