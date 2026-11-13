import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  Pagination,
  useEffectiveAccess,
  useLanguage,
  type TranslationKey,
} from "@alphatrade/shared";
import { getAccessTokenClaims, useAuth } from "@alphatrade/shared/auth";
import { RequestError } from "@alphatrade/shared/api";
import {
  executeReturn,
  getPhysicalReturn,
  getPhysicalReturns,
  getReturnReceipts,
  type ReturnCommand,
  type ReturnResult,
} from "@/api/physicalReturns";
import PhysicalReturnForm, { actionLabel, type ReturnFormScope } from "./PhysicalReturnForm";
import {
  button,
  canRetainInventoryRead,
  denied,
  InventoryError,
  UnitBasis,
} from "../inventory/inventoryUi";

type Saved = {
  command: ReturnCommand;
  attempted: boolean;
  rejected: boolean;
  error?: TranslationKey;
  requestId?: string | null;
  row?: number;
};
const fieldMessages: Partial<Record<string, TranslationKey>> = {
  reason: "inventoryReceiptReasonInvalid",
  reference: "inventoryReceiptReferenceInvalid",
  claim_id: "physicalReturnSelectClaims",
  claim_item_id: "physicalReturnSelectClaims",
  lines: "physicalReturnSelectLine",
  return_line_id: "physicalReturnSelectLine",
  receipt_line_id: "physicalReturnSelectLine",
  quantity: "physicalReturnQuantityInvalid",
  restock_quantity: "inventoryCountQuantityInvalid",
  write_off_quantity: "inventoryCountQuantityInvalid",
  location_id: "physicalReturnChooseBin",
  expected_version: "physicalReturnStateChanged",
  expected_balance_version: "physicalReturnStateChanged",
  waive_unreceived: "physicalReturnWaiverRequired",
};
const rejectionMessages: Partial<Record<string, TranslationKey>> = {
  RETURN_ORDER_NOT_DELIVERED: "physicalReturnDeliveryRequired",
  RETURN_CLAIM_INVALID: "physicalReturnClaimHelp",
  RETURN_CLAIM_LINE_INVALID: "physicalReturnClaimHelp",
  RETURN_ALREADY_AUTHORIZED: "physicalReturnNotEligible",
  RETURN_LINE_INVALID: "physicalReturnSelectLine",
  RETURN_QUANTITY_EXCEEDED: "physicalReturnCapacityChanged",
  RETURN_DISPOSITION_EXCEEDED: "physicalReturnDispositionLimit",
  RETURN_UNIT_BASIS_MISMATCH: "physicalReturnBasisChanged",
  RETURN_WAIVER_REQUIRED: "physicalReturnWaiverRequired",
  RETURN_NOT_INSPECTED: "physicalReturnNotInspected",
  RETURN_ALREADY_RECEIVED: "physicalReturnCancelBlocked",
  RETURN_TERMINAL: "physicalReturnStateChanged",
  VERSION_CONFLICT: "physicalReturnStateChanged",
  SELF_APPROVAL_FORBIDDEN: "physicalReturnIndependent",
  FULFILLMENT_UNKNOWN: "physicalReturnUnknown",
  LOCATION_INVALID: "physicalReturnChooseBin",
  RETURN_LOCATION_INVALID: "physicalReturnChooseBin",
  INVENTORY_NOT_INITIALIZED: "physicalReturnBasisChanged",
  INVENTORY_DISABLED: "inventoryTrackingDisabled",
  RESOURCE_NOT_FOUND: "inventoryReadNotFound",
};
type Props = {
  orderId: number;
  onDirtyChange?: (dirty: boolean) => void;
  productNames?: Record<string, string | null>;
};
export default function PhysicalReturnsPanel(props: Props) {
  const access = useEffectiveAccess();
  const client = useQueryClient();
  const { user } = useAuth();
  const support = Boolean(getAccessTokenClaims().support_session_id);
  const readable = access.state === "ready" && access.can("orders.read");
  const manage = readable && !support && access.can("orders.manage");
  const receive = manage && access.can("inventory.adjust");
  const inspect = manage && access.can("inventory.approve");
  const context = JSON.stringify([
    access.principalKey,
    access.state,
    access.data?.access_version,
    readable,
    manage,
    receive,
    inspect,
    support,
  ]);
  const previous = useRef(context);
  useEffect(() => {
    if (previous.current === context) return;
    void client.cancelQueries({ queryKey: ["admin", "physicalReturns", previous.current] });
    client.removeQueries({ queryKey: ["admin", "physicalReturns", previous.current] });
    previous.current = context;
  }, [client, context]);
  if (!readable) return null;
  return (
    <Returns
      key={`${context}:${props.orderId}`}
      {...props}
      context={context}
      actor={String(user?.id ?? "")}
      manage={manage}
      receive={receive}
      inspect={inspect}
    />
  );
}
function Returns({
  orderId,
  context,
  actor,
  manage,
  receive,
  inspect,
  onDirtyChange,
  productNames = {},
}: Props & {
  context: string;
  actor: string;
  manage: boolean;
  receive: boolean;
  inspect: boolean;
}) {
  const { t, formatDate } = useLanguage();
  const client = useQueryClient();
  const prefix = useMemo(
    () => ["admin", "physicalReturns", context, orderId] as const,
    [context, orderId],
  );
  const pendingKey = useMemo(() => [...prefix, "pending"] as const, [prefix]);
  const retained = useQuery<Saved | null>({
    queryKey: pendingKey,
    queryFn: skipToken,
    enabled: false,
    initialData: null,
    gcTime: Infinity,
  });
  const [saved, setSaved] = useState<Saved | null>(() => retained.data ?? null);
  const [page, setPage] = useState(1);
  const [receiptPage, setReceiptPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState<ReturnFormScope | null>(null);
  const [formDirty, setFormDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    response: ReturnResult;
    message: TranslationKey;
  } | null>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const mounted = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const active = useRef(false);
  const list = useQuery({
    queryKey: [...prefix, "list", page],
    queryFn: ({ signal }) => getPhysicalReturns(orderId, page, signal),
    enabled: !forbidden,
    retry: false,
    gcTime: 0,
  });
  const detail = useQuery({
    queryKey: [...prefix, "detail", selected],
    queryFn: ({ signal }) => getPhysicalReturn(selected!, signal),
    enabled: Boolean(selected) && !forbidden,
    retry: false,
    gcTime: 0,
  });
  const receipts = useQuery({
    queryKey: [...prefix, "receipts", selected, receiptPage],
    queryFn: ({ signal }) => getReturnReceipts(selected!, receiptPage, signal),
    enabled: Boolean(selected) && !forbidden,
    retry: false,
    gcTime: 0,
  });
  const failClosed = useCallback(() => {
    setForbidden(true);
    controller.current?.abort();
    setSaved(null);
    setForm(null);
    setResult(null);
    void client.cancelQueries({ queryKey: prefix });
    client.removeQueries({ queryKey: prefix });
  }, [client, prefix]);
  const accessError = [list.error, detail.error, receipts.error].find(denied);
  useEffect(() => {
    if (accessError) failClosed();
  }, [accessError, failClosed]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  const dirty = Boolean(saved || formDirty || busy);
  useEffect(() => {
    onDirtyChange?.(dirty);
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    if (dirty) window.addEventListener("beforeunload", warn);
    return () => {
      onDirtyChange?.(false);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (result && !busy) resultHeading.current?.focus();
  }, [result, busy]);
  useEffect(() => {
    if (saved && !saved.attempted) previewHeading.current?.focus();
  }, [saved]);
  useEffect(() => {
    if (saved?.error && !busy) feedback.current?.focus();
  }, [saved?.error, busy]);
  useEffect(() => {
    if (returnFocus.current && !form && !saved) {
      returnFocus.current = false;
      panelHeading.current?.focus();
    }
  }, [form, saved]);
  function save(value: Saved | null) {
    setSaved(value);
    if (value) client.setQueryData(pendingKey, value);
    else client.removeQueries({ queryKey: pendingKey, exact: true });
  }
  async function submit() {
    if (!saved || active.current || forbidden) return;
    active.current = true;
    setBusy(true);
    save({ ...saved, attempted: true, error: undefined, requestId: undefined, row: undefined });
    const abort = new AbortController();
    controller.current = abort;
    try {
      const response = await executeReturn(saved.command, abort.signal);
      if (!mounted.current || abort.signal.aborted) return;
      save(null);
      setForm(null);
      setFormDirty(false);
      const message =
        "restock_quantity" in response
          ? "physicalReturnInspectionRecorded"
          : "received_by" in response
            ? "physicalReturnReceiptRecorded"
            : "action" in response
              ? response.status === "closed"
                ? "physicalReturnCloseRecorded"
                : "physicalReturnCancelRecorded"
              : "physicalReturnAuthorizationRecorded";
      setResult({ response, message });
      if (saved.command.action === "authorize" && "id" in response) setSelected(response.id);
      await client.invalidateQueries({
        queryKey: prefix,
        predicate: (query) => query.queryKey.at(-1) !== "pending",
      });
    } catch (cause) {
      if (!mounted.current || abort.signal.aborted) return;
      if (denied(cause)) failClosed();
      else {
        const error = cause instanceof RequestError ? cause : undefined;
        const rejected = Boolean(error && [400, 404, 409, 422].includes(error.status));
        const fieldError = error?.fieldErrors.find(({ field }) =>
          Object.hasOwn(fieldMessages, field),
        );
        const mapped =
          error?.code && Object.hasOwn(rejectionMessages, error.code)
            ? rejectionMessages[error.code]
            : undefined;
        save({
          ...saved,
          attempted: true,
          rejected,
          error: rejected
            ? ((fieldError && fieldMessages[fieldError.field]) ??
              mapped ??
              "physicalReturnRejected")
            : "physicalReturnUncertain",
          requestId: error?.requestId,
          row: rejected ? fieldError?.row : undefined,
        });
      }
    } finally {
      active.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function open(scope: ReturnFormScope) {
    if (saved || busy) return;
    setResult(null);
    setForm(scope);
  }
  const listData = canRetainInventoryRead(list.error) ? list.data : undefined;
  const record = canRetainInventoryRead(detail.error) ? detail.data : undefined;
  const receiptData = canRetainInventoryRead(receipts.error) ? receipts.data : undefined;
  const canAct = Boolean(
    record &&
    detail.isSuccess &&
    !detail.isFetching &&
    !detail.isError &&
    !form &&
    !saved &&
    !busy &&
    !["closed", "cancelled"].includes(record.status),
  );
  const received = record?.lines.reduce((sum, row) => sum + row.received_quantity, 0) ?? 0;
  const disposed = record?.lines.reduce((sum, row) => sum + row.disposed_quantity, 0) ?? 0;
  if (accessError) return <InventoryError error={accessError} />;
  if (forbidden) return <p role="alert">{t("accessForbidden")}</p>;
  return (
    <section
      className="min-w-0 space-y-3 rounded-xl border border-slate-200 p-3 sm:p-4"
      aria-busy={busy}
      aria-label={t("physicalReturnTitle")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 ref={panelHeading} tabIndex={-1} className="font-semibold">
          {t("physicalReturnTitle")}
        </h3>
        <button
          className={button}
          type="button"
          disabled={
            busy ||
            Boolean(form || saved) ||
            list.isFetching ||
            detail.isFetching ||
            receipts.isFetching
          }
          onClick={() => void client.invalidateQueries({ queryKey: prefix })}
        >
          {t("refresh")}
        </button>
      </div>
      <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        {t("physicalReturnFinancialNotice")}
      </p>
      <InventoryError error={list.error} stale={Boolean(listData)} />
      {list.isPending && <p role="status">{t("loading")}</p>}
      {receive && !form && !saved && (
        <button
          className={button}
          type="button"
          disabled={busy || !list.isSuccess || list.isError}
          onClick={() => open({ action: "authorize" })}
        >
          {t("physicalReturnAuthorize")}
        </button>
      )}
      {!list.isError && listData?.rows.length === 0 && <p>{t("physicalReturnEmpty")}</p>}
      {listData?.rows.map((row) => (
        <div
          className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3"
          key={row.id}
        >
          <p className="break-words text-sm">
            #{row.id} · {t(returnStatus[row.status])} ·{" "}
            {t("physicalReturnClaim", { id: row.claim_id })} · {formatDate(row.created_at)}
          </p>
          <button
            type="button"
            className={button}
            disabled={busy || Boolean(saved) || formDirty}
            aria-pressed={selected === row.id}
            onClick={() => {
              setSelected(row.id);
              setReceiptPage(1);
              setForm(null);
              setResult(null);
            }}
          >
            {t("physicalReturnOpen", { id: row.id })}
          </button>
        </div>
      ))}
      {listData && (
        <Pagination
          page={page}
          pageSize={listData.limit}
          totalCount={listData.total_count}
          disabled={busy || Boolean(saved) || formDirty || list.isFetching}
          onPageChange={setPage}
        />
      )}
      <InventoryError error={detail.error} stale={Boolean(record)} />
      {selected && detail.isPending && <p role="status">{t("loading")}</p>}
      {record && (
        <div className="space-y-3 rounded-xl border border-slate-200 p-3">
          <h4 className="font-semibold">
            {t("physicalReturnVersion", { id: record.id, version: record.version })} ·{" "}
            {t(returnStatus[record.status])}
          </h4>
          {record.lines.map((line) => (
            <div className="min-w-0 space-y-1 border-b border-slate-200 pb-3 text-sm" key={line.id}>
              <p className="break-words">
                {productNames[line.product_id] ?? `#${line.product_id}`}
              </p>
              <UnitBasis row={line} />
              <p>
                {t("physicalReturnQuantities", {
                  authorized: line.authorized_quantity,
                  received: line.received_quantity,
                  remaining: line.authorized_quantity - line.received_quantity,
                  disposed: line.disposed_quantity,
                })}
              </p>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {receive && (
              <button
                className={button}
                type="button"
                disabled={
                  !canAct ||
                  record.lines.every((line) => line.received_quantity === line.authorized_quantity)
                }
                onClick={() => open({ action: "receive", record })}
              >
                {t("physicalReturnReceive")}
              </button>
            )}
            {manage && (
              <button
                className={button}
                type="button"
                disabled={!canAct || received !== disposed}
                onClick={() => open({ action: "close", record })}
              >
                {t("physicalReturnClose")}
              </button>
            )}
            {manage && received === 0 && (
              <button
                className={button}
                type="button"
                disabled={!canAct}
                onClick={() => open({ action: "cancel", record })}
              >
                {t("physicalReturnCancel")}
              </button>
            )}
          </div>
          {received !== disposed && <p className="text-sm">{t("physicalReturnNotInspected")}</p>}
          <h5 className="font-semibold">{t("physicalReturnReceiptHistory")}</h5>
          <InventoryError error={receipts.error} stale={Boolean(receiptData)} />
          {receipts.isPending && <p role="status">{t("loading")}</p>}
          {!receipts.isError && receiptData?.rows.length === 0 && (
            <p>{t("physicalReturnNoReceipts")}</p>
          )}
          {receiptData?.rows.map((line) => (
            <div className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm" key={line.id}>
              <p className="break-words">
                {t("physicalReturnReceiptRemaining", {
                  id: line.receipt_id,
                  count: line.quantity - line.disposed_quantity,
                })}{" "}
                · {line.reference}
              </p>
              <p>
                {t("physicalReturnReceiver", { id: line.received_by })} ·{" "}
                {formatDate(line.received_at)} · {t("physicalReturnBin", { id: line.location_id })}
              </p>
              <UnitBasis row={line} />
              {inspect &&
                (line.received_by === actor ? (
                  <p>{t("physicalReturnIndependent")}</p>
                ) : (
                  <button
                    className={button}
                    type="button"
                    disabled={
                      !canAct ||
                      receipts.isFetching ||
                      receipts.isError ||
                      line.disposed_quantity === line.quantity
                    }
                    onClick={() => open({ action: "inspect", record, receipt: line })}
                  >
                    {t("physicalReturnInspect")}
                  </button>
                ))}
            </div>
          ))}
          {receiptData && (
            <Pagination
              page={receiptPage}
              pageSize={receiptData.limit}
              totalCount={receiptData.total_count}
              disabled={busy || Boolean(saved) || formDirty || receipts.isFetching}
              onPageChange={setReceiptPage}
            />
          )}
        </div>
      )}
      {form && !saved && (
        <>
          <PhysicalReturnForm
            key={form.action}
            scope={form}
            orderId={orderId}
            context={context}
            productNames={productNames}
            onPrepare={(command) => save({ command, attempted: false, rejected: false })}
            onDirtyChange={setFormDirty}
            onForbidden={failClosed}
          />
          <button
            className={button}
            type="button"
            onClick={() => {
              if (formDirty) setDiscard(true);
              else {
                returnFocus.current = true;
                setForm(null);
              }
            }}
          >
            {t("cancel")}
          </button>
        </>
      )}
      {saved && (
        <div className="space-y-3 rounded-xl border border-slate-300 p-3">
          <h4 tabIndex={-1} ref={previewHeading} className="font-semibold">
            {t("physicalReturnReview")}: {t(actionLabel[saved.command.action])}
          </h4>
          <p className="break-words text-sm">
            {t("physicalReturnOperation", { id: saved.command.body.operation_id })}
          </p>
          {saved.command.action === "receive" && (
            <p className="break-words text-sm">
              {t("physicalReturnReference")}: {saved.command.body.reference}
            </p>
          )}
          {"expected_version" in saved.command.body && (
            <p className="text-sm">
              {t("physicalReturnVersion", {
                id: saved.command.target,
                version: saved.command.body.expected_version,
              })}
            </p>
          )}
          <p className="whitespace-pre-wrap break-words text-sm">{saved.command.body.reason}</p>
          {"lines" in saved.command.body &&
            saved.command.body.lines.map((line, index) => (
              <p className="text-sm" key={index}>
                #{"claim_item_id" in line ? line.claim_item_id : line.return_line_id} ·{" "}
                {line.quantity}
                {"location_id" in line ? ` · #${line.location_id}` : ""}
              </p>
            ))}
          {saved.command.action === "inspect" && (
            <p className="text-sm">
              {t("physicalReturnRestockQuantity")}: {saved.command.body.restock_quantity} ·{" "}
              {t("physicalReturnWriteOffQuantity")}: {saved.command.body.write_off_quantity}
            </p>
          )}
          {saved.command.action === "close" && saved.command.body.waive_unreceived && (
            <p className="text-sm">{t("physicalReturnWaiverReview")}</p>
          )}
          {saved.error && !busy && (
            <p ref={feedback} role="alert" tabIndex={-1} className="break-words text-sm">
              {typeof saved.row === "number" &&
              Number.isInteger(saved.row) &&
              saved.row >= 1 &&
              saved.row <= 100
                ? t("inventoryAdjustmentLineError", { row: saved.row, message: t(saved.error) })
                : t(saved.error)}
              {saved.requestId && <> {t("readFailureReference", { requestId: saved.requestId })}</>}
            </p>
          )}
          <button
            className={button}
            type="button"
            disabled={busy || saved.rejected}
            onClick={() => void submit()}
          >
            {t(saved.attempted ? "physicalReturnRetry" : "physicalReturnConfirm")}
          </button>
          {(!saved.attempted || saved.rejected) && (
            <button
              className={button}
              type="button"
              disabled={busy}
              onClick={() => {
                returnFocus.current = true;
                save(null);
                setForm(null);
                setFormDirty(false);
                void client.invalidateQueries({ queryKey: prefix });
              }}
            >
              {t("physicalReturnNewPreview")}
            </button>
          )}
        </div>
      )}
      {result && (
        <div role="status" className="space-y-2 rounded-xl border border-green-200 p-3">
          <h4 ref={resultHeading} tabIndex={-1}>
            {t(result.message)}
          </h4>
          <p className="break-words text-sm">
            {t("physicalReturnOperation", { id: result.response.operation_id })}
          </p>
          {"restock_quantity" in result.response && (
            <p>
              {t("physicalReturnInspectionAmounts", {
                restock: result.response.restock_quantity,
                writeoff: result.response.write_off_quantity,
              })}
            </p>
          )}
          {"command_id" in result.response && (
            <p>{t("physicalReturnCommand", { id: result.response.command_id })}</p>
          )}
        </div>
      )}
      {discard && (
        <Dialog
          title={t("physicalReturnDiscardTitle")}
          closeLabel={t("close")}
          onClose={() => setDiscard(false)}
        >
          <p>{t("physicalReturnDiscardHelp")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={button} type="button" onClick={() => setDiscard(false)}>
              {t("cancel")}
            </button>
            <button
              className={button}
              type="button"
              onClick={() => {
                returnFocus.current = true;
                setDiscard(false);
                setForm(null);
                setFormDirty(false);
              }}
            >
              {t("discardChanges")}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
const returnStatus = {
  authorized: "physicalReturnAuthorized",
  receiving: "physicalReturnReceiving",
  received: "physicalReturnReceived",
  closed: "physicalReturnClosed",
  cancelled: "salesCancelled",
} as const;
