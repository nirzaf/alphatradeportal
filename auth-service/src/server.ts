import { serve } from "@hono/node-server";
import { createAuthApp } from "./app.js";
import { auth, database } from "./auth.js";
import { assertProductionSecrets, config } from "./config.js";
import { sendTemplateMail } from "./mailer.js";
import { smsGateway } from "./sms.js";

assertProductionSecrets();

const app = createAuthApp({ auth, database, config, sendTemplateMail, smsGateway });

serve({ fetch: app.fetch, port: config.port });
console.log(`ALPHA TRADE CENTRE Auth listening on ${config.port}`);
