import { serve } from "@hono/node-server";
import { createAuthApp } from "./app.js";
import { auth, database } from "./auth.js";
import { assertProductionSecrets, config } from "./config.js";
import { sendTemplateMail } from "./mailer.js";
import { smsGateway } from "./sms.js";

assertProductionSecrets();

const app = createAuthApp({ auth, database, config, sendTemplateMail, smsGateway });

serve({
  fetch: app.fetch,
  port: config.port,
});
console.info(JSON.stringify({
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
}));
