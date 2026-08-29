export type PortalName = "buyer" | "admin" | "superAdmin";

const LOCAL_PORTS: Record<PortalName, string> = {
  buyer: "5173",
  admin: "5174",
  superAdmin: "5175",
};

function normalizeBaseDomain(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./i, "")
    .replace(/\.$/, "");
}

function currentBaseDomain(): string {
  if (typeof window === "undefined") return "";
  return normalizeBaseDomain(window.location.hostname.replace(/^(www|admin|superadmin)\./i, ""));
}

export function resolvePortalUrl(
  portal: PortalName,
  configuredBaseDomain = import.meta.env.VITE_BASE_DOMAIN || "",
): string {
  const hostname = typeof window === "undefined" ? "" : window.location.hostname;
  const isLocalhost = hostname === "localhost" || hostname === "127.0.0.1";
  if (isLocalhost) {
    const protocol = typeof window === "undefined" ? "http:" : window.location.protocol;
    return `${protocol}//${hostname}:${LOCAL_PORTS[portal]}`;
  }

  const baseDomain = normalizeBaseDomain(configuredBaseDomain) || currentBaseDomain();
  if (!baseDomain) return "/";
  const host =
    portal === "buyer"
      ? baseDomain
      : `${portal === "admin" ? "admin" : "superadmin"}.${baseDomain}`;
  return `https://${host}`;
}
