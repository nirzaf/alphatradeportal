const jwt = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const secret =
  /bearer\s+[A-Za-z0-9._~+/=-]+|(?:password|token|secret|otp|authorization|cookie)\s*[:=]\s*["']?[^,\s}\\"']+|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|(?<!\d)(?:\+?94|0)7\d{8}(?!\d)/gi;
const url = /https?:\/\/[^\s"'<>]+/gi;
const relativeUrl = /([^\s"'<>?#]+)[?#][^\s"'<>]*/g;

export function redactDiagnosticText(value: unknown, limit = 8000): string {
  return String(value ?? "")
    .slice(0, limit)
    .replace(jwt, "[REDACTED]")
    .replace(secret, "[REDACTED]")
    .replace(url, (candidate) => {
      try {
        const parsed = new URL(candidate);
        const currentOrigin = typeof window === "undefined" ? "" : window.location.origin;
        return parsed.origin === currentOrigin ? parsed.pathname : `[external]${parsed.pathname}`;
      } catch {
        return "[REDACTED_URL]";
      }
    })
    .replace(relativeUrl, "$1");
}

export function safeDiagnosticPath(value: string): string {
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin) return "/";
    return `${url.pathname}`.slice(0, 1024);
  } catch {
    return value.split(/[?#]/, 1)[0].slice(0, 1024) || "/";
  }
}
