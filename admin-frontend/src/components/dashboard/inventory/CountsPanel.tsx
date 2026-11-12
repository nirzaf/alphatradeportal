import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pagination, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";
import { getCount, getCounts, type InventoryCount } from "@/api/inventory";
import { readAdminQuery, updateAdminQuery } from "../adminDashboardQuery";
import CountDialog, {
  countActions,
  countHasReplay,
  type CountAction,
  type CountIntent,
} from "./CountDialog";
import CountReview from "./CountReview";
import { button, canRetainInventoryRead, control, denied, InventoryError } from "./inventoryUi";

export const countStatuses = {
  open: "inventoryCountOpen",
  submitted: "inventoryCountSubmitted",
  applied: "inventoryCorrectionApplied",
  cancelled: "inventoryCorrectionCancelled",
} as const;
function resultNotice(status: InventoryCount["status"], action: CountAction): TranslationKey {
  switch (status) {
    case "applied":
      return "inventoryCountAppliedNotice";
    case "submitted":
      return "inventoryCountSubmittedNotice";
    case "cancelled":
      return action === "reject" ? "inventoryCountRejectedNotice" : "inventoryCountCancelledNotice";
    default:
      return action === "create" ? "inventoryCountCreatedNotice" : "inventoryCountRecorded";
  }
}

