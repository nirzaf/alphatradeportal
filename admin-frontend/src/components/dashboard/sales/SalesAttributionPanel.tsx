import { useState } from "react";
import { AsyncButton, Dialog, useLanguage } from "@alphatrade/shared";
import {
  getAttribution,
  getBuyerOwner,
  getSalesOptions,
  setAttribution,
  setBuyerOwner,
  type Attribution,
  type BuyerOwner,
} from "@/api/sales";
import {
  useSalesAccess,
  useSalesCommand,
  useSalesDirty,
  useSalesQuery,
} from "@/hooks/useSalesData";
import { buttonClass, cardClass, ReasonField, SalesError, StaffPicker } from "./SalesControls";
const sources = {
  buyer_default: "salesSourceDefault",
  manual: "salesSourceManual",
  legacy_unknown: "salesSourceLegacy",
  unassigned: "salesUnassigned",
} as const;
export function BuyerSalesOwner({
  buyerId,
  onDirtyChange,
  onOpen,
}: {
  onOpen?: () => void;
  buyerId: number;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useLanguage();
  const access = useSalesAccess();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  if (!access.canAll("reports.read", "buyers.read")) return null;
  return (
    <>
      <button
        type="button"
        className={buttonClass}
        onClick={() => (onOpen ? onOpen() : setOpen(true))}
      >
        {t("salesOwnerEdit")}
      </button>
      {saved && <p role="status">{t("salesBuyerOwnerSaved")}</p>}
      {open && !onOpen && (
        <OwnerDialog
          key={access.context}
          kind="buyer"
          id={buyerId}
          onDirtyChange={onDirtyChange}
          onClose={() => setOpen(false)}
          onSaved={() => setSaved(true)}
        />
      )}
    </>
  );
}
export function BuyerSalesOwnerDialog({
  buyerId,
  onClose,
  onSaved,
  onDirtyChange,
}: {
  buyerId: number;
  onClose: () => void;
  onSaved: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const access = useSalesAccess();
  if (!access.canAll("reports.read", "buyers.read")) return null;
  return (
    <OwnerDialog
      key={access.context}
      kind="buyer"
      id={buyerId}
      onClose={onClose}
      onSaved={onSaved}
      onDirtyChange={onDirtyChange}
    />
  );
}
export default function SalesAttributionPanel({
  orderId,
  onDirtyChange,
}: {
  orderId: number;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const access = useSalesAccess();
  if (!access.canAll("reports.read", "orders.read")) return null;
  return (
    <OrderAttribution
      key={`${access.context}:${orderId}`}
      orderId={orderId}
      onDirtyChange={onDirtyChange}
    />
  );
}
function OrderAttribution({
  orderId,
  onDirtyChange,
}: {
  orderId: number;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useLanguage();
  const access = useSalesAccess();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const query = useSalesQuery(
    "order-attribution",
    { orderId },
    (signal) => getAttribution(orderId, signal),
    ["reports.read", "orders.read"],
  );
  const options = useSalesQuery("attribution-options", {}, (signal) =>
    getSalesOptions("", 1, signal),
  );
  const data = query.data;
  const staff = options.data?.staff.find((s) => s.id === data?.sales_owner_id);
  return (
    <section className={cardClass} aria-label={t("salesAttribution")}>
      <h2 className="font-bold">{t("salesAttribution")}</h2>
      {saved && <p role="status">{t("salesOrderOwnerSaved")}</p>}
      {query.isPending && <p role="status">{t("loading")}</p>}
      {query.isError && (
        <>
          <SalesError message="salesUnavailable" />
          <button type="button" className={buttonClass} onClick={() => void query.refetch()}>
            {t("refresh")}
          </button>
        </>
      )}
      {data && (
        <>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt>{t("salesOwner")}</dt>
              <dd>
                {data.sales_owner_id === null
                  ? t("salesUnassigned")
                  : (staff?.display_name ?? `#${data.sales_owner_id}`)}
              </dd>
            </div>
            <div>
              <dt>{t("salesSource")}</dt>
              <dd>
                {t(
                  sources[data.sales_attribution_source as keyof typeof sources] ??
                    "salesSourceLegacy",
                )}
              </dd>
            </div>
            <div>
              <dt>{t("salesSegment")}</dt>
              <dd>{data.business_type_snapshot ?? t("salesUnclassified")}</dd>
            </div>
            <div>
              <dt>{t("salesVersion")}</dt>
              <dd>{data.sales_attribution_version}</dd>
            </div>
          </dl>
          {staff && !staff.assignable && <p className="text-sm">{t("salesInactive")}</p>}
          {!data.editable && <p className="text-sm">{t("salesFrozen")}</p>}
          {data.editable && access.writable && access.can("sales.attribution.manage") && (
            <button className={buttonClass} type="button" onClick={() => setOpen(true)}>
              {t("salesOwnerEdit")}
            </button>
          )}
        </>
      )}
      {open && (
        <OwnerDialog
          kind="order"
          id={orderId}
          onDirtyChange={onDirtyChange}
          onClose={() => setOpen(false)}
          onSaved={() => setSaved(true)}
        />
      )}
    </section>
  );
}
function OwnerDialog({
  kind,
  id,
  onClose,
  onSaved,
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  kind: "buyer" | "order";
  id: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLanguage();
  const query = useSalesQuery<BuyerOwner | Attribution>(
    `${kind}-owner-edit`,
    { id },
    (signal) => (kind === "buyer" ? getBuyerOwner(id, signal) : getAttribution(id, signal)),
    ["reports.read", kind === "buyer" ? "buyers.read" : "orders.read"],
  );
  return (
    <Dialog title={t("salesOwnerEdit")} closeLabel={t("close")} onClose={onClose}>
      {query.isPending && <p role="status">{t("loading")}</p>}
      {query.isError && <SalesError message="salesUnavailable" />}
      {query.data && (
        <OwnerForm
          kind={kind}
          id={id}
          onDirtyChange={onDirtyChange}
          initial={query.data}
          onSaved={() => {
            onSaved();
            onClose();
          }}
          reload={async () => {
            const result = await query.refetch();
            return result.isError ? undefined : result.data;
          }}
        />
      )}
    </Dialog>
  );
}
function OwnerForm({
  kind,
  id,
  initial,
  onSaved,
  reload,
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  kind: "buyer" | "order";
  id: number;
  initial: BuyerOwner | Attribution;
  onSaved: () => void;
  reload: () => Promise<BuyerOwner | Attribution | undefined>;
}) {
  const { t } = useLanguage();
  const access = useSalesAccess();
  const command = useSalesCommand();
  const [data, setData] = useState(initial);
  const [owner, setOwner] = useState(String(initial.sales_owner_id ?? ""));
  const [reason, setReason] = useState("");
  const [reasonInvalid, setReasonInvalid] = useState(false);
  const reasonError = reasonInvalid || command.error === "salesReasonInvalid";
  const ownerError = command.error === "salesEligibleOwner";
  useSalesDirty(
    !!reason || owner !== String(data.sales_owner_id ?? "") || command.pending,
    onDirtyChange,
  );
  const version =
    "sales_assignment_version" in data
      ? data.sales_assignment_version
      : data.sales_attribution_version;
  const editable = kind === "buyer" || ("editable" in data && data.editable);
  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!editable) return;
        command.clearError();
        if (reason.trim().length < 10 || reason.trim().length > 500) {
          setReasonInvalid(true);
          return;
        }
        const body = {
          sales_owner_id: owner ? Number(owner) : null,
          expected_version: version,
          reason: reason.trim(),
        };
        void command.run<BuyerOwner | Attribution>(
          "sales.attribution.manage",
          (signal) =>
            kind === "buyer" ? setBuyerOwner(id, body, signal) : setAttribution(id, body, signal),
          onSaved,
        );
      }}
    >
      <p className="text-sm">
        {t(kind === "buyer" ? "salesFutureOnly" : "salesAttribution")} · {t("salesVersion")}:{" "}
        {version}
      </p>
      {!editable && <p>{t("salesFrozen")}</p>}
      <fieldset
        disabled={
          command.pending ||
          !editable ||
          !access.writable ||
          !access.can("sales.attribution.manage")
        }
        className="space-y-3"
      >
        <StaffPicker
          value={owner}
          onChange={(value) => {
            setOwner(value);
            command.clearError();
          }}
          assignable
          error={ownerError ? "salesEligibleOwner" : undefined}
        />
        <ReasonField
          value={reason}
          onChange={(value) => {
            setReason(value);
            setReasonInvalid(false);
            command.clearError();
          }}
          error={reasonError ? "salesReasonInvalid" : undefined}
        />
        <AsyncButton
          className={buttonClass}
          type="submit"
          pending={command.pending}
          pendingLabel={t("saving")}
        >
          {t("saveChanges")}
        </AsyncButton>
      </fieldset>
      <SalesError message={ownerError || reasonError ? null : command.error} />
      <button
        className={buttonClass}
        type="button"
        disabled={command.pending}
        onClick={async () => {
          const fresh = await reload();
          if (fresh) {
            setData(fresh);
            setOwner(String(fresh.sales_owner_id ?? ""));
            command.clearError();
          }
        }}
      >
        {t("accessReload")}
      </button>
    </form>
  );
}
