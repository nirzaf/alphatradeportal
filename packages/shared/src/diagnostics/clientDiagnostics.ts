import { redactDiagnosticText, safeDiagnosticPath } from "./redaction";
import type { ClientDiagnosticsOptions, DiagnosticEvent } from "./types";

const MAX_EVENTS = 50;
let events: DiagnosticEvent[] = [];
let options: ClientDiagnosticsOptions = { portal: "buyer" };
let installed = false;

function push(event: DiagnosticEvent): void {
  events = [
    ...events,
    {
      ...event,
      message: redactDiagnosticText(event.message, 1000),
      stack: event.stack ? redactDiagnosticText(event.stack) : null,
      componentStack: event.componentStack ? redactDiagnosticText(event.componentStack) : null,
    },
  ].slice(-MAX_EVENTS);
}

export function installClientDiagnostics(next: ClientDiagnosticsOptions): () => void {
  options = next;
  if (installed || typeof window === "undefined") return () => undefined;
  installed = true;
  const onError = (event: ErrorEvent) => {
    const error = event.error instanceof Error ? event.error : null;
    push({
      timestamp: new Date().toISOString(),
      kind: "window_error",
      level: "error",
      name: error?.name,
      message: error?.message || event.message || "Window error",
      stack: error?.stack ?? null,
    });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const error = event.reason instanceof Error ? event.reason : null;
    push({
      timestamp: new Date().toISOString(),
      kind: "unhandled_rejection",
      level: "error",
      name: error?.name,
      message: error?.message || String(event.reason || "Unhandled rejection"),
      stack: error?.stack ?? null,
    });
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    installed = false;
  };
}

export function recordClientError(event: Omit<DiagnosticEvent, "timestamp">): void {
  push({ ...event, timestamp: new Date().toISOString() });
}

export function recordApiFailure(event: {
  method: string;
  path: string;
  status?: number;
  code?: string | null;
  requestId?: string | null;
  name?: string;
  stack?: string;
}): void {
  push({
    timestamp: new Date().toISOString(),
    kind: "api_failure",
    level: "error",
    name: event.name,
    message: event.code || "API request failed",
    stack: event.stack ?? null,
    request: {
      method: event.method,
      path: safeDiagnosticPath(event.path),
      status: event.status ?? null,
      code: event.code ?? null,
      requestId: event.requestId ?? null,
    },
  });
}

export function recordCaptureFailure(message: string): void {
  recordClientError({ kind: "capture_failure", level: "warn", message });
}

export function getFeedbackDiagnosticsSnapshot(
  pagePath = window.location.pathname,
  screenshotStatus: "captured" | "not_available" = "captured",
) {
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    pagePath: safeDiagnosticPath(pagePath),
    client: {
      releaseSha: options.releaseSha || "unknown",
      appVersion: options.appVersion || "unknown",
      language: options.language || "en",
    },
    capture: { screenshotStatus, diagnosticsStatus: "captured" as const },
    events: events.slice(-MAX_EVENTS),
  };
}

export function resetClientDiagnosticsForTests(): void {
  events = [];
  installed = false;
}
