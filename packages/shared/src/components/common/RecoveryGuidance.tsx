import { useId, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, Info, LoaderCircle, ShieldAlert } from "lucide-react";
import { useLanguage } from "../../i18n";
import type { TranslationKey } from "../../i18n";

export type RecoveryGuidanceStep = {
  key: TranslationKey;
  values?: Record<string, string | number>;
};

type RecoveryGuidanceActionBase = {
  id: string;
  labelKey: TranslationKey;
  primary?: boolean;
};

export type RecoveryGuidanceAction =
  | (RecoveryGuidanceActionBase & {
      type: "button";
      onClick: () => void | Promise<void>;
      disabled?: boolean;
      pending?: boolean;
      pendingLabelKey?: TranslationKey;
    })
  | (RecoveryGuidanceActionBase & {
      type: "link";
      href: string;
      target?: "_blank";
    });

export type RecoveryGuidanceProps = {
  titleKey: TranslationKey;
  descriptionKey: TranslationKey;
  steps: readonly [RecoveryGuidanceStep, ...RecoveryGuidanceStep[]];
  severity: "info" | "warning" | "error";
  note?: RecoveryGuidanceStep;
  requestId?: string | null;
  defaultExpanded?: boolean;
  actions?: readonly RecoveryGuidanceAction[];
};

const REQUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;

const severityStyles = {
  info: {
    Icon: Info,
    container: "border-sky-200 bg-sky-50 text-sky-950",
    icon: "text-sky-800",
  },
  warning: {
    Icon: AlertTriangle,
    container: "border-amber-300 bg-amber-50 text-amber-950",
    icon: "text-amber-800",
  },
  error: {
    Icon: ShieldAlert,
    container: "border-red-300 bg-red-50 text-red-950",
    icon: "text-red-800",
  },
} as const;

function actionClass(primary: boolean) {
  return primary
    ? "border border-slate-900 bg-slate-900 text-white hover:bg-slate-800"
    : "border border-slate-300 bg-white text-slate-900 hover:bg-slate-50";
}

/**
 * Presentational recovery guidance. Callers own authorization, URLs, data freshness,
 * and every action's business behavior; callbacks must report their own failures.
 */
export default function RecoveryGuidance({
  titleKey,
  descriptionKey,
  steps,
  severity,
  note,
  requestId,
  defaultExpanded = false,
  actions = [],
}: RecoveryGuidanceProps) {
  const { t } = useLanguage();
  const disclosureId = `recovery-guidance-${useId().replaceAll(":", "")}`;
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const busyActionRef = useRef<string | null>(null);
  const { Icon, container, icon } = severityStyles[severity];
  const safeRequestId = requestId && REQUEST_ID_RE.test(requestId) ? requestId : null;
  const primaryActionId = actions.find((action) => action.primary)?.id ?? actions[0]?.id;

  async function runAction(action: Extract<RecoveryGuidanceAction, { type: "button" }>) {
    if (action.disabled || action.pending || busyActionRef.current !== null) return;
    busyActionRef.current = action.id;
    setBusyAction(action.id);
    try {
      await action.onClick();
      // ui-feedback-ignore: feature owners render expected failures; keep an unexpected callback rejection from escaping this generic button handler.
    } catch {
      // The feature owner handles action failures and renders its own safe feedback.
    } finally {
      busyActionRef.current = null;
      setBusyAction(null);
    }
  }

  return (
    <section
      role={severity === "error" ? "alert" : "status"}
      aria-labelledby={`${disclosureId}-title`}
      className={`min-w-0 rounded-xl border p-4 [overflow-wrap:anywhere] ${container}`}
    >
      <div className="flex min-w-0 items-start gap-3">
        <Icon className={`mt-0.5 shrink-0 ${icon}`} size={20} aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h3 id={`${disclosureId}-title`} className="font-bold">
              {t(titleKey)}
            </h3>
            <p className="mt-1 text-sm leading-6">{t(descriptionKey)}</p>
          </div>

          {actions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {actions.map((action) => {
                const primary = action.primary ?? action.id === primaryActionId;
                const className = `inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${actionClass(primary)}`;
                if (action.type === "link") {
                  return (
                    <a
                      key={action.id}
                      href={action.href}
                      target={action.target}
                      rel={action.target === "_blank" ? "noopener noreferrer" : undefined}
                      className={className}
                    >
                      {t(action.labelKey)}
                    </a>
                  );
                }

                const pending = action.pending || busyAction === action.id;
                return (
                  <button
                    key={action.id}
                    type="button"
                    disabled={action.disabled || pending || busyAction !== null}
                    aria-busy={pending}
                    className={`${className} disabled:cursor-not-allowed disabled:opacity-60`}
                    onClick={() => void runAction(action)}
                  >
                    {pending && (
                      <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
                    )}
                    {t(
                      pending && action.pendingLabelKey ? action.pendingLabelKey : action.labelKey,
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {note && <p className="text-sm leading-6">{t(note.key, note.values)}</p>}

          {safeRequestId && (
            <p className="text-xs">
              <span className="font-semibold">{t("errorReference")}:</span>{" "}
              <code className="select-text font-mono">{safeRequestId}</code>
            </p>
          )}

          {steps.length > 0 && (
            <div>
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={disclosureId}
                className="inline-flex min-h-11 items-center gap-1 rounded-lg font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                onClick={() => setExpanded((current) => !current)}
              >
                {t("recoveryWhatCanIDo")}
                <ChevronDown
                  size={16}
                  aria-hidden="true"
                  className={expanded ? "rotate-180" : ""}
                />
              </button>
              <ol
                id={disclosureId}
                className="list-decimal space-y-1.5 pl-5 pt-1 text-sm leading-6"
                hidden={!expanded}
              >
                {steps.map((step, index) => (
                  <li key={`${step.key}-${index}`}>{t(step.key, step.values)}</li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
