import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { useEffectiveAccess, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { listAdminOrders } from "@/api/adminOrders";
import { listAdminProducts } from "@/api/catalog";
import { getLocations } from "@/api/inventory";
import { putTaskContext, type Task, type TaskContextPut } from "@/api/tasks";
import { updateAdminQuery } from "../adminDashboardQuery";
import { button, control, denied } from "../inventory/inventoryUi";

type Slot = "order" | "product" | "location";
type Draft = Partial<Record<Slot, string | null>>;
type ContextValue = NonNullable<NonNullable<Task["context"]>[Slot]>;

export default function TaskContextFields({
  task,
  scope,
  manage,
  disabled = false,
  onDirtyChange,
  onForbidden,
  onRefresh,
}: {
  task: Task;
  scope: string;
  manage: boolean;
  disabled?: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onForbidden: () => void;
  onRefresh: () => Promise<boolean>;
}) {
  const { t } = useLanguage();
  const access = useEffectiveAccess();
  const route = useLocation();
  const client = useQueryClient();
  const key = useMemo(
    () => ["admin", "tasks", scope, "pending-context", task.id] as const,
    [scope, task.id],
  );
  const [pending, setPending] = useState<TaskContextPut | null>(
    () => client.getQueryData(key) ?? null,
  );
  const [editing, setEditing] = useState(Boolean(pending));
  const [draft, setDraft] = useState<Draft>({});
  const [draftNames, setDraftNames] = useState<Partial<Record<Slot, string>>>({});
  const [reason, setReason] = useState("");
  const [expectedVersion, setExpectedVersion] = useState(task.version);
  const [stale, setStale] = useState(false);
  const [reviewLatest, setReviewLatest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<TranslationKey | null>(null);
  const [orderPage, setOrderPage] = useState(1);
  const [productPage, setProductPage] = useState(1);
  const [locationPage, setLocationPage] = useState(1);
  const [parent, setParent] = useState<string | undefined>();
  const [stack, setStack] = useState<(string | undefined)[]>([]);
  const controller = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const locked = useRef(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const editorTrigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const canOrder = access.state === "ready" && access.can("orders.read");
  const canProduct = access.state === "ready" && access.can("catalog.read");
  const canLocation = access.state === "ready" && access.can("inventory.read");
  const orders = useQuery({
    queryKey: ["admin", "tasks", scope, "context-orders", orderPage],
    queryFn: ({ signal }) => listAdminOrders({ page: orderPage, limit: 25 }, signal),
    enabled: editing && manage && canOrder,
    retry: false,
    gcTime: 0,
  });
  const products = useQuery({
    queryKey: ["admin", "tasks", scope, "context-products", productPage],
    queryFn: ({ signal }) => listAdminProducts({ page: productPage, activity: "active" }, signal),
    enabled: editing && manage && canProduct,
    retry: false,
    gcTime: 0,
  });
  const locations = useQuery({
    queryKey: ["admin", "tasks", scope, "context-locations", parent, locationPage],
    queryFn: ({ signal }) => getLocations({ parent, page: locationPage, search: "" }, signal),
    enabled: editing && manage && canLocation,
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    alive.current = true;
    client.setQueryDefaults(key, { gcTime: Infinity });
    return () => {
      alive.current = false;
      controller.current?.abort();
      onDirtyChange(false);
    };
  }, [client, key, onDirtyChange]);
  useEffect(() => {
    onDirtyChange(Boolean(pending || busy || (editing && (Object.keys(draft).length || reason))));
    return () => onDirtyChange(false);
  }, [busy, draft, editing, onDirtyChange, pending, reason]);
  useEffect(() => {
    if (message) alert.current?.focus();
  }, [message]);
  useEffect(() => {
    if (editing) editorHeading.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      editorTrigger.current?.focus();
    }
  }, [editing]);
  useEffect(() => {
    if ([orders.error, products.error, locations.error].some(denied)) onForbidden();
  }, [locations.error, onForbidden, orders.error, products.error]);

  function remember(value: TaskContextPut | null) {
    setPending(value);
    if (value) client.setQueryData(key, value);
    else client.removeQueries({ queryKey: key, exact: true });
  }
  async function save(body: TaskContextPut) {
    if (locked.current || !manage) return;
    remember(body);
    setMessage(null);
    const active = new AbortController();
    controller.current = active;
    locked.current = true;
    setBusy(true);
    try {
      const receipt = await putTaskContext(task.id, body, active.signal);
      if (!alive.current || active.signal.aborted) return;
      if (receipt.id !== task.id || receipt.operation_id !== body.operation_id) {
        setMessage("tasksContextUncertain");
        return;
      }
      remember(null);
      restoreFocus.current = true;
      setEditing(false);
      setDraft({});
      setDraftNames({});
      setReason("");
      setStale(false);
      await onRefresh();
    } catch (error) {
      if (!alive.current || active.signal.aborted) return;
      if (error instanceof RequestError && error.code === "TASK_CONTEXT_FORBIDDEN") {
        remember(null);
        setMessage("tasksContextForbidden");
      } else if (denied(error)) onForbidden();
      else if (error instanceof RequestError && error.status === 409) {
        remember(null);
        setStale(true);
        setReviewLatest(false);
        setMessage("tasksContextConflict");
      } else if (error instanceof RequestError && [404, 422].includes(error.status)) {
        remember(null);
        setMessage("tasksContextInvalid");
      } else setMessage("tasksContextUncertain");
    } finally {
      if (alive.current && !active.signal.aborted) {
        locked.current = false;
        controller.current = null;
        setBusy(false);
      }
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || busy || stale) return;
    const normalized = reason.trim();
    if (!Object.keys(draft).length || normalized.length < 10 || normalized.length > 500) {
      setMessage("tasksContextInvalid");
      return;
    }
    const body: TaskContextPut = {
      operation_id: crypto.randomUUID(),
      expected_version: expectedVersion,
      reason: normalized,
    };
    if ("order" in draft) body.order_id = draft.order;
    if ("product" in draft) body.product_id = draft.product;
    if ("location" in draft) body.location_id = draft.location;
    void save(body);
  }
  const permissions: Record<Slot, boolean> = {
    order: canOrder,
    product: canProduct,
    location: canLocation,
  };
  const labels: Record<Slot, TranslationKey> = {
    order: "tasksContextOrder",
    product: "tasksContextProduct",
    location: "tasksContextLocation",
  };
  function destination(slot: Slot, value: ContextValue) {
    if (value.restricted) return null;
    const valid = /^[1-9][0-9]{0,18}$/.test(value.id) && BigInt(value.id) <= 9223372036854775807n;
    if (!valid) return null;
    if (slot === "product" && !Number.isSafeInteger(Number(value.id))) return null;
    const updates =
      slot === "order"
        ? {
            section: "orders",
            orderNumber: value.name,
            orderPage: 1,
            orderSearch: undefined,
            orderStatus: undefined,
          }
        : slot === "product"
          ? {
              section: "catalog",
              catalogView: "products",
              productId: value.id,
              reviewImageId: undefined,
              reviewIntent: undefined,
            }
          : {
              section: "inventory",
              inventoryTab: "balances",
              inventoryLocation: value.id,
              inventoryPage: 1,
            };
    return {
      pathname: route.pathname,
      search: `?${updateAdminQuery(route.search, { ...updates, taskId: task.id, taskReturn: true })}`,
    };
  }
  const values = task.context;
  const blocked = busy || Boolean(pending);
  return (
    <section className="space-y-3 border-t border-slate-200 pt-3" aria-label={t("tasksContext")}>
      <h3 className="font-semibold">{t("tasksContext")}</h3>
      <p className="text-sm text-slate-600">{t("tasksContextHelp")}</p>
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        {(["order", "product", "location"] as const).map((slot) => {
          const value = values?.[slot];
          const restricted = Boolean(value && (!permissions[slot] || value.restricted));
          const target = value && !restricted ? destination(slot, value) : null;
          return (
            <div key={slot}>
              <dt className="font-semibold">{t(labels[slot])}</dt>
              <dd className="break-words">
                {restricted ? (
                  t("tasksContextRestricted")
                ) : value && !value.restricted ? (
                  target ? (
                    <Link
                      className="inline-flex min-h-11 items-center text-brand underline"
                      to={target}
                    >
                      {value.name}
                    </Link>
                  ) : (
                    value.name
                  )
                ) : (
                  t("tasksContextNone")
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {manage && task.status !== "completed" && !editing && (
        <button
          type="button"
          ref={editorTrigger}
          className={button}
          disabled={disabled}
          onClick={() => {
            setExpectedVersion(task.version);
            setEditing(true);
          }}
        >
          {t("tasksContextEdit")}
        </button>
      )}
      {editing && manage && (
        <form onSubmit={submit} className="space-y-3 rounded-xl border border-slate-200 p-3">
          <h4 ref={editorHeading} tabIndex={-1} className="font-semibold">
            {t("tasksContextEdit")}
          </h4>
          {message && (
            <p ref={alert} tabIndex={-1} role="alert" className="text-sm text-red-800">
              {t(message)}
            </p>
          )}
          {busy && <p role="status">{t("tasksSaving")}</p>}
          {(["order", "product"] as const).map((slot) => {
            const query = slot === "order" ? orders : products;
            const rows =
              slot === "order"
                ? (orders.data?.items ?? [])
                    .filter((row) => Number.isSafeInteger(row.id) && row.id > 0)
                    .map((row) => ({ id: String(row.id), name: row.order_number }))
                : (products.data?.items ?? [])
                    .filter((row) => Number.isSafeInteger(row.id) && row.id > 0)
                    .map((row) => ({ id: String(row.id), name: row.name }));
            const page = slot === "order" ? orderPage : productPage;
            const setPage = slot === "order" ? setOrderPage : setProductPage;
            const next = slot === "order" ? orders.data?.nextPage : products.data?.nextPage;
            return (
              <div key={slot} className="space-y-2">
                <label className="block text-sm font-semibold">
                  {t(labels[slot])}
                  <select
                    className={control}
                    value={draft[slot] ?? ""}
                    disabled={blocked || !permissions[slot] || query.isFetching || query.isError}
                    onChange={(event) => {
                      const value = event.target.value;
                      setDraft((old) => ({ ...old, [slot]: value || null }));
                      setDraftNames((old) => ({
                        ...old,
                        [slot]: rows.find((row) => row.id === value)?.name,
                      }));
                    }}
                  >
                    <option value="">{t("tasksContextChoose")}</option>
                    {draft[slot] &&
                      !rows.some((row) => row.id === draft[slot]) &&
                      draftNames[slot] && (
                        <option value={draft[slot] ?? ""}>{draftNames[slot]}</option>
                      )}
                    {rows.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </label>
                {query.isError && <p role="alert">{t("tasksUnavailable")}</p>}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={button}
                    disabled={blocked || page <= 1 || !permissions[slot]}
                    onClick={() => setPage(page - 1)}
                  >
                    {t("tasksPrevious")}
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={blocked || !next || !permissions[slot]}
                    onClick={() => setPage(page + 1)}
                  >
                    {t("tasksNext")}
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={blocked}
                    onClick={() => setDraft((old) => ({ ...old, [slot]: null }))}
                  >
                    {t("tasksContextRemove")}
                  </button>
                </div>
              </div>
            );
          })}
          <div className="space-y-2">
            <p className="text-sm font-semibold">{t("tasksContextLocation")}</p>
            {"location" in draft && (
              <p role="status" className="text-sm">
                {draft.location
                  ? t("tasksContextSelected", { name: draftNames.location ?? "" })
                  : t("tasksContextNone")}
              </p>
            )}
            {locations.isError && <p role="alert">{t("tasksUnavailable")}</p>}
            {canLocation && locations.data && (
              <>
                <p className="text-sm">
                  {locations.data.parent?.path.join(" / ") ?? t("locationRoots")}
                </p>
                <ul className="space-y-1">
                  {locations.data.rows
                    .filter((row) => row.active)
                    .map((row) => (
                      <li key={row.id} className="flex flex-wrap items-center gap-2 text-sm">
                        <span>{row.name}</span>
                        <button
                          type="button"
                          className={button}
                          disabled={blocked}
                          onClick={() => {
                            setDraft((old) => ({ ...old, location: row.id }));
                            setDraftNames((old) => ({ ...old, location: row.path.join(" / ") }));
                          }}
                        >
                          {t("tasksContextChoose")}
                        </button>
                        {row.kind !== "bin" && (
                          <button
                            type="button"
                            className={button}
                            disabled={blocked}
                            onClick={() => {
                              setStack((old) => [...old, parent]);
                              setParent(row.id);
                              setLocationPage(1);
                            }}
                          >
                            {t("tasksContextBrowse")}
                          </button>
                        )}
                      </li>
                    ))}
                </ul>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={button}
                    disabled={blocked || !stack.length}
                    onClick={() => {
                      setParent(stack[stack.length - 1]);
                      setStack((old) => old.slice(0, -1));
                      setLocationPage(1);
                    }}
                  >
                    {t("tasksContextUp")}
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={blocked || locationPage <= 1}
                    onClick={() => setLocationPage(locationPage - 1)}
                  >
                    {t("tasksPrevious")}
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={blocked || locationPage * 25 >= locations.data.total_count}
                    onClick={() => setLocationPage(locationPage + 1)}
                  >
                    {t("tasksNext")}
                  </button>
                </div>
              </>
            )}
            <button
              type="button"
              className={button}
              disabled={blocked}
              onClick={() => setDraft((old) => ({ ...old, location: null }))}
            >
              {t("tasksContextRemove")}
            </button>
          </div>
          <label className="block text-sm font-semibold">
            {t("tasksContextReason")}
            <textarea
              className={control}
              maxLength={500}
              value={reason}
              disabled={blocked}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {pending ? (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => void save(pending)}
              >
                {t("tasksContextRetry")}
              </button>
            ) : (
              <button type="submit" className={button} disabled={busy || stale}>
                {t("tasksContextSave")}
              </button>
            )}
            {stale && !reviewLatest && (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() =>
                  void onRefresh().then((ok) => {
                    if (ok) setReviewLatest(true);
                  })
                }
              >
                {t("tasksContextReload")}
              </button>
            )}
            {stale && reviewLatest && (
              <button
                type="button"
                className={button}
                onClick={() => {
                  setExpectedVersion(task.version);
                  setStale(false);
                  setReviewLatest(false);
                  setMessage(null);
                }}
              >
                {t("tasksContextReviewLatest")}
              </button>
            )}
            {!pending && (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => {
                  restoreFocus.current = true;
                  setEditing(false);
                  setDraft({});
                  setDraftNames({});
                  setReason("");
                  setStale(false);
                  setReviewLatest(false);
                  setMessage(null);
                }}
              >
                {t("tasksDiscard")}
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
