import { isSupportSession } from "../../auth/support-session";
import { useState } from "react";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { useLanguage } from "../../i18n";
import AsyncButton from "./AsyncButton";
export default function LogoutNotice() {
  const auth = useOptionalAuth();
  const { t } = useLanguage();
  const [pending, setPending] = useState(false);
  if (!auth?.logoutUnconfirmed || isSupportSession()) return null;
  return (
    <aside role="alert" className="border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <p>{t("logoutUnconfirmed")}</p>
      <AsyncButton
        pending={pending}
        pendingLabel={t("submitting")}
        onClick={async () => {
          setPending(true);
          try {
            await auth.logout();
          } finally {
            setPending(false);
          }
        }}
      >
        {t("logoutRetry")}
      </AsyncButton>
    </aside>
  );
}
