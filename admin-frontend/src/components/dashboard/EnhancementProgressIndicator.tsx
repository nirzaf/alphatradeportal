import { LoaderCircle, Sparkles } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";

export type EnhancementProgressStatus = "queued" | "processing";

type Props = {
  status: EnhancementProgressStatus;
  className?: string;
};

export function isEnhancementInProgress(status: string): status is EnhancementProgressStatus {
  return status === "queued" || status === "processing";
}

export function EnhancementProgressBadge({ status, className = "" }: Props) {
  const { t } = useLanguage();
  const isQueued = status === "queued";
  const Icon = isQueued ? Sparkles : LoaderCircle;

  return (
    <span
      className={`inline-flex min-w-0 items-center gap-1 rounded-full border border-purple-200 bg-white/95 px-2 py-1 text-[10px] font-bold text-purple-800 shadow-xs backdrop-blur-sm ${className}`}
      role="status"
      aria-live="polite"
    >
      <Icon
        size={11}
        aria-hidden="true"
        className={isQueued ? "animate-pulse" : "animate-spin-smooth"}
      />
      <span className="truncate">
        {isQueued ? t("enhancementQueued") : t("enhancementProcessing")}
      </span>
    </span>
  );
}

export default function EnhancementProgressIndicator({ status, className = "" }: Props) {
  const { t } = useLanguage();
  const isQueued = status === "queued";

  return (
    <span
      className={`pointer-events-none absolute inset-0 z-10 overflow-hidden ${className}`}
      data-testid="media-enhancement-progress"
      data-status={status}
      aria-hidden="true"
    >
      <span className="absolute inset-0 bg-slate-950/10 backdrop-blur-[1px]" />
      <span className="absolute inset-x-2 top-2 flex justify-center">
        <EnhancementProgressBadge status={status} className="max-w-full" />
      </span>
      <span
        className="absolute inset-x-0 bottom-0 h-1.5 overflow-hidden bg-purple-100/90"
        title={isQueued ? t("enhancementPreparing") : t("enhancementGenerating")}
      >
        <span
          className={`block h-full rounded-r-full bg-[linear-gradient(90deg,#7e22ce,#c026d3,#7e22ce)] bg-[length:240%_100%] animate-enhancement-wave ${isQueued ? "w-1/3" : "w-2/3"}`}
        />
      </span>
    </span>
  );
}
