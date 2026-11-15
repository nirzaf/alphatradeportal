import { cleanup, render, screen } from "@testing-library/react";
import { lazy, Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ErrorBoundary from "../src/components/common/ErrorBoundary";
import {
  getFeedbackDiagnosticsSnapshot,
  resetClientDiagnosticsForTests,
} from "../src/diagnostics/clientDiagnostics";
import { LanguageProvider, type Language } from "../src/i18n";
import { translations } from "../src/i18n/translations";

afterEach(() => {
  cleanup();
  resetClientDiagnosticsForTests();
  vi.restoreAllMocks();
});

function CrashingPage({ message }: { message: string }) {
  throw new Error(message);
}

function renderFailure(language: Language, message: string) {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  return render(
    <LanguageProvider fixedLanguage={language}>
      <ErrorBoundary>
        <CrashingPage message={message} />
      </ErrorBoundary>
    </LanguageProvider>,
  );
}

describe("ErrorBoundary", () => {
  it("shows safe recovery guidance and a reference without rendering diagnostics", () => {
    const internalMessage = "DATABASE_PASSWORD=boundary-test-secret";
    renderFailure("en", internalMessage);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain(translations.en.unexpectedErrorBody);
    expect(alert.textContent).toContain(translations.en.reloadPage);
    expect(alert.textContent).not.toContain("boundary-test-secret");
    expect(alert.textContent).not.toContain("CrashingPage");
    expect(
      screen.getByRole("heading", { name: translations.en.unexpectedErrorTitle }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: translations.en.reloadPage })).toBeTruthy();
    expect(
      screen.getByText(new RegExp(`^${translations.en.errorReference}: client-[\\w-]+$`)),
    ).toBeTruthy();

    const diagnostics = JSON.stringify(getFeedbackDiagnosticsSnapshot().events);
    expect(diagnostics).not.toContain("boundary-test-secret");
  });

  it.each(["ta", "si"] as const)("uses the %s locale for the recovery screen", (language) => {
    renderFailure(language, "INTERNAL_RENDER_FAILURE");

    expect(
      screen.getByRole("heading", { name: translations[language].unexpectedErrorTitle }),
    ).toBeTruthy();
    expect(screen.getByText(translations[language].unexpectedErrorBody)).toBeTruthy();
    expect(screen.getByRole("button", { name: translations[language].reloadPage })).toBeTruthy();
  });

  it("catches a rejected lazy route and tells the user to check uncertain work before retrying", async () => {
    const chunkFailure = "PRIVATE_CHUNK_LOAD_DETAIL";
    const FailedChunk = lazy(() => Promise.reject(new Error(chunkFailure)));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    render(
      <LanguageProvider fixedLanguage="en">
        <ErrorBoundary>
          <Suspense fallback={<p>Loading page</p>}>
            <FailedChunk />
          </Suspense>
        </ErrorBoundary>
      </LanguageProvider>,
    );

    expect(
      await screen.findByRole("heading", { name: translations.en.unexpectedErrorTitle }),
    ).toBeTruthy();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Unsaved edits may be lost");
    expect(alert.textContent).toContain("check its status before repeating it");
    expect(alert.textContent).not.toContain(chunkFailure);
  });
});
