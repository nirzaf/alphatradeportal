import { useState } from "react";
import { Button } from "../ui/Button";
import { useLanguage } from "../../i18n";

type AuthReadBoundaryScreenProps = {
  state: "unavailable" | "denied";
  onRetry: () => Promise<void>;
  onLogout: () => Promise<void>;
};

export default function AuthReadBoundaryScreen({
  state,
  onRetry,
  onLogout,
}: AuthReadBoundaryScreenProps) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState<"retry" | "logout" | null>(null);

  async function retry() {
    setBusy("retry");
    try {
      await onRetry();
    } catch {
      // AuthContext retains the unavailable/denied state for the next render.
    } finally {
      setBusy(null);
    }
  }

  async function logout() {
    setBusy("logout");
    try {
      await onLogout();
    } finally {
      setBusy(null);
    }
  }

  const title = state === "unavailable" ? t("authReadUnavailableTitle") : t("authReadDeniedTitle");
  const message = state === "unavailable" ? t("authReadUnavailableBody") : t("authReadDeniedBody");

  return (
    <main className="grid min-h-dvh place-items-center bg-surface-subtle px-4 py-8 text-ink">
      <section
        className="w-full max-w-lg rounded-2xl border border-border bg-surface p-6 shadow-sm sm:p-8"
        aria-labelledby="auth-read-boundary-title"
      >
        <h1 id="auth-read-boundary-title" className="m-0 text-xl font-bold tracking-tight">
          {title}
        </h1>
        <p className="mb-6 mt-3 text-sm leading-6 text-ink-muted" role="status" aria-live="polite">
          {message}
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            className="w-full sm:flex-1"
            type="button"
            loading={busy === "retry"}
            disabled={busy !== null}
            onClick={() => void retry()}
          >
            {t("retryAuthCheck")}
          </Button>
          <Button
            className="w-full sm:flex-1"
            variant="secondary"
            type="button"
            loading={busy === "logout"}
            disabled={busy !== null}
            onClick={() => void logout()}
          >
            {t("authReadLogout")}
          </Button>
        </div>
      </section>
    </main>
  );
}
