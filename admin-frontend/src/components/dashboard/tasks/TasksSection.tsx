import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  AccessState,
  Pagination,
  localizeStatus,
  useEffectiveAccess,
  useLanguage,
  type TranslationKey,
} from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import {
  createTask,
  getTask,
  getTaskHistory,
  listTaskAssignees,
  listTasks,
  patchTask,
  type TaskCreate,
  type TaskPatch,
} from "@/api/tasks";
import { button, denied } from "../inventory/inventoryUi";
import { readAdminQuery, updateAdminQuery } from "../adminDashboardQuery";
import { utcToColomboInput } from "../scheduledOfferForm";
import TaskEditor from "./TaskEditor";
import TaskContextFields from "./TaskContextFields";
import TaskComments from "./TaskComments";
import TaskStateActions from "./TaskStateActions";

type Props = { scope: string; onDirtyChange?: (dirty: boolean) => void };

export default function TasksSection(props: Props) {
  const access = useEffectiveAccess();
  const readable = access.state === "ready" && access.can("tasks.read");
  const support = Boolean(getAccessTokenClaims().support_session_id);
  const manage = readable && !support && access.can("tasks.manage");
  const canUpdate = readable && !support && access.can("tasks.update");
  if (!readable)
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
  return <TaskWorkspace key={props.scope} {...props} manage={manage} canUpdate={canUpdate} />;
}

