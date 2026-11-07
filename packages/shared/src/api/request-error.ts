export type RequestFieldError = { field: string; message?: string; code?: string; row?: number };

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
