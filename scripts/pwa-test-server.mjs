// Isolated built-output harness. Never use this fixture API server in production.
import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { join, resolve, extname } from "node:path";
const ports = JSON.parse(process.env.PWA_TEST_PORTS ?? "[4273,4274,4275]");
const root = process.env.PWA_FIXTURES_DIR;
if (!root) throw new Error("PWA fixture directory required");
for (const [index, portal] of [
  "buyers-frontend",
  "admin-frontend",
  "super-admin-frontend",
].entries()) {
  let version = "a";
  let mutations = 0;
  createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    res.setHeader("Cache-Control", "no-store");
    if (url.pathname === "/__pwa-test/version" && req.method === "POST") {
      const next = url.searchParams.get("value");
      if (!["a", "b", "rollback", "remove"].includes(next)) {
        res.writeHead(400).end();
        return;
      }
      version = next;
      mutations = 0;
      res.end("ok");
      return;
    }
    if (url.pathname === "/__pwa-test/mutations") {
      res.end(String(mutations));
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      res.setHeader("Content-Type", "application/json");
      if (url.pathname === "/api/auth/get-session") {
        res.end("null");
        return;
      }
      if (url.pathname === "/api/auth/token" && req.method === "GET") {
        // The fixture has no authenticated session. Match the auth service's
        // unauthenticated token response instead of presenting an outage.
        res.writeHead(401).end(JSON.stringify({ message: "No active session" }));
        return;
      }
      if (
        ["/api/business-content", "/api/v1/business-content"].includes(url.pathname) &&
        req.method === "GET"
      ) {
        res.end(
          JSON.stringify({
            content: {
              delivery_enabled: true,
              pickup_enabled: true,
              // The live editable headline differs, and legacy translations are blank.
              // Offline storage must use only the separately approved static copy.
              delivery_headline: "Islandwide wholesale logistics",
              delivery_coverage:
                "We deliver to all 25 districts in Sri Lanka with reliable wholesale logistics.",
              delivery_metro_dispatch:
                "Metro dispatch: 24 to 48 hours for Western & Central provinces.",
              delivery_outstation_dispatch:
                "Outstation dispatch: 48 to 72 hours for Northern, Eastern & Southern provinces.",
              delivery_self_pickup: "Self-pickup: Central Warehouse pickup available on weekdays.",
              localized: {
                delivery_headline: { en: "Islandwide wholesale logistics", ta: "", si: "" },
                delivery_coverage: { en: "Coverage as currently configured", ta: "", si: "" },
                delivery_metro_dispatch: {
                  en: "Metro dispatch as currently configured",
                  ta: "",
                  si: "",
                },
                delivery_outstation_dispatch: {
                  en: "Outstation dispatch as currently configured",
                  ta: "",
                  si: "",
                },
                delivery_self_pickup: { en: "Pickup as currently configured", ta: "", si: "" },
              },
              support_mobile_number: "+94 77 123 4567",
              finance_contact_message: "private@example.test",
              delivery_free_threshold: 99999,
              promo_banner_url: "https://example.test/banner",
            },
          }),
        );
        return;
      }
      if (url.pathname === "/api/v1/pwa-probe" && req.method === "GET") {
        res.end(JSON.stringify({ synthetic: "private-not-cacheable" }));
        return;
      }
      if (url.pathname === "/api/v1/pwa-probe" && req.method === "POST") mutations++;
      res
        .writeHead(503)
        .end(JSON.stringify({ message: "Isolated PWA fixture: online API required" }));
      return;
    }
    const directory = resolve(root, portal, version);
    let file = resolve(directory, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(directory + "/") && file !== directory) {
      res.writeHead(403).end();
      return;
    }
    try {
      if (statSync(file).isDirectory()) file = join(file, "index.html");
    } catch {
      if (extname(file) || /^\/(invoices|health|\.well-known)(\/|$)/.test(url.pathname)) {
        res.writeHead(404).end();
        return;
      }
      file = join(directory, "index.html");
    }
    try {
      const data = readFileSync(file);
      res.setHeader(
        "Content-Type",
        {
          ".js": "application/javascript",
          ".css": "text/css",
          ".html": "text/html",
          ".json": "application/json",
          ".png": "image/png",
          ".webmanifest": "application/manifest+json",
        }[extname(file)] ?? "application/octet-stream",
      );
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  }).listen(ports[index], "127.0.0.1");
}
