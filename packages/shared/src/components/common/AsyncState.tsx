import type { ReactNode } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";

type AsyncStateProps = {
  loading: boolean;
  error?: string;
  loadingLabel: string;
  retryLabel: string;
  onRetry?: () => void;
  children: ReactNode;
};

export default function AsyncState({
  loading,
  error,
  loadingLabel,
  retryLabel,
  onRetry,
  children,
}: AsyncStateProps) {
  if (loading)
    return (
      <div
        className="flex items-center justify-center gap-2.5 min-h-24 p-6 text-ink-muted text-[13px]"
        role="status"
        aria-live="polite"
      >
        <LoaderCircle className="animate-spin" size={20} aria-hidden="true" />
        <span>{loadingLabel}</span>
      </div>
    );
  if (error)
    return (
      <div
        className="flex items-center justify-between gap-4 my-3.5 px-4 py-3.5 border border-error/20 rounded-lg bg-error-soft text-error-text"
        role="alert"
        aria-live="assertive"
      >
        <span>{error}</span>
        {onRetry && (
          <button type="button" onClick={onRetry}>
            <RefreshCw size={15} aria-hidden="true" />
            {retryLabel}
          </button>
        )}
      </div>
    );
  return <>{children}</>;
}
