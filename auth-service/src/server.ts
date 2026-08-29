import { serve } from "@hono/node-server";
import { createAuthApp } from "./app.js";
import { auth, database, trackedMailSender, trackedSmsGateway } from "./auth.js";
import { assertProductionSecrets, config } from "./config.js";
import { createGracefulShutdown } from "./server-lifecycle.js";
import { closeMailer } from "./mailer.js";

assertProductionSecrets();

const app = createAuthApp({
  auth,
  database,
  config,
  sendTemplateMail: trackedMailSender,
  smsGateway: trackedSmsGateway,
});

const server = serve({
  fetch: app.fetch,
  port: config.port,
});
console.info(
  JSON.stringify({
    timestamp: new Date().toISOString(),
    level: "INFO",
    service: "auth-service",
    component: "server",
    environment: config.environment,
    action: "server.started",
    status: 200,
    status_code: 200,
    outcome: "success",
    message: "Auth Service started",
    port: config.port,
    version: config.appVersion,
    release: config.releaseSha,
  }),
);

const shutdown = createGracefulShutdown({
  server,
  database,
  environment: config.environment,
  cleanup: closeMailer,
});

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
