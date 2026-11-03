import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  previewCatalogBulkEdit,
  type BulkChanges,
  type BulkPreview,
  type SelectedCatalogProduct,
} from "@/api/catalogImports";
import { getBalances, type InventoryLocation } from "@/api/inventory";
import { button, control, reasonKeys } from "../inventory/inventoryUi";
import LocationPicker from "../inventory/LocationPicker";
import { colomboInputToUtc } from "../scheduledOfferForm";
import { emptyPlan, useReviewedPlanRecovery } from "./useReviewedPlanRecovery";

type Field = keyof BulkChanges;
type FieldInfo = {
  key: Field;
  label: TranslationKey;
  kind: "text" | "money" | "number" | "boolean" | "datetime" | "ids";
  permission:
    "catalog.write" | "catalog.prices.write" | "inventory.adjust" | "inventory.alerts.manage";
  nullable?: boolean;
};
const fields: FieldInfo[] = [
  { key: "name", label: "productName", kind: "text", permission: "catalog.write" },
  { key: "description", label: "productDescription", kind: "text", permission: "catalog.write" },
  { key: "category", label: "category", kind: "text", permission: "catalog.write" },
  {
    key: "additional_category_ids",
    label: "bulkAdditionalIds",
    kind: "ids",
    permission: "catalog.write",
  },
  { key: "price", label: "price", kind: "money", permission: "catalog.prices.write" },
  {
    key: "old_price",
    label: "oldPriceLabel",
    kind: "money",
    permission: "catalog.prices.write",
    nullable: true,
  },
  {
    key: "offer_price",
    label: "offerPrice",
    kind: "money",
    permission: "catalog.prices.write",
    nullable: true,
  },
  {
    key: "offer_starts_at",
    label: "offerStartsAt",
    kind: "datetime",
    permission: "catalog.prices.write",
    nullable: true,
  },
  {
    key: "offer_ends_at",
    label: "offerEndsAt",
    kind: "datetime",
    permission: "catalog.prices.write",
    nullable: true,
  },
  { key: "badge", label: "badge", kind: "text", permission: "catalog.write", nullable: true },
  { key: "featured_rank", label: "featuredRank", kind: "number", permission: "catalog.write" },
  { key: "minimum_order", label: "minimumOrder", kind: "number", permission: "catalog.write" },
  { key: "order_increment", label: "orderIncrement", kind: "number", permission: "catalog.write" },
  {
    key: "low_stock_threshold",
    label: "lowStockThreshold",
    kind: "number",
    permission: "inventory.alerts.manage",
    nullable: true,
  },
  {
    key: "max_quantity",
    label: "maxQuantity",
    kind: "number",
    permission: "catalog.write",
    nullable: true,
  },
  {
    key: "show_stock_to_buyers",
    label: "showStockToBuyers",
    kind: "boolean",
    permission: "inventory.adjust",
  },
  { key: "active", label: "active", kind: "boolean", permission: "catalog.write" },
];
type Draft = { value: string; clear: boolean };
type Line = {
  product_id: string;
  location_id: string;
  expected_balance_version: number;
  name: string;
  path: string;
  hand: string;
  nonSellable: string;
};
type Mode = "catalog" | "inventory_proposals";

function buildChanges(drafts: Partial<Record<Field, Draft>>): BulkChanges | null {
  const output: Record<string, string | string[] | number | boolean | null> = {};
  for (const field of fields) {
    const draft = drafts[field.key];
    if (!draft) continue;
    if (draft.clear) {
      if (!field.nullable) return null;
      output[field.key] = null;
      continue;
    }
    const value = draft.value.trim();
    if (value.includes("\0")) return null;
    if (field.kind === "money") {
      if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value)) return null;
      if (field.key !== "old_price" && Number(value) <= 0) return null;
      output[field.key] = value;
    } else if (field.kind === "number") {
      if (!/^\d+$/.test(value)) return null;
      const number = Number(value);
      if (
        !Number.isSafeInteger(number) ||
        number > 2147483647 ||
        number < (field.key === "featured_rank" || field.key === "low_stock_threshold" ? 0 : 1)
      )
        return null;
      output[field.key] = number;
    } else if (field.kind === "boolean") {
      if (value !== "true" && value !== "false") return null;
      output[field.key] = value === "true";
    } else if (field.kind === "datetime") {
      const timestamp = colomboInputToUtc(value);
      if (!timestamp) return null;
      output[field.key] = timestamp;
    } else if (field.kind === "ids") {
      const ids = value ? value.split(",").map((id) => id.trim()) : [];
      if (
        ids.length > 100 ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n)
      )
        return null;
      output[field.key] = ids;
    } else {
      if (!value && field.key !== "description") return null;
      output[field.key] = value;
    }
  }
  const offer = ["offer_price", "offer_starts_at", "offer_ends_at"];
  if (offer.some((key) => key in output) && !offer.every((key) => key in output)) return null;
  return Object.keys(output).length ? (output as BulkChanges) : null;
}

