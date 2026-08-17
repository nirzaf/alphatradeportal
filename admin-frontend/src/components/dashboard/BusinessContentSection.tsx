import { useEffect, useState } from "react";
import { Save, Truck } from "lucide-react";
import { AsyncButton, useLanguage } from "@alphatrade/shared";
import { getBusinessContent, saveBusinessContent, type BusinessContentValues } from "@/api/businessContent";

type Props = { onSaved?: () => void };

export default function BusinessContentSection({ onSaved }: Props) {
  const { t, formatCurrency } = useLanguage();
  const [values, setValues] = useState<BusinessContentValues | null>(null);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    void getBusinessContent()
      .then((response) => active && setValues(response.values))
      .catch((cause) => active && setError(cause instanceof Error ? cause.message : t("unableLoad")))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  function update(key: keyof BusinessContentValues, value: string | boolean) {
    setValues((current) => current ? { ...current, [key]: key === "delivery_free_threshold" ? Number(value) : value } : current);
    setSaved(false);
  }

  async function save() {
    if (!values || reason.trim().length < 10 || saving) return;
    setSaving(true);
    setError("");
    try {
      const response = await saveBusinessContent(values, reason.trim());
      setValues(response.values);
      setReason("");
      setSaved(true);
      onSaved?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("unableLoad"));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <section className="rounded-2xl border border-slate-200 bg-white p-6 text-sm font-semibold text-slate-500" aria-busy="true">{t("loadingPortal")}</section>;
  if (!values) return <section className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm font-semibold text-red-700" role="alert">{error}</section>;

  const fields: Array<[keyof BusinessContentValues, string]> = [
    ["delivery_coverage", t("deliveryCoverage")],
    ["delivery_metro_dispatch", t("deliveryMetroDispatch")],
    ["delivery_outstation_dispatch", t("deliveryOutstationDispatch")],
    ["delivery_self_pickup", t("deliverySelfPickup")],
    ["warehouse_quality_message", t("warehouseQualityMessage")],
    ["supplier_assurance_description", t("supplierAssuranceDescription")],
    ["damaged_replacement_description", t("damagedReplacementDescription")],
    ["batch_traceability_description", t("batchTraceabilityDescription")],
    ["payment_disclaimer", t("paymentDisclaimer")],
    ["finance_contact_message", t("financeContactMessage")],
  ];

  return (
    <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="business-content-title">
      <div className="flex items-start gap-3 border-b border-slate-100 pb-5">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"><Truck size={20} aria-hidden="true" /></span>
        <div>
          <h2 id="business-content-title" className="font-display text-xl font-black text-ink">{t("businessContent")}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">{t("businessContentDescription")}</p>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {(["delivery_enabled", "free_delivery_enabled", "pickup_enabled"] as const).map((key) => (
          <label key={key} className="flex min-h-11 items-center justify-between gap-4 rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-bold text-ink">
            <span>{t(key === "delivery_enabled" ? "deliveryEnabled" : key === "free_delivery_enabled" ? "freeDeliveryEnabled" : "pickupEnabled")}</span>
            <input type="checkbox" checked={values[key]} onChange={(event) => update(key, event.target.checked)} className="size-5 accent-brand" />
          </label>
        ))}
        <label className="space-y-1.5 text-sm font-bold text-ink md:col-span-2">
          <span>{t("deliveryHeadline")}</span>
          <input value={values.delivery_headline} onChange={(event) => update("delivery_headline", event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-200 px-3 font-normal text-ink outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10" />
        </label>
        <label className="flex min-h-11 items-center justify-between gap-4 rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-bold text-ink md:col-span-2">
          <span>{t("supportMobileEnabled")}</span>
          <input type="checkbox" checked={values.support_mobile_enabled} onChange={(event) => update("support_mobile_enabled", event.target.checked)} className="size-5 accent-brand" />
        </label>
        <label className="space-y-1.5 text-sm font-bold text-ink md:col-span-2">
          <span>{t("supportMobileNumber")}</span>
          <input type="tel" inputMode="tel" value={values.support_mobile_number} onChange={(event) => update("support_mobile_number", event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-200 px-3 font-normal text-ink outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10" />
        </label>
        <label className="space-y-1.5 text-sm font-bold text-ink md:col-span-2">
          <span>{t("deliveryFreeThreshold")}</span>
          <input type="number" min="0" step="1000" value={values.delivery_free_threshold} onChange={(event) => update("delivery_free_threshold", event.target.value)} className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 font-normal text-ink outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10" />
          <small className="block font-normal text-slate-500">{formatCurrency(values.delivery_free_threshold)} {t("freeDelivery")}</small>
        </label>
        {fields.map(([key, label]) => (
          <label key={key} className="space-y-1.5 text-sm font-bold text-ink md:col-span-2">
            <span>{label}</span>
            <textarea rows={key === "delivery_coverage" ? 3 : 2} value={String(values[key])} onChange={(event) => update(key, event.target.value)} className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 font-normal leading-6 text-ink outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10" />
          </label>
        ))}
      </div>
      <div className="grid gap-3 border-t border-slate-100 pt-5 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="space-y-1.5 text-sm font-bold text-ink">
          <span>{t("contentChangeReason")}</span>
          <textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t("contentChangeReason")} className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 font-normal text-ink outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10" />
        </label>
        <AsyncButton type="button" pending={saving} pendingLabel={t("submitting")} disabled={reason.trim().length < 10} onClick={() => void save()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-extrabold text-white transition hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-50"><Save size={17} aria-hidden="true" />{t("saveBusinessContent")}</AsyncButton>
      </div>
      {error && <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{error}</p>}
      {saved && <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800" role="status">{t("businessContentSaved")}</p>}
    </section>
  );
}
