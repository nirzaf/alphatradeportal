import { useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { useAdminBusinessContent } from "@/hooks/useAdminData";

export default function BannerSection() {
  const { t } = useLanguage();
  const query = useAdminBusinessContent(true, false);
  if (query.isPending) return <p role="status">{t("loadingPortal")}</p>;
  const denied = query.error instanceof RequestError && [401, 403].includes(query.error.status);
  if (query.isError || !query.data) {
    return (
      <section>
        <p role="alert">{t(denied ? "accessForbidden" : "bannerReadFailed")}</p>
        {!denied && (
          <button
            type="button"
            className="min-h-11 px-3 font-semibold"
            onClick={() => void query.refetch()}
          >
            {t("retry")}
          </button>
        )}
      </section>
    );
  }
  const { promo_banner_url: url, promo_banner_active: active } = query.data.values;
  return (
    <section className="space-y-4 rounded-2xl border bg-white p-5">
      <h2 className="font-display text-xl font-black">{t("promoBanner")}</h2>
      <p>{t("bannerManagedByPromotion")}</p>
      {active && url ? (
        <img
          src={url}
          alt={t("promoBanner")}
          className="max-h-64 w-full rounded-xl object-contain"
        />
      ) : (
        <p>{t("bannerNoneActive")}</p>
      )}
    </section>
  );
}
