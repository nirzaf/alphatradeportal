import nodemailer, { type Transporter } from "nodemailer";
import { config } from "./config.js";
import { renderTemplate, type MailTemplate } from "./templates.js";

let transporter: Transporter | undefined;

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

export async function sendTemplateMail(template: MailTemplate, to: string, data: Record<string, string | number | undefined>): Promise<void> {
  const rendered = renderTemplate(template, to, data);
  await getTransporter().sendMail({
    from: `${config.smtp.displayName} <${config.smtp.from}>`,
    to,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
  });
}

export async function verifyMailer(): Promise<void> {
  if (config.environment.toLowerCase() !== "production" && !config.smtp.password) return;
  await getTransporter().verify();
}
