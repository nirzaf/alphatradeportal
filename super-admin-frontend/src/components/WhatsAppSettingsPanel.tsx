import { useEffect, useRef, useState } from "react";
import { RequestError } from "@alphatrade/shared/api";
import * as api from "@/api/superAdmin";

const fields = [
  ["waba_id", "WhatsApp Business Account ID"],
  ["phone_number_id", "Phone number ID"],
  ["public_number", "Business number with country code (+…)"],
  ["access_token", "System user access token"],
  ["app_secret", "App secret"],
  ["verify_token", "Webhook verification token"],
  ["recipients", "Consenting pilot numbers (+…, comma-separated)"],
] as const;
const guidance: Record<string, string> = {
  WHATSAPP_CONFIGURATION_CHANGED:
    "Another operator changed the configuration. Refresh and review it again.",
  WHATSAPP_TEMPLATES_INVALID:
    "Review the template names, utility categories, languages and variable order.",
  WHATSAPP_PILOT_REQUIRED: "Check the deployment switch, pilot allowlist and saved mode.",
  WHATSAPP_NUMBER_UNVERIFIED:
    "Check the account and number pairing in WhatsApp Manager before trying again.",
  WHATSAPP_CONFIGURATION_INVALID:
    "Check the account identifiers, credentials, number format and server encryption settings.",
  WHATSAPP_EVIDENCE_REQUIRED:
    "The live checks did not pass. Review pilot receipts, templates and owner approval.",
  WHATSAPP_SETTINGS_UNREADABLE:
    "Stored settings cannot be verified. Ask the operator to check the deployment encryption key.",
  INPUT_INVALID: "Check all fields and the confirmation before trying again.",
};
const button =
  "min-h-11 rounded-lg border border-border px-4 text-sm font-bold hover:bg-surface focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50";
const input =
  "mt-1 block w-full min-w-0 min-h-11 rounded-lg border border-border px-3 text-sm focus-visible:ring-2 focus-visible:ring-brand";
type Action = api.WhatsAppChange["action"];
const labels: Record<Action, string> = {
  save: "Save disabled configuration",
  pilot: "Start restricted pilot",
  disable: "Disable ordering",
  live: "Activate live ordering",
};
type Task = "read" | "check" | api.WhatsAppChange;

