import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AccessState,
  Dialog,
  Pagination,
  useEffectiveAccess,
  useLanguage,
  type TranslationKey,
} from "@alphatrade/shared";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import { RequestError } from "@alphatrade/shared/api";
import {
  executeCategory,
  getBuyerCategory,
  getPriceCategories,
  getPriceCategory,
  getPricingBuyers,
  type CategoryCommand,
  type PriceCategory,
} from "@/api/customerPricing";
import { button, control, denied } from "../inventory/inventoryUi";

type Props = { onDirtyChange?: (dirty: boolean) => void };
type Saved = { command: CategoryCommand; attempted: boolean; rejected: boolean; draft?: Draft };
type PricingField = "code" | "name" | "ta" | "si" | "reason";
type Draft =
  | { action: "create"; code: string; name: string; ta: string; si: string }
  | {
      action: "edit";
      id: string;
      code: string;
      name: string;
      ta: string;
      si: string;
      active: boolean;
      version: number;
    }
  | {
      action: "assign";
      id: string;
      name: string;
      category: string;
      reason: string;
      version: number;
    };

export default function CustomerCategoriesPanel(props: Props) {
  const access = useEffectiveAccess();
  const client = useQueryClient();
  const support = Boolean(getAccessTokenClaims().support_session_id);
  const read = access.state === "ready" && access.can("buyers.read");
  const manage = read && !support && access.can("customer.categories.manage");
  const context = JSON.stringify([
    access.principalKey,
    access.state,
    access.data?.access_version,
    read,
    manage,
    support,
  ]);
  const previous = useRef(context);
  useEffect(() => {
    if (previous.current === context) return;
    void client.cancelQueries({ queryKey: ["admin", "commercialPricing", previous.current] });
    client.removeQueries({ queryKey: ["admin", "commercialPricing", previous.current] });
    previous.current = context;
  }, [client, context]);
  if (!read)
    return (
      <AccessState
        state={
          access.state === "loading"
            ? "loading"
            : access.state === "unavailable"
              ? "unavailable"
              : "denied"
        }
      />
    );
  return <Categories key={context} {...props} context={context} manage={manage} />;
}

