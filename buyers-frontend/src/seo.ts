const PUBLIC_TITLE = "Alpha Trade Centre | Sri Lankan Wholesale Marketplace";
const PUBLIC_DESCRIPTION =
  "Order wholesale products from Alpha Trade Centre through a secure Sri Lankan buyers portal. Browse the trade catalog and manage orders online.";

function getBaseOrigin(): string {
  const configuredDomain = String(import.meta.env.VITE_BASE_DOMAIN || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./i, "")
    .replace(/\.$/, "");

  if (configuredDomain && configuredDomain !== "localhost") {
    return `https://${configuredDomain}`;
  }

  return window.location.origin;
}

function upsertMeta(attribute: "name" | "property", key: string, content: string): void {
  let element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (!element) {
    element = document.createElement("meta");
    element.setAttribute(attribute, key);
    document.head.appendChild(element);
  }
  element.content = content;
}

function upsertLink(rel: string, href: string): void {
  let element = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!element) {
    element = document.createElement("link");
    element.rel = rel;
    document.head.appendChild(element);
  }
  element.href = href;
}

function upsertStructuredData(origin: string): void {
  const id = "alpha-trade-seo-structured-data";
  let element = document.getElementById(id) as HTMLScriptElement | null;
  if (!element) {
    element = document.createElement("script");
    element.id = id;
    element.type = "application/ld+json";
    document.head.appendChild(element);
  }
  element.textContent = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: "Alpha Trade Centre",
        url: `${origin}/`,
        logo: `${origin}/atc-logo-transparent.png`,
      },
      {
        "@type": "WebSite",
        "@id": `${origin}/#website`,
        name: "Alpha Trade Centre",
        url: `${origin}/`,
        publisher: { "@id": `${origin}/#organization` },
      },
    ],
  });
}

export function applyBuyerSeo({ privatePage }: { privatePage: boolean }): void {
  const origin = getBaseOrigin();
  const canonicalUrl = `${origin}/`;
  const robots = privatePage ? "noindex, nofollow" : "index, follow";

  document.title = PUBLIC_TITLE;
  upsertMeta("name", "description", PUBLIC_DESCRIPTION);
  upsertMeta("name", "robots", robots);
  upsertMeta("property", "og:title", PUBLIC_TITLE);
  upsertMeta("property", "og:description", PUBLIC_DESCRIPTION);
  upsertMeta("property", "og:url", canonicalUrl);
  upsertMeta("property", "og:image", `${origin}/atc-logo-transparent.png`);
  upsertMeta("name", "twitter:title", PUBLIC_TITLE);
  upsertMeta("name", "twitter:description", PUBLIC_DESCRIPTION);
  upsertMeta("name", "twitter:image", `${origin}/atc-logo-transparent.png`);
  upsertLink("canonical", canonicalUrl);
  upsertStructuredData(origin);
}
