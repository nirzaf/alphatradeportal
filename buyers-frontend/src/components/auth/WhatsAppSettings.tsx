import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { useUpdateBlocker } from "@alphatrade/shared/pwa";
import {
  readWhatsAppLink,
  readWhatsAppPreferences,
  saveWhatsAppPreferences,
  unlinkWhatsApp,
  type WhatsAppPreferences,
} from "@/api/whatsapp";

type LinkedSettings = {
  number: string;
  expiry: string | null;
  draft: WhatsAppPreferences;
  saved: WhatsAppPreferences;
};

export default function WhatsAppSettings() {
  const { t, formatDateTime } = useLanguage();
  const [state, setState] = useState<LinkedSettings | null>(null);
  const [feedback, setFeedback] = useState<"saved" | "refresh" | null>(null);
  const [revision, refresh] = useState(0);
  const [pending, setPending] = useState(false);
  const [reviewUnlink, setReviewUnlink] = useState(false);
  const active = useRef(false);
  const busy = useRef(false);
  useUpdateBlocker(pending, "outcome_unknown", "whatsapp_settings");

  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    async function load() {
      try {
        const link = await readWhatsAppLink(controller.signal);
        if (!link.linked || !link.masked_number || controller.signal.aborted) return;
        try {
          const preferences = await readWhatsAppPreferences(controller.signal);
          if (!controller.signal.aborted) {
            setState({
              number: link.masked_number,
              expiry: link.expires_at ?? null,
              draft: preferences,
              saved: preferences,
            });
          }
        } catch {
          if (!controller.signal.aborted) setFeedback("refresh");
        }
      } catch (error) {
        if (controller.signal.aborted || (error instanceof RequestError && error.status === 404)) {
          return;
        }
        setFeedback("refresh");
      }
    }
    void load();
    return () => {
      controller.abort();
      active.current = false;
    };
  }, [revision]);

  async function submit(remove: boolean) {
    if (!state || busy.current) return;
    busy.current = true;
    setPending(true);
    setFeedback(null);
    try {
      if (remove) {
        await unlinkWhatsApp();
        if (active.current) setState(null);
      } else {
        const result = await saveWhatsAppPreferences(state.draft);
        if (active.current) {
          setState({ ...state, draft: result, saved: result });
          setFeedback("saved");
        }
      }
    } catch {
      if (active.current) {
        setState(null);
        setFeedback("refresh");
      }
    } finally {
      if (active.current) {
        setPending(false);
        setReviewUnlink(false);
      }
      busy.current = false;
    }
  }

  if (!state && feedback !== "refresh") return null;
  const changed =
    state &&
    (state.draft.marketing !== state.saved.marketing ||
      state.draft.order_updates !== state.saved.order_updates);
  return (
    <section
      className="grid gap-2 rounded-md border border-border p-3"
      aria-label={t("whatsappSettingsTitle")}
    >
      <h3 className="font-bold">{t("whatsappSettingsTitle")}</h3>
      {state && (
        <>
          <p>{t("whatsappSettingsDescription", { number: state.number })}</p>
          {state.expiry && <p>{t("whatsappLinkExpiry", { time: formatDateTime(state.expiry) })}</p>}
          <fieldset className="grid gap-2" disabled={pending || reviewUnlink}>
            <legend className="sr-only">{t("whatsappSettingsTitle")}</legend>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={state.draft.order_updates}
                onChange={(event) =>
                  setState({
                    ...state,
                    draft: { ...state.draft, order_updates: event.target.checked },
                  })
                }
              />
              {t("whatsappOrderUpdates")}
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={state.draft.marketing}
                onChange={(event) =>
                  setState({ ...state, draft: { ...state.draft, marketing: event.target.checked } })
                }
              />
              {t("whatsappMarketing")}
            </label>
            <button
              type="button"
              className="btn-primary min-h-11"
              disabled={!changed}
              onClick={() => void submit(false)}
            >
              {t("savePreferences")}
            </button>
          </fieldset>
          {reviewUnlink ? (
            <div className="grid gap-2">
              <p>{t("whatsappUnlinkReview")}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-primary min-h-11"
                  disabled={pending}
                  onClick={() => void submit(true)}
                >
                  {t("whatsappUnlink")}
                </button>
                <button
                  type="button"
                  className="btn-secondary min-h-11"
                  disabled={pending}
                  onClick={() => setReviewUnlink(false)}
                >
                  {t("cancel")}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn-secondary min-h-11"
              disabled={pending}
              onClick={() => setReviewUnlink(true)}
            >
              {t("whatsappUnlink")}
            </button>
          )}
        </>
      )}
      {feedback === "saved" && <p role="status">{t("whatsappSettingsSaved")}</p>}
      {feedback === "refresh" && (
        <>
          <p role="alert">{t("whatsappSettingsRefresh")}</p>
          <button
            type="button"
            className="btn-secondary min-h-11"
            onClick={() => {
              setFeedback(null);
              refresh((previous) => previous + 1);
            }}
          >
            {t("refresh")}
          </button>
        </>
      )}
    </section>
  );
}