function Categories({
  context,
  manage,
  onDirtyChange,
}: Props & { context: string; manage: boolean }) {
  const { t, language } = useLanguage();
  const client = useQueryClient();
  const prefix = useMemo(() => ["admin", "commercialPricing", context] as const, [context]);
  const pendingKey = useMemo(() => [...prefix, "pending"] as const, [prefix]);
  const retained = useQuery<Saved | null>({
    queryKey: pendingKey,
    queryFn: skipToken,
    enabled: false,
    initialData: null,
    gcTime: Infinity,
  });
  const [saved, setSaved] = useState<Saved | null>(() => retained.data ?? null);
  const [draft, setDraft] = useState<Draft | null>(() => retained.data?.draft ?? null);
  const [categorySearch, setCategorySearch] = useState("");
  const [categoryTerm, setCategoryTerm] = useState("");
  const [categoryPage, setCategoryPage] = useState(1);
  const [buyerSearch, setBuyerSearch] = useState("");
  const [buyerTerm, setBuyerTerm] = useState("");
  const [buyerPage, setBuyerPage] = useState(1);
  const [buyer, setBuyer] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(true);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [invalid, setInvalid] = useState<Partial<Record<PricingField, TranslationKey>>>({});
  const fieldErrorId = useId();
  const [stale, setStale] = useState(
    Boolean(
      retained.data?.rejected ||
      (retained.data?.attempted && retained.data.command.action === "edit"),
    ),
  );
  const [recorded, setRecorded] = useState<TranslationKey | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const formHeading = useRef<HTMLHeadingElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const list = useQuery({
    queryKey: [...prefix, "categories", categoryTerm, categoryPage],
    queryFn: ({ signal }) => getPriceCategories(categoryTerm, categoryPage, signal),
    enabled: !forbidden,
    retry: false,
    gcTime: 0,
  });
  const buyers = useQuery({
    queryKey: [...prefix, "buyers", buyerTerm, buyerPage],
    queryFn: ({ signal }) => getPricingBuyers(buyerTerm, buyerPage, signal),
    enabled: !forbidden,
    retry: false,
    gcTime: 0,
  });
  const detail = useQuery({
    queryKey: [...prefix, "buyer", buyer?.id],
    queryFn: ({ signal }) => getBuyerCategory(buyer!.id, signal),
    enabled: Boolean(buyer) && !forbidden,
    retry: false,
    gcTime: 0,
  });
  const failClosed = useCallback(() => {
    setForbidden(true);
    controller.current?.abort();
    setSaved(null);
    setDraft(null);
    setBuyer(null);
    setRecorded(null);
    void client.cancelQueries({ queryKey: prefix });
    client.removeQueries({ queryKey: prefix });
  }, [client, prefix]);
  useEffect(() => {
    if ([list.error, buyers.error, detail.error].some(denied)) failClosed();
  }, [list.error, buyers.error, detail.error, failClosed]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  const dirty = Boolean(draft || saved || busy);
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
  const draftAction = draft?.action;
  useEffect(() => {
    if (draftAction) formHeading.current?.focus();
  }, [draftAction]);
  useEffect(() => {
    if (recorded) resultHeading.current?.focus();
  }, [recorded]);
  function save(value: Saved | null) {
    const next = value ? { ...value, draft: draft ?? value.draft } : null;
    if (next) setReviewOpen(true);
    setSaved(next);
    client.setQueryData(pendingKey, next);
  }
  function begin(value: Draft) {
    if (dirty) return;
    setDraft(value);
    setError(null);
    setStale(false);
    setInvalid({});
    setRecorded(null);
  }
  function edit(row: PriceCategory) {
    begin({
      action: "edit",
      id: row.id,
      code: row.code,
      name: row.name,
      ta: row.localized.ta ?? "",
      si: row.localized.si ?? "",
      active: row.active,
      version: row.version,
    });
  }
  function review() {
    if (!draft || saved || busy || stale) return;
    setError(null);
    if (draft.action === "assign") {
      const reason = draft.reason.trim();
      if (reason.includes("\0") || [...reason].length < 10 || [...reason].length > 500) {
        setInvalid({ reason: "pricingReasonInvalid" });
        return;
      }
      save({
        command: {
          action: "assign",
          id: draft.id,
          body: {
            operation_id: crypto.randomUUID(),
            expected_version: draft.version,
            category_id: draft.category || null,
            reason,
          },
        },
        attempted: false,
        rejected: false,
      });
    } else {
      const name = draft.name.trim();
      const ta = draft.ta.trim();
      const si = draft.si.trim();
      const errors: typeof invalid = {};
      if (draft.action === "create" && !/^[A-Za-z0-9_-]{1,30}$/.test(draft.code.trim()))
        errors.code = "pricingCodeInvalid";
      if (!name || name.includes("\0") || [...name].length > 80) errors.name = "pricingNameInvalid";
      if (ta.includes("\0") || [...ta].length > 80) errors.ta = "pricingLocalizedNameInvalid";
      if (si.includes("\0") || [...si].length > 80) errors.si = "pricingLocalizedNameInvalid";
      setInvalid(errors);
      if (Object.keys(errors).length) return;
      const localized = { ...(ta ? { ta } : {}), ...(si ? { si } : {}) };
      save({
        command:
          draft.action === "create"
            ? {
                action: "create",
                body: {
                  operation_id: crypto.randomUUID(),
                  code: draft.code.trim().toUpperCase(),
                  name,
                  localized,
                },
              }
            : {
                action: "edit",
                id: draft.id,
                body: { expected_version: draft.version, name, localized, active: draft.active },
              },
        attempted: false,
        rejected: false,
      });
    }
  }
  async function submit() {
    if (!saved || lock.current || saved.rejected || forbidden) return;
    if (saved.attempted && saved.command.action === "edit") return;
    lock.current = true;
    setBusy(true);
    setError(null);
    save({ ...saved, attempted: true });
    const abort = new AbortController();
    controller.current = abort;
    try {
      const result = await executeCategory(saved.command, abort.signal);
      if (!mounted.current || abort.signal.aborted) return;
      save(null);
      setDraft(null);
      const outcome: Record<typeof result.status, TranslationKey> = {
        created: "pricingCategoryCreated",
        updated:
          saved.command.action === "edit" && saved.command.body.active === false
            ? "pricingCategoryArchived"
            : "pricingCategoryUpdated",
        assigned: "pricingAssignmentSaved",
        cleared: "pricingAssignmentCleared",
        noop: "pricingNoChanges",
      };
      setRecorded(outcome[result.status]);
      setStale(false);
      await client.invalidateQueries({
        queryKey: prefix,
        predicate: (query) => query.queryKey.at(-1) !== "pending",
      });
    } catch (cause) {
      if (!mounted.current || abort.signal.aborted) return;
      if (denied(cause)) failClosed();
      else {
        const rejected =
          cause instanceof RequestError && [400, 404, 409, 422].includes(cause.status);
        save({ ...saved, attempted: true, rejected });
        if (rejected) {
          const messages: Partial<Record<string, TranslationKey>> = {
            CATEGORY_CODE_EXISTS: "pricingCodeExists",
            CATEGORY_IN_USE: "pricingCategoryInUse",
            CATEGORY_TARGET_INVALID: "pricingCategoryUnavailable",
            CATEGORY_BUYER_INELIGIBLE: "pricingBuyerIneligible",
            VERSION_CONFLICT: "pricingStale",
          };
          const code = cause.code;
          setError(code && Object.hasOwn(messages, code) ? messages[code]! : "pricingRejected");
        }
        setStale(rejected || saved.command.action === "edit");
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function refreshDraft() {
    if (busy || !draft) return;
    setBusy(true);
    setError(null);
    try {
      if (draft.action === "assign") {
        const fresh = await detail.refetch();
        if (fresh.error) throw fresh.error;
        if (!fresh.data?.eligible) {
          setError("pricingBuyerIneligible");
          return;
        }
        if (!mounted.current) return;
        setDraft({ ...draft, version: fresh.data.version });
      } else if (draft.action === "edit") {
        const row = await getPriceCategory(draft.id);
        if (!mounted.current) return;
        setDraft({ ...draft, version: row.version });
      } else {
        const fresh = await list.refetch();
        if (fresh.error) throw fresh.error;
      }
      if (!mounted.current) return;
      save(null);
      setStale(false);
    } catch (cause) {
      if (mounted.current) {
        if (denied(cause)) failClosed();
        else setError("pricingReadFailed");
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  function discardDraft() {
    if (busy) return;
    save(null);
    setDraft(null);
    setDiscard(false);
    setError(null);
    setInvalid({});
    setStale(false);
    heading.current?.focus();
  }
  const invalidProps = (field: PricingField) => ({
    "aria-invalid": invalid[field] ? true : undefined,
    "aria-describedby": invalid[field] ? `${fieldErrorId}-${field}` : undefined,
  });
  const fieldMessage = (field: PricingField) => {
    const message = invalid[field];
    return message ? (
      <p id={`${fieldErrorId}-${field}`} role="alert" className="text-sm text-red-800">
        {t(message)}
      </p>
    ) : null;
  };
  const categoryName = (row: PriceCategory) =>
    language === "en" ? row.name : row.localized[language] || row.name;
  const blocked = dirty || list.isFetching || list.isError;
  const current = detail.data;
  const previewCategory =
    saved?.command.action === "assign" ? saved.command.body.category_id : null;
  if (forbidden) return <AccessState state="denied" />;
  const readError = list.error || buyers.error || detail.error;
  return (
    <section className="min-w-0 space-y-5" aria-labelledby="pricing-heading">
      <h1
        id="pricing-heading"
        ref={heading}
        tabIndex={-1}
        className="font-display text-2xl font-extrabold text-ink"
      >
        {t("commercialPricing")}
      </h1>
      <p className="text-sm text-slate-700">{t("pricingCategoryScope")}</p>
      {recorded && (
        <h2
          ref={resultHeading}
          tabIndex={-1}
          role="status"
          className="rounded-xl bg-green-50 p-3 font-semibold text-green-900"
        >
          {t(recorded)}
        </h2>
      )}
      {readError && (
        <div role="alert" className="rounded-xl bg-red-50 p-3 text-red-900">
          <p>{t("pricingReadFailed")}</p>
          <button
            className={button}
            type="button"
            disabled={busy}
            onClick={() => {
              void list.refetch();
              void buyers.refetch();
              if (buyer) void detail.refetch();
            }}
          >
            {t("retry")}
          </button>
        </div>
      )}
      <div className="space-y-3 rounded-xl border border-slate-200 p-4">
        <h2 className="text-lg font-bold">{t("pricingCategories")}</h2>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setCategoryTerm(categorySearch);
            setCategoryPage(1);
          }}
        >
          <label className="min-w-0 grow text-sm">
            {t("pricingCategorySearch")}
            <input
              className={control}
              name="pricing-category-search"
              autoComplete="off"
              value={categorySearch}
              maxLength={120}
              disabled={dirty}
              onChange={(event) => setCategorySearch(event.target.value)}
            />
          </label>
          <button type="submit" className={button} disabled={dirty}>
            {t("search")}
          </button>
          {manage && (
            <button
              type="button"
              className={button}
              disabled={dirty}
              onClick={() => begin({ action: "create", code: "", name: "", ta: "", si: "" })}
            >
              {t("pricingCreate")}
            </button>
          )}
        </form>
        {list.isPending && <p role="status">{t("loading")}</p>}
        {list.data?.rows.length === 0 && <p>{t("pricingNoCategories")}</p>}
        <ul className="divide-y divide-slate-200">
          {list.data?.rows.map((row) => (
            <li
              key={row.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0 break-words">
                <p className="font-semibold">{categoryName(row)}</p>
                <p className="text-sm text-slate-700">
                  {row.code} · {t(row.active ? "active" : "pricingInactive")} ·{" "}
                  {t("pricingVersion", { version: row.version })}
                </p>
              </div>
              {manage && (
                <button
                  className={button}
                  type="button"
                  disabled={blocked}
                  onClick={() => edit(row)}
                  aria-label={t("pricingEditNamed", { name: categoryName(row) })}
                >
                  {t("edit")}
                </button>
              )}
            </li>
          ))}
        </ul>
        {list.data && (
          <Pagination
            page={categoryPage}
            pageSize={list.data.limit}
            totalCount={list.data.total_count}
            disabled={dirty || list.isFetching}
            onPageChange={setCategoryPage}
          />
        )}
      </div>
      <div className="space-y-3 rounded-xl border border-slate-200 p-4">
        <h2 className="text-lg font-bold">{t("pricingBuyerAssignment")}</h2>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setBuyerTerm(buyerSearch);
            setBuyerPage(1);
          }}
        >
          <label className="min-w-0 grow text-sm">
            {t("pricingBuyerSearch")}
            <input
              className={control}
              name="pricing-buyer-search"
              autoComplete="off"
              value={buyerSearch}
              maxLength={120}
              disabled={dirty}
              onChange={(event) => setBuyerSearch(event.target.value)}
            />
          </label>
          <button type="submit" className={button} disabled={dirty}>
            {t("search")}
          </button>
        </form>
        {buyers.isPending && <p role="status">{t("loading")}</p>}
        {buyers.data?.rows.length === 0 && <p>{t("pricingNoBuyers")}</p>}
        <ul className="flex flex-wrap gap-2">
          {buyers.data?.rows.map((row) => (
            <li className="min-w-0 max-w-full" key={row.id}>
              <button
                type="button"
                className={`${button} max-w-full break-words`}
                disabled={dirty}
                aria-pressed={buyer?.id === row.id}
                onClick={() => {
                  setBuyer({ id: row.id, name: row.business_name });
                  setError(null);
                }}
              >
                {row.business_name} · #{row.id}
              </button>
            </li>
          ))}
        </ul>
        {buyers.data && (
          <Pagination
            page={buyerPage}
            pageSize={buyers.data.limit}
            totalCount={buyers.data.total_count}
            disabled={dirty || buyers.isFetching}
            onPageChange={setBuyerPage}
          />
        )}
        {buyer && (
          <div className="space-y-2 rounded-xl bg-slate-50 p-3">
            <h3 className="break-words font-semibold">
              {buyer.name} · #{buyer.id}
            </h3>
            {detail.isPending && <p role="status">{t("loading")}</p>}
            {current && (
              <>
                <p>
                  {t("pricingCurrent")}:{" "}
                  {current.category
                    ? `${categoryName(current.category)} · ${t(current.category.active ? "active" : "pricingInactive")}`
                    : t("pricingUnassigned")}
                </p>
                <p className="text-sm">{t("pricingVersion", { version: current.version })}</p>
                {!current.eligible && <p>{t("pricingBuyerIneligible")}</p>}
                {manage && (
                  <button
                    className={button}
                    type="button"
                    disabled={blocked || !current.eligible || detail.isFetching || detail.isError}
                    onClick={() =>
                      begin({
                        action: "assign",
                        id: buyer.id,
                        name: buyer.name,
                        category: current.category_id ?? "",
                        reason: "",
                        version: current.version,
                      })
                    }
                  >
                    {t("pricingChangeAssignment")}
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {draft && (
        <form
          className="space-y-4 rounded-xl border border-slate-300 p-4"
          noValidate
          onChange={() => {
            if (Object.keys(invalid).length) setInvalid({});
          }}
          onSubmit={(event) => {
            event.preventDefault();
            review();
          }}
        >
          <h2 ref={formHeading} tabIndex={-1} className="text-lg font-bold">
            {t(
              draft.action === "assign"
                ? "pricingChangeAssignment"
                : draft.action === "edit"
                  ? "pricingEdit"
                  : "pricingCreate",
            )}
          </h2>
          <fieldset disabled={Boolean(saved) || busy} className="min-w-0 space-y-3">
            {draft.action === "assign" ? (
              <>
                <p className="break-words">
                  {draft.name} · #{draft.id} · {t("pricingVersion", { version: draft.version })}
                </p>
                <label className="block text-sm">
                  {t("pricingCategory")}
                  <select
                    className={control}
                    name="pricing-category-choice"
                    value={draft.category}
                    onChange={(event) => setDraft({ ...draft, category: event.target.value })}
                  >
                    <option value="">{t("pricingUnassigned")}</option>
                    {draft.category &&
                      !list.data?.rows.some((row) => row.id === draft.category) && (
                        <option value={draft.category} disabled>
                          {current?.category?.name ?? `#${draft.category}`}
                        </option>
                      )}
                    {list.data?.rows
                      .filter((row) => row.active || row.id === draft.category)
                      .map((row) => (
                        <option key={row.id} value={row.id} disabled={!row.active}>
                          {categoryName(row)}
                          {row.active ? "" : ` · ${t("pricingInactive")}`}
                        </option>
                      ))}
                  </select>
                </label>
                <p className="text-sm text-slate-700">{t("pricingPagedChoices")}</p>
                <label className="block text-sm">
                  {t("pricingReason")}
                  <textarea
                    required
                    minLength={10}
                    maxLength={500}
                    className={control}
                    name="pricing-assignment-reason"
                    autoComplete="off"
                    value={draft.reason}
                    {...invalidProps("reason")}
                    onChange={(event) => setDraft({ ...draft, reason: event.target.value })}
                  />
                </label>
                {fieldMessage("reason")}
              </>
            ) : (
              <>
                <label className="block text-sm">
                  {t("pricingCode")}
                  <input
                    className={control}
                    required
                    maxLength={30}
                    pattern="[A-Za-z0-9_-]+"
                    disabled={draft.action === "edit"}
                    name="pricing-category-code"
                    autoComplete="off"
                    spellCheck={false}
                    value={draft.code}
                    {...invalidProps("code")}
                    onChange={(event) => setDraft({ ...draft, code: event.target.value })}
                  />
                </label>
                {fieldMessage("code")}
                <label className="block text-sm">
                  {t("pricingName")}
                  <input
                    className={control}
                    required
                    maxLength={80}
                    name="pricing-category-name"
                    autoComplete="off"
                    value={draft.name}
                    {...invalidProps("name")}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </label>
                {fieldMessage("name")}
                <label className="block text-sm">
                  {t("pricingNameTa")}
                  <input
                    lang="ta"
                    className={control}
                    maxLength={80}
                    name="pricing-category-ta"
                    autoComplete="off"
                    value={draft.ta}
                    {...invalidProps("ta")}
                    onChange={(event) => setDraft({ ...draft, ta: event.target.value })}
                  />
                </label>
                {fieldMessage("ta")}
                <label className="block text-sm">
                  {t("pricingNameSi")}
                  <input
                    lang="si"
                    className={control}
                    maxLength={80}
                    name="pricing-category-si"
                    autoComplete="off"
                    value={draft.si}
                    {...invalidProps("si")}
                    onChange={(event) => setDraft({ ...draft, si: event.target.value })}
                  />
                </label>
                {fieldMessage("si")}
                {draft.action === "edit" && (
                  <>
                    <p>{t("pricingVersion", { version: draft.version })}</p>
                    <label className="flex min-h-11 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draft.active}
                        onChange={(event) => setDraft({ ...draft, active: event.target.checked })}
                      />
                      {t("active")}
                    </label>
                  </>
                )}
              </>
            )}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button className={button} type="submit" disabled={Boolean(saved) || busy || stale}>
              {t("pricingReview")}
            </button>
            <button
              className={button}
              type="button"
              disabled={Boolean(saved) || busy}
              onClick={() => setDiscard(true)}
            >
              {t("cancel")}
            </button>
          </div>
        </form>
      )}
      {saved && !reviewOpen && (
        <button className={button} type="button" onClick={() => setReviewOpen(true)}>
          {t("pricingResume")}
        </button>
      )}
      {saved && reviewOpen && (
        <Dialog
          title={t("pricingReview")}
          onClose={() => {
            if (!busy) {
              if (!saved.attempted) save(null);
              else setReviewOpen(false);
              heading.current?.focus();
            }
          }}
          closeLabel={t("close")}
        >
          <div className="space-y-4 text-sm">
            <p>{t("pricingCategoryScope")}</p>
            <p>
              {t(
                saved.command.action === "assign"
                  ? "pricingChangeAssignment"
                  : saved.command.action === "create"
                    ? "pricingCreate"
                    : "pricingEdit",
              )}
            </p>
            <dl className="space-y-2 break-words">
              {saved.command.action === "assign" ? (
                <>
                  <dt>{t("pricingBuyerAssignment")}</dt>
                  <dd>#{saved.command.id}</dd>
                  <dt>{t("pricingCategory")}</dt>
                  <dd>
                    {saved.command.body.category_id
                      ? (list.data?.rows.find((row) => row.id === previewCategory)?.name ??
                        `#${saved.command.body.category_id}`)
                      : t("pricingUnassigned")}
                  </dd>
                  <dt>{t("pricingReason")}</dt>
                  <dd>{saved.command.body.reason}</dd>
                </>
              ) : (
                <>
                  <dt>{t("pricingName")}</dt>
                  <dd>{saved.command.body.name}</dd>
                  {saved.command.action === "create" && (
                    <>
                      <dt>{t("pricingCode")}</dt>
                      <dd>{saved.command.body.code}</dd>
                    </>
                  )}
                </>
              )}
              {"expected_version" in saved.command.body && (
                <>
                  <dt>{t("pricingVersion", { version: saved.command.body.expected_version })}</dt>
                  <dd>{t("pricingFreshVersion")}</dd>
                </>
              )}
            </dl>
            {saved.command.action === "edit" && saved.command.body.active === false && (
              <p className="font-semibold">{t("pricingArchiveConfirm")}</p>
            )}
            {saved.attempted && (
              <p role="alert">{t(error ?? (stale ? "pricingStale" : "pricingUncertain"))}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {!stale && (
                <button
                  className={button}
                  type="button"
                  disabled={busy}
                  onClick={() => void submit()}
                >
                  {t(busy ? "loading" : saved.attempted ? "pricingRetryExact" : "pricingConfirm")}
                </button>
              )}
              {stale && draft && (
                <button
                  className={button}
                  type="button"
                  disabled={busy}
                  onClick={() => void refreshDraft()}
                >
                  {t("pricingRefreshDraft")}
                </button>
              )}
              {stale && !draft && <p>{t("pricingRecoveryDraftLost")}</p>}
              {!saved.attempted && (
                <button className={button} type="button" disabled={busy} onClick={() => save(null)}>
                  {t("pricingBack")}
                </button>
              )}
              {saved.rejected && (
                <button className={button} type="button" disabled={busy} onClick={discardDraft}>
                  {t("pricingDiscard")}
                </button>
              )}
            </div>
          </div>
        </Dialog>
      )}
      {discard && (
        <Dialog
          title={t("pricingDiscard")}
          onClose={() => setDiscard(false)}
          closeLabel={t("close")}
        >
          <p>{t("pricingDiscardHelp")}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={button} onClick={discardDraft}>
              {t("pricingDiscard")}
            </button>
            <button type="button" className={button} onClick={() => setDiscard(false)}>
              {t("cancel")}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
