import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "../../contexts/AuthContext";
import { LanguageProvider, useLanguage } from "../../i18n";
import {
  endSupportSession,
  getSupportToken,
  isSupportSession,
  SUPPORT_SESSION_CHANGED,
  supportRevocationFailed,
  supportClaims,
} from "../../auth/support-session";
import AsyncButton from "./AsyncButton";

/** Always visible, including on inactive-account screens; never mounts a normal login after expiry. */
export default function SupportSessionBoundary({ children }: { children: ReactNode }) {
  if (!isSupportSession()) return children;
  return (
    <LanguageProvider>
      <SupportSessionContent>{children}</SupportSessionContent>
    </LanguageProvider>
  );
}

function SupportSessionContent({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [token, setToken] = useState(getSupportToken);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const support = isSupportSession();
  useEffect(() => {
    if (!support) return;
    const update = () => setToken(getSupportToken());
    window.addEventListener(SUPPORT_SESSION_CHANGED, update);
    const expiry = Number(supportClaims(token || "").exp || 0) * 1000;
    const timer = window.setTimeout(update, Math.max(0, expiry - Date.now()));
    return () => {
      window.removeEventListener(SUPPORT_SESSION_CHANGED, update);
      window.clearTimeout(timer);
    };
  }, [support, token]);

  if (!support) return children;
  if (!token)
    return (
      <main className="min-h-dvh grid place-content-center gap-4 p-6 text-center bg-surface-muted">
        <h1 className="text-xl font-bold text-ink">{t("supportSessionEnded")}</h1>
        <p className="text-sm text-ink-muted">{t("supportSessionEndedHint")}</p>
        {supportRevocationFailed() && (
          <p role="alert" className="mx-auto max-w-xl text-sm text-error-text">
            {t("supportEndFailed")}
          </p>
        )}
      </main>
    );
  return (
    <>
      <aside
        aria-label={t("supportSession")}
        className="sticky top-0 z-[100] flex flex-wrap items-center justify-between gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2 text-amber-950"
      >
        <div>
          <strong className="text-sm">
            {t("supportOpenAs", {
              name: user
                ? `${user.contact_name || user.business_name} (${user.role === "catalog_staff" ? t("catalogStaff") : user.role} #${user.id})`
                : t("loadingPortal"),
            })}
          </strong>
          <p className="text-xs">{t("supportSessionNotice")}</p>
          {error && (
            <p role="alert" className="text-sm">
              {t("supportEndFailed")}
            </p>
          )}
        </div>
        <AsyncButton
          type="button"
          pending={pending}
          onClick={() => {
            setPending(true);
            setError(false);
            void endSupportSession()
              .catch(() => setError(true))
              .finally(() => setPending(false));
          }}
        >
          {t("endSupportSession")}
        </AsyncButton>
      </aside>
      {children}
    </>
  );
}
