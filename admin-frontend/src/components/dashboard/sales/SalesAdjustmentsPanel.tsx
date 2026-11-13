import { useRef, useState } from "react";
import {
  AsyncButton,
  Dialog,
  Pagination,
  useLanguage,
  type TranslationKey,
} from "@alphatrade/shared";
import {
  createAdjustment,
  getAdjustments,
  reverseAdjustment,
  type AdjustmentCreate,
  type AdjustmentHistory,
} from "@/api/sales";
import {
  useSalesAccess,
  useSalesCommand,
  useSalesDirty,
  useSalesQuery,
} from "@/hooks/useSalesData";
import {
  buttonClass,
  cardClass,
  controlClass,
  Field,
  ReasonField,
  SalesError,
} from "./SalesControls";
import { exactNumber, validMoney, validPieces } from "./salesState";
export default function SalesAdjustmentsPanel(props: {
  onDirtyChange?: (dirty: boolean) => void;
  orderId: number;
  currency: string;
  items: { id: number; name: string | null }[];
}) {
  const access = useSalesAccess();
  if (!access.canAll("reports.read", "orders.read")) return null;
  return <Adjustments key={`${access.context}:${props.orderId}`} {...props} />;
}
function Adjustments({
  orderId,
  currency,
  items,
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  orderId: number;
  currency: string;
  items: { id: number; name: string | null }[];
}) {
  const { t, language } = useLanguage();
  const access = useSalesAccess();
  const [page, setPage] = useState(1);
  const query = useSalesQuery(
    "adjustments",
    { orderId, page },
    (signal) => getAdjustments(orderId, page, signal),
    ["reports.read", "orders.read"],
  );
  const [line, setLine] = useState("");
  const [kind, setKind] = useState<"return" | "value_credit">("return");
  const [units, setUnits] = useState("");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [code, setCode] = useState<AdjustmentCreate["reason_code"]>("return_confirmed");
  const [reference, setReference] = useState("");
  const operation = useRef(crypto.randomUUID());
  const submitted = useRef<AdjustmentCreate | null>(null);
  const command = useSalesCommand();
  const [validation, setValidation] = useState<TranslationKey>();
  const [saved, setSaved] = useState<TranslationKey>();
  const [reversing, setReversing] = useState<AdjustmentHistory["items"][number] | null>(null);
  const uncertain = command.error === "salesUnknownOutcome";
  const error = validation ?? command.error;
  const fieldError = (key: TranslationKey) => (error === key ? key : undefined);
  useSalesDirty(!!reason || !!value || !!units || !!reference || command.pending, onDirtyChange);
  const selected = query.data?.lines.find((l) => String(l.order_item_id) === line);
  const reset = () => {
    operation.current = crypto.randomUUID();
    submitted.current = null;
    setReason("");
    setUnits("");
    setValue("");
    setReference("");
    command.clearError();
  };
  const reconcile = async () => {
    const fresh = await query.refetch();
    if (fresh.data?.items.some((a) => a.operation_id === operation.current)) {
      reset();
      setSaved("salesAdjustmentSaved");
    }
  };
  return (
    <section className={cardClass} aria-label={t("salesAdjustments")}>
      <h2 className="font-bold">{t("salesAdjustments")}</h2>
      <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        {t("salesReportOnly")}
      </p>
      <p className="text-sm">{t("salesRestatement")}</p>
      {query.isPending && <p role="status">{t("loading")}</p>}
      {saved && <p role="status">{t(saved)}</p>}
      {query.isError && <SalesError message="salesUnavailable" />}
      <button
        type="button"
        className={buttonClass}
        disabled={command.pending}
        onClick={() => void reconcile()}
      >
        {t("refresh")}
      </button>
      {query.data && (
        <>
          <ul className="space-y-3">
            {query.data.items.map((a) => (
              <li key={a.id} className="space-y-1 rounded-xl border border-slate-200 p-3 text-sm">
                <strong>
                  #{a.id} · {t(a.kind === "reversal" ? "salesReversal" : "salesOriginal")}
                </strong>
                <p>
                  {items.find((i) => i.id === a.order_item_id)?.name ?? `#${a.order_item_id}`} ·{" "}
                  {a.currency} {exactNumber(a.value_reduction, language, 2)} ·{" "}
                  {exactNumber(String(a.selling_units_reduction), language)} {t("salesUnits")}
                </p>
                <p>
                  {a.reason} · {a.created_at}
                </p>
                {a.reverses_adjustment_id && (
                  <p>
                    {t("salesReversal")}: #{a.reverses_adjustment_id}
                  </p>
                )}
                {a.kind !== "reversal" &&
                  access.writable &&
                  access.can("sales.adjustments.manage") && (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={command.pending}
                      onClick={() => setReversing(a)}
                    >
                      {t("salesReversal")}
                    </button>
                  )}
              </li>
            ))}
          </ul>
          {query.data.total === 0 && <p className="text-sm">{t("salesEmpty")}</p>}
          <Pagination
            page={query.data.page}
            pageSize={query.data.limit}
            totalCount={query.data.total}
            onPageChange={setPage}
          />
          {access.writable && access.can("sales.adjustments.manage") && (
            <form
              className="space-y-4 border-t border-slate-200 pt-4"
              noValidate
              onChange={() => {
                if (!uncertain) {
                  setValidation(undefined);
                  setSaved(undefined);
                  command.clearError();
                }
              }}
              onSubmit={(e) => {
                e.preventDefault();
                setValidation(undefined);
                setSaved(undefined);
                if (!uncertain) {
                  if (!selected) return setValidation("salesAdjustmentLineInvalid");
                  if (
                    selected.remaining_value === null ||
                    (kind === "return" && selected.remaining_selling_units === null)
                  )
                    return setValidation("salesAdjustmentFulfillmentUnknown");
                  if (kind === "return" && !validPieces(units))
                    return setValidation("salesAdjustmentUnitsInvalid");
                  if (!validMoney(value, kind === "value_credit"))
                    return setValidation("salesAdjustmentValueInvalid");
                  if (reason.trim().length < 10 || reason.trim().length > 500)
                    return setValidation("salesReasonInvalid");
                }
                const body: AdjustmentCreate =
                  uncertain && submitted.current
                    ? submitted.current
                    : {
                        order_item_id: Number(line),
                        kind,
                        selling_units_reduction: kind === "return" ? Number(units) : 0,
                        value_reduction: value,
                        currency,
                        reason_code: code,
                        reason: reason.trim(),
                        external_reference: reference.trim() || null,
                        operation_id: operation.current,
                      };
                submitted.current = body;
                void command.run(
                  "sales.adjustments.manage",
                  (signal) => createAdjustment(orderId, body, signal),
                  () => {
                    reset();
                    setSaved("salesAdjustmentSaved");
                  },
                );
              }}
            >
              <fieldset disabled={command.pending || uncertain} className="space-y-3">
                <Field label={t("salesLine")} error={fieldError("salesAdjustmentLineInvalid")}>
                  <select
                    className={controlClass}
                    required
                    value={line}
                    onChange={(e) => setLine(e.target.value)}
                  >
                    <option value="">—</option>
                    {query.data.lines.map((l) => (
                      <option key={l.order_item_id} value={l.order_item_id}>
                        {items.find((i) => i.id === l.order_item_id)?.name ?? `#${l.order_item_id}`}
                      </option>
                    ))}
                  </select>
                </Field>
                {selected && (
                  <p className="text-sm">
                    {t("salesCaps")}: {exactNumber(selected.remaining_value, language, 2)}{" "}
                    {currency} · {selected.remaining_selling_units ?? "—"} {t("salesUnits")} ·{" "}
                    {selected.pieces_per_unit ?? "—"} {t("salesPieces")}
                    {(!selected.value_complete || !selected.quantity_complete) &&
                      ` · ${t("salesIncomplete")}`}
                  </p>
                )}
                <Field label={t("salesAdjustments")}>
                  <select
                    className={controlClass}
                    value={kind}
                    onChange={(e) => {
                      setKind(e.target.value as typeof kind);
                      setCode(
                        e.target.value === "return" ? "return_confirmed" : "pricing_correction",
                      );
                    }}
                  >
                    <option value="return">{t("salesReturn")}</option>
                    <option value="value_credit">{t("salesValueCredit")}</option>
                  </select>
                </Field>
                {kind === "return" && (
                  <Field label={t("salesUnits")} error={fieldError("salesAdjustmentUnitsInvalid")}>
                    <input
                      className={controlClass}
                      value={units}
                      onChange={(e) => setUnits(e.target.value)}
                      inputMode="numeric"
                      pattern="[1-9][0-9]*"
                      required
                      disabled={selected?.remaining_selling_units == null}
                    />
                  </Field>
                )}
                <Field
                  label={`${t("salesValueReduction")} (${currency})`}
                  error={fieldError("salesAdjustmentValueInvalid")}
                >
                  <input
                    className={controlClass}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    inputMode="decimal"
                    pattern="(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?"
                    required
                    disabled={selected?.remaining_value == null}
                  />
                </Field>
                <Field
                  label={t("salesReasonCategory")}
                  error={fieldError("salesAdjustmentReasonInvalid")}
                >
                  <select
                    className={controlClass}
                    value={code}
                    onChange={(e) => setCode(e.target.value as typeof code)}
                  >
                    <option value="return_confirmed">{t("salesReturn")}</option>
                    <option value="pricing_correction">{t("reasonPricingDiscrepancy")}</option>
                    <option value="goodwill">{t("salesValueCredit")}</option>
                    <option value="other">{t("reasonOther")}</option>
                  </select>
                </Field>
                <ReasonField
                  value={reason}
                  onChange={setReason}
                  error={fieldError("salesReasonInvalid")}
                />
                <Field
                  label={t("salesReference")}
                  error={fieldError("salesAdjustmentReferenceInvalid")}
                >
                  <input
                    className={controlClass}
                    value={reference}
                    maxLength={120}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </Field>
              </fieldset>
              <SalesError
                message={
                  error &&
                  [
                    "salesAdjustmentLineInvalid",
                    "salesAdjustmentUnitsInvalid",
                    "salesAdjustmentValueInvalid",
                    "salesAdjustmentReasonInvalid",
                    "salesReasonInvalid",
                    "salesAdjustmentReferenceInvalid",
                  ].includes(error)
                    ? undefined
                    : error
                }
              />
              <AsyncButton
                className={buttonClass}
                type="submit"
                pending={command.pending}
                pendingLabel={t("saving")}
                disabled={query.isError}
              >
                {t("saveChanges")}
              </AsyncButton>
            </form>
          )}
        </>
      )}
      {reversing && (
        <Reversal
          orderId={orderId}
          original={reversing}
          onClose={() => setReversing(null)}
          onSaved={() => setSaved("salesReversalSaved")}
        />
      )}
    </section>
  );
}
function Reversal({
  orderId,
  original,
  onClose,
  onSaved,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  orderId: number;
  original: AdjustmentHistory["items"][number];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, language } = useLanguage();
  const [reason, setReason] = useState("");
  const [reasonInvalid, setReasonInvalid] = useState(false);
  const operation = useRef(crypto.randomUUID());
  const command = useSalesCommand();
  const sealed = useRef("");
  const uncertain = command.error === "salesUnknownOutcome";
  const reasonError = reasonInvalid || command.error === "salesReasonInvalid";
  return (
    <Dialog
      title={`${t("salesReversal")} #${original.id}`}
      closeLabel={t("close")}
      onClose={() => {
        if (!command.pending && !uncertain) onClose();
      }}
    >
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!uncertain && (reason.trim().length < 10 || reason.trim().length > 500)) {
            setReasonInvalid(true);
            return;
          }
          sealed.current = uncertain ? sealed.current : reason.trim();
          void command.run(
            "sales.adjustments.manage",
            (signal) =>
              reverseAdjustment(
                orderId,
                original.id,
                { reason: sealed.current, operation_id: operation.current },
                signal,
              ),
            () => {
              onSaved();
              onClose();
            },
          );
        }}
      >
        <p className="text-sm">{t("salesReportOnly")}</p>
        <p>
          {original.currency} {exactNumber(original.value_reduction, language, 2)} ·{" "}
          {original.selling_units_reduction} {t("salesUnits")}
        </p>
        <ReasonField
          value={reason}
          onChange={(value) => {
            setReason(value);
            setReasonInvalid(false);
            command.clearError();
          }}
          disabled={command.pending || uncertain}
          error={reasonError ? "salesReasonInvalid" : undefined}
        />
        <SalesError message={reasonError ? null : command.error} />
        <AsyncButton
          className={buttonClass}
          type="submit"
          pending={command.pending}
          pendingLabel={t("saving")}
        >
          {t("confirm")}
        </AsyncButton>
      </form>
    </Dialog>
  );
}
