import { useEffect, useMemo, useState } from "react";
import type { User } from "../../types";
import type {
  NotificationDestination,
  NotificationSurface,
} from "../../api/notification-destinations";
import {
  clearPendingNotificationIntent,
  readPendingNotificationIntent,
} from "../../auth/notification-intent";
import { useLanguage } from "../../i18n";

type Props = {
  user: User;
  surface: NotificationSurface;
  onContinue: (destination: NotificationDestination) => void | boolean;
};

export default function NotificationIntentPrompt({ user, surface, onContinue }: Props) {
  const { t } = useLanguage();
  const principal = useMemo(() => ({ id: user.id, role: user.role }), [user.id, user.role]);
  const [pending, setPending] = useState(() => readPendingNotificationIntent(surface, principal));

  useEffect(() => {
    setPending(readPendingNotificationIntent(surface, principal));
  }, [surface, principal]);

  if (!pending) return null;
  const dismiss = () => {
    clearPendingNotificationIntent();
    setPending(null);
  };

  return (
    <aside
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-slate-800 sm:px-6"
    >
      <span>
        {pending.kind === "continue"
          ? t("notificationResumePrompt")
          : t("notificationDifferentAccountPrompt")}
      </span>
      <div className="flex items-center gap-2">
        {pending.kind === "continue" && (
          <button
            type="button"
            className="min-h-11 rounded-lg bg-slate-900 px-4 font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            onClick={() => {
              const accepted = onContinue(pending.destination);
              if (accepted !== false) dismiss();
            }}
          >
            {t("notificationContinue")}
          </button>
        )}
        <button
          type="button"
          className="min-h-11 rounded-lg px-3 font-semibold underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          onClick={dismiss}
        >
          {pending.kind === "continue" ? t("cancel") : t("notificationDismiss")}
        </button>
      </div>
    </aside>
  );
}
