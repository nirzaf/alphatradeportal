import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Dialog, localizeStatus, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  checkWhatsAppConnection,
  getWhatsAppAnalytics,
  getWhatsAppConnection,
  getWhatsAppTemplates,
  queueWhatsAppPilot,
  type WhatsAppPilotRequest,
  type WhatsAppConnection,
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

const mappingLabels = {
  matched: "whatsappMappingMatched",
  unavailable: "whatsappMappingUnavailable",
  mismatch: "whatsappMappingMismatch",
} as const;

const deliveryLabels = {
  queued: "whatsappAnalyticsQueued",
  claimed: "whatsappAnalyticsClaimed",
  sending: "whatsappAnalyticsSending",
  accepted: "whatsappAnalyticsAccepted",
  delivered: "whatsappAnalyticsDelivered",
  read: "whatsappAnalyticsRead",
  failed: "whatsappAnalyticsFailed",
  cancelled: "whatsappAnalyticsCancelled",
  unknown: "whatsappAnalyticsUnknown",
} as const;

export default function WhatsAppConnectionPanel({
  scope,
  canViewAnalytics,
  view = "overview",
}: {
  scope: string;
  canViewAnalytics: boolean;
  view?: "overview" | "connection" | "templates" | "analytics";
}) {
  const { t, language, formatDateTime, formatCurrency, formatNumber } = useLanguage();
  const queryClient = useQueryClient();
  const [check, requestCheck] = useState(0);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const showConnection = view === "overview" || view === "connection";
  const showTemplates = view === "templates" || (view === "overview" && templatesOpen);
  const showAnalytics = view === "analytics" || (view === "overview" && analyticsOpen);
  const [days, setDays] = useState(30);
  const connection = useQuery({
    queryKey: ["admin", "whatsapp", scope, "connection", check],
    queryFn: ({ signal }) =>
      check ? checkWhatsAppConnection(signal) : getWhatsAppConnection(signal),
    enabled: showConnection,
    retry: false,
    staleTime: 60000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const templates = useQuery({
    queryKey: ["admin", "whatsapp", scope, "templates"],
    queryFn: ({ signal }) => getWhatsAppTemplates(signal),
    enabled: showTemplates,
    retry: false,
    staleTime: 60000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const analytics = useQuery({
    queryKey: ["admin", "whatsapp", scope, "analytics", days],
    queryFn: ({ signal }) => getWhatsAppAnalytics(days, signal),
    enabled: canViewAnalytics && showAnalytics,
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

  const [pilotReview, setPilotReview] = useState<{
    option: NonNullable<WhatsAppConnection["pilot_options"]>[number];
    request: WhatsAppPilotRequest;
  } | null>(null);
  const [pilotPending, setPilotPending] = useState(false);
  const [pilotUnknown, setPilotUnknown] = useState(false);
  const [pilotRejected, setPilotRejected] = useState(false);
  const [pilotReceipt, setPilotReceipt] = useState<string | null>(null);
  const pilotBusy = useRef(false);

  async function submitPilot() {
    if (!pilotReview || pilotBusy.current) return;
    pilotBusy.current = true;
    setPilotPending(true);
    try {
      const receipt = await queueWhatsAppPilot(pilotReview.request);
      setPilotReceipt(receipt.reference);
      setPilotReview(null);
      setPilotUnknown(false);
    } catch (error) {
      if (error instanceof RequestError && [400, 401, 403, 404, 409, 422].includes(error.status)) {
        setPilotReview(null);
        setPilotUnknown(false);
        setPilotRejected(true);
      } else {
        setPilotUnknown(true);
      }
    } finally {
      pilotBusy.current = false;
      setPilotPending(false);
    }
  }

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
          {connection.data?.last_test && !connection.isError && (
            <p className="break-words">
              {t("whatsappPilotReceipt", {
                reference: connection.data.last_test.reference,
                status: t(
                  deliveryLabels[connection.data.last_test.status as keyof typeof deliveryLabels] ??
                    "whatsappAnalyticsUnknown",
                ),
              })}
            </p>
          )}
          {!connection.isError && connection.data?.pilot && (
            <div className="grid gap-2">
              {connection.data.pilot_options?.map((option) => (
                <button
                  key={option.review_id}
                  type="button"
                  className="btn-secondary min-h-11 justify-self-start"
                  disabled={Boolean(pilotReview)}
                  onClick={() => {
                    setPilotReceipt(null);
                    setPilotRejected(false);
                    setPilotReview({
                      option,
                      request: {
                        operation_id: crypto.randomUUID(),
                        recipient_id: option.recipient_id,
                        review_id: option.review_id,
                        expected_mapping_version: option.mapping_version,
                      },
                    });
                  }}
                >
                  {t("whatsappPilotReview", { recipient: option.label })}
                </button>
              ))}
              {pilotReceipt && (
                <p role="status">{t("whatsappPilotQueued", { reference: pilotReceipt })}</p>
              )}
              {pilotRejected && <p role="alert">{t("whatsappPilotRejected")}</p>}
            </div>
          )}
          {pilotReview && !connection.isError && (
            <Dialog
              title={t("whatsappPilotReview", { recipient: pilotReview.option.label })}
              closeLabel={t("close")}
              onClose={() => {
                if (!pilotPending && !pilotUnknown) setPilotReview(null);
              }}
            >
              <p>
                {pilotReview.option.template_name} · {pilotReview.option.language}
              </p>
              <p className="whitespace-pre-wrap break-words">{pilotReview.option.body}</p>
              {pilotUnknown && <p role="alert">{t("whatsappPilotUnknown")}</p>}
              <button
                type="button"
                className="btn-primary min-h-11"
                disabled={pilotPending}
                onClick={() => void submitPilot()}
              >
                {t(pilotUnknown ? "whatsappPilotRetry" : "whatsappPilotConfirm")}
              </button>
            </Dialog>
          )}
          {showConnection && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-secondary min-h-11"
                disabled={connection.isFetching || connection.data?.status === "disabled"}
                onClick={() => requestCheck((count) => count + 1)}
              >
                {t("whatsappChannelCheck")}
              </button>
              {view === "overview" && (
                <button
                  type="button"
                  className="btn-secondary min-h-11"
                  disabled={connection.data?.status === "disabled"}
                  aria-expanded={templatesOpen}
                  onClick={() => setTemplatesOpen(!templatesOpen)}
                >
                  {t("whatsappChannelTemplates")}
                </button>
              )}
            </div>
          )}
          {showTemplates && (
            <div>
              {templates.isFetching && <p role="status">{t("loading")}</p>}
              {templates.isError && <p role="alert">{t("whatsappChannelUnavailable")}</p>}
              {!templates.isError && templates.data?.mappings && (
                <section className="grid gap-2">
                  <h4 className="font-semibold">{t("whatsappMappings")}</h4>
                  {templates.data.mappings.length === 0 && <p>{t("whatsappMappingSetup")}</p>}
                  {templates.data.mappings.map((mapping) => (
                    <p key={mapping.name + ":" + mapping.language} className="break-words">
                      <strong>
                        {mapping.name} · {mapping.language}
                      </strong>{" "}
                      {mapping.purpose === "pilot_test"
                        ? t("whatsappPilotLabel")
                        : mapping.purpose === "marketing_promotion"
                          ? t("whatsappCampaigns")
                          : localizeStatus(mapping.purpose, language)}
                      {" · "}
                      {t(mappingLabels[mapping.status])}
                    </p>
                  ))}
                </section>
              )}
              {!templates.isError &&
                templates.data &&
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
          {canViewAnalytics && (view === "overview" || view === "analytics") && (
            <div className="grid gap-2">
              {view === "overview" && (
                <button
                  type="button"
                  className="btn-secondary min-h-11 justify-self-start"
                  aria-expanded={analyticsOpen}
                  onClick={() => setAnalyticsOpen(!analyticsOpen)}
                >
                  {t("whatsappAnalyticsTitle")}
                </button>
              )}
              {showAnalytics && (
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
                      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {(
                          [
                            ["whatsappAnalyticsActiveLinks", analytics.data.active_linked_buyers],
                            [
                              "whatsappAnalyticsUpdatesOptIns",
                              analytics.data.order_updates_opt_ins,
                            ],
                            ["whatsappAnalyticsMarketingOptIns", analytics.data.marketing_opt_ins],
                            ["whatsappAnalyticsRecipients", analytics.data.campaign_recipients],
                            ...Object.entries(deliveryLabels).map(
                              ([status, label]) =>
                                [
                                  label,
                                  analytics.data.messages[status as keyof typeof deliveryLabels],
                                ] as const,
                            ),
                          ] as const
                        ).map(([label, count]) => (
                          <div key={label}>
                            <dt>{t(label)}</dt>
                            <dd className="font-semibold">{formatNumber(count)}</dd>
                          </div>
                        ))}
                      </dl>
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
