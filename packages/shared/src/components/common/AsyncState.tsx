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
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-error/30 bg-white/80 hover:bg-white text-xs font-bold text-error-text shadow-2xs hover:shadow-xs transition-[background-color,border-color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error focus-visible:ring-offset-2 shrink-0"
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{retryLabel}</span>
          </button>
        )}
      </div>
    );
  return <>{children}</>;
}
