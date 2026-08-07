import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { auth } from "./auth.js";
import { assertProductionSecrets, config } from "./config.js";
import { sendTemplateMail } from "./mailer.js";
import { isMailTemplate } from "./templates.js";

assertProductionSecrets();

const app = new Hono();

app.get("/health", (c) => c.json({ status: "ok" }));

// Better Auth does not answer CORS preflights itself, so the Hono CORS
// middleware serves OPTIONS and stamps headers on trusted-origin responses.
app.use(
  "/api/auth/*",
  cors({
    origin: config.trustedOrigins,
    credentials: true,
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
    maxAge: 86400,
  }),
);

// OPTIONS included so non-preflight requests still reach Better Auth.
app.on(["GET", "POST", "OPTIONS"], "/api/auth/*", (c) => auth.handler(c.req.raw));

app.post("/internal/mail/send", async (c) => {
  if (c.req.header("x-internal-mail-token") !== config.internalMailToken) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  const body = await c.req.json().catch(() => null) as {
    template?: unknown;
    to?: unknown;
    data?: Record<string, string | number | undefined>;
  } | null;
  if (!body || !isMailTemplate(body.template) || typeof body.to !== "string" || !body.to.includes("@")) {
    return c.json({ error: "Invalid mail request" }, 422);
  }
  await sendTemplateMail(body.template, body.to, body.data ?? {});
  return c.json({ ok: true });
});

serve({ fetch: app.fetch, port: config.port });
console.log(`ALPHA TRADE CENTRE Auth listening on ${config.port}`);
