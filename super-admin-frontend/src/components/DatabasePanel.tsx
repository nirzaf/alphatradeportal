import { useMemo } from "react";
import { queryPage, useOperationalQuery, useQueryDraft } from "@/hooks/useOperationalQuery";
import { ArrowUpRight, Database, Search } from "lucide-react";
import { AsyncButton, Pagination, useLanguage } from "@alphatrade/shared";
import * as api from "@/api/superAdmin";
import {
  useSuperAdminDatabaseEntities,
  useSuperAdminDatabaseRecords,
} from "@/hooks/useSuperAdminData";

type Props = {
  baseDomain: string;
  onNavigate: (section: "users" | "orders" | "health" | "enhancement" | "settings") => void;
};

const entityTranslationKeys: Record<string, Parameters<ReturnType<typeof useLanguage>["t"]>[0]> = {
  users: "databaseUsers",
  products: "databaseProducts",
  product_categories: "databaseCategories",
  product_images: "databaseProductImages",
  orders: "databaseOrders",
  order_items: "databaseOrderItems",
  order_status_history: "databaseOrderHistory",
  stock_adjustments: "databaseStockAdjustments",
  notifications: "databaseNotifications",
  email_outbox: "databaseEmailOutbox",
  image_enhancements: "databaseImageEnhancements",
  image_jobs: "databaseImageJobs",
  system_settings: "databaseSystemSettings",
  retention_snapshots: "databaseRetentionSnapshots",
  audit_events: "databaseAuditEvents",
  auth_audit_logs: "databaseAuthAuditLogs",
};

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
}

