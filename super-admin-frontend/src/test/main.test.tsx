/** @vitest-environment jsdom */

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const render = vi.fn();
const createRoot = vi.fn(() => ({ render }));

vi.mock("react-dom/client", () => ({ createRoot }));
vi.mock("@alphatrade/shared/auth", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => (
    <div data-provider="auth">{children}</div>
  ),
}));
vi.mock("@alphatrade/shared", () => ({
  LogoutNotice: () => null,
  QueryProvider: ({ children }: { children: ReactNode }) => (
    <div data-provider="query">{children}</div>
  ),
  ErrorBoundary: ({ children }: { children: ReactNode }) => (
    <div data-provider="error">{children}</div>
  ),
  LanguageProvider: ({
    children,
    fixedLanguage,
  }: {
    children: ReactNode;
    fixedLanguage?: string;
  }) => (
    <div data-language={fixedLanguage} data-provider="language">
      {children}
    </div>
  ),
}));
vi.mock("../App", () => ({ default: () => <main>Super Admin portal</main> }));

document.body.innerHTML = '<div id="root"></div>';
await import("../main");

describe("super admin portal bootstrap", () => {
  it("mounts the English app inside language, error, and auth boundaries", () => {
    expect(createRoot).toHaveBeenCalledWith(document.getElementById("root"));
    const markup = renderToStaticMarkup(render.mock.calls[0][0]);
    expect(markup).toContain(
      '<div data-language="en" data-provider="language"><div data-provider="query"><div data-provider="error"><div data-provider="auth"><main>Super Admin portal</main>',
    );
  });
});
