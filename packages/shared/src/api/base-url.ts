function normalizeBaseDomain(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./i, "")
    .replace(/\.$/, "");
}

export function resolveApiBaseURL(
  configuredApiURL = import.meta.env.VITE_API_URL || "",
  configuredBaseDomain = import.meta.env.VITE_BASE_DOMAIN || "",
): string {
  const apiURL = configuredApiURL.trim().replace(/\/+$/, "");
  if (apiURL) return apiURL;

  const baseDomain = normalizeBaseDomain(configuredBaseDomain);
  const isProductionDomain =
    baseDomain && baseDomain !== "localhost" && !baseDomain.endsWith(".localhost");
  return isProductionDomain ? `https://api.${baseDomain}/api/v1` : "/api/v1";
}

export const API_BASE_URL = resolveApiBaseURL();
