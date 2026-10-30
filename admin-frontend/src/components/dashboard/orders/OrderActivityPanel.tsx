import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  Pagination,
  localizeStatus,
  useEffectiveAccess,
  useLanguage,
} from "@alphatrade/shared";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import { RequestError } from "@alphatrade/shared/api";
import {
  getOrderActivity,
  postOrderNote,
  type ActivityPerson,
  type OrderNoteCommand,
} from "@/api/orderActivity";

type Draft = { body: string; sealed: OrderNoteCommand | null };
type Props = { orderId: number; onDirtyChange?: (dirty: boolean) => void; fallback?: ReactNode };
const button =
  "min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50";
const isDenied = (error: unknown) =>
  error instanceof RequestError && [401, 403].includes(error.status);

export default function OrderActivityPanel({ orderId, onDirtyChange, fallback }: Props) {
  const access = useEffectiveAccess();
  const client = useQueryClient();
  const support = Boolean(getAccessTokenClaims().support_session_id);
  const readable = access.state === "ready" && access.can("orders.read");
  const writable = readable && access.can("orders.manage") && !support;
  const context = JSON.stringify([
    access.principalKey,
    access.state,
    access.data?.access_version,
    readable,
    writable,
    support,
  ]);
  const previous = useRef(context);
  const fallbackOwner = useRef({ context, orderId });
  useEffect(() => {
    if (previous.current !== context) {
      void client.cancelQueries({ queryKey: ["admin", "orderActivity", previous.current] });
      client.removeQueries({ queryKey: ["admin", "orderActivity", previous.current] });
      client.removeQueries({ queryKey: ["admin", "orderNoteDraft", previous.current] });
      previous.current = context;
    }
  }, [client, context]);
  if (!readable) return null;
  return (
    <Activity
      key={`${context}:${orderId}`}
      orderId={orderId}
      context={context}
      writable={writable}
      onDirtyChange={onDirtyChange}
      fallback={
        fallbackOwner.current.context === context && fallbackOwner.current.orderId === orderId
          ? fallback
          : null
      }
    />
  );
}