export default function WhatsAppSettingsPanel({
  onStepUpRequired,
}: {
  onStepUpRequired: () => void;
}) {
  const [status, setStatus] = useState<api.WhatsAppSettings>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [action, setAction] = useState<Action>();
  const [confirmation, setConfirmation] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  function choose(next?: Action) {
    setConfirmation("");
    setAction(next);
    setNotice("");
  }
  async function run(task: Task) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const next = await (task === "read"
        ? api.whatsappSettings(controller.signal)
        : task === "check"
          ? api.testWhatsAppConnection(controller.signal)
          : api.changeWhatsAppSettings(task));
      if (controller.signal.aborted) return;
      setStatus(next);
      choose();
      if (typeof task !== "string") setNotice("Saved configuration version " + next.version + ".");
    } catch (cause) {
      if (controller.signal.aborted) return;
      const failure = cause instanceof RequestError ? cause : null;
      const code = failure?.code ?? "";
      const denied = failure?.status === 403 || failure?.status === 401;
      const stepUp = [
        "SUPER_ADMIN_STEP_UP_REQUIRED",
        "SUPER_ADMIN_ELEVATION_REQUIRED",
        "SUPER_ADMIN_ELEVATION_EXPIRED",
      ].includes(code);
      if (stepUp) onStepUpRequired();
      const message = denied
        ? "Verify your Super Admin access before continuing."
        : (guidance[code] ??
          (typeof task === "string"
            ? "Unable to verify the channel. Refresh the status before continuing."
            : "Change unconfirmed. Refresh the saved configuration before taking another action."));
      setError(message + (failure?.requestId ? " Reference " + failure.requestId : ""));
      if (
        denied ||
        !["WHATSAPP_TEMPLATES_INVALID", "WHATSAPP_CONFIGURATION_INVALID", "INPUT_INVALID"].includes(
          code,
        )
      ) {
        setStatus(undefined);
        choose();
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }
  const live =
    status?.mode === "pilot" &&
    status.release_matches &&
    status.deployment_enabled &&
    status.number_verified &&
    status.templates_verified &&
    status.signed_message_at &&
    status.order_confirmed &&
    status.pilot_delivered &&
    status.notification_delivered &&
    status.owner_approved_until &&
    Date.parse(status.owner_approved_until) > Date.now();
  return (
    <section
      className="mt-5 grid max-w-[700px] min-w-0 gap-4 rounded-xl border border-border bg-white p-5 text-sm"
      aria-label="WhatsApp ordering"
      aria-busy={pending}
    >
      <div>
        <h2 className="text-base font-bold">WhatsApp ordering</h2>
        <p className="mt-1 text-ink-muted">
          Connect one business number. Marketing is excluded from this configuration.
        </p>
      </div>
      {error && <p role="alert">{error}</p>}
      {(pending || notice) && (
        <p role="status">{pending ? "Checking saved configuration…" : notice}</p>
      )}
      {!action && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={button}
            disabled={pending}
            onClick={() => void run("read")}
          >
            {status ? "Refresh status" : "View channel status"}
          </button>
          {Boolean(status?.version) && (
            <button
              type="button"
              className={button}
              disabled={pending}
              onClick={() => void run("check")}
            >
              Test connection
            </button>
          )}
        </div>
      )}
      {status && (
        <>
          <div className="rounded-lg bg-surface p-3 leading-6">
            <p className="font-bold">
              Saved mode · {status.mode} {status.phone_suffix && " · •••• " + status.phone_suffix}
            </p>
            <p>
              Deployment switch {status.deployment_enabled ? "on" : "off"} · {status.pilot_size}{" "}
              pilot recipients
            </p>
            {!status.encryption_ready && (
              <p>Ask the deployment owner to configure the runtime encryption key.</p>
            )}
            {status.version > 0 && !status.release_matches && (
              <p>Release changed. Disable the channel and repeat pilot verification.</p>
            )}
            {status.mode === "live" && !status.owner_approved_until && (
              <p>Live access suspended. Owner approval is missing or expired.</p>
            )}
            <p>
              Last signed message in this pilot ·{" "}
              {status.signed_message_at
                ? new Date(status.signed_message_at).toLocaleString()
                : "No receipt yet"}
            </p>
            <p>Webhook subscription must also be verified in Meta.</p>
          </div>
          {status.checked_at && (
            <div role="status">
              <strong>Checked {new Date(status.checked_at).toLocaleString()}</strong>
              <p>
                {status.number_verified
                  ? "Number matches the business account."
                  : "Number unverified. Review the account, credentials and provider access."}
              </p>
              <p>
                {status.templates_verified
                  ? "All three language mappings verified."
                  : "Utility mappings incomplete or unverified. Check approved names and locales."}
              </p>
              {status.flow_verified != null && (
                <p>
                  {status.flow_verified
                    ? "Flow verified."
                    : "Flow unverified. Review the published Flow and key."}
                </p>
              )}
              <details>
                <summary className="cursor-pointer py-3 font-bold">
                  Approved utility templates ({status.approved_utilities?.length ?? 0})
                </summary>
                <ul className="break-all">
                  {status.approved_utilities?.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </details>
            </div>
          )}
          {status.mode !== "disabled" && (
            <div>
              <h3 className="font-bold">Pilot evidence</h3>
              {(
                [
                  ["Test message delivered", status.pilot_delivered],
                  ["WhatsApp order recorded", status.order_confirmed],
                  ["Order notification delivered", status.notification_delivered],
                ] as const
              ).map(([label, ok]) => (
                <p key={label}>
                  {label} · {ok ? "Verified" : "Awaiting evidence"}
                </p>
              ))}
              <p>
                Owner approval ·{" "}
                {status.owner_approved_until
                  ? "Until " + new Date(status.owner_approved_until).toLocaleString()
                  : "Pending"}
              </p>
              {status.review_id && (
                <details>
                  <summary className="cursor-pointer py-3 font-bold">Deployment review ID</summary>
                  <code className="break-all">{status.review_id}</code>
                </details>
              )}
              <p>
                Verify consent, reservations, tracking and all three languages before owner
                approval. Run Test connection again to check live eligibility.
              </p>
            </div>
          )}
          {!action ? (
            <div className="flex flex-wrap gap-2">
              {status.mode === "disabled" ? (
                <>
                  <button
                    type="button"
                    disabled={pending || !status.encryption_ready}
                    className={button}
                    onClick={() => choose("save")}
                  >
                    Configure connection and templates
                  </button>
                  {status.deployment_enabled && status.pilot_size > 0 && status.number_verified && (
                    <button
                      type="button"
                      disabled={pending}
                      className={button}
                      onClick={() => choose("pilot")}
                    >
                      {labels.pilot}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    className={button}
                    onClick={() => choose("disable")}
                  >
                    {labels.disable}
                  </button>
                  {live && (
                    <button
                      type="button"
                      disabled={pending}
                      className={button}
                      onClick={() => choose("live")}
                    >
                      {labels.live}
                    </button>
                  )}
                </>
              )}
            </div>
          ) : (
            <form
              autoComplete="off"
              className="grid min-w-0 gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (pending || confirmation !== action.toUpperCase()) return;
                const form = new FormData(e.currentTarget);
                const value = (key: string) => String(form.get(key) ?? "").trim();
                void run({
                  action,
                  confirmation,
                  expected_version: status.version,
                  ...(action === "save"
                    ? {
                        connection: {
                          waba_id: value("waba_id"),
                          phone_number_id: value("phone_number_id"),
                          public_number: value("public_number"),
                          access_token: value("access_token"),
                          app_secret: value("app_secret"),
                          verify_token: value("verify_token"),
                          recipients: value("recipients"),
                          mappings: value("mappings"),
                        },
                      }
                    : {}),
                });
              }}
            >
              <fieldset disabled={pending} className="grid min-w-0 gap-3">
                <legend className="mb-2 font-bold">{labels[action]}</legend>
                {action === "save" && (
                  <>
                    <p>
                      Enter all credentials again to replace the saved connection. They are
                      encrypted and never displayed after saving. An empty pilot list permits
                      nobody.
                    </p>
                    {fields.map(([key, label], index) => (
                      <label key={key}>
                        {label}
                        <input
                          name={key}
                          className={input}
                          type={index >= 3 ? "password" : "text"}
                          autoComplete={index >= 3 ? "new-password" : "off"}
                          required={key !== "recipients"}
                        />
                      </label>
                    ))}
                    <label>
                      Utility template mappings (JSON)
                      <textarea
                        name="mappings"
                        className={input + " py-2 font-mono"}
                        rows={6}
                        maxLength={16384}
                        defaultValue={status.mappings}
                        spellCheck={false}
                      />
                    </label>
                    <p>
                      Map approved utility templates for pilot_test and each order status in en, ta
                      and si. Leave blank to configure these later with ordering disabled.
                    </p>
                    <details>
                      <summary className="cursor-pointer py-3">Mapping example</summary>
                      <code className="break-all">
                        {JSON.stringify({
                          version: 1,
                          purposes: {
                            pilot_test: {
                              en: {
                                name: "pilot_test",
                                language: "en",
                                category: "UTILITY",
                                variables: [],
                              },
                            },
                          },
                        })}
                      </code>
                    </details>
                  </>
                )}
                {action === "live" && (
                  <p>
                    Allow ordering beyond the pilot list. This requires current deployment approval
                    and a fresh provider check.
                  </p>
                )}
                <label>
                  Type {action.toUpperCase()} to confirm
                  <input
                    className={input}
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    required
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={confirmation !== action.toUpperCase()}
                    className={button + " bg-brand text-white hover:bg-brand-dark"}
                  >
                    {labels[action]}
                  </button>
                  <button type="button" className={button} onClick={() => choose()}>
                    Cancel
                  </button>
                </div>
              </fieldset>
            </form>
          )}
        </>
      )}
    </section>
  );
}
