export function resolveAuthBaseURL(base: string, origin?: string): string {
  const normalized = base.trim().replace(/\/+$/, "");
  const apiBase = normalized.replace(/\/api\/v1$/i, "/api");
  if (/^https?:\/\//i.test(apiBase)) return `${apiBase}/auth`;

  const browserOrigin =
    origin ?? (typeof window !== "undefined" ? window.location?.origin : undefined);
  if (!browserOrigin) {
    throw new Error(
      "Cannot resolve auth base URL: set an absolute VITE_API_URL or run in a browser context",
    );
  }
  return `${browserOrigin}${apiBase.startsWith("/") ? "" : "/"}${apiBase}/auth`;
}
