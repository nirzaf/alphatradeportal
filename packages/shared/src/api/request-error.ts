export type RequestFieldError = { field: string; message?: string; code?: string; row?: number };

const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;
const IMF_FIXDATE_RE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const RFC850_DATE_RE =
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{2}-(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2} \d{2}:\d{2}:\d{2} GMT$/;
const ASCTIME_DATE_RE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?: {2}\d| \d{2}) \d{2}:\d{2}:\d{2} \d{4}$/;
const LONG_WEEKDAYS: Record<string, string> = {
  Sun: "Sunday",
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
};

function parseHttpDate(value: string): number | null {
  const format = IMF_FIXDATE_RE.test(value)
    ? "imf"
    : RFC850_DATE_RE.test(value)
      ? "rfc850"
      : ASCTIME_DATE_RE.test(value)
        ? "asctime"
        : null;
  if (!format) return null;
  const timestamp = Date.parse(format === "asctime" ? `${value} GMT` : value);
  if (!Number.isFinite(timestamp)) return null;
  const parsed = new Date(timestamp).toUTCString();
  if (format === "imf") return parsed === value ? timestamp : null;
  const match = parsed.match(/^\w{3}, (\d{2}) (\w{3}) (\d{4}) (\d{2}:\d{2}:\d{2}) GMT$/);
  if (!match) return null;
  const [, day, month, year, time] = match;
  const shortWeekday = parsed.slice(0, 3);
  if (!day || !month || !year || !time) return null;
  if (format === "rfc850") {
    const longWeekday = LONG_WEEKDAYS[shortWeekday];
    return longWeekday && `${longWeekday}, ${day}-${month}-${year.slice(-2)} ${time} GMT` === value
      ? timestamp
      : null;
  }
  return `${shortWeekday} ${month} ${day.padStart(2, " ")} ${time} ${year}` === value
    ? timestamp
    : null;
}

export function parseRetryAfterSeconds(value: string | null, now = Date.now()): number | null {
  const header = value?.trim() ?? "";
  let seconds: number;
  if (/^\d+$/.test(header)) {
    seconds = Number(header);
  } else {
    const retryAt = parseHttpDate(header);
    if (retryAt === null || retryAt < now) return null;
    seconds = Math.ceil((retryAt - now) / 1000);
  }
  return Number.isSafeInteger(seconds) && seconds <= MAX_RETRY_AFTER_SECONDS ? seconds : null;
}

export class RequestError extends Error {
  get fieldErrors(): RequestFieldError[] {
    const values = this.details?.errors;
    if (!Array.isArray(values)) return [];
    return values.filter(
      (value): value is RequestFieldError =>
        typeof value === "object" && value !== null && typeof value.field === "string",
    );
  }

  readonly status: number;
  readonly code: string | null;
  readonly details: Record<string, unknown> | null;
  readonly kind: "network" | "unauthorized" | "validation" | "server";
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    status = 0,
    code: string | null = null,
    details: Record<string, unknown> | null = null,
    requestId: string | null = null,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "RequestError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
    this.retryAfterSeconds = retryAfterSeconds;
    this.kind =
      status === 401
        ? "unauthorized"
        : status >= 500
          ? "server"
          : status >= 400
            ? "validation"
            : "network";
  }
}
