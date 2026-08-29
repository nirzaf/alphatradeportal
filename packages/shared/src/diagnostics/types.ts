export type DiagnosticEventKind =
  "react_error" | "window_error" | "unhandled_rejection" | "api_failure" | "capture_failure";
export type DiagnosticEvent = {
  timestamp: string;
  kind: DiagnosticEventKind;
  level: "error" | "warn" | "info";
  name?: string;
  message: string;
  stack?: string | null;
  componentStack?: string | null;
  referenceId?: string | null;
  request?: {
    method: string;
    path: string;
    status?: number | null;
    code?: string | null;
    requestId?: string | null;
  };
};

export type ClientDiagnosticsOptions = {
  portal: "buyer" | "admin";
  releaseSha?: string;
  appVersion?: string;
  language?: string;
};