function TaskWorkspace({
  scope,
  manage,
  canUpdate,
  onDirtyChange,
}: Props & { manage: boolean; canUpdate: boolean }) {
  const { t, language } = useLanguage();
  const client = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const routeState = readAdminQuery(new URLSearchParams(location.search));
  const taskId = routeState.taskId;
  const overdue = routeState.taskOverdue;
  const prefix = useMemo(() => ["admin", "tasks", scope] as const, [scope]);
  const pendingKey = useMemo(() => [...prefix, "pending-create"] as const, [prefix]);
  const [pending, setPending] = useState<TaskCreate | null>(
    () => client.getQueryData(pendingKey) ?? null,
  );
  const [editor, setEditor] = useState<"create" | "edit" | null>(() => (pending ? "create" : null));
  const [editorRevision, setEditorRevision] = useState(0);
  const [editId, setEditId] = useState<string | null>(null);
  const [draftDirty, setDraftDirty] = useState(false);
  const [transitionDirty, setTransitionDirty] = useState(false);
  const [contextDirty, setContextDirty] = useState(false);
  const [page, setPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [peoplePage, setPeoplePage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState<TranslationKey | null>(null);
  const [saved, setSaved] = useState<TranslationKey | null>(null);
  const [stateUpdated, setStateUpdated] = useState(false);
  const [focusStatus, setFocusStatus] = useState(false);
  const mounted = useRef(true);
  const lock = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const resultMessage = useRef<HTMLParagraphElement>(null);
  const statusValue = useRef<HTMLElement>(null);
  const returnFocus = useRef<"create" | "edit" | null>(null);
  const list = useQuery({
    queryKey: [...prefix, "list", page, overdue],
    queryFn: ({ signal }) => listTasks(page, overdue, signal),
    retry: false,
    gcTime: 0,
    enabled: !forbidden,
  });
  const detail = useQuery({
    queryKey: [...prefix, "detail", taskId],
    queryFn: ({ signal }) => getTask(taskId!, signal),
    retry: false,
    gcTime: 0,
    enabled: Boolean(taskId) && !forbidden,
  });
  const people = useQuery({
    queryKey: [...prefix, "assignees", peoplePage],
    queryFn: ({ signal }) => listTaskAssignees(peoplePage, signal),
    retry: false,
    gcTime: 0,
    enabled: manage && Boolean(editor) && !forbidden,
  });
  const history = useQuery({
    queryKey: [...prefix, "history", taskId, historyPage],
    queryFn: ({ signal }) => getTaskHistory(taskId!, historyPage, signal),
    retry: false,
    gcTime: 0,
    enabled: Boolean(taskId) && !forbidden,
  });
  const immediateDenied = [list.error, detail.error, people.error, history.error].some(denied);

  useEffect(() => {
    client.setQueryDefaults(pendingKey, { gcTime: Infinity });
  }, [client, pendingKey]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);
  const failClosed = useCallback(() => {
    controller.current?.abort();
    setForbidden(true);
    setPending(null);
    setEditor(null);
    void client.cancelQueries({ queryKey: prefix });
    client.removeQueries({ queryKey: prefix });
    onDirtyChange?.(false);
  }, [client, onDirtyChange, prefix]);
  useEffect(() => {
    if (immediateDenied) failClosed();
  }, [failClosed, immediateDenied]);
  useEffect(() => {
    if (editor === "edit" && editId !== taskId) {
      setEditor(null);
      setMessage(null);
      setStale(false);
    }
  }, [editId, editor, taskId]);
  useEffect(() => {
    if (!editor && returnFocus.current) {
      (returnFocus.current === "create" ? createButton : editButton).current?.focus();
      returnFocus.current = null;
    }
  }, [editor, taskId]);
  useEffect(() => {
    if (saved) resultMessage.current?.focus();
  }, [saved]);
  useEffect(() => {
    if (focusStatus && !detail.isFetching) {
      statusValue.current?.focus();
      setFocusStatus(false);
    }
  }, [detail.data, detail.isFetching, focusStatus]);
  useEffect(() => {
    setHistoryPage(1);
    setStateUpdated(false);
  }, [taskId]);
  const dirty = Boolean(draftDirty || pending || busy || transitionDirty || contextDirty);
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
    const params = new URLSearchParams(location.search);
    if (params.has("taskId") && !taskId) {
      const search = updateAdminQuery(params, { taskId: undefined });
      navigate(
        { pathname: location.pathname, search: search ? `?${search}` : "" },
        { replace: true },
      );
    }
  }, [location.pathname, location.search, navigate, taskId]);

  function remember(value: TaskCreate | null) {
    setPending(value);
    if (value) client.setQueryData(pendingKey, value);
    else client.removeQueries({ queryKey: pendingKey, exact: true });
  }
  function startRequest() {
    const next = new AbortController();
    controller.current = next;
    lock.current = true;
    setBusy(true);
    return next;
  }
  function finishRequest(active: AbortController) {
    if (mounted.current && !active.signal.aborted) {
      controller.current = null;
      lock.current = false;
      setBusy(false);
    }
  }
  async function runCreate(body: TaskCreate) {
    if (!manage || lock.current || forbidden) return;
    remember(body);
    setMessage(null);
    const active = startRequest();
    try {
      const receipt = await createTask(body, active.signal);
      if (!mounted.current || active.signal.aborted) return;
      if (
        receipt.operation_id !== body.operation_id ||
        !/^[1-9][0-9]{0,18}$/.test(receipt.id) ||
        BigInt(receipt.id) > 9223372036854775807n
      ) {
        setMessage("tasksUncertain");
        return;
      }
      remember(null);
      setEditor(null);
      setDraftDirty(false);
      setSaved(body.reminder_enabled ? "tasksSavedReminder" : "tasksSaved");
      onDirtyChange?.(false);
      void client.invalidateQueries({ queryKey: [...prefix, "list"] });
      const search = updateAdminQuery(location.search, { section: "tasks", taskId: receipt.id });
      navigate({ pathname: location.pathname, search: `?${search}` });
    } catch (error) {
      if (!mounted.current || active.signal.aborted) return;
      if (denied(error)) failClosed();
      else if (
        error instanceof RequestError &&
        (error.status === 422 || (error.status === 409 && error.code === "OPERATION_CONFLICT"))
      ) {
        remember(null);
        setMessage(
          error.code === "TASK_ASSIGNEE_INELIGIBLE"
            ? "tasksAssigneeInvalid"
            : error.code === "OPERATION_CONFLICT"
              ? "tasksCreateConflict"
              : "tasksInvalid",
        );
      } else setMessage("tasksUncertain");
    } finally {
      finishRequest(active);
    }
  }
  async function runPatch(id: string, body: TaskPatch) {
    if (!manage || lock.current || forbidden) return;
    setMessage(null);
    const active = startRequest();
    try {
      const receipt = await patchTask(id, body, active.signal);
      if (!mounted.current || active.signal.aborted) return;
      setEditor(null);
      setDraftDirty(false);
      setSaved(
        receipt.status === "noop"
          ? "tasksNoChanges"
          : (body.reminder_enabled ?? selected?.reminder_enabled)
            ? "tasksSavedReminder"
            : "tasksSaved",
      );
      setStale(false);
      onDirtyChange?.(false);
      void client.invalidateQueries({ queryKey: [...prefix, "list"] });
      void client.invalidateQueries({ queryKey: [...prefix, "detail", id] });
    } catch (error) {
      if (!mounted.current || active.signal.aborted) return;
      if (denied(error)) failClosed();
      else if (error instanceof RequestError && error.code === "TASK_ASSIGNEE_INELIGIBLE")
        setMessage("tasksAssigneeInvalid");
      else if (error instanceof RequestError && error.code === "TASK_CONTEXT_REASSIGNMENT_BLOCKED")
        setMessage("tasksAssigneeContextBlocked");
      else if (error instanceof RequestError && error.status === 422) setMessage("tasksInvalid");
      else {
        setStale(true);
        setMessage(
          error instanceof RequestError && error.status === 409
            ? "tasksConflict"
            : "tasksPatchUncertain",
        );
      }
    } finally {
      finishRequest(active);
    }
  }
  async function reloadTask() {
    const result = await detail.refetch();
    if (!mounted.current) return;
    if (denied(result.error)) {
      failClosed();
      return;
    }
    if (result.data && !result.error) {
      setEditorRevision((value) => value + 1);
      setStale(false);
      setMessage(null);
    } else setMessage("tasksUnavailable");
  }
  const onEditorDirty = useCallback((value: boolean) => setDraftDirty(value), []);
  const onTransitionDirty = useCallback((value: boolean) => setTransitionDirty(value), []);
  const onContextDirty = useCallback((value: boolean) => setContextDirty(value), []);
  const refetchDetail = detail.refetch;
  const refetchHistory = history.refetch;
  const refreshState = useCallback(async () => {
    const [next, nextHistory] = await Promise.all([refetchDetail(), refetchHistory()]);
    if (!mounted.current) return false;
    if (denied(next.error) || denied(nextHistory.error)) {
      failClosed();
      return false;
    }
    return Boolean(next.data && !next.error);
  }, [failClosed, refetchDetail, refetchHistory]);
  if (forbidden || immediateDenied) return <AccessState state="denied" />;
  const selected = detail.data;
  const statusKey = {
    pending: "tasksPending",
    in_progress: "tasksInProgress",
    blocked: "tasksBlocked",
    completed: "tasksCompleted",
  } as const;
  const priorityKey = { low: "tasksLow", normal: "tasksNormal", high: "tasksHigh" } as const;
  const historyKey = {
    created: "tasksHistoryCreated",
    edited: "tasksHistoryEdited",
    assigned: "tasksHistoryAssigned",
    transitioned: "tasksHistoryTransitioned",
    context_changed: "tasksHistoryContext",
  } as const;
  const linkFor = (id?: string) => {
    const query = updateAdminQuery(location.search, { section: "tasks", taskId: id });
    return { pathname: location.pathname, search: `?${query}` };
  };
  return (
    <section className="min-w-0 space-y-4">
      <h1 className="font-display text-2xl font-extrabold text-ink">{t("tasksTitle")}</h1>
      <p className="text-sm text-slate-600">{t("tasksScope")}</p>
      {saved && (
        <p
          ref={resultMessage}
          tabIndex={-1}
          role="status"
          className="rounded-xl bg-green-50 p-3 text-sm text-green-900"
        >
          {t(saved)}
        </p>
      )}
      {manage && !editor && !pending && (
        <button
          ref={createButton}
          type="button"
          className={button}
          disabled={contextDirty || transitionDirty}
          onClick={() => {
            setSaved(null);
            setEditor("create");
          }}
        >
          {t("tasksNew")}
        </button>
      )}
      {editor &&
        manage &&
        (editor === "create" ||
          (editId === taskId && selected?.id === editId && !detail.isError)) && (
          <TaskEditor
            key={`${editor}:${editor === "edit" ? taskId : "new"}:${editorRevision}`}
            task={editor === "edit" ? (selected ?? null) : null}
            pending={pending}
            people={people.data?.rows ?? []}
            peoplePage={peoplePage}
            peopleTotal={people.data?.total_count ?? 0}
            peopleLoading={people.isLoading}
            busy={busy}
            stale={stale}
            error={message}
            onPeoplePage={setPeoplePage}
            onDirty={onEditorDirty}
            onCreate={(body) => void runCreate(body)}
            onPatch={(id, body) => void runPatch(id, body)}
            onRetry={() => {
              if (pending) void runCreate(pending);
            }}
            onReload={() => void reloadTask()}
            onDiscard={() => {
              returnFocus.current = editor;
              setEditor(null);
              setStale(false);
              setMessage(null);
              setDraftDirty(false);
              onDirtyChange?.(false);
            }}
          />
        )}
      {people.isError && editor && !immediateDenied && (
        <p role="alert" className="text-sm text-red-800">
          {t("tasksUnavailable")}
        </p>
      )}
      {taskId && !editor && (
        <div className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
          <Link
            className="inline-flex min-h-11 items-center text-sm font-semibold text-brand"
            to={linkFor()}
          >
            {t("tasksBack")}
          </Link>
          <h2 className="text-lg font-bold">{t("tasksDetails")}</h2>
          {stateUpdated && (
            <p role="status" className="text-sm text-green-800">
              {t("tasksStateUpdated")}
            </p>
          )}
          {detail.isPending && <p role="status">{t("tasksLoading")}</p>}
          {detail.isError && <p role="alert">{t("tasksUnavailable")}</p>}
          {selected && !detail.isError && (
            <>
              <h3 className="break-words text-base font-bold">{selected.title}</h3>
              <p className="whitespace-pre-wrap break-words text-sm">{selected.description}</p>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="font-semibold">{t("tasksAssignee")}</dt>
                  <dd>
                    {selected.assignee_name} ({localizeStatus(selected.assignee_status, language)})
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold">{t("tasksPriority")}</dt>
                  <dd>{t(priorityKey[selected.priority])}</dd>
                </div>
                <div>
                  <dt className="font-semibold">{t("tasksStatus")}</dt>
                  <dd ref={statusValue} tabIndex={-1}>
                    {t(statusKey[selected.status])}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold">{t("tasksDue")}</dt>
                  <dd>
                    {selected.due_at
                      ? utcToColomboInput(selected.due_at).replace("T", " ")
                      : t("tasksNoDue")}
                  </dd>
                </div>
              </dl>
              <p className="text-sm text-slate-600">
                {t("tasksVersion", { version: selected.version })}
              </p>
              <TaskContextFields
                key={`context:${scope}:${selected.id}`}
                task={selected}
                scope={scope}
                manage={manage}
                disabled={transitionDirty || busy}
                onDirtyChange={onContextDirty}
                onForbidden={failClosed}
                onRefresh={refreshState}
              />
              {manage && selected.status !== "completed" && (
                <button
                  ref={editButton}
                  type="button"
                  className={button}
                  disabled={contextDirty || transitionDirty}
                  onClick={() => {
                    setSaved(null);
                    setEditId(selected.id);
                    setEditor("edit");
                  }}
                >
                  {t("tasksEdit")}
                </button>
              )}
              {canUpdate && (
                <TaskStateActions
                  key={`state:${scope}:${selected.id}`}
                  task={selected}
                  scope={scope}
                  disabled={contextDirty}
                  onDirtyChange={onTransitionDirty}
                  onForbidden={failClosed}
                  onRefresh={refreshState}
                  onBegin={() => setStateUpdated(false)}
                  onSuccess={() => {
                    setStateUpdated(true);
                    void refreshState().then((ok) => {
                      if (ok && mounted.current) setFocusStatus(true);
                    });
                  }}
                />
              )}
              <TaskComments
                key={`comments:${scope}:${selected.id}`}
                taskId={selected.id}
                scope={scope}
                canWrite={manage || canUpdate}
                onForbidden={failClosed}
              />
              <section
                className="space-y-2 border-t border-slate-200 pt-3"
                aria-label={t("tasksHistory")}
              >
                <h3 className="font-semibold">{t("tasksHistory")}</h3>
                <p className="text-xs text-slate-600">{t("tasksHistoryTimeZone")}</p>
                {history.isPending && <p role="status">{t("tasksLoading")}</p>}
                {history.isError && (
                  <div>
                    <p role="alert">{t("tasksHistoryUnavailable")}</p>
                    <button type="button" className={button} onClick={() => void history.refetch()}>
                      {t("tasksRetry")}
                    </button>
                  </div>
                )}
                {history.data && !history.isError && history.data.rows.length === 0 && (
                  <p>{t("tasksHistoryEmpty")}</p>
                )}
                {history.data && !history.isError && (
                  <ol className="space-y-2">
                    {history.data.rows.map((row) => (
                      <li key={row.id} className="break-words rounded-lg bg-slate-50 p-3 text-sm">
                        <p className="font-semibold">
                          {t(historyKey[row.action])} · {row.actor_name}
                        </p>
                        <time dateTime={row.created_at}>
                          {new Intl.DateTimeFormat(language, {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: "Asia/Colombo",
                          }).format(new Date(row.created_at))}
                        </time>
                        {row.previous_status &&
                          row.status &&
                          row.previous_status !== row.status && (
                            <p>
                              {t(statusKey[row.previous_status])} → {t(statusKey[row.status])}
                            </p>
                          )}
                        {row.reason && <p className="whitespace-pre-wrap">{row.reason}</p>}
                      </li>
                    ))}
                  </ol>
                )}
                {history.data &&
                  !history.isError &&
                  history.data.total_count > history.data.limit && (
                    <Pagination
                      page={historyPage}
                      pageSize={history.data.limit}
                      totalCount={history.data.total_count}
                      onPageChange={setHistoryPage}
                    />
                  )}
              </section>
            </>
          )}
        </div>
      )}
      {!taskId && !editor && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
            <h2 className="font-semibold">{overdue ? t("tasksOverdue") : t("tasksAll")}</h2>
            <button
              type="button"
              className={button}
              aria-pressed={overdue}
              onClick={() => {
                setPage(1);
                navigate(
                  {
                    pathname: location.pathname,
                    search: `?${updateAdminQuery(location.search, {
                      section: "tasks",
                      taskOverdue: overdue ? undefined : true,
                    })}`,
                  },
                  { replace: true },
                );
              }}
            >
              {overdue ? t("tasksShowAll") : t("tasksShowOverdue")}
            </button>
          </div>
          {list.isPending && (
            <p role="status" className="p-4">
              {t("tasksLoading")}
            </p>
          )}
          {list.isError && (
            <div className="p-4">
              <p role="alert">{t("tasksUnavailable")}</p>
              <button type="button" className={button} onClick={() => void list.refetch()}>
                {t("tasksRetry")}
              </button>
            </div>
          )}
          {list.data && !list.isError && list.data.rows.length === 0 && (
            <p className="p-4">{t("tasksEmpty")}</p>
          )}
          {list.data &&
            !list.isError &&
            list.data.rows.map((row) => (
              <Link
                key={row.id}
                to={linkFor(row.id)}
                className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4 focus-visible:outline-2 focus-visible:outline-brand"
              >
                <span className="min-w-0 break-words font-semibold">{row.title}</span>
                <span className="text-sm text-slate-600">
                  {t(statusKey[row.status])} · {row.assignee_name}
                </span>
              </Link>
            ))}
          {list.data && !list.isError && list.data.total_count > list.data.limit && (
            <Pagination
              page={page}
              pageSize={list.data.limit}
              totalCount={list.data.total_count}
              onPageChange={setPage}
            />
          )}
        </div>
      )}
    </section>
  );
}
