/** @vitest-environment jsdom */

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const render = vi.fn();
const createRoot = vi.fn(() => ({ render }));

vi.mock("react-dom/client", () => ({ createRoot }));
vi.mock("@alphatrade/shared/auth", () => ({
  initializeSupportSession: vi.fn().mockResolvedValue(undefined),
  isSupportSession: () => false,
  AuthProvider: ({ children }: { children: ReactNode }) => (
    <div data-provider="auth">{children}</div>
  ),
}));
vi.mock("@alphatrade/shared", () => ({
  LogoutNotice: () => null,
  SupportSessionBoundary: ({ children }: { children: ReactNode }) => children,
  QueryProvider: ({ children }: { children: ReactNode }) => (
    <div data-provider="query">{children}</div>
  ),
  installClientDiagnostics: vi.fn(),
  ErrorBoundary: ({ children }: { children: ReactNode }) => (
    <div data-provider="error">{children}</div>
  ),
  LanguageProvider: ({ children }: { children: ReactNode }) => (
    <div data-provider="language">{children}</div>
  ),
}));
vi.mock("../App", () => ({ AppContent: () => <main>Buyer portal</main> }));

document.body.innerHTML = '<div id="root"></div>';
await import("../main");

describe("buyer portal bootstrap", () => {
  it("mounts the app inside language, error, and auth boundaries", () => {
    expect(createRoot).toHaveBeenCalledWith(document.getElementById("root"));
    const markup = renderToStaticMarkup(render.mock.calls[0][0]);
    expect(markup).toContain(
      '<div data-provider="language"><div data-provider="query"><div data-provider="error"><div data-provider="auth"><main>Buyer portal</main>',
    );
  });
});
