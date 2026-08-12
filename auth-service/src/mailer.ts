import nodemailer, { type Transporter } from "nodemailer";
import { config } from "./config.js";
import { renderTemplate, type MailTemplate } from "./templates.js";

let transporter: Transporter | undefined;

interface ResendSendResponse {
  id?: string;
  message?: string;
  name?: string;
}

export function resendMessagePayload(to: string, subject: string, text: string, html: string) {
  return {
    from: `${config.smtp.displayName} <${config.smtp.from}>`,
    to: [to],
    subject,
    text,
    html,
    headers: {
      "X-Priority": "1",
      Importance: "high",
    },
  };
}

export function mailTransportOptions() {
  return {
    host: config.smtp.host,
    port: config.smtp.port,
    secure: false,
    requireTLS: config.smtp.requireTls,
    auth: { user: config.smtp.user, pass: config.smtp.password },
    tls: { rejectUnauthorized: config.smtp.rejectUnauthorized },
  };
}

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport(mailTransportOptions());
  }
  return transporter;
}

async function sendWithResend(
  to: string,
  subject: string,
  text: string,
  html: string,
): Promise<void> {
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), config.mail.requestTimeoutMs);

  try {
    const response = await fetch(`${config.mail.resendApiBaseUrl}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.mail.resendApiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "alpha-trade-auth-service/1.0",
      },
      body: JSON.stringify(resendMessagePayload(to, subject, text, html)),
      signal: abortController.signal,
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as ResendSendResponse;
      const safeMessage = body.message || body.name || `HTTP ${response.status}`;
      throw new Error(`Resend delivery request failed: ${safeMessage}`);
    }
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendTemplateMail(template: MailTemplate, to: string, data: Record<string, string | number | undefined>): Promise<void> {
  const rendered = renderTemplate(template, to, data);
  if (config.mail.provider === "resend") {
    await sendWithResend(to, rendered.subject, rendered.text, rendered.html);
    return;
  }

  await getTransporter().sendMail({
    from: `${config.smtp.displayName} <${config.smtp.from}>`,
    to,
    subject: rendered.subject,
    priority: "high",
    headers: {
      "X-Priority": "1",
      Importance: "high",
    },
    text: rendered.text,
    html: rendered.html,
  });
}

export async function verifyMailer(): Promise<void> {
  if (config.mail.provider === "resend") {
    if (!config.mail.resendApiKey) throw new Error("RESEND_API_KEY is required when MAIL_PROVIDER=resend");
    return;
  }
  if (config.environment.toLowerCase() !== "production" && !config.smtp.password) return;
  await getTransporter().verify();
}
