import { createServer, request as httpRequest, type Server } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { expect, test } from "@playwright/test";
import { browserSignIn, BUYER_URL } from "./helpers";

test.skip(
  process.env.E2E_REAL_PWA !== "true",
  "Requires the isolated built-output and real-service fixture",
);

test("authenticated buyer PWA excludes API data and never replays offline writes", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const origin = new URL(BUYER_URL);
  const app = new URL(process.env.TEST_APP_URL!);
  const auth = new URL(process.env.TEST_AUTH_URL!);
  for (const target of [origin, app, auth]) {
    if (target.hostname !== "127.0.0.1" || target.protocol !== "http:")
      throw new Error("Real PWA verification requires isolated loopback services");
  }
  const root = resolve(process.cwd(), "buyers-frontend/dist");
  let server: Server | undefined;
  try {
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", origin);
      if (url.pathname.startsWith("/api/")) {
        const target = url.pathname.startsWith("/api/auth/") ? auth : app;
        const upstream = httpRequest(
          new URL(req.url!, target),
          {
            method: req.method,
            headers: { ...req.headers, host: target.host },
          },
          (response) => {
            res.writeHead(response.statusCode ?? 502, response.headers);
            response.pipe(res);
          },
        );
        upstream.on("error", () => {
          if (!res.headersSent) res.writeHead(502);
          res.end();
        });
        res.on("close", () => upstream.destroy());
        req.pipe(upstream);
        return;
      }
      let file = resolve(root, `.${decodeURIComponent(url.pathname)}`);
      if (file !== root && !file.startsWith(root + sep)) return void res.writeHead(403).end();
      try {
        if ((await stat(file)).isDirectory()) file = resolve(root, "index.html");
      } catch {
        if (extname(file)) return void res.writeHead(404).end();
        file = resolve(root, "index.html");
      }
      try {
        const data = await readFile(file);
        const mime: Record<string, string> = {
          ".html": "text/html",
          ".js": "application/javascript",
          ".css": "text/css",
          ".png": "image/png",
          ".webmanifest": "application/manifest+json",
        };
        res
          .writeHead(200, {
            "Content-Type": mime[extname(file)] ?? "application/octet-stream",
            "Cache-Control": "no-cache",
          })
          .end(data);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolveListen, reject) => {
      server!.once("error", reject).listen(Number(origin.port), origin.hostname, resolveListen);
    });
    await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
    await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("atc:public-offline-guide:v1")))
      .not.toBeNull();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const online = await page.evaluate(async () => {
      const token = (await (await fetch("/api/auth/token")).json()).token;
      const me = await fetch("/api/v1/users/me", { headers: { Authorization: `Bearer ${token}` } });
      const orders = await fetch("/api/v1/orders", {
        headers: { Authorization: `Bearer ${token}` },
      });
      return {
        me: me.status,
        cacheControl: me.headers.get("cache-control"),
        orders: await orders.json(),
      };
    });
    expect(online.me).toBe(200);
    expect(online.cacheControl).toContain("no-store");
    const keys = await page.evaluate(async () =>
      (
        await Promise.all(
          (await caches.keys()).map(async (name) =>
            (await (await caches.open(name)).keys()).map((request) => request.url),
          ),
        )
      ).flat(),
    );
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.some((key) => new URL(key).pathname.startsWith("/api/"))).toBe(false);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Connection required" })).toBeVisible();
    await page.getByRole("button", { name: "Read saved delivery guide" }).click();
    await expect(page.getByText(/may be out of date/i)).toBeVisible();
    await page.getByRole("button", { name: "Close delivery guide" }).click();
    expect(
      await page.evaluate(() =>
        fetch("/api/v1/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: [] }),
        }).then(
          () => "unexpected response",
          () => "network failure",
        ),
      ),
    ).toBe("network failure");
    await context.setOffline(false);
    await page.getByRole("button", { name: "Retry connection" }).click();
    await expect(page.getByRole("heading", { name: "Connection required" })).toBeHidden();
    const after = await page.evaluate(async () => {
      const token = (await (await fetch("/api/auth/token")).json()).token;
      return (
        await fetch("/api/v1/orders", { headers: { Authorization: `Bearer ${token}` } })
      ).json();
    });
    expect(after).toEqual(online.orders);
  } finally {
    await context.setOffline(false);
    await page.close();
    server?.closeAllConnections();
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
  }
});