export default function DatabasePanel({ baseDomain, onNavigate }: Props) {
  const { t } = useLanguage();
  const [route, updateRoute] = useOperationalQuery("database", {
    Entity: "",
    Page: "1",
    Search: "",
    Field: "",
    Value: "",
    Sort: "",
    Direction: "desc",
  });
  const page = queryPage(route.Page);
  const setPage = (value: number) => updateRoute({ Page: String(value) });
  const entitiesQuery = useSuperAdminDatabaseEntities();
  const entityData = entitiesQuery.data?.entities;
  const entities = useMemo(() => entityData ?? [], [entityData]);
  const selected = useMemo(
    () => entities.find((entity) => entity.key === route.Entity) ?? entities[0],
    [entities, route.Entity],
  );
  const selectedKey = selected?.key ?? "";
  const applied = useMemo(
    () => ({
      search: route.Search,
      filterField: selected?.filterFields.includes(route.Field) ? route.Field : "",
      filterValue: route.Value,
      sort: selected?.sortFields.includes(route.Sort) ? route.Sort : (selected?.defaultSort ?? ""),
      direction: route.Direction === "asc" ? "asc" : "desc",
    }),
    [route, selected],
  );
  const [draft, setDraft] = useQueryDraft(applied);
  const { search, filterField, filterValue, sort, direction } = draft;
  const setSearch = (search: string) => setDraft((current) => ({ ...current, search }));
  const setFilterField = (filterField: string) =>
    setDraft((current) => ({ ...current, filterField, filterValue: "" }));
  const setFilterValue = (filterValue: string) =>
    setDraft((current) => ({ ...current, filterValue }));
  const setSort = (sort: string) => setDraft((current) => ({ ...current, sort }));
  const setDirection = (direction: string) => setDraft((current) => ({ ...current, direction }));
  const setSelectedKey = (Entity: string) =>
    updateRoute({
      Entity,
      Page: "1",
      Search: "",
      Field: "",
      Value: "",
      Sort: "",
      Direction: "desc",
    });

  const recordFilters = useMemo<Record<string, string | number>>(
    () => ({
      page,
      search: applied.search,
      filter_field: applied.filterField,
      filter_value: applied.filterField ? applied.filterValue : "",
      sort: applied.sort || selected?.defaultSort || "",
      direction: applied.direction,
    }),
    [applied, page, selected?.defaultSort],
  );
  const recordsQuery = useSuperAdminDatabaseRecords(
    selected?.key ?? "",
    recordFilters,
    Boolean(selected),
  );
  const records = recordsQuery.data?.items ?? [];
  const totalCount = recordsQuery.data?.totalCount ?? 0;
  const loading = entitiesQuery.isFetching || recordsQuery.isFetching;
  const queryError = entitiesQuery.error ?? recordsQuery.error;
  const displayError = queryError instanceof Error ? queryError.message : "";
  const applyFilters = () => {
    updateRoute({
      Page: "1",
      Entity: selectedKey,
      Search: search.trim(),
      Field: filterField,
      Value: filterField ? filterValue.trim() : "",
      Sort: sort,
      Direction: direction,
    });
  };
  const entityLabel = (entity: api.DatabaseEntity) =>
    t(entityTranslationKeys[entity.key] || "databaseRecords");
  const action = selected?.actions[0];
  const actionTarget =
    action === "manage_users"
      ? "users"
      : action === "manage_orders"
        ? "orders"
        : action === "retry_outbox"
          ? "health"
          : action === "reprocess_images"
            ? "enhancement"
            : action === "manage_settings"
              ? "settings"
              : null;

  return (
    <section
      className="grid grid-cols-1 lg:grid-cols-[230px_minmax(0,1fr)] gap-4 items-start"
      aria-label={t("databaseOperations")}
    >
      <aside className="lg:sticky lg:top-24 p-3 grid gap-1 max-h-none lg:max-h-[calc(100dvh-120px)] overflow-auto rounded-xl border border-border bg-white shadow-sm flex lg:block gap-2">
        <h2 className="hidden lg:flex items-center gap-2 mx-2 my-1 mb-2.5 font-display font-extrabold text-[13px]">
          <Database size={18} aria-hidden="true" />
          {t("databaseEntities")}
        </h2>
        {entities.map((entity) => (
          <button
            type="button"
            key={entity.key}
            className={`min-h-11 min-w-max lg:min-w-0 px-3 py-2 rounded-xl border-0 text-left text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${entity.key === selectedKey ? "bg-brand-soft text-brand-dark" : "bg-transparent text-ink-muted hover:bg-brand-soft hover:text-brand-dark"}`}
            onClick={() => setSelectedKey(entity.key)}
          >
            {entityLabel(entity)}
          </button>
        ))}
      </aside>
      <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-white shadow-sm">
        <header className="p-5 flex items-start justify-between gap-4 border-b border-border">
          <div>
            <h2 className="m-0 mb-1 font-display font-extrabold text-[19px]">
              {selected ? entityLabel(selected) : t("databaseRecords")}
            </h2>
            <p className="m-0 text-ink-muted text-[11px] max-w-[230px]">
              {t("databaseReadOnlyNotice")}
            </p>
          </div>
          {action === "manage_catalog" ? (
            <a
              className="inline-flex items-center justify-center gap-[7px] min-h-11 px-4 rounded-xl border border-border bg-white text-ink text-xs font-extrabold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              href={`https://admin.${baseDomain}?section=catalog`}
            >
              {t("manageInAdminConsole")}
              <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          ) : actionTarget ? (
            <button
              className="inline-flex items-center justify-center gap-[7px] min-h-11 px-4 rounded-xl border border-border bg-white text-ink text-xs font-extrabold hover:border-border-dark hover:bg-surface-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              type="button"
              onClick={() => onNavigate(actionTarget)}
            >
              {t("manageRecords")}
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
          ) : null}
        </header>
        <form
          className="flex flex-wrap items-end gap-2.5 p-3.5 border-b border-border"
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
        >
          <label className="flex items-center gap-2 min-h-11 min-w-[210px] flex-1 px-3 rounded-xl border border-border focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
            <Search size={16} aria-hidden="true" />
            <input
              name="database-search"
              autoComplete="off"
              spellCheck={false}
              aria-label={t("searchDatabaseRecords")}
              disabled={!selected?.searchFields.length}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`${t("searchDatabaseRecords")}…`}
              className="w-full p-0 border-0 outline-none bg-transparent text-xs"
            />
          </label>
          <select
            name="database-filter-field"
            aria-label={t("filterField")}
            value={filterField}
            onChange={(event) => {
              setFilterField(event.target.value);
              if (!event.target.value) setFilterValue("");
            }}
            className="min-h-11 px-3 rounded-xl border border-border bg-white text-ink text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <option value="">{t("noFilter")}</option>
            {selected?.filterFields.map((field) => (
              <option key={field} value={field}>
                {field}
              </option>
            ))}
          </select>
          <input
            name="database-filter-value"
            autoComplete="off"
            spellCheck={false}
            aria-label={t("filterValue")}
            disabled={!filterField}
            value={filterValue}
            onChange={(event) => setFilterValue(event.target.value)}
            placeholder={`${t("filterValue")}…`}
            className="min-h-11 px-3 rounded-xl border border-border bg-white text-ink text-xs disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          />
          <select
            name="database-sort-field"
            aria-label={t("sortField")}
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            className="min-h-11 px-3 rounded-xl border border-border bg-white text-ink text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {selected?.sortFields.map((field) => (
              <option key={field} value={field}>
                {field}
              </option>
            ))}
          </select>
          <select
            name="database-sort-direction"
            aria-label={t("sortDirection")}
            value={direction}
            onChange={(event) => setDirection(event.target.value)}
            className="min-h-11 px-3 rounded-xl border border-border bg-white text-ink text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <option value="desc">{t("newestFirst")}</option>
            <option value="asc">{t("oldestFirst")}</option>
          </select>
          <AsyncButton
            pending={loading}
            pendingLabel={t("loading")}
            type="submit"
            className="min-h-11"
          >
            {t("applyFilters")}
          </AsyncButton>
        </form>
        {displayError && (
          <div
            className="m-0 px-4 py-3 rounded-lg border border-error/20 bg-error-soft text-error-text text-xs"
            role="alert"
          >
            {displayError}
          </div>
        )}
        <div className="min-h-[180px] p-3 grid gap-2" aria-live="polite">
          {!loading && records.length === 0 && (
            <p className="m-0 text-ink-muted text-xs py-8 text-center">{t("noDatabaseRecords")}</p>
          )}
          {records.map((record) => (
            <details className="rounded-lg border border-border bg-white" key={record.id}>
              <summary className="flex items-center gap-3 min-h-12 px-3.5 py-2.5 cursor-pointer">
                <b className="text-brand-dark font-display font-extrabold text-[11px]">
                  #{record.id}
                </b>
                <span className="min-w-0 overflow-hidden text-ink-muted text-[10px] text-ellipsis whitespace-nowrap">
                  {Object.entries(record.values)
                    .slice(0, 3)
                    .map(([key, value]) => `${key}: ${displayValue(value)}`)
                    .join(" · ")}
                </span>
              </summary>
              <dl className="m-0 px-3.5 pb-3.5 pt-1 grid grid-cols-1 md:grid-cols-2 gap-2">
                {Object.entries(record.values).map(([field, value]) => (
                  <div key={field} className="min-w-0 p-2.5 rounded-md bg-surface-subtle">
                    <dt className="mb-1.5 text-ink-muted text-[9px] font-black uppercase flex items-center gap-1">
                      {field}
                      {record.redactedFields.includes(field) && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-error-soft text-error-text">
                          {t("redacted")}
                        </span>
                      )}
                      {record.truncatedFields.includes(field) && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-warning-soft text-warning-text">
                          {t("truncated")}
                        </span>
                      )}
                    </dt>
                    <dd className="m-0">
                      <pre className="m-0 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.55]">
                        {displayValue(value)}
                      </pre>
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          ))}
        </div>
        <Pagination
          page={page}
          pageSize={25}
          totalCount={totalCount}
          onPageChange={setPage}
          disabled={loading}
        />
      </div>
    </section>
  );
}
