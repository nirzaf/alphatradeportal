import { useLanguage } from "../../i18n";
export default function AccessState({
  state,
  onRetry,
}: {
  state: "loading" | "unavailable" | "denied";
  onRetry?: () => void;
}) {
  const { t } = useLanguage();
  return (
    <section
      role={state === "loading" ? "status" : "alert"}
      className="rounded-xl border border-slate-200 bg-white p-6 space-y-3"
    >
      <p>
        {t(
          state === "loading"
            ? "accessLoading"
            : state === "unavailable"
              ? "accessUnavailable"
              : "accessForbidden",
        )}
      </p>
      {state === "unavailable" && onRetry && (
        <button className="min-h-11 rounded-lg border px-4 font-bold" onClick={onRetry}>
          {t("retry")}
        </button>
      )}
    </section>
  );
}
