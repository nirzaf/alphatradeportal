import { useState } from "react";
import { Download, Eye, LoaderCircle } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { getInvoicePdf } from "@/api/orders";

type Props = {
  orderNumber: string;
  compact?: boolean;
};

type InvoiceAction = "view" | "download";
type InvoiceFailure = {
  key:
    | "invoiceLoadError"
    | "invoiceSignInRequired"
    | "invoiceAccessDenied"
    | "invoiceMissing"
    | "invoiceInvalidPdf"
    | "invoicePopupBlocked"
    | "invoicePreviewError"
    | "invoiceDownloadError";
  requestId?: string | null;
};

function retrievalFailure(cause: unknown): InvoiceFailure {
  if (!(cause instanceof RequestError)) return { key: "invoiceLoadError" };
  const requestId = cause.requestId;
  if (cause.status === 401) return { key: "invoiceSignInRequired", requestId };
  if (cause.status === 403) return { key: "invoiceAccessDenied", requestId };
  if (cause.status === 404) return { key: "invoiceMissing", requestId };
  if (cause.code === "INVALID_INVOICE_PDF") return { key: "invoiceInvalidPdf", requestId };
  return { key: "invoiceLoadError", requestId };
}

export default function InvoiceActions({ orderNumber, compact = false }: Props) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState({ view: false, download: false });
  const [errors, setErrors] = useState<Partial<Record<InvoiceAction, InvoiceFailure>>>({});

  async function handleInvoice(action: InvoiceAction) {
    if (busy[action]) return;
    setBusy((current) => ({ ...current, [action]: true }));
    setErrors((current) => ({ ...current, [action]: undefined }));

    let previewWindow: Window | null = null;
    let objectUrl: string | undefined;
    let requestId: string | null | undefined;
    try {
      if (action === "view") {
        previewWindow = window.open("about:blank", "_blank");
        if (previewWindow && !previewWindow.closed) previewWindow.opener = null;
      }
      const file = await getInvoicePdf(orderNumber).catch((cause: unknown) => {
        setErrors((current) => ({ ...current, [action]: retrievalFailure(cause) }));
        return null;
      });
      if (!file) {
        previewWindow?.close();
        return;
      }
      const { blob, filename } = file;
      requestId = file.requestId;
      if (action === "view" && (!previewWindow || previewWindow.closed)) {
        // A noopener call returns null even when a window opens.
        previewWindow = window.open("about:blank", "_blank");
        if (!previewWindow || previewWindow.closed) {
          setErrors((current) => ({
            ...current,
            view: { key: "invoicePopupBlocked" },
          }));
          return;
        }
        previewWindow.opener = null;
      }
      const url = URL.createObjectURL(blob);
      objectUrl = url;
      if (previewWindow) {
        previewWindow.location.href = url;
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.download = filename || `Invoice-${orderNumber}.pdf`;
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          link.remove();
        }
      }
      window.setTimeout(() => URL.revokeObjectURL(url), action === "view" ? 60_000 : 1_000);
    } catch {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      previewWindow?.close();
      const key = action === "view" ? "invoicePreviewError" : "invoiceDownloadError";
      setErrors((current) => ({ ...current, [action]: { key, requestId } }));
    } finally {
      setBusy((current) => ({ ...current, [action]: false }));
    }
  }

  const buttonClass = compact
    ? "inline-flex size-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:border-brand/40 hover:bg-brand-soft hover:text-brand focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2 disabled:opacity-60 cursor-pointer"
    : "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-700 shadow-xs transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2 disabled:opacity-60 cursor-pointer";

  return (
    <div className="flex flex-wrap items-center gap-2" onClick={(event) => event.stopPropagation()}>
      <button
        type="button"
        className={buttonClass}
        disabled={busy.view}
        aria-busy={busy.view}
        aria-label={`${t("viewInvoice")} ${orderNumber}`}
        onClick={() => void handleInvoice("view")}
      >
        {busy.view ? (
          <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
        ) : (
          <Eye size={15} aria-hidden="true" />
        )}
        {!compact && <span>{t("viewPdf")}</span>}
      </button>
      <button
        type="button"
        className={buttonClass}
        disabled={busy.download}
        aria-busy={busy.download}
        aria-label={`${t("downloadInvoice")} ${orderNumber}`}
        onClick={() => void handleInvoice("download")}
      >
        {busy.download ? (
          <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
        ) : (
          <Download size={15} aria-hidden="true" />
        )}
        {!compact && <span>{t("downloadPdf")}</span>}
      </button>
      {(["view", "download"] as const).map((action) => {
        const failure = errors[action];
        if (!failure) return null;
        return (
          <div key={action} className="w-full text-xs text-red-700">
            <p role="alert">
              {t(failure.key)}
              {failure.requestId && (
                <> {t("readFailureReference", { requestId: failure.requestId })}</>
              )}
            </p>
            <button
              type="button"
              className="min-h-11 px-2 font-semibold underline"
              aria-label={`${t("retry")} · ${t(action === "view" ? "viewInvoice" : "downloadInvoice")} ${orderNumber}`}
              onClick={() => void handleInvoice(action)}
            >
              {t("retry")}
            </button>
          </div>
        );
      })}
    </div>
  );
}
