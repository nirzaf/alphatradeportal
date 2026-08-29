import { readFile } from "node:fs/promises";
import nodemailer, { type Transporter } from "nodemailer";
import { config } from "./config.js";
import type { DeliveryContext, MailAttachment } from "./communication-metrics.js";
import { MAIL_LOGO_CID, renderTemplate, type MailTemplate } from "./templates.js";

let transporter: Transporter | undefined;
let logoContentPromise: Promise<Buffer> | undefined;

const MAIL_LOGO_FILENAME = "alpha-trade-centre-logo.png";
const MAIL_LOGO_URL = new URL("../assets/atc-logo-email.png", import.meta.url);

export function resetMailerForTests(): void {
  if (config.environment === "test" || config.environment === "development")
    transporter = undefined;
}

function loadLogoContent(): Promise<Buffer> {
  logoContentPromise ??= readFile(MAIL_LOGO_URL);
  return logoContentPromise;
}

function providerAttachments(logoContent: Buffer, attachments: MailAttachment[]) {
  return [
    {
      content: logoContent.toString("base64"),
      filename: MAIL_LOGO_FILENAME,
      content_id: MAIL_LOGO_CID,
    },
    ...attachments.map((attachment) => ({
      content: attachment.content.toString("base64"),
      filename: attachment.filename,
      content_type: attachment.contentType,
    })),
  ];
}

function messagePayload(
  from: string,
  to: string,
  subject: string,
  text: string,
  html: string,
  logoContent: Buffer,
  attachments: MailAttachment[] = [],
) {
  return {
    from,
    to: [to],
    subject,
    text,
    html,
    attachments: providerAttachments(logoContent, attachments),
  };
}

export function resendMessagePayload(
  to: string,
  subject: string,
  text: string,
  html: string,
  logoContent: Buffer,
  attachments: MailAttachment[] = [],
) {
  return {
    ...messagePayload(
      `${config.smtp.displayName} <${config.smtp.from}>`,
      to,
      subject,
      text,
      html,
      logoContent,
      attachments,
    ),
    headers: {
      "X-Priority": "1",
      Importance: "high",
    },
  };
}

export function usesendMessagePayload(
  to: string,
  subject: string,
  text: string,
  html: string,
  logoContent: Buffer,
  metadata: { deliveryKey?: string; template?: MailTemplate; correlationId?: string | null } = {},
  attachments: MailAttachment[] = [],
) {
  return {
    ...messagePayload(config.mail.usesendFrom, to, subject, text, html, logoContent, attachments),
    metadata: {
      ...(metadata.deliveryKey ? { alphatradeDeliveryKey: metadata.deliveryKey } : {}),
      ...(metadata.template ? { alphatradeTemplate: metadata.template } : {}),
      ...(metadata.correlationId ? { alphatradeCorrelationId: metadata.correlationId } : {}),
    },
  };
}

export function mailTransportOptions() {
  const transportOptions = {
    pool: true,
    maxConnections: 4,
    maxMessages: 100,
    host: config.smtp.host,
    port: config.smtp.port,
    secure: false,
    requireTLS: config.smtp.requireTls,
    ignoreTLS: !config.smtp.requireTls,
    tls: { rejectUnauthorized: config.smtp.rejectUnauthorized },
    connectionTimeout: config.mail.requestTimeoutMs,
    greetingTimeout: config.mail.requestTimeoutMs,
    socketTimeout: config.mail.requestTimeoutMs,
  };
  if (config.smtp.user && config.smtp.password) {
    return { ...transportOptions, auth: { user: config.smtp.user, pass: config.smtp.password } };
  }
  return transportOptions;
}

