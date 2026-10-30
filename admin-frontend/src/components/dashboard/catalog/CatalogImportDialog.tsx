import { useEffect, useRef, useState } from "react";
import { Dialog, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { previewCatalogImport, type ChangePlan, type ImportOptions } from "@/api/catalogImports";
import { button, control } from "../inventory/inventoryUi";
import { emptyPlan, useReviewedPlanRecovery } from "./useReviewedPlanRecovery";

const fields = [
  ["sku", "sku"],
  ["name", "productName"],
  ["description", "productDescription"],
  ["category", "category"],
  ["pack", "packSize"],
  ["price", "price"],
  ["price_unit", "priceUnitLabel"],
  ["pieces_per_unit", "piecesPerSellingUnit"],
  ["custom_unit_label", "customSellingUnitName"],
  ["old_price", "oldPriceLabel"],
  ["offer_price", "offerPrice"],
  ["offer_starts_at", "offerStartsAt"],
  ["offer_ends_at", "offerEndsAt"],
  ["badge", "badge"],
  ["minimum_order", "minimumOrder"],
  ["order_increment", "orderIncrement"],
  ["max_quantity", "maxQuantity"],
  ["featured_rank", "featuredRank"],
  ["show_stock_to_buyers", "showStockToBuyers"],
  ["active", "active"],
  ["stock", "stock"],
  ["localized", "importLocalizedJson"],
  ["additional_category_ids", "importAdditionalIds"],
] as const satisfies readonly (readonly [string, TranslationKey])[];

type Mapping = { id: number; source: string; target: string; blank: "keep" | "clear" };
type Props = { open: boolean; onClose: () => void; onComplete: () => void };

const initialMapping = (): Mapping[] => [{ id: 1, source: "", target: "", blank: "keep" }];
const actionLabels: Record<ChangePlan["rows"][number]["action"], TranslationKey> = {
  create: "importActionCreate",
  update: "importActionUpdate",
  unchanged: "importActionUnchanged",
  invalid: "importActionInvalid",
  inventory_proposal: "importActionInventory",
};

function fieldLabel(field: string): TranslationKey {
  return fields.find(([name]) => name === field)?.[1] ?? "importTarget";
}

function errorLabel(code: string): TranslationKey {
  if (code === "USE_INVENTORY_ADJUSTMENT") return "importErrorStock";
  if (code === "DUPLICATE_SKU_IN_BATCH") return "importErrorDuplicate";
  if (code === "IMPORT_MODE_MISMATCH") return "importErrorMode";
  if (code.startsWith("OFFER_")) return "importErrorOffer";
  if (code.startsWith("CATEGORY_") || code === "PRIMARY_CATEGORY_DUPLICATED")
    return "importErrorCategory";
  if (code.includes("UNIT") || code.startsWith("INVENTORY_")) return "importErrorUnit";
  return "importFieldError";
}

// Only recognize codes emitted by the import preview. Never render server-provided details.
function previewErrorLabel(code: string | null): TranslationKey {
  switch (code) {
    case "IMPORT_MAPPING_INVALID":
      return "importPreviewMappingInvalid";
    case "IMPORT_ENCODING_INVALID":
      return "importEncodingInvalid";
    case "IMPORT_FILE_INVALID":
      return "importParseFileInvalid";
    case "IMPORT_FORMAT_UNSUPPORTED":
      return "importFormatUnsupported";
    case "IMPORT_FORMULA_FORBIDDEN":
      return "importFormulaForbidden";
    case "IMPORT_HEADER_INVALID":
      return "importHeaderInvalid";
    case "IMPORT_LIMIT_EXCEEDED":
      return "importLimitExceeded";
    case "IMPORT_PARSER_UNAVAILABLE":
      return "importParserUnavailable";
    case "IMPORT_SHEET_REQUIRED":
      return "importSheetRequired";
    default:
      return "importFailed";
  }
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export default function CatalogImportDialog({ open, onClose, onComplete }: Props) {
  const { t } = useLanguage();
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
  } = useReviewedPlanRecovery({ namespace: "catalog-import", open, onClose, onComplete });
  const [file, setFile] = useState<File | null>(null);
  const [mapping, setMapping] = useState<Mapping[]>(initialMapping);
  const [nextMapping, setNextMapping] = useState(2);
  const [mode, setMode] = useState<ImportOptions["mode"]>("upsert");
  const [delimiter, setDelimiter] = useState<ImportOptions["delimiter"]>("comma");
  const [sheet, setSheet] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const messageRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (open && saved.message) messageRef.current?.focus();
  }, [open, saved.message]);
  useEffect(() => {
    setFile(null);
    setMapping(initialMapping());
    setMode("upsert");
    setDelimiter("comma");
    setSheet("");
    setConfirmed(false);
  }, [scope]);
  useEffect(() => {
    if (access.state === "denied" || (access.state === "ready" && !canUse)) {
      setFile(null);
      setConfirmed(false);
    }
  }, [access.state, canUse]);

  async function preview() {
    if (busyRef.current || savedRef.current.pending) return;
    if (!file || file.size > 8 * 1024 * 1024 || !/\.(csv|xlsx)$/i.test(file.name)) {
      persist({ ...savedRef.current, message: "importFileInvalid" });
      return;
    }
    const sources = mapping.map((item) => item.source.trim());
    const targets = mapping.map((item) => item.target);
    if (
      sources.some((value) => !value) ||
      targets.some((value) => !value) ||
      new Set(sources.map((value) => value.normalize("NFKC").toLowerCase())).size !==
        sources.length ||
      new Set(targets).size !== targets.length
    ) {
      persist({ ...savedRef.current, message: "importMappingInvalid" });
      return;
    }
    const options: ImportOptions = {
      mode,
      delimiter,
      ...(sheet.trim() ? { sheet: sheet.trim() } : {}),
      mapping: Object.fromEntries(mapping.map((item) => [item.source.trim(), item.target])),
      blank_policy: Object.fromEntries(mapping.map((item) => [item.target, item.blank])),
    };
    const controller = beginRequest();
    try {
      const plan = await previewCatalogImport(file, options, controller.signal);
      if (!current(controller)) return;
      setConfirmed(false);
      persist({ ...emptyPlan(), plan });
    } catch (error) {
      if (!current(controller)) return;
      if (error instanceof RequestError && [401, 403].includes(error.status)) deny();
      else
        persist({
          ...savedRef.current,
          message: previewErrorLabel(error instanceof RequestError ? error.code : null),
        });
    } finally {
      finish(controller);
    }
  }

  function newPreview() {
    if (busyRef.current || savedRef.current.pending) return;
    setConfirmed(false);
    persist(emptyPlan());
  }

  if (!open || loadedScope !== scope) return null;
  if (!canUse) {
    return (
      <Dialog title={t("catalogImport")} closeLabel={t("close")} onClose={onClose}>
        <p role="status">{t(access.state === "unavailable" ? "unableLoad" : "importDenied")}</p>
      </Dialog>
    );
  }
  const plan = saved.plan;
  const totalPages = plan ? Math.max(1, Math.ceil(plan.row_count / plan.limit)) : 1;
  const noErrors = Boolean(plan && plan.error_count === 0 && plan.action_counts.invalid === 0);
  const modeLabel: Record<ImportOptions["mode"], TranslationKey> = {
    upsert: "importModeUpsert",
    create_only: "importModeCreate",
    update_only: "importModeUpdate",
  };
  const delimiterLabel: Record<ImportOptions["delimiter"], TranslationKey> = {
    comma: "importComma",
    tab: "importTab",
    semicolon: "importSemicolon",
  };
  const appliedMode = plan?.options.mode;
  const appliedDelimiter = plan?.options.delimiter;
  return (
    <Dialog
      title={t("catalogImport")}
      closeLabel={t("close")}
      onClose={onClose}
      contentClassName="max-h-[75vh] overflow-y-auto"
    >
      <div className="space-y-4 text-sm text-slate-800">
        <p>{t("importIntro")}</p>
        <p className="rounded-xl bg-slate-100 p-3">{t("importWarnings")}</p>
        {saved.message && (
          <p
            className="rounded-xl border border-slate-300 p-3"
            role={saved.message === "importSuccess" ? "status" : "alert"}
            ref={messageRef}
            tabIndex={-1}
          >
            {t(saved.message)}
          </p>
        )}
        {!plan && !saved.pending && (
          <div className="space-y-4">
            <label className="block space-y-1">
              <span className="font-semibold">{t("importFile")}</span>
              <input
                className={control}
                type="file"
                accept=".csv,.xlsx"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </label>
            <p>{t("importFileHint")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="font-semibold">{t("importMode")}</span>
                <select
                  className={control}
                  value={mode}
                  onChange={(event) => setMode(event.target.value as ImportOptions["mode"])}
                >
                  {Object.entries(modeLabel).map(([value, label]) => (
                    <option key={value} value={value}>
                      {t(label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold">{t("importDelimiter")}</span>
                <select
                  className={control}
                  value={delimiter}
                  onChange={(event) =>
                    setDelimiter(event.target.value as ImportOptions["delimiter"])
                  }
                >
                  {Object.entries(delimiterLabel).map(([value, label]) => (
                    <option key={value} value={value}>
                      {t(label)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span className="font-semibold">{t("importSheet")}</span>
              <input
                className={control}
                value={sheet}
                maxLength={100}
                onChange={(event) => setSheet(event.target.value)}
              />
            </label>
            <fieldset className="space-y-3">
              <legend className="font-semibold">{t("importMapping")}</legend>
              <p>{t("importMappingHelp")}</p>
              {mapping.map((item, index) => (
                <div
                  key={item.id}
                  className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-2"
                >
                  <label className="space-y-1">
                    <span>
                      {t("importSourceHeader")} {index + 1}
                    </span>
                    <input
                      className={control}
                      value={item.source}
                      maxLength={10000}
                      onChange={(event) =>
                        setMapping((old) =>
                          old.map((entry) =>
                            entry.id === item.id ? { ...entry, source: event.target.value } : entry,
                          ),
                        )
                      }
                    />
                  </label>
                  <label className="space-y-1">
                    <span>
                      {t("importTarget")} {index + 1}
                    </span>
                    <select
                      className={control}
                      value={item.target}
                      onChange={(event) =>
                        setMapping((old) =>
                          old.map((entry) =>
                            entry.id === item.id ? { ...entry, target: event.target.value } : entry,
                          ),
                        )
                      }
                    >
                      <option value="">{t("importTargetOption")}</option>
                      {fields.map(([value, label]) => (
                        <option key={value} value={value}>
                          {t(label)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span>{t("importBlank")}</span>
                    <select
                      className={control}
                      value={item.blank}
                      onChange={(event) =>
                        setMapping((old) =>
                          old.map((entry) =>
                            entry.id === item.id
                              ? { ...entry, blank: event.target.value as Mapping["blank"] }
                              : entry,
                          ),
                        )
                      }
                    >
                      <option value="keep">{t("importKeep")}</option>
                      <option value="clear">{t("importClear")}</option>
                    </select>
                  </label>
                  <button
                    className={button}
                    type="button"
                    disabled={mapping.length === 1}
                    onClick={() => setMapping((old) => old.filter((entry) => entry.id !== item.id))}
                  >
                    {t("importRemoveMapping")} {index + 1}
                  </button>
                </div>
              ))}
              <button
                className={button}
                type="button"
                disabled={mapping.length >= 64}
                onClick={() => {
                  setMapping((old) => [
                    ...old,
                    { id: nextMapping, source: "", target: "", blank: "keep" },
                  ]);
                  setNextMapping((value) => value + 1);
                }}
              >
                {t("importAddMapping")}
              </button>
            </fieldset>
            <button className={button} type="button" disabled={busy} onClick={() => void preview()}>
              {busy ? t("loading") : t("importPreview")}
            </button>
          </div>
        )}
        {plan && (
          <section className="space-y-3" aria-label={t("importReview")}>
            <h2 className="text-lg font-bold">{t("importReview")}</h2>
            <p>
              {t("importMode")}:{" "}
              {typeof appliedMode === "string" && appliedMode in modeLabel
                ? t(modeLabel[appliedMode as ImportOptions["mode"]])
                : "—"}{" "}
              · {t("importDelimiter")}:{" "}
              {typeof appliedDelimiter === "string" && appliedDelimiter in delimiterLabel
                ? t(delimiterLabel[appliedDelimiter as ImportOptions["delimiter"]])
                : "—"}
            </p>
            {typeof plan.options.sheet === "string" && plan.options.sheet && (
              <p>{t("importCurrentSheet", { sheet: plan.options.sheet })}</p>
            )}
            <p>
              {t("importCounts", {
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
                  {t("importRow", { row: row.row_number })} · {t(actionLabels[row.action])}
                  {row.resolved_sku ? ` · ${row.resolved_sku}` : ""}
                </h3>
                {Object.entries(row.diff_json).map(([field, change]) => {
                  const values =
                    typeof change === "object" && change !== null
                      ? (change as { before?: unknown; after?: unknown })
                      : {};
                  return (
                    <div key={field} className="min-w-0 break-words">
                      <strong>{t(fieldLabel(field))}</strong>: {t("importBefore")}{" "}
                      {displayValue(values.before)} → {t("importAfter")}{" "}
                      {displayValue(values.after)}
                    </div>
                  );
                })}
                {row.errors_json.map((error, index) => {
                  const issue =
                    typeof error === "object" && error !== null
                      ? (error as { code?: unknown; field?: unknown })
                      : {};
                  const code = typeof issue.code === "string" ? issue.code : "";
                  const field = typeof issue.field === "string" ? issue.field : "";
                  return (
                    <p key={index} className="text-red-800">
                      {t(errorLabel(code))} {t("importRowError", { field: t(fieldLabel(field)) })}
                    </p>
                  );
                })}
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
              <span>{t("importPage", { page: plan.page, total: totalPages })}</span>
              <button
                className={button}
                type="button"
                disabled={busy || plan.page >= totalPages}
                onClick={() => void readPage(plan.page + 1)}
              >
                {t("paginationNext")}
              </button>
            </div>
            {!noErrors && <p role="status">{t("importInvalidRows")}</p>}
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
                  <p>{t("importConfirm")}</p>
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    <span>{t("importConfirmCheck")}</span>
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
                    {t("importCommit")}
                  </button>
                </div>
              )}
            {saved.receipt && (
              <p role="status">
                {t("importResult", {
                  create: saved.receipt.created,
                  update: saved.receipt.updated,
                  unchanged: saved.receipt.unchanged,
                })}
              </p>
            )}
            {!saved.pending && (
              <button className={button} type="button" disabled={busy} onClick={newPreview}>
                {t("importNew")}
              </button>
            )}
          </section>
        )}
      </div>
    </Dialog>
  );
}