function Activity({
  orderId,
  context,
  writable,
  onDirtyChange,
  fallback,
}: Props & { context: string; writable: boolean }) {
  const { t, language } = useLanguage();
  const dateTime = useMemo(
    () =>
      new Intl.DateTimeFormat(language === "en" ? "en-LK" : `${language}-LK`, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Colombo",
      }),
    [language],
  );
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [failure, setFailure] = useState(false);
  const [success, setSuccess] = useState(false);
  const [discard, setDiscard] = useState(false);
  const formId = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(true);
  const busy = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const readPrefix = useMemo(
    () => ["admin", "orderActivity", context, orderId] as const,
    [context, orderId],
  );
  const draftKey = useMemo(
    () => ["admin", "orderNoteDraft", context, orderId] as const,
    [context, orderId],
  );
  const draftQuery = useQuery<Draft>({
    queryKey: draftKey,
    queryFn: skipToken,
    enabled: false,
    initialData: () => ({ body: "", sealed: null }),
    gcTime: Infinity,
  });
  const [draft, setDraft] = useState<Draft>(() => draftQuery.data ?? { body: "", sealed: null });
  const updateDraft = (value: Draft) => {
    setDraft(value);
    client.setQueryData(draftKey, value);
  };
  const query = useQuery({
    queryKey: [...readPrefix, page],
    queryFn: ({ signal }) => getOrderActivity(orderId, page, signal),
    enabled: !forbidden,
    retry: false,
    gcTime: 0,
  });
  const denied = forbidden || isDenied(query.error);
  useEffect(() => {
    if (!denied) return;
    setForbidden(true);
    setDraft({ body: "", sealed: null });
    controller.current?.abort();
    client.removeQueries({ queryKey: draftKey, exact: true });
    client.removeQueries({ queryKey: readPrefix });
  }, [denied, client, draftKey, readPrefix]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (success && !pending) textarea.current?.focus();
  }, [success, pending]);
  const noteLength = Array.from(draft.body.trim()).length;
  const dirty = writable && !denied && Boolean(draft.body || draft.sealed || pending);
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

  async function submit() {
    if (!writable || denied || busy.current || !draft.body.trim() || noteLength > 2000) return;
    const command = draft.sealed ?? { body: draft.body.trim(), operation_id: crypto.randomUUID() };
    updateDraft({ ...draft, sealed: command });
    const requestController = new AbortController();
    controller.current = requestController;
    busy.current = true;
    setPending(true);
    setFailure(false);
    setSuccess(false);
    try {
      await postOrderNote(orderId, command, requestController.signal);
      if (!mounted.current || requestController.signal.aborted) return;
      updateDraft({ body: "", sealed: null });
      setPage(1);
      setSuccess(true);
      await client.invalidateQueries({ queryKey: readPrefix });
    } catch (error) {
      if (!mounted.current || requestController.signal.aborted) return;
      if (isDenied(error)) setForbidden(true);
      else setFailure(true);
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }

  function person(value: ActivityPerson | null) {
    if (!value?.display_name) return <span>{t("orderActorUnknown")}</span>;
    const provenance =
      value?.name_provenance === "captured"
        ? "orderActorCaptured"
        : value?.name_provenance === "current_profile"
          ? "orderActorCurrent"
          : "orderActorUnknown";
    return (
      <span>
        {value?.display_name ?? t("orderActorUnknown")}{" "}
        <span className="text-slate-600">({t(provenance)})</span>
      </span>
    );
  }
  if (denied) return <p role="alert">{t("accessForbidden")}</p>;
  return (
    <section
      className="min-w-0 space-y-4 rounded-xl border border-slate-200 p-3 sm:p-4"
      aria-labelledby={`${formId}-title`}
      aria-busy={pending}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${formId}-title`} className="text-sm font-bold text-ink">
          {t("orderActivityTitle")}
        </h3>
        <button
          type="button"
          className={button}
          disabled={query.isFetching || pending}
          onClick={() => void query.refetch()}
        >
          {t("refresh")}
        </button>
      </div>
      {query.isPending && <p role="status">{t("loading")}</p>}
      {query.isError && <p role="alert">{t("orderActivityUnavailable")}</p>}
      {!query.data && fallback}
      {query.data && (
        <>
          {query.data.rows.length === 0 && <p>{t("orderActivityEmpty")}</p>}
          <ol className="space-y-3">
            {query.data.rows.map((row) => (
              <li
                key={`${row.source_kind}:${row.source_id}`}
                className="min-w-0 rounded-lg bg-slate-50 p-3 text-sm text-ink"
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>
                    {row.source_kind === "note"
                      ? t("orderOperationalNote")
                      : localizeStatus(row.to_status ?? "", language)}
                  </strong>
                  <time dateTime={row.created_at} className="text-slate-600">
                    {dateTime.format(new Date(row.created_at))}
                  </time>
                </div>
                <p className="mt-1 break-words">{person(row.actor)}</p>
                {row.operator && (
                  <p className="break-words">
                    {t("orderSupportOperator")}: {person(row.operator)}
                  </p>
                )}
                {row.reason && <p className="mt-2 whitespace-pre-wrap break-words">{row.reason}</p>}
                {row.note && <p className="mt-2 whitespace-pre-wrap break-words">{row.note}</p>}
              </li>
            ))}
          </ol>
          {query.data.total_count > 25 && (
            <Pagination
              page={page}
              pageSize={25}
              totalCount={query.data.total_count}
              onPageChange={setPage}
              disabled={pending || query.isFetching}
            />
          )}
        </>
      )}
      {writable && (
        <form
          className="space-y-3 border-t border-slate-200 pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label className="block text-sm font-semibold" htmlFor={`${formId}-note`}>
            {t("orderOperationalNote")}
          </label>
          <p id={`${formId}-help`} className="text-sm text-slate-600">
            {t("orderNotePrivacy")}
          </p>
          <textarea
            ref={textarea}
            id={`${formId}-note`}
            name="order-operational-note"
            aria-describedby={`${formId}-help`}
            className="min-h-28 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60"
            aria-invalid={noteLength > 2000}
            value={draft.body}
            disabled={pending || Boolean(draft.sealed)}
            onChange={(event) => {
              updateDraft({ body: event.target.value, sealed: null });
              setSuccess(false);
            }}
          />
          <p className="text-sm text-slate-600" aria-live="polite">
            {t("orderNoteLength", { count: noteLength })}
          </p>
          {(failure || (!pending && draft.sealed)) && (
            <p role="alert">{t("orderNoteUnconfirmed")}</p>
          )}
          {success && <p role="status">{t("orderNoteRecorded")}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={button}
              disabled={pending || !draft.body.trim() || noteLength > 2000}
            >
              {pending
                ? t("saving")
                : draft.sealed
                  ? t("orderNoteRetryExact")
                  : t("orderNoteSubmit")}
            </button>
            {(draft.body || draft.sealed) && (
              <button
                type="button"
                className={button}
                disabled={pending}
                onClick={() => setDiscard(true)}
              >
                {t("discardChanges")}
              </button>
            )}
          </div>
        </form>
      )}
      {discard && (
        <Dialog
          title={t("discardChanges")}
          closeLabel={t("close")}
          onClose={() => setDiscard(false)}
        >
          <p className="text-sm">{t("orderNoteDiscardWarning")}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button type="button" className={button} onClick={() => setDiscard(false)}>
              {t("cancel")}
            </button>
            <button
              type="button"
              className={button}
              onClick={() => {
                updateDraft({ body: "", sealed: null });
                setFailure(false);
                setDiscard(false);
                void client.invalidateQueries({ queryKey: readPrefix });
              }}
            >
              {t("discardChanges")}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