export async function closeMailer(): Promise<void> {
  const activeTransporter = transporter;
  transporter = undefined;
  if (activeTransporter) activeTransporter.close();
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
  deliveryKey?: string,
  attachments: MailAttachment[] = [],
): Promise<void> {
  const logoContent = await loadLogoContent();
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), config.mail.requestTimeoutMs);

  try {
    const response = await fetch(`${config.mail.resendApiBaseUrl}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.mail.resendApiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "alpha-trade-auth-service/1.0",
        ...(deliveryKey ? { "Idempotency-Key": deliveryKey } : {}),
      },
      body: JSON.stringify(resendMessagePayload(to, subject, text, html, logoContent, attachments)),
      signal: abortController.signal,
    });

    if (!response.ok) {
      const errorCode =
        response.status === 429
          ? "MAIL_PROVIDER_RATE_LIMITED"
          : response.status >= 500
            ? "MAIL_PROVIDER_UNAVAILABLE"
            : "MAIL_DELIVERY_REJECTED";
      throw new Error(errorCode);
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function sendWithUseSend(
  to: string,
  subject: string,
  text: string,
  html: string,
  deliveryKey?: string,
  template?: MailTemplate,
  correlationId?: string | null,
  attachments: MailAttachment[] = [],
): Promise<void> {
  const logoContent = await loadLogoContent();
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), config.mail.requestTimeoutMs);

  try {
    const response = await fetch(`${config.mail.usesendApiBaseUrl.replace(/\/$/, "")}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.mail.usesendApiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "alpha-trade-auth-service/1.0",
        ...(deliveryKey ? { "Idempotency-Key": deliveryKey } : {}),
      },
      body: JSON.stringify(
        usesendMessagePayload(
          to,
          subject,
          text,
          html,
          logoContent,
          { deliveryKey, template, correlationId },
          attachments,
        ),
      ),
      signal: abortController.signal,
    });

    if (!response.ok) {
      const errorCode =
        response.status === 429
          ? "MAIL_PROVIDER_RATE_LIMITED"
          : response.status >= 500
            ? "MAIL_PROVIDER_UNAVAILABLE"
            : "MAIL_DELIVERY_REJECTED";
      throw new Error(errorCode);
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function sendWithSmtp(
  to: string,
  subject: string,
  text: string,
  html: string,
  attachments: MailAttachment[] = [],
): Promise<void> {
  const logoContent = await loadLogoContent();
  await getTransporter().sendMail({
    from: `${config.smtp.displayName} <${config.smtp.from}>`,
    to,
    subject,
    priority: "high",
    headers: {
      "X-Priority": "1",
      Importance: "high",
    },
    text,
    html,
    attachments: [
      {
        filename: MAIL_LOGO_FILENAME,
        content: logoContent,
        cid: MAIL_LOGO_CID,
        contentType: "image/png",
        contentDisposition: "inline",
      },
      ...attachments.map((attachment) => ({
        filename: attachment.filename,
        content: attachment.content,
        contentType: attachment.contentType,
        contentDisposition: "attachment" as const,
      })),
    ],
  });
}

export async function sendTemplateMail(
  template: MailTemplate,
  to: string,
  data: Record<string, string | number | undefined>,
  context: DeliveryContext = {},
): Promise<void> {
  const rendered = renderTemplate(template, to, data, {
    websiteUrl: config.buyerBaseUrl,
    buyerPortalUrl: config.buyerBaseUrl,
    supportEmail: config.smtp.from,
  });
  if (config.mail.provider === "resend") {
    try {
      await sendWithResend(
        to,
        rendered.subject,
        rendered.text,
        rendered.html,
        context.deliveryKey,
        context.attachments,
      );
    } catch (primaryError) {
      if (config.mail.fallbackProvider !== "smtp") throw primaryError;
      try {
        await sendWithSmtp(to, rendered.subject, rendered.text, rendered.html, context.attachments);
      } catch {
        throw new Error("MAIL_DELIVERY_UNAVAILABLE");
      }
    }
    return;
  }
  if (config.mail.provider === "usesend") {
    try {
      await sendWithUseSend(
        to,
        rendered.subject,
        rendered.text,
        rendered.html,
        context.deliveryKey,
        template,
        context.correlationId,
        context.attachments,
      );
    } catch (primaryError) {
      if (config.mail.fallbackProvider === "resend") {
        try {
          await sendWithResend(
            to,
            rendered.subject,
            rendered.text,
            rendered.html,
            context.deliveryKey,
            context.attachments,
          );
        } catch {
          throw new Error("MAIL_DELIVERY_UNAVAILABLE");
        }
      } else if (config.mail.fallbackProvider === "smtp") {
        try {
          await sendWithSmtp(
            to,
            rendered.subject,
            rendered.text,
            rendered.html,
            context.attachments,
          );
        } catch {
          throw new Error("MAIL_DELIVERY_UNAVAILABLE");
        }
      } else {
        throw primaryError;
      }
    }
    return;
  }
  try {
    await sendWithSmtp(to, rendered.subject, rendered.text, rendered.html, context.attachments);
  } catch {
    throw new Error("MAIL_DELIVERY_UNAVAILABLE");
  }
}

export async function verifyMailer(): Promise<void> {
  await loadLogoContent();
  if (config.mail.provider === "resend") {
    if (!config.mail.resendApiKey)
      throw new Error("RESEND_API_KEY is required when MAIL_PROVIDER=resend");
    return;
  }
  if (config.mail.provider === "usesend") {
    if (!config.mail.usesendApiKey)
      throw new Error("USESEND_API_KEY is required when MAIL_PROVIDER=usesend");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(config.mail.usesendFrom)) {
      throw new Error("USESEND_FROM must be a valid mailbox or alias when MAIL_PROVIDER=usesend");
    }
    return;
  }
  if (config.environment.toLowerCase() !== "production" && !config.smtp.password) return;
  await getTransporter().verify();
}