function integerDelta(value: string): number | null {
  if (!/^-?\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && Math.abs(number) <= 2147483647 ? number : null;
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function displayBalance(value: unknown, t: ReturnType<typeof useLanguage>["t"]): string {
  if (typeof value !== "object" || value === null) return "—";
  const balance = value as Record<string, unknown>;
  return [
    `${t("inventoryOnHand")}: ${displayValue(balance.on_hand)}`,
    `${t("inventoryReserved")}: ${displayValue(balance.reserved)}`,
    `${t("inventoryNonSellable")}: ${displayValue(balance.non_sellable)}`,
    `${t("inventoryAvailable")}: ${displayValue(balance.available)}`,
  ].join(" · ");
}

export default function CatalogBulkEditDialog({
  open,
  selected,
  onClose,
  onComplete,
  onPendingChange,
  onDenied,
}: {
  open: boolean;
  selected: SelectedCatalogProduct[];
  onClose: () => void;
  onComplete: () => void;
  onPendingChange: (value: boolean) => void;
  onDenied?: () => void;
}) {
  const { t } = useLanguage();
  const client = useQueryClient();
  const {
    access,
    canUse,
    scope,
    loadedScope,
    saved,
    savedRef,
    busy,
    busyRef,
    persist,
    beginRequest,
    current,
    finish,
    deny,
    runCommit,
    readPage,
  } = useReviewedPlanRecovery({
    namespace: "catalog-bulk-edit",
    open,
    onClose,
    onComplete,
    onDenied,
  });
  const [mode, setMode] = useState<Mode>("catalog");
  const [drafts, setDrafts] = useState<Partial<Record<Field, Draft>>>({});
  const [reason, setReason] = useState("");
  const [reasonCode, setReasonCode] =
    useState<Extract<BulkPreview, { mode: "inventory_proposals" }>["reason_code"]>(
      "audit_correction",
    );
  const [productId, setProductId] = useState("");
  const [location, setLocation] = useState<InventoryLocation | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const previousScope = useRef(scope);
  useEffect(() => {
    if (previousScope.current !== scope) {
      void client.cancelQueries({ queryKey: ["admin", "bulk-balances", previousScope.current] });
      client.removeQueries({ queryKey: ["admin", "bulk-balances", previousScope.current] });
      previousScope.current = scope;
    }
    setDrafts({});
    setReason("");
    setProductId("");
    setLocation(null);
    setLines([]);
    setConfirmed(false);
    setMode("catalog");
  }, [client, scope]);
  useEffect(() => onPendingChange(Boolean(saved.pending)), [onPendingChange, saved.pending]);
  useEffect(() => {
    if (open && saved.message) messageRef.current?.focus();
  }, [open, saved.message]);
  useEffect(() => {
    setLines((previous) =>
      previous.filter((line) => selected.some((item) => item.product_id === line.product_id)),
    );
  }, [selected]);

  const selectedProduct = selected.find((item) => item.product_id === productId);
  const balance = useQuery({
    queryKey: ["admin", "bulk-balances", scope, productId, location?.id],
    queryFn: ({ signal }) =>
      getBalances({ product_id: productId, location_id: location!.id, limit: 25 }, signal),
    enabled:
      open &&
      canUse &&
      access.can("inventory.adjust") &&
      mode === "inventory_proposals" &&
      Boolean(selectedProduct && location) &&
      !saved.plan,
    retry: false,
    gcTime: 0,
  });
  const balanceDenied =
    balance.error instanceof RequestError && [401, 403].includes(balance.error.status);
  const denyRef = useRef(deny);
  denyRef.current = deny;
  useEffect(() => {
    if (balanceDenied) denyRef.current();
  }, [balanceDenied]);
  const balanceRow = balance.data?.rows.find(
    (row) => row.product_id === productId && row.location_id === location?.id,
  );
  const canAddLine = Boolean(
    selectedProduct?.active &&
    selectedProduct.inventoryInitialized &&
    location &&
    !location.is_system_unallocated &&
    balance.data &&
    !balance.isFetching &&
    !balance.isError &&
    lines.length < 100 &&
    !lines.some((line) => line.product_id === productId && line.location_id === location.id),
  );

  function addLine() {
    if (!canAddLine || !selectedProduct || !location) return;
    setLines((previous) => [
      ...previous,
      {
        product_id: selectedProduct.product_id,
        location_id: location.id,
        expected_balance_version: balanceRow?.balance_version ?? 0,
        name: `${selectedProduct.name} · ${selectedProduct.sku}`,
        path: location.path.join(" / "),
        hand: "0",
        nonSellable: "0",
      },
    ]);
  }
  async function preview() {
    if (busyRef.current || savedRef.current.pending) return;
    const cleanReason = reason.trim();
    if (cleanReason.length < 10 || cleanReason.length > 500 || cleanReason.includes("\0")) {
      persist({ ...savedRef.current, message: "bulkInvalid" });
      return;
    }
    let body: BulkPreview;
    if (mode === "catalog") {
      const changes = buildChanges(drafts);
      if (!changes || !selected.length || selected.some((item) => !item.expected_updated_at)) {
        persist({ ...savedRef.current, message: "bulkInvalid" });
        return;
      }
      body = {
        mode,
        reason: cleanReason,
        changes,
        products: selected.map(({ product_id, expected_updated_at }) => ({
          product_id,
          expected_updated_at,
        })),
      };
    } else {
      const prepared = lines.map((line) => ({
        product_id: line.product_id,
        location_id: line.location_id,
        expected_balance_version: line.expected_balance_version,
        delta_on_hand: integerDelta(line.hand),
        delta_non_sellable: integerDelta(line.nonSellable),
      }));
      if (
        !prepared.length ||
        prepared.some(
          (line) =>
            line.delta_on_hand === null ||
            line.delta_non_sellable === null ||
            !selected.some((item) => item.product_id === line.product_id) ||
            (line.delta_on_hand === 0 && line.delta_non_sellable === 0),
        )
      ) {
        persist({ ...savedRef.current, message: "bulkInvalid" });
        return;
      }
      body = {
        mode,
        reason: cleanReason,
        reason_code: reasonCode,
        lines: prepared as Extract<BulkPreview, { mode: "inventory_proposals" }>["lines"],
      };
    }
    const controller = beginRequest();
    try {
      const plan = await previewCatalogBulkEdit(body, controller.signal);
      if (!current(controller)) return;
      setConfirmed(false);
      persist({ ...emptyPlan(), plan });
    } catch (error) {
      if (!current(controller)) return;
      if (error instanceof RequestError && [401, 403].includes(error.status)) deny();
      else
        persist({
          ...savedRef.current,
          message:
            error instanceof RequestError && error.code === "EMPTY_BULK_EDIT"
              ? "bulkNothingChanged"
              : error instanceof RequestError && error.status === 409
                ? "importStale"
                : "bulkInvalid",
        });
    } finally {
      finish(controller);
    }
  }
  if (!open || loadedScope !== scope) return null;
  if (!canUse)
    return (
      <Dialog title={t("bulkEditTitle")} closeLabel={t("close")} onClose={onClose}>
        <p role="status">{t(access.state === "unavailable" ? "unableLoad" : "importDenied")}</p>
      </Dialog>
    );
  const plan = saved.plan;
  const pages = plan ? Math.max(1, Math.ceil(plan.row_count / plan.limit)) : 1;
  const modeText =
    plan?.kind === "inventory_proposals" ? t("bulkInventoryMode") : t("bulkCatalogMode");
  const noErrors = Boolean(plan && !plan.error_count && !plan.action_counts.invalid);
  return (
    <Dialog
      title={t("bulkEditTitle")}
      closeLabel={t("close")}
      onClose={onClose}
      contentClassName="max-h-[75vh] overflow-y-auto"
    >
      <div className="min-w-0 space-y-4 text-sm text-slate-800">
        <p>{t("bulkIntro")}</p>
        {saved.message && (
          <p
            className="rounded-xl border border-slate-300 p-3"
            role={saved.message === "importSuccess" ? "status" : "alert"}
            ref={messageRef}
            tabIndex={-1}
          >
            {saved.message === "importSuccess" && saved.receipt?.outcome === "pending_approval"
              ? t("bulkProposalSubmitted", { id: saved.receipt.proposal_id ?? "—" })
              : saved.message === "importSuccess"
                ? t("bulkCatalogApplied")
                : t(saved.message)}
          </p>
        )}
        {!plan && !saved.pending && (
          <div className="space-y-4">
            <p>{t("bulkSelectedCount", { count: selected.length })}</p>
            <label className="block space-y-1">
              {t("bulkChooseMode")}
              <select
                className={control}
                value={mode}
                onChange={(event) => setMode(event.target.value as Mode)}
              >
                <option value="catalog">{t("bulkCatalogMode")}</option>
                {access.can("inventory.adjust") && (
                  <option value="inventory_proposals">{t("bulkInventoryMode")}</option>
                )}
              </select>
            </label>
            <label className="block space-y-1">
              {t("inventoryReason")}
              <textarea
                className={control}
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            {mode === "catalog" ? (
              <fieldset className="space-y-3">
                <legend className="font-semibold">{t("bulkChooseFields")}</legend>
                <p>{t("bulkOfferHelp")}</p>
                {fields
                  .filter((field) => access.can(field.permission))
                  .map((field) => {
                    const draft = drafts[field.key];
                    return (
                      <div
                        key={field.key}
                        className="space-y-2 rounded-xl border border-slate-200 p-3"
                      >
                        <label className="flex min-h-11 items-center gap-3">
                          <input
                            type="checkbox"
                            checked={Boolean(draft)}
                            onChange={(event) =>
                              setDrafts((previous) => {
                                const next = { ...previous };
                                if (event.target.checked)
                                  next[field.key] = { value: "", clear: false };
                                else delete next[field.key];
                                return next;
                              })
                            }
                          />
                          {t(field.label)}
                        </label>
                        {draft && (
                          <>
                            {field.nullable && (
                              <label className="flex min-h-11 items-center gap-3">
                                <input
                                  type="checkbox"
                                  checked={draft.clear}
                                  onChange={(event) =>
                                    setDrafts((previous) => ({
                                      ...previous,
                                      [field.key]: { ...draft, clear: event.target.checked },
                                    }))
                                  }
                                />
                                {t("bulkClearValue")}
                              </label>
                            )}
                            {!draft.clear && (
                              <label className="block space-y-1">
                                <span className="sr-only">{t(field.label)}</span>
                                {field.kind === "boolean" ? (
                                  <select
                                    className={control}
                                    value={draft.value}
                                    onChange={(event) =>
                                      setDrafts((previous) => ({
                                        ...previous,
                                        [field.key]: { ...draft, value: event.target.value },
                                      }))
                                    }
                                  >
                                    <option value="">{t("bulkChooseOption")}</option>
                                    <option value="true">{t("bulkYes")}</option>
                                    <option value="false">{t("bulkNo")}</option>
                                  </select>
                                ) : (
                                  <input
                                    className={control}
                                    type={field.kind === "datetime" ? "datetime-local" : "text"}
                                    value={draft.value}
                                    onChange={(event) =>
                                      setDrafts((previous) => ({
                                        ...previous,
                                        [field.key]: { ...draft, value: event.target.value },
                                      }))
                                    }
                                  />
                                )}
                              </label>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
              </fieldset>
            ) : (
              <div className="space-y-3">
                <p>{t("inventoryProposalOnly")}</p>
                <p>{t("inventorySignedHelp")}</p>
                <label className="block space-y-1">
                  {t("bulkReasonCode")}
                  <select
                    className={control}
                    value={reasonCode}
                    onChange={(event) => setReasonCode(event.target.value as typeof reasonCode)}
                  >
                    {Object.entries(reasonKeys).map(([key, label]) => (
                      <option key={key} value={key}>
                        {t(label)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  {t("bulkChooseProduct")}
                  <select
                    className={control}
                    value={productId}
                    onChange={(event) => setProductId(event.target.value)}
                  >
                    <option value="">{t("bulkChooseOption")}</option>
                    {selected.map((item) => (
                      <option key={item.product_id} value={item.product_id}>
                        {item.name} · {item.sku}
                      </option>
                    ))}
                  </select>
                </label>
                <LocationPicker
                  context={scope}
                  disabled={!productId || busy}
                  initial={location ?? undefined}
                  onSelect={setLocation}
                  onForbidden={deny}
                />
                {selectedProduct &&
                  (!selectedProduct.active || !selectedProduct.inventoryInitialized) && (
                    <p role="status">{t("bulkInventoryUnavailable")}</p>
                  )}
                {balance.isFetching && <p role="status">{t("loading")}</p>}
                {balance.isError && !balanceDenied && (
                  <div role="alert">
                    <p>{t("inventoryUnavailable")}</p>
                    <button className={button} type="button" onClick={() => void balance.refetch()}>
                      {t("retry")}
                    </button>
                  </div>
                )}
                {balance.data &&
                  !balance.isFetching &&
                  (balanceRow ? (
                    <p>
                      {t("bulkBalance", {
                        onHand: balanceRow.on_hand,
                        available: balanceRow.available,
                        version: balanceRow.balance_version ?? 0,
                      })}
                    </p>
                  ) : (
                    <p>{t("bulkZeroBalance")}</p>
                  ))}
                <button
                  className={button}
                  type="button"
                  disabled={!canAddLine || busy}
                  onClick={addLine}
                >
                  {t("bulkAddBalance")}
                </button>
                {lines.length > 0 && <h2 className="font-semibold">{t("bulkLines")}</h2>}
                {lines.map((line, index) => (
                  <div
                    key={`${line.product_id}:${line.location_id}`}
                    className="space-y-2 rounded-xl border border-slate-200 p-3"
                  >
                    <p className="break-words font-semibold">
                      {line.name} · {line.path}
                    </p>
                    <label className="block space-y-1">
                      {t("inventoryHandDelta")}
                      <input
                        className={control}
                        inputMode="numeric"
                        value={line.hand}
                        onChange={(event) =>
                          setLines((previous) =>
                            previous.map((item, i) =>
                              i === index ? { ...item, hand: event.target.value } : item,
                            ),
                          )
                        }
                      />
                    </label>
                    <label className="block space-y-1">
                      {t("inventoryNsDelta")}
                      <input
                        className={control}
                        inputMode="numeric"
                        value={line.nonSellable}
                        onChange={(event) =>
                          setLines((previous) =>
                            previous.map((item, i) =>
                              i === index ? { ...item, nonSellable: event.target.value } : item,
                            ),
                          )
                        }
                      />
                    </label>
                    <button
                      className={button}
                      type="button"
                      onClick={() => setLines((previous) => previous.filter((_, i) => i !== index))}
                    >
                      {t("bulkRemoveLine")}
                    </button>
                  </div>
                ))}
              </div>
            )}
            <button className={button} type="button" disabled={busy} onClick={() => void preview()}>
              {busy ? t("loading") : t("bulkReview")}
            </button>
          </div>
        )}
        {plan && (
          <section className="space-y-3" aria-label={t("bulkReview")}>
            <h2 className="text-lg font-bold">{t("bulkReview")}</h2>
            <p className="break-words">
              {t("bulkReviewSummary", {
                count:
                  typeof plan.options.selected_product_count === "number"
                    ? plan.options.selected_product_count
                    : plan.row_count,
                mode: modeText,
                reason: String(plan.options.reason ?? "—"),
              })}
            </p>
            {plan.kind === "inventory_proposals" &&
              typeof plan.options.reason_code === "string" &&
              plan.options.reason_code in reasonKeys && (
                <p>
                  {t("bulkReasonCode")}:{" "}
                  {t(reasonKeys[plan.options.reason_code as keyof typeof reasonKeys])}
                </p>
              )}
            {plan.kind === "inventory_proposals" && <p>{t("inventoryProposalOnly")}</p>}
            <p>
              {plan.kind === "inventory_proposals"
                ? t("bulkProposalCount", {
                    count: plan.action_counts.inventory_proposal,
                    errors: plan.error_count,
                  })
                : t("importCounts", {
                    create: plan.action_counts.create,
                    update: plan.action_counts.update,
                    unchanged: plan.action_counts.unchanged,
                    errors: plan.error_count,
                  })}
            </p>
            <p className="break-all">{t("importHash", { hash: plan.plan_hash })}</p>
            {plan.rows.map((row) => (
              <article
                key={row.row_number}
                className="space-y-2 rounded-xl border border-slate-200 p-3"
              >
                <h3 className="font-semibold">
                  {t("importRow", { row: row.row_number })} · {row.resolved_sku ?? "—"}
                </h3>
                {plan.kind === "inventory_proposals" && (
                  <p>
                    {t("inventoryLocationId")}: {String(row.intended_json.location_id ?? "—")}
                  </p>
                )}
                {Object.entries(row.diff_json).map(([key, change]) => {
                  const pair =
                    typeof change === "object" && change !== null
                      ? (change as { before?: unknown; after?: unknown })
                      : {};
                  return (
                    <p key={key} className="break-words">
                      <strong>
                        {key === "balance"
                          ? t("inventoryBalances")
                          : t(fields.find((item) => item.key === key)?.label ?? "importTarget")}
                      </strong>
                      : {t("importBefore")}{" "}
                      {key === "balance"
                        ? displayBalance(pair.before, t)
                        : displayValue(pair.before)}{" "}
                      → {t("importAfter")}{" "}
                      {key === "balance" ? displayBalance(pair.after, t) : displayValue(pair.after)}
                    </p>
                  );
                })}
                {row.errors_json.map((_, index) => (
                  <p className="text-red-800" key={index}>
                    {t("importFieldError")}
                  </p>
                ))}
              </article>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <button
                className={button}
                type="button"
                disabled={busy || plan.page <= 1}
                onClick={() => void readPage(plan.page - 1)}
              >
                {t("paginationPrevious")}
              </button>
              <span>{t("importPage", { page: plan.page, total: pages })}</span>
              <button
                className={button}
                type="button"
                disabled={busy || plan.page >= pages}
                onClick={() => void readPage(plan.page + 1)}
              >
                {t("paginationNext")}
              </button>
            </div>
            {!noErrors && <p role="status">{t("importFieldError")}</p>}
            {saved.pending && (
              <div className="space-y-2">
                <p>{t("importChangeLocked")}</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={button}
                    type="button"
                    disabled={busy}
                    onClick={() => void readPage(plan.page, true)}
                  >
                    {t("importCheckStatus")}
                  </button>
                  <button
                    className={button}
                    type="button"
                    disabled={busy || !saved.checked}
                    onClick={() => saved.pending && void runCommit(saved.pending)}
                  >
                    {t("importRetryExact")}
                  </button>
                </div>
              </div>
            )}
            {!saved.pending &&
              !saved.receipt &&
              !saved.stale &&
              plan.status === "previewed" &&
              noErrors && (
                <div className="space-y-3">
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    {t(
                      plan.kind === "inventory_proposals"
                        ? "bulkConfirmProposalCheck"
                        : "importConfirmCheck",
                    )}
                  </label>
                  <button
                    className={button}
                    type="button"
                    disabled={busy || !confirmed}
                    onClick={() => {
                      if (!crypto.randomUUID) {
                        persist({ ...savedRef.current, message: "importFailed" });
                        return;
                      }
                      void runCommit({
                        planId: plan.id,
                        body: { operation_id: crypto.randomUUID(), plan_hash: plan.plan_hash },
                      });
                    }}
                  >
                    {t(plan.kind === "inventory_proposals" ? "bulkSubmitProposal" : "importCommit")}
                  </button>
                </div>
              )}
            {!saved.pending && (
              <button
                className={button}
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmed(false);
                  persist(emptyPlan());
                }}
              >
                {t("importNew")}
              </button>
            )}
          </section>
        )}
      </div>
    </Dialog>
  );
}
