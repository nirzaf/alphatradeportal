import { useEffect, useMemo, useRef, useState } from "react";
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
  const [error, setError] = useState<TranslationKey | null>(null);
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
    if (!canWrite || saving || (!intent && !draft.trim())) return;
    setError(null);
    setSaving(true);
    const sealed =
      intent ??
      ({ operation_id: crypto.randomUUID(), body: draft.trim() } satisfies TaskCommentCreate);
    if (!intent) {
      client.setQueryDefaults(intentKey, { gcTime: Infinity });
      client.setQueryData(intentKey, sealed);
      setIntent(sealed);
    }
    try {
      await postTaskComment(taskId, sealed);
      client.removeQueries({ queryKey: intentKey, exact: true });
      setIntent(null);
      setDraft("");
      await query.refetch();
      focusAfterSubmit.current = true;
    } catch (cause) {
      if (cause instanceof RequestError && [401, 403, 404].includes(cause.status)) {
        client.removeQueries({ queryKey: intentKey, exact: true });
        setIntent(null);
        onForbidden();
      } else if (cause instanceof RequestError && cause.status === 422) {
        client.removeQueries({ queryKey: intentKey, exact: true });
        setIntent(null);
        setError("tasksCommentInvalid");
      } else {
        setError("tasksCommentUncertain");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-3 border-t border-slate-200 pt-4" aria-label={t("tasksComments")}>
      <h3 className="font-semibold">{t("tasksComments")}</h3>
      {query.isPending && <p role="status">{t("tasksLoading")}</p>}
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
          {error && <p role="alert">{t(error)}</p>}
          <label className="block space-y-1 text-sm font-semibold">
            <span>{t("tasksCommentLabel")}</span>
            <textarea
              ref={textarea}
              className="min-h-24 w-full rounded-xl border border-slate-300 p-3 font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              value={intent?.body ?? draft}
              maxLength={1000}
              disabled={saving || Boolean(intent)}
              onChange={(event) => setDraft(event.target.value)}
              aria-label={t("tasksCommentLabel")}
            />
          </label>
          <button
            type="button"
            className={button}
            disabled={saving || (!intent && !draft.trim())}
            onClick={() => void submit()}
          >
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
