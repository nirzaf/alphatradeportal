import { useState } from "react";
import { Download, Eye, LoaderCircle } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import { getInvoicePdf } from "@/api/orders";

type Props = {
  orderNumber: string;
  compact?: boolean;
};

type InvoiceAction = "view" | "download";

export default function InvoiceActions({ orderNumber, compact = false }: Props) {
  const { t } = useLanguage();
  const [busyAction, setBusyAction] = useState<InvoiceAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleInvoice(action: InvoiceAction) {
    if (busyAction) return;
    setBusyAction(action);
    setError(null);

    const previewWindow = action === "view" ? window.open("about:blank", "_blank") : null;

    try {
      const { blob, filename } = await getInvoicePdf(orderNumber);
      const objectUrl = URL.createObjectURL(blob);
      if (action === "view") {
        if (previewWindow) {
          previewWindow.location.href = objectUrl;
          previewWindow.opener = null;
        } else {
          window.open(objectUrl, "_blank", "noopener,noreferrer");
        }
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      } else {
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = filename || `Invoice-${orderNumber}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
      }
    } catch {
      previewWindow?.close();
      setError(t("invoiceLoadError"));
    } finally {
      setBusyAction(null);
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
        disabled={busyAction !== null}
        aria-label={`${t("viewInvoice")} ${orderNumber}`}
        onClick={() => void handleInvoice("view")}
      >
        {busyAction === "view" ? (
          <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
        ) : (
          <Eye size={15} aria-hidden="true" />
        )}
        {!compact && <span>{t("viewPdf")}</span>}
      </button>
      <button
        type="button"
        className={buttonClass}
        disabled={busyAction !== null}
        aria-label={`${t("downloadInvoice")} ${orderNumber}`}
        onClick={() => void handleInvoice("download")}
      >
        {busyAction === "download" ? (
          <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
        ) : (
          <Download size={15} aria-hidden="true" />
        )}
        {!compact && <span>{t("downloadPdf")}</span>}
      </button>
      {error && (
        <span className="w-full text-[11px] font-semibold text-red-700" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
