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

export default function AsyncState({ loading, error, loadingLabel, retryLabel, onRetry, children }: AsyncStateProps) {
  if (loading) return <div className="asyncRegion asyncLoading" role="status" aria-live="polite"><LoaderCircle className="asyncSpinner" size={20} aria-hidden="true" /><span>{loadingLabel}</span></div>;
  if (error) return <div className="asyncRegion asyncError" role="alert" aria-live="assertive"><span>{error}</span>{onRetry && <button type="button" onClick={onRetry}><RefreshCw size={15} aria-hidden="true" />{retryLabel}</button>}</div>;
  return <>{children}</>;
}