export default function CountsPanel({
  context,
  writable,
  approvable,
  onForbidden,
  onDirtyChange,
}: {
  context: string;
  writable: boolean;
  approvable: boolean;
  onForbidden: () => void;
  onDirtyChange?: (value: boolean) => void;
}) {
  const { t, language } = useLanguage();
  const { user } = useAuth();
  const client = useQueryClient();
  const route = useLocation(),
    navigate = useNavigate();
  const state = readAdminQuery(new URLSearchParams(route.search));
  const root = ["admin", "inventory", context];
  const pendingKey = [...root, "pending-count"];
  const list = useQuery({
    queryKey: [
      ...root,
      "counts",
      state.inventoryCountStatus,
      state.inventoryPage,
      state.inventoryLocation,
    ],
    queryFn: ({ signal }) =>
      getCounts(state.inventoryCountStatus, state.inventoryPage, state.inventoryLocation, signal),
    retry: false,
    gcTime: 0,
  });
  const detail = useQuery({
    queryKey: [...root, "count", state.inventoryCount],
    queryFn: state.inventoryCount
      ? ({ signal }) => getCount(state.inventoryCount!, signal)
      : skipToken,
    retry: false,
    gcTime: 0,
  });
  const saved = useQuery<CountIntent | null>({
    queryKey: pendingKey,
    queryFn: skipToken,
    enabled: false,
    initialData: null,
    gcTime: Infinity,
  });
  const stale = useQuery<string[]>({
    queryKey: [...root, "stale-counts"],
    queryFn: skipToken,
    enabled: false,
    initialData: [],
    gcTime: Infinity,
  });
  const [editor, setEditor] = useState<{
    action: CountAction;
    record?: InventoryCount;
    saved?: CountIntent;
  } | null>(null);
  const [notice, setNotice] = useState<{ id: string; message: TranslationKey }>();
  const heading = useRef<HTMLHeadingElement>(null),
    resultHeading = useRef<HTMLHeadingElement>(null);
  const [focus, setFocus] = useState<string>();
  const accessError = [list.error, detail.error].find(denied);
  useEffect(() => {
    if (accessError) onForbidden();
  }, [accessError, onForbidden]);
  useEffect(() => {
    if (!editor && focus && (focus === "panel" || detail.data?.id === focus)) {
      (focus === "panel" ? heading : resultHeading).current?.focus();
      setFocus(undefined);
    }
  }, [editor, focus, detail.data?.id]);
  const search = (updates: Parameters<typeof updateAdminQuery>[1]) =>
    `?${updateAdminQuery(route.search, updates)}`;
  function follow(event: MouseEvent<HTMLAnchorElement>, url: string) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(url);
  }
  function refresh() {
    void list.refetch();
    if (state.inventoryCount) void detail.refetch();
  }
  const record = detail.data;
  const listData = canRetainInventoryRead(list.error) ? list.data : undefined;
  const subject = user ? String(user.id) : null;
  const owner = Boolean(subject && subject === record?.created_by);
  const independent = Boolean(
    subject && subject !== record?.created_by && subject !== record?.counted_by,
  );
  const isStale = Boolean(record && stale.data?.includes(record.id));
  const complete = record?.lines.every(
    (line) => line.counted_sellable !== null && line.counted_non_sellable !== null,
  );
  const allowed: CountAction[] = record
    ? [
        ...(writable && owner && record.status === "open" && !isStale
          ? ["record" as const, ...(complete ? ["submit" as const] : [])]
          : []),
        ...(writable && owner && ["open", "submitted"].includes(record.status)
          ? ["cancel" as const]
          : []),
        ...(approvable && independent && record.status === "submitted"
          ? [...(!isStale ? ["apply" as const] : []), "reject" as const]
          : []),
      ]
    : [];
  const newUrl = search({ inventoryCountNew: true, inventoryCount: undefined });
  const timestamp = (value: string | null) =>
    value
      ? `${new Intl.DateTimeFormat(language === "ta" ? "ta-LK" : language === "si" ? "si-LK" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(value))} UTC`
      : t("inventoryNotReported");
  async function readCurrent(id: string) {
    await client.fetchQuery({
      queryKey: [...root, "count", id],
      queryFn: ({ signal }) => getCount(id, signal),
      staleTime: 0,
    });
    client.setQueryData(pendingKey, null);
    setNotice(undefined);
    setEditor(null);
    setFocus(id);
    navigate(search({ inventoryCount: id, inventoryCountNew: undefined }));
    void list.refetch();
  }
  if (accessError) return <InventoryError error={accessError} />;
  return (
    <section className="min-w-0 space-y-4" aria-label={t("inventoryCounts")}>
      <h2 ref={heading} tabIndex={-1} className="font-semibold">
        {t("inventoryCounts")}
      </h2>
      <p className="text-sm text-slate-700">{t("inventoryCountNoStock")}</p>
      {notice && !editor && notice.id === state.inventoryCount && (
        <p role="status" className="rounded-xl bg-slate-100 p-3 text-sm">
          {t(notice.message)}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">
          {t("inventoryCountStatus")}
          <select
            className={control}
            value={state.inventoryCountStatus}
            onChange={(event) =>
              navigate(search({ inventoryCountStatus: event.target.value, inventoryPage: 1 }))
            }
          >
            {Object.entries(countStatuses).map(([value, key]) => (
              <option value={value} key={value}>
                {t(key)}
              </option>
            ))}
            <option value="all">{t("inventoryCountAll")}</option>
          </select>
        </label>
        <button
          type="button"
          className={button}
          disabled={list.isFetching || detail.isFetching}
          onClick={refresh}
        >
          {t("refresh")}
        </button>
        {writable && (
          <a
            className={`${button} inline-flex items-center`}
            href={newUrl}
            onClick={(event) => follow(event, newUrl)}
          >
            {t("inventoryCountNew")}
          </a>
        )}
      </div>
      {state.inventoryLocation && (
        <p className="break-words text-sm">
          {t("inventoryLocationId")}: {state.inventoryLocation} ·{" "}
          <a
            className="underline"
            href={search({ inventoryLocation: undefined, inventoryPage: 1 })}
            onClick={(event) =>
              follow(event, search({ inventoryLocation: undefined, inventoryPage: 1 }))
            }
          >
            {t("clearFilters")}
          </a>
        </p>
      )}
      <InventoryError error={list.error} stale={Boolean(listData)} />;
      <InventoryError error={detail.error} />
      {saved.data && (
        <div role="status" className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm">
          <p>
            {t(
              countHasReplay(saved.data) ? "inventoryResumeHelp" : "inventoryCountReadBeforeWrite",
            )}
          </p>
          <button
            className={button}
            type="button"
            onClick={() =>
              setEditor({
                action: saved.data!.action,
                record: saved.data!.record,
                saved: saved.data!,
              })
            }
          >
            {t(
              saved.data && countHasReplay(saved.data)
                ? "inventoryResume"
                : "inventoryCountReviewUnknown",
            )}
          </button>
        </div>
      )}
      {state.inventoryCountNew && writable && (
        <div className="rounded-xl border p-3">
          <p className="mb-2 text-sm">{t("inventoryCountSelectionHelp")}</p>
          <button
            type="button"
            className={button}
            disabled={Boolean(saved.data)}
            onClick={() => setEditor({ action: "create" })}
          >
            {t("inventoryCountNew")}
          </button>
        </div>
      )}
      {list.isPending && <p role="status">{t("loading")}</p>}
      {listData && (
        <>
          <ul className="space-y-2">
            {listData.rows.map((row) => {
              const url = search({ inventoryCount: row.id, inventoryCountNew: undefined });
              return (
                <li className="min-w-0 rounded-xl border p-3" key={row.id}>
                  <a
                    className={`${button} inline-flex items-center`}
                    href={url}
                    onClick={(event) => follow(event, url)}
                  >
                    {t("inventoryCountId", { id: row.id })} · {t(countStatuses[row.status])}
                  </a>
                  <p className="break-words text-sm">
                    {row.reason} · {t("inventoryLocationId")}: {row.location_id}
                  </p>
                </li>
              );
            })}
          </ul>
          {!list.isError && !listData.rows.length && <p>{t("inventoryEmpty")}</p>}
          <Pagination
            page={state.inventoryPage}
            pageSize={listData.limit}
            totalCount={listData.total_count}
            disabled={list.isFetching}
            onPageChange={(page) => navigate(search({ inventoryPage: page }))}
          />
        </>
      )}
      {state.inventoryCount && detail.isPending && <p role="status">{t("loading")}</p>}
      {record && !detail.error && (
        <article className="min-w-0 space-y-3 rounded-xl border border-slate-300 p-3">
          <h2 ref={resultHeading} tabIndex={-1} className="font-semibold">
            {t("inventoryCountId", { id: record.id })} · {t(countStatuses[record.status])}
          </h2>
          <p className="break-words text-sm">{record.reason}</p>
          <p className="text-sm">
            {t("inventoryLocationId")}: {record.location_id} · {t("inventoryCountVersion")}:{" "}
            {record.version}
          </p>
          <p className="text-sm">
            {t("inventoryCountCreator")}: #{record.created_by} · {timestamp(record.created_at)}
          </p>
          {record.counted_by && (
            <p className="text-sm">
              {t("inventoryCountCounter")}: #{record.counted_by} · {timestamp(record.submitted_at)}
            </p>
          )}
          {record.approved_by && (
            <p className="text-sm">
              {t("inventoryCorrectionDecider")}: #{record.approved_by} ·{" "}
              {timestamp(record.applied_at)}
            </p>
          )}
          {record.decision_reason && (
            <p className="break-words text-sm">{record.decision_reason}</p>
          )}
          <CountReview record={record} />
          {record.status === "submitted" && <p className="text-sm">{t("inventoryCountLocked")}</p>}
          {isStale && (
            <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm">
              {t("inventoryCountConflict")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {allowed.map((action) => (
              <button
                className={button}
                type="button"
                key={action}
                disabled={Boolean(saved.data) || detail.isFetching}
                onClick={() => setEditor({ action, record })}
              >
                {t(countActions[action])}
              </button>
            ))}
            {writable && isStale && (
              <a
                className={`${button} inline-flex items-center`}
                href={newUrl}
                onClick={(event) => follow(event, newUrl)}
              >
                {t("inventoryCountNew")}
              </a>
            )}
            {record.command_id && (
              <a
                className={`${button} inline-flex items-center break-all`}
                href={search({
                  inventoryTab: "movements",
                  inventoryCommand: record.command_id,
                  inventoryProduct: undefined,
                  inventoryLocation: undefined,
                  inventoryFrom: undefined,
                  inventoryTo: undefined,
                  inventoryKind: undefined,
                  inventoryPage: 1,
                })}
                onClick={(event) =>
                  follow(
                    event,
                    search({
                      inventoryTab: "movements",
                      inventoryCommand: record.command_id!,
                      inventoryProduct: undefined,
                      inventoryLocation: undefined,
                      inventoryFrom: undefined,
                      inventoryTo: undefined,
                      inventoryKind: undefined,
                      inventoryPage: 1,
                    }),
                  )
                }
              >
                {t("inventoryCommandId")}: {record.command_id}
              </a>
            )}
          </div>
          {record.status === "applied" &&
            record.lines.every(
              (line) => line.delta_on_hand === 0 && line.delta_non_sellable === 0,
            ) && <p className="text-sm">{t("inventoryCountZeroVariance")}</p>}
          {owner && writable && record.status === "open" && !isStale && !complete && (
            <p className="text-sm">{t("inventoryCountIncomplete")}</p>
          )}
        </article>
      )}
      {editor && (
        <CountDialog
          {...editor}
          context={context}
          onForbidden={onForbidden}
          onDirtyChange={onDirtyChange}
          onStale={(id) =>
            client.setQueryData([...root, "stale-counts"], (old: string[] = []) => [
              ...new Set([...old, id]),
            ])
          }
          onClose={() => {
            setEditor(null);
            setFocus("panel");
            refresh();
          }}
          onRead={readCurrent}
          onSuccess={(result) => {
            setEditor(null);
            setNotice({ id: result.id, message: resultNotice(result.status, editor.action) });
            setFocus(result.id);
            navigate(search({ inventoryCount: result.id, inventoryCountNew: undefined }));
          }}
        />
      )}
    </section>
  );
}
