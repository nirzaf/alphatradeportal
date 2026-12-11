import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { localizeStatus, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  checkWhatsAppConnection,
  getWhatsAppAnalytics,
  getWhatsAppConnection,
  getWhatsAppTemplates,
} from "@/api/whatsapp";

const statusKey = {
  disabled: "whatsappChannelDisabled",
  not_configured: "whatsappChannelNotConfigured",
  not_verified: "whatsappChannelNotVerified",
  ready: "whatsappChannelReady",
  reauthorization_required: "whatsappChannelReauthorize",
  permission_missing: "whatsappChannelPermission",
  provider_unavailable: "whatsappChannelUnavailable",
} as const;

export default function WhatsAppConnectionPanel({
  scope,
  canViewAnalytics,
}: {
  scope: string;
  canViewAnalytics: boolean;
}) {
  const { t, language, formatDateTime, formatCurrency } = useLanguage();
  const queryClient = useQueryClient();
  const [check, requestCheck] = useState(0);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [days, setDays] = useState(30);
  const connection = useQuery({
    queryKey: ["admin", "whatsapp", scope, "connection", check],
    queryFn: ({ signal }) =>
      check ? checkWhatsAppConnection(signal) : getWhatsAppConnection(signal),
    retry: false,
    staleTime: 60000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const templates = useQuery({
    queryKey: ["admin", "whatsapp", scope, "templates"],
    queryFn: ({ signal }) => getWhatsAppTemplates(signal),
    enabled: templatesOpen,
    retry: false,
    staleTime: 60000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const analytics = useQuery({
    queryKey: ["admin", "whatsapp", scope, "analytics", days],
    queryFn: ({ signal }) => getWhatsAppAnalytics(days, signal),
    enabled: canViewAnalytics && analyticsOpen,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  useEffect(
    () => () => {
      void queryClient.cancelQueries({ queryKey: ["admin", "whatsapp", scope] });
      queryClient.removeQueries({ queryKey: ["admin", "whatsapp", scope] });
    },
    [queryClient, scope],
  );

  const denied = [connection.error, templates.error].some(
    (error) => error instanceof RequestError && [401, 403].includes(error.status),
  );
  return (
    <section
      className="grid gap-3 rounded-lg border border-border p-4"
      aria-label={t("whatsappChannelTitle")}
    >
      <h3 className="font-semibold">{t("whatsappChannelTitle")}</h3>
      {denied ? (
        <p role="alert">{t("whatsappChannelPermission")}</p>
      ) : (
        <>
          {connection.isFetching && <p role="status">{t("loading")}</p>}
          {connection.isError && <p role="alert">{t("whatsappChannelUnavailable")}</p>}
          {connection.data && (
            <>
              <p>{t(statusKey[connection.data.status])}</p>
              {connection.data.pilot && <p>{t("whatsappChannelPilot")}</p>}
              {connection.data.phone_belongs_to_account && <p>{t("whatsappNumberMatched")}</p>}
              {connection.data.checked_at && (
                <p>
                  {t("whatsappLastChecked", {
                    time: formatDateTime(connection.data.checked_at),
                  })}
                </p>
              )}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-secondary min-h-11"
              disabled={connection.isFetching || connection.data?.status === "disabled"}
              onClick={() => requestCheck((count) => count + 1)}
            >
              {t("whatsappChannelCheck")}
            </button>
            <button
              type="button"
              className="btn-secondary min-h-11"
              disabled={connection.data?.status === "disabled"}
              aria-expanded={templatesOpen}
              onClick={() => setTemplatesOpen(!templatesOpen)}
            >
              {t("whatsappChannelTemplates")}
            </button>
          </div>
          {templatesOpen && (
            <div>
              {templates.isFetching && <p role="status">{t("loading")}</p>}
              {templates.isError && <p role="alert">{t("whatsappChannelUnavailable")}</p>}
              {templates.data &&
                (templates.data.items.length ? (
                  <ul className="grid gap-2">
                    {templates.data.items.map((item) => (
                      <li key={`${item.name}:${item.language}`} className="break-words">
                        {item.name} · {item.language} ·{" "}
                        {t(
                          {
                            UTILITY: "whatsappTemplateUtility",
                            MARKETING: "whatsappTemplateMarketing",
                            AUTHENTICATION: "whatsappTemplateAuthentication",
                          }[item.category] as
                            | "whatsappTemplateUtility"
                            | "whatsappTemplateMarketing"
                            | "whatsappTemplateAuthentication",
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    {t(
                      templates.data.status === "not_verified"
                        ? "whatsappChannelNoTemplates"
                        : statusKey[templates.data.status],
                    )}
                  </p>
                ))}
            </div>
          )}
          {canViewAnalytics && (
            <div className="grid gap-2">
              <button
                type="button"
                className="btn-secondary min-h-11 justify-self-start"
                aria-expanded={analyticsOpen}
                onClick={() => setAnalyticsOpen(!analyticsOpen)}
              >
                {t("whatsappAnalyticsTitle")}
              </button>
              {analyticsOpen && (
                <>
                  <label className="flex items-center gap-2">
                    {t("whatsappAnalyticsRange")}
                    <select
                      className="min-h-11"
                      value={days}
                      onChange={(event) => setDays(Number(event.target.value))}
                    >
                      {[7, 30, 90].map((range) => (
                        <option key={range} value={range}>
                          {t("whatsappAnalyticsDays", { count: range })}
                        </option>
                      ))}
                    </select>
                  </label>
                  {analytics.isFetching && <p role="status">{t("loading")}</p>}
                  {analytics.isError && <p role="alert">{t("whatsappChannelUnavailable")}</p>}
                  {!analytics.isError && analytics.data && (
                    <>
                      <p>{t("whatsappAnalyticsBuyers", { count: analytics.data.buyers })}</p>
                      <p>{t("whatsappOrderValue")}</p>
                      <ul className="grid gap-2">
                        {analytics.data.order_statuses.map((row) => (
                          <li key={row.status}>
                            {localizeStatus(row.status, language)} · {row.orders} ·{" "}
                            {formatCurrency(Number(row.order_value))}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
