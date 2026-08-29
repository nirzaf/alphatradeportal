import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import type { sendTemplateMail as SendTemplateMailType } from "./mailer.js";
import type { MailTemplate } from "./templates.js";
import type { SmsGateway, SmsPurpose } from "./sms.js";

export type DatabasePool = {
  query: (text: string, values?: unknown[]) => Promise<unknown>;
};

export type DeliveryContext = {
  deliveryKey?: string;
  source?: "auth" | "backend";
  correlationId?: string | null;
  attachments?: MailAttachment[];
};

export type MailAttachment = {
  filename: string;
  contentType: "application/json";
  content: Buffer;
};

export type TrackedMailSender = (
  template: MailTemplate,
  to: string,
  data: Record<string, string | number | undefined>,
  context?: DeliveryContext,
) => Promise<void>;

function safeValue(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

export async function recordCommunicationEvent(
  db: DatabasePool,
  channel: "email" | "sms",
  metadata: { provider?: unknown; purpose?: unknown; template?: unknown },
  context: DeliveryContext = {},
): Promise<void> {
  const deliveryKey = safeValue(context.deliveryKey, 180) ?? randomUUID();
  const source = context.source === "backend" ? "backend" : "auth";
  const provider = safeValue(metadata.provider, 40) ?? "unknown";
  const purpose = safeValue(metadata.purpose, 80);
  const template = safeValue(metadata.template, 80);
  const correlationId = safeValue(context.correlationId, 64);

  try {
    await db.query(
      `INSERT INTO communication_delivery_events
        (delivery_key, channel, provider, source, purpose, template, accepted_at, correlation_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,NOW(),$7,NOW())
       ON CONFLICT (delivery_key) DO NOTHING`,
      [deliveryKey, channel, provider, source, purpose, template, correlationId],
    );
  } catch (error) {
    // Provider acceptance is the delivery truth. A metrics write failure must
    // never make a successful delivery look failed or trigger an outbox retry.
    console.warn(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "WARN",
        service: "auth-service",
        component: "communication-metrics",
        action: "communication.metric_recording_failed",
        error_type: error instanceof Error ? error.name : "UnknownError",
        channel,
      }),
    );
  }
}

export function createTrackedMailSender(
  underlyingSendMail: typeof SendTemplateMailType,
  db: DatabasePool,
): TrackedMailSender {
  return async (template, to, data, context) => {
    await underlyingSendMail(template, to, data, context);
    await recordCommunicationEvent(
      db,
      "email",
      {
        template,
        provider: config.mail.provider,
      },
      context,
    );
  };
}

type OtpContext = { active: boolean };

export class TrackedSmsGateway implements SmsGateway {
  private readonly otpContext = new AsyncLocalStorage<OtpContext>();

  constructor(
    private readonly underlying: SmsGateway,
    private readonly db: DatabasePool,
  ) {}

  get available(): boolean {
    return this.underlying.available;
  }

  async sendOtp(phoneNumber: string, code: string, purpose: SmsPurpose): Promise<void> {
    await this.otpContext.run({ active: true }, async () => {
      await this.underlying.sendOtp(phoneNumber, code, purpose);
    });
    await recordCommunicationEvent(this.db, "sms", {
      purpose,
      provider: config.sms.provider,
    });
  }

  async sendMessage(
    phoneNumber: string,
    message: string,
    purpose: string = "order-notification",
  ): Promise<void> {
    await this.underlying.sendMessage(phoneNumber, message, purpose);
    if (!this.otpContext.getStore()?.active) {
      await recordCommunicationEvent(this.db, "sms", {
        purpose,
        provider: config.sms.provider,
      });
    }
  }

  async sendMessageWithContext(
    phoneNumber: string,
    message: string,
    purpose: string,
    context: DeliveryContext,
  ): Promise<void> {
    await this.underlying.sendMessage(phoneNumber, message, purpose);
    if (!this.otpContext.getStore()?.active) {
      await recordCommunicationEvent(
        this.db,
        "sms",
        {
          purpose,
          provider: config.sms.provider,
        },
        context,
      );
    }
  }
}

export function createTrackedSmsGateway(
  underlying: SmsGateway,
  db: DatabasePool,
): TrackedSmsGateway {
  return new TrackedSmsGateway(underlying, db);
}
