import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Database, Search } from "lucide-react";
import { AsyncButton, Pagination, useLanguage } from "@alphatrade/shared";
import * as api from "@/api/superAdmin";

type Props = {
  baseDomain: string;
  onNavigate: (section: "users" | "orders" | "health" | "enhancement" | "settings") => void;
};

const entityTranslationKeys: Record<string, Parameters<ReturnType<typeof useLanguage>["t"]>[0]> = {
  users: "databaseUsers", products: "databaseProducts", product_categories: "databaseCategories",
  product_images: "databaseProductImages", orders: "databaseOrders", order_items: "databaseOrderItems",
  order_status_history: "databaseOrderHistory", stock_adjustments: "databaseStockAdjustments",
  notifications: "databaseNotifications", email_outbox: "databaseEmailOutbox",
  image_enhancements: "databaseImageEnhancements", image_jobs: "databaseImageJobs",
  system_settings: "databaseSystemSettings", retention_snapshots: "databaseRetentionSnapshots",
  audit_events: "databaseAuditEvents", auth_audit_logs: "databaseAuthAuditLogs",
};

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
}

export default function DatabasePanel({ baseDomain, onNavigate }: Props) {
  const { t } = useLanguage();
  const [entities, setEntities] = useState<api.DatabaseEntity[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [records, setRecords] = useState<api.DatabaseRecord[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [filterField, setFilterField] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [sort, setSort] = useState("");
  const [direction, setDirection] = useState("desc");
  const [applied, setApplied] = useState({ search: "", filterField: "", filterValue: "", sort: "", direction: "desc" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const selected = useMemo(() => entities.find(entity => entity.key === selectedKey), [entities, selectedKey]);

  useEffect(() => {
    void api.databaseEntities().then(result => {
      setEntities(result.entities);
      setSelectedKey(current => current || result.entities[0]?.key || "");
    }).catch(cause => setError(cause instanceof Error ? cause.message : t("databaseLoadFailed")));
  }, [t]);

  useEffect(() => {
    if (!selected) return;
    setSort(selected.defaultSort);
    setApplied({ search: "", filterField: "", filterValue: "", sort: selected.defaultSort, direction: "desc" });
    setSearch(""); setFilterField(""); setFilterValue(""); setDirection("desc"); setPage(1);
  }, [selectedKey, selected]);

  const load = useCallback(async () => {
    if (!selected) return;
    setLoading(true); setError("");
    try {
      const result = await api.databaseRecords(selected.key, {
        page, search: applied.search || undefined,
        filter_field: applied.filterField || undefined,
        filter_value: applied.filterField ? applied.filterValue : undefined,
        sort: applied.sort || selected.defaultSort, direction: applied.direction,
      });
      setRecords(result.items); setTotalCount(result.totalCount);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("databaseLoadFailed"));
    } finally { setLoading(false); }
  }, [selected, page, applied, t]);
  useEffect(() => { void load(); }, [load]);

  const applyFilters = () => {
    setPage(1);
    setApplied({ search: search.trim(), filterField, filterValue: filterValue.trim(), sort, direction });
  };
  const entityLabel = (entity: api.DatabaseEntity) => t(entityTranslationKeys[entity.key] || "databaseRecords");
  const action = selected?.actions[0];
  const actionTarget = action === "manage_users" ? "users" : action === "manage_orders" ? "orders" : action === "retry_outbox" ? "health" : action === "reprocess_images" ? "enhancement" : action === "manage_settings" ? "settings" : null;

  return <section className="databaseConsole" aria-label={t("databaseOperations")}>
    <aside className="databaseEntities"><h2><Database size={18} />{t("databaseEntities")}</h2>{entities.map(entity => <button type="button" key={entity.key} className={entity.key === selectedKey ? "active" : ""} onClick={() => setSelectedKey(entity.key)}>{entityLabel(entity)}</button>)}</aside>
    <div className="databaseWorkspace">
      <header className="databaseWorkspaceHeader"><div><h2>{selected ? entityLabel(selected) : t("databaseRecords")}</h2><p>{t("databaseReadOnlyNotice")}</p></div>{action === "manage_catalog" ? <a className="secondaryButton" href={`https://admin.${baseDomain}?section=catalog`}>{t("manageInAdminConsole")}<ArrowUpRight size={15} /></a> : actionTarget ? <button className="secondaryButton" type="button" onClick={() => onNavigate(actionTarget)}>{t("manageRecords")}<ArrowUpRight size={15} /></button> : null}</header>
      <form className="databaseToolbar" onSubmit={event => { event.preventDefault(); applyFilters(); }}>
        <label className="databaseSearch"><Search size={16} /><input aria-label={t("searchDatabaseRecords")} disabled={!selected?.searchFields.length} value={search} onChange={event => setSearch(event.target.value)} placeholder={t("searchDatabaseRecords")} /></label>
        <select aria-label={t("filterField")} value={filterField} onChange={event => { setFilterField(event.target.value); if (!event.target.value) setFilterValue(""); }}><option value="">{t("noFilter")}</option>{selected?.filterFields.map(field => <option key={field} value={field}>{field}</option>)}</select>
        <input aria-label={t("filterValue")} disabled={!filterField} value={filterValue} onChange={event => setFilterValue(event.target.value)} placeholder={t("filterValue")} />
        <select aria-label={t("sortField")} value={sort} onChange={event => setSort(event.target.value)}>{selected?.sortFields.map(field => <option key={field} value={field}>{field}</option>)}</select>
        <select aria-label={t("sortDirection")} value={direction} onChange={event => setDirection(event.target.value)}><option value="desc">{t("newestFirst")}</option><option value="asc">{t("oldestFirst")}</option></select>
        <AsyncButton pending={loading} type="submit">{t("applyFilters")}</AsyncButton>
      </form>
      {error && <div className="superAdminError" role="alert">{error}</div>}
      <div className="databaseRecordList" aria-live="polite">
        {!loading && records.length === 0 && <p className="databaseEmpty">{t("noDatabaseRecords")}</p>}
        {records.map(record => <details className="databaseRecord" key={record.id}><summary><b>#{record.id}</b><span>{Object.entries(record.values).slice(0, 3).map(([key, value]) => `${key}: ${displayValue(value)}`).join(" · ")}</span></summary><dl>{Object.entries(record.values).map(([field, value]) => <div key={field}><dt>{field}{record.redactedFields.includes(field) && <span className="redactedBadge">{t("redacted")}</span>}{record.truncatedFields.includes(field) && <span className="truncatedBadge">{t("truncated")}</span>}</dt><dd><pre>{displayValue(value)}</pre></dd></div>)}</dl></details>)}
      </div>
      <Pagination page={page} pageSize={25} totalCount={totalCount} onPageChange={setPage} disabled={loading} />
    </div>
  </section>;
}
