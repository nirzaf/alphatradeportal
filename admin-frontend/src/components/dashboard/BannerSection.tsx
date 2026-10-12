import { lazy, Suspense, useEffect, useState } from "react";
import { AsyncButton, useLanguage } from "@alphatrade/shared";
import { useAdminBusinessContent } from "@/hooks/useAdminData";
import { saveBusinessContent } from "@/api/businessContent";

const MediaPickerModal = lazy(() => import("./MediaPickerModal"));

export default function BannerSection({
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useLanguage();
  const query = useAdminBusinessContent(true, false);
  const [url, setUrl] = useState("");
  const [link, setLink] = useState("");
  const [active, setActive] = useState(false);
  const [campaign, setCampaign] = useState<"new_products" | "promotional_offers">("new_products");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    if (query.data) {
      const values = query.data.values;
      setUrl(values.promo_banner_url ?? "");
      setLink(values.promo_banner_link_url ?? "");
      setActive(Boolean(values.promo_banner_active));
      setCampaign(values.campaign_type ?? "new_products");
    }
  }, [query.data]);
  const original = query.data?.values;
  const dirty =
    Boolean(original) &&
    (url !== (original?.promo_banner_url ?? "") ||
      link !== (original?.promo_banner_link_url ?? "") ||
      active !== Boolean(original?.promo_banner_active) ||
      campaign !== (original?.campaign_type ?? "new_products"));
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  if (query.isPending) return <p role="status">{t("loadingPortal")}</p>;
  if (query.isError) return <p role="alert">{t("staffActionFailed")}</p>;
  const cls = "min-h-11 w-full rounded-xl border border-slate-300 px-3";
  return (
    <section className="rounded-2xl border bg-white p-5 space-y-4">
      <h2 className="font-display text-xl font-black">{t("promoBanner")}</h2>
      <button
        className="min-h-11 rounded-xl border px-4"
        type="button"
        onClick={() => setPickerOpen(true)}
      >
        {t("mediaGallery")}
      </button>
      {pickerOpen && (
        <Suspense fallback={null}>
          <MediaPickerModal
            multiple={false}
            confirmLabel={t("staffUseBannerImage")}
            selectedUrls={url ? [url] : []}
            onClose={() => setPickerOpen(false)}
            onSelect={(urls) => {
              if (urls[0]) setUrl(urls[0]);
              setPickerOpen(false);
            }}
          />
        </Suspense>
      )}
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          if (pending) return;
          setPending(true);
          setError("");
          setSaved(false);
          try {
            await saveBusinessContent(
              {
                promo_banner_url: url,
                promo_banner_link_url: link,
                promo_banner_active: active,
                campaign_type: campaign,
              },
              reason,
            );
            await query.refetch();
            setReason("");
            setSaved(true);
          } catch {
            setError(t("staffActionFailed"));
          } finally {
            setPending(false);
          }
        }}
      >
        <label className="block">
          {t("promoBannerUrl")}
          <input
            className={cls}
            type="text"
            inputMode="url"
            required={active}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        <label className="block">
          {t("promoBannerLinkUrl")}
          <input
            className={cls}
            type="text"
            inputMode="url"
            value={link}
            onChange={(event) => setLink(event.target.value)}
          />
        </label>
        <label className="block">
          {t("staffCampaignType")}
          <select
            className={cls}
            value={campaign}
            onChange={(event) => setCampaign(event.target.value as typeof campaign)}
          >
            <option value="new_products">{t("staffNewProducts")}</option>
            <option value="promotional_offers">{t("staffPromotionalOffers")}</option>
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
          />
          {t("promoBannerActive")}
        </label>
        {url && (
          <img
            src={url}
            alt={t("promoBanner")}
            className="max-h-64 w-full object-contain rounded-xl"
          />
        )}
        <label className="block">
          {t("staffChangeReason")}
          <textarea
            className={cls}
            required
            minLength={10}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <AsyncButton type="submit" pending={pending} pendingLabel={t("submitting")}>
          {t("saveChanges")}
        </AsyncButton>
      </form>
      {error && <p role="alert">{error}</p>}
      {saved && <p role="status">{t("staffBannerSaved")}</p>}
    </section>
  );
}
