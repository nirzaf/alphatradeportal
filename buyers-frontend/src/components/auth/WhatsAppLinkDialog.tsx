import { useEffect, useRef, useState } from "react";
import { Dialog, useLanguage } from "@alphatrade/shared";
import { confirmWhatsAppLink, inspectWhatsAppLink } from "@/api/whatsapp";

type LinkState =
  | { kind: "loading" }
  | { kind: "review"; number: string }
  | { kind: "linked" }
  | { kind: "unavailable" }
  | { kind: "unconfirmed" };

export default function WhatsAppLinkDialog({
  challenge,
  onClose,
}: {
  challenge: string;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [state, setState] = useState<LinkState>({ kind: "loading" });
  const [error, setLinkError] = useState<"unavailable" | "unconfirmed" | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const active = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    active.current = true;
    async function inspect() {
      try {
        const result = await inspectWhatsAppLink(challenge, controller.signal);
        if (controller.signal.aborted) return;
        setState(
          result.masked_number
            ? { kind: "review", number: result.masked_number }
            : { kind: "unavailable" },
        );
      } catch {
        if (controller.signal.aborted) return;
        setLinkError("unavailable");
      }
    }
    void inspect();
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [challenge]);

  async function confirm() {
    if (busy.current || state.kind !== "review") return;
    busy.current = true;
    setPending(true);
    try {
      const result = await confirmWhatsAppLink(challenge);
      if (active.current) setState({ kind: result.linked ? "linked" : "unconfirmed" });
    } catch {
      if (active.current) setLinkError("unconfirmed");
    } finally {
      busy.current = false;
      if (active.current) setPending(false);
    }
  }

  function close() {
    if (!busy.current) onClose();
  }

  return (
    <Dialog title={t("whatsappLinkTitle")} closeLabel={t("close")} onClose={close}>
      <div className="space-y-4">
        {!error && state.kind === "loading" && <p role="status">{t("loading")}</p>}
        {!error && state.kind === "review" && (
          <>
            <p>{t("whatsappLinkReview", { number: state.number })}</p>
            <button
              type="button"
              disabled={pending}
              className="btn-primary min-h-11"
              onClick={() => void confirm()}
            >
              {t("whatsappLinkConfirm")}
            </button>
          </>
        )}
        {state.kind === "linked" && <p role="status">{t("whatsappLinkSuccess")}</p>}
        {(error === "unavailable" || state.kind === "unavailable") && (
          <p role="alert">{t("whatsappLinkUnavailable")}</p>
        )}
        {(error === "unconfirmed" || state.kind === "unconfirmed") && (
          <p role="alert">{t("whatsappLinkUnconfirmed")}</p>
        )}
      </div>
    </Dialog>
  );
}
