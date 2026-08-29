import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useLanguage } from "../../i18n";
import { recordClientError } from "../../diagnostics/clientDiagnostics";

type ErrorBoundaryProps = { children: ReactNode };
type ErrorBoundaryState = { failed: boolean; referenceId: string };

function newReferenceId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `client-${crypto.randomUUID()}`;
  }
  return `client-${Date.now().toString(36)}`;
}

function UnexpectedError({ referenceId }: { referenceId: string }) {
  const { t } = useLanguage();
  return (
    <main className="min-h-screen grid place-items-center bg-surface-subtle px-5" role="main">
      <section
        className="w-full max-w-lg rounded-2xl border border-line bg-surface p-8 shadow-sm"
        role="alert"
      >
        <div className="mb-5 flex size-12 items-center justify-center rounded-full bg-error-soft text-error-text">
          <AlertTriangle size={24} aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-semibold text-ink">{t("unexpectedErrorTitle")}</h1>
        <p className="mt-2 text-sm leading-6 text-ink-muted">{t("unexpectedErrorBody")}</p>
        <p className="mt-4 rounded-lg bg-surface-subtle px-3 py-2 font-mono text-xs text-ink-muted">
          {t("errorReference")}: {referenceId}
        </p>
        <button
          type="button"
          className="mt-6 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary hover:bg-brand-dark active:scale-[0.99] px-5 font-semibold text-white cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          onClick={() => window.location.reload()}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {t("reloadPage")}
        </button>
      </section>
    </main>
  );
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false, referenceId: newReferenceId() };

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    recordClientError({
      kind: "react_error",
      level: "error",
      name: error.name,
      message: error.message,
      stack: error.stack ?? null,
      componentStack: info.componentStack ?? null,
      referenceId: this.state.referenceId,
    });
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "ERROR",
        service: "frontend",
        component: "react_error_boundary",
        action: "frontend.render.failed",
        outcome: "failure",
        reference_id: this.state.referenceId,
        error_type: error.name || "Error",
        component_stack_present: Boolean(info.componentStack),
      }),
    );
  }

  render() {
    return this.state.failed ? (
      <UnexpectedError referenceId={this.state.referenceId} />
    ) : (
      this.props.children
    );
  }
}
