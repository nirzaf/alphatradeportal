import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pagination, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { getTaskComments, postTaskComment, type TaskCommentCreate } from "@/api/tasks";
import { button } from "../inventory/inventoryUi";

type Props = {
  taskId: string;
  scope: string;
  canWrite: boolean;
  onForbidden: () => void;
};

export default function TaskComments({ taskId, scope, canWrite, onForbidden }: Props) {
  const { t, language } = useLanguage();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ key: TranslationKey; requestId?: string | null } | null>(
    null,
  );
  const [posted, setPosted] = useState(false);
  const errorId = useId();
  const mounted = useRef(true);
  const locked = useRef(false);
  const focusAfterSubmit = useRef(false);
  const intentKey = useMemo(
    () => ["admin", "tasks", scope, "comment-intent", taskId] as const,
    [scope, taskId],
  );
  const [intent, setIntent] = useState<TaskCommentCreate | null>(
    () => client.getQueryData<TaskCommentCreate>(intentKey) ?? null,
  );
  const textarea = useRef<HTMLTextAreaElement>(null);
  const query = useQuery({
    queryKey: ["admin", "tasks", scope, "comments", taskId, page],
    queryFn: ({ signal }) => getTaskComments(taskId, page, signal),
    retry: false,
    gcTime: 0,
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (query.error instanceof RequestError && [401, 403, 404].includes(query.error.status))
      onForbidden();
  }, [onForbidden, query.error]);

  useEffect(() => {
    if (!saving && !intent && focusAfterSubmit.current) {
      focusAfterSubmit.current = false;
      textarea.current?.focus();
    }
  }, [intent, saving]);

  async function submit() {
    if (!canWrite || locked.current) return;
    setError(null);
    setPosted(false);
    const body = draft.trim();
    if (!intent && (!body || body.includes("\0") || [...body].length > 1000)) {
      setError({ key: "tasksCommentInvalid" });
      textarea.current?.focus();
      return;
    }
    locked.current = true;
    setSaving(true);
    const sealed =
      intent ?? ({ operation_id: crypto.randomUUID(), body } satisfies TaskCommentCreate);
    if (!intent) {
      client.setQueryDefaults(intentKey, { gcTime: Infinity });
      client.setQueryData(intentKey, sealed);
      setIntent(sealed);
    }
    const clearIntent = () => {
      if (client.getQueryData<TaskCommentCreate>(intentKey)?.operation_id === sealed.operation_id)
        client.removeQueries({ queryKey: intentKey, exact: true });
      if (mounted.current) setIntent(null);
    };
    try {
      await postTaskComment(taskId, sealed);
      clearIntent();
      if (mounted.current) {
        setDraft("");
        setPosted(true);
        focusAfterSubmit.current = true;
        void query.refetch();
      }
    } catch (cause) {
      const requestId = cause instanceof RequestError ? cause.requestId : undefined;
      if (cause instanceof RequestError && [401, 403, 404].includes(cause.status)) {
        clearIntent();
        if (mounted.current) onForbidden();
      } else if (
        cause instanceof RequestError &&
        (cause.status === 422 || (cause.status === 409 && cause.code === "OPERATION_CONFLICT"))
      ) {
        clearIntent();
        if (mounted.current) {
          setDraft(sealed.body);
          setError({
            key: cause.status === 422 ? "tasksCommentInvalid" : "tasksCommentConflict",
            requestId,
          });
          focusAfterSubmit.current = true;
        }
      } else if (mounted.current) {
        setError({ key: "tasksCommentUncertain", requestId });
      }
    } finally {
      locked.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return (
    <section className="space-y-3 border-t border-slate-200 pt-4" aria-label={t("tasksComments")}>
      <h3 className="font-semibold">{t("tasksComments")}</h3>
      {query.isPending && <p role="status">{t("tasksLoading")}</p>}
      {posted && <p role="status">{t("tasksCommentPosted")}</p>}
      {query.isError && ![401, 403, 404].includes((query.error as RequestError)?.status) && (
        <div>
          <p role="alert">{t("tasksCommentsUnavailable")}</p>
          <button type="button" className={button} onClick={() => void query.refetch()}>
            {t("tasksRetry")}
          </button>
        </div>
      )}
      {query.data && !query.isError && query.data.rows.length === 0 && (
        <p className="text-sm text-slate-600">{t("tasksCommentsEmpty")}</p>
      )}
      {query.data && !query.isError && (
        <>
          <ol className="space-y-2">
            {query.data.rows.map((comment) => (
              <li key={comment.id} className="rounded-xl bg-slate-50 p-3 text-sm">
                <p className="font-semibold">{comment.author_name}</p>
                <time className="text-xs text-slate-600" dateTime={comment.created_at}>
                  {new Intl.DateTimeFormat(language, {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: "Asia/Colombo",
                  }).format(new Date(comment.created_at))}
                </time>
                <p className="mt-2 whitespace-pre-wrap break-words">{comment.body}</p>
              </li>
            ))}
          </ol>
          {query.data.total_count > query.data.limit && (
            <Pagination
              page={page}
              pageSize={query.data.limit}
              totalCount={query.data.total_count}
              onPageChange={setPage}
            />
          )}
        </>
      )}
      {canWrite && (
        <div className="space-y-2">
          {error && (
            <p id={errorId} role="alert" className="text-red-800">
              {t(error.key)}
              {error.requestId && <> {t("readFailureReference", { requestId: error.requestId })}</>}
            </p>
          )}
          <label className="block space-y-1 text-sm font-semibold">
            <span>{t("tasksCommentLabel")}</span>
            <textarea
              ref={textarea}
              className="min-h-24 w-full rounded-xl border border-slate-300 p-3 font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              value={intent?.body ?? draft}
              maxLength={1000}
              disabled={saving || Boolean(intent)}
              onChange={(event) => {
                setDraft(event.target.value);
                setError(null);
                setPosted(false);
              }}
              aria-label={t("tasksCommentLabel")}
              aria-invalid={error?.key === "tasksCommentInvalid" || undefined}
              aria-describedby={error ? errorId : undefined}
            />
          </label>
          <button type="button" className={button} disabled={saving} onClick={() => void submit()}>
            {intent
              ? t("tasksCommentRetry")
              : saving
                ? t("tasksCommentSending")
                : t("tasksCommentSend")}
          </button>
        </div>
      )}
    </section>
  );
}
