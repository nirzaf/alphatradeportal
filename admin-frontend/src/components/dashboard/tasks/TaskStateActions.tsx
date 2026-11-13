import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { transitionTask, type Task, type TaskTransition } from "@/api/tasks";
import { button, control, denied } from "../inventory/inventoryUi";

type Props = {
  task: Task;
  scope: string;
  onDirtyChange: (dirty: boolean) => void;
  onForbidden: () => void;
  onRefresh: () => Promise<boolean>;
  onSuccess: () => void;
  onBegin?: () => void;
  disabled?: boolean;
};

export default function TaskStateActions({
  task,
  scope,
  onDirtyChange,
  onForbidden,
  onRefresh,
  onSuccess,
  onBegin,
  disabled = false,
}: Props) {
  const { t } = useLanguage();
  const client = useQueryClient();
  const key = useMemo(
    () => ["admin", "tasks", scope, "pending-transition", task.id] as const,
    [scope, task.id],
  );
  const [pending, setPending] = useState<TaskTransition | null>(
    () => client.getQueryData(key) ?? null,
  );
  const [target, setTarget] = useState<Task["status"] | null>(null);
  const [sourceStatus, setSourceStatus] = useState(task.status);
  const [expectedVersion, setExpectedVersion] = useState(task.version);
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState<TranslationKey | null>(null);
  const [finished, setFinished] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const mounted = useRef(true);
  const locked = useRef(false);
  const successRef = useRef(onSuccess);
  successRef.current = onSuccess;
  useEffect(() => {
    client.setQueryDefaults(key, { gcTime: Infinity });
  }, [client, key]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
      onDirtyChange(false);
    };
  }, [onDirtyChange]);
  useEffect(() => {
    onDirtyChange(Boolean(pending || busy || (open && reason)));
    return () => onDirtyChange(false);
  }, [busy, onDirtyChange, open, pending, reason]);
  useEffect(() => {
    if (finished && !open) {
      setFinished(false);
      successRef.current();
    }
  }, [finished, open]);
  useEffect(() => {
    if (message) alert.current?.focus();
  }, [message]);

  function remember(value: TaskTransition | null) {
    setPending(value);
    if (value) client.setQueryData(key, value);
    else client.removeQueries({ queryKey: key, exact: true });
  }
  function close() {
    if (busy) return;
    setOpen(false);
    if (!pending && !stale) {
      setTarget(null);
      setReason("");
      setMessage(null);
    }
  }
  async function execute(body: TaskTransition) {
    if (locked.current) return;
    remember(body);
    setMessage(null);
    const active = new AbortController();
    controller.current = active;
    locked.current = true;
    setBusy(true);
    try {
      const receipt = await transitionTask(task.id, body, active.signal);
      if (!mounted.current || active.signal.aborted) return;
      if (receipt.id !== task.id || receipt.operation_id !== body.operation_id) {
        setMessage("tasksStateUncertain");
        return;
      }
      remember(null);
      setTarget(null);
      setReason("");
      setStale(false);
      setOpen(false);
      setFinished(true);
    } catch (error) {
      if (!mounted.current || active.signal.aborted) return;
      if (denied(error)) {
        onForbidden();
        return;
      }
      if (error instanceof RequestError && (error.status === 409 || error.status === 404)) {
        remember(null);
        setStale(true);
        setMessage(
          error.code === "INVALID_TRANSITION" ? "tasksTransitionUnavailable" : "tasksStateConflict",
        );
      } else if (error instanceof RequestError && error.status === 422) {
        remember(null);
        setMessage("tasksStateInvalid");
      } else setMessage("tasksStateUncertain");
    } finally {
      if (mounted.current && !active.signal.aborted) {
        controller.current = null;
        locked.current = false;
        setBusy(false);
      }
    }
  }
  function confirm() {
    if (!target || stale || pending || busy) return;
    const trimmed = reason.trim();
    if (
      trimmed.includes("\0") ||
      ((target === "blocked" || sourceStatus === "completed") && !trimmed) ||
      (trimmed && ([...trimmed].length < 10 || [...trimmed].length > 500))
    ) {
      setMessage("tasksReasonInvalid");
      return;
    }
    void execute({
      operation_id: crypto.randomUUID(),
      expected_version: expectedVersion,
      to_status: target,
      reason: trimmed || null,
    });
  }
  async function reload() {
    if (busy) return;
    setBusy(true);
    const refreshed = await onRefresh();
    if (!mounted.current) return;
    setBusy(false);
    if (refreshed) {
      setStale(false);
      setMessage(null);
      setOpen(false);
      setTarget(null);
      setReason("");
    } else setMessage("tasksHistoryUnavailable");
  }
  const label = (status: Task["status"], source = task.status): TranslationKey =>
    status === "in_progress"
      ? "tasksStart"
      : status === "blocked"
        ? "tasksBlock"
        : status === "completed"
          ? "tasksComplete"
          : source === "completed"
            ? "tasksReopen"
            : "tasksMovePending";
  return (
    <div className="space-y-2">
      {(task.allowed_transitions.length > 0 || pending) && (
        <h3 className="text-sm font-semibold">{t("tasksActions")}</h3>
      )}
      <div className="flex flex-wrap gap-2">
        {pending ? (
          <button
            type="button"
            className={button}
            disabled={disabled}
            onClick={() => {
              setTarget(pending.to_status);
              setExpectedVersion(pending.expected_version);
              setSourceStatus(task.status);
              onBegin?.();
              setOpen(true);
            }}
          >
            {t("tasksRecoverTransition")}
          </button>
        ) : (
          task.allowed_transitions.map((status) => (
            <button
              key={status}
              type="button"
              className={button}
              disabled={disabled}
              onClick={() => {
                setTarget(status);
                setExpectedVersion(task.version);
                setSourceStatus(task.status);
                onBegin?.();
                setOpen(true);
              }}
            >
              {t(label(status))}
            </button>
          ))
        )}
      </div>
      {open && target && (
        <Dialog title={t(label(target, sourceStatus))} closeLabel={t("close")} onClose={close}>
          <div className="space-y-4 p-4">
            <p className="text-sm">{t("tasksActionHelp")}</p>
            {sourceStatus === "completed" && <p className="text-sm">{t("tasksReopenHelp")}</p>}
            {message && (
              <p
                ref={alert}
                tabIndex={-1}
                role="alert"
                className="rounded-xl bg-red-50 p-3 text-sm text-red-900"
              >
                {t(message)}
              </p>
            )}
            {busy && (
              <p role="status" className="text-sm">
                {t("tasksStateSaving")}
              </p>
            )}
            {pending && !busy && message !== "tasksStateUncertain" && (
              <p role="status" className="text-sm">
                {t("tasksStateUncertain")}
              </p>
            )}
            {!pending && (
              <label className="block space-y-1 text-sm font-semibold">
                <span>{t("tasksActionReason")}</span>
                <textarea
                  className={control}
                  value={reason}
                  maxLength={500}
                  disabled={busy || stale}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              {pending ? (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => void execute(pending)}
                >
                  {t("tasksRetry")}
                </button>
              ) : (
                <button type="button" className={button} disabled={busy || stale} onClick={confirm}>
                  {t("tasksConfirmAction")}
                </button>
              )}
              {stale && (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => void reload()}
                >
                  {t("tasksReloadStatus")}
                </button>
              )}
              <button type="button" className={button} disabled={busy} onClick={close}>
                {t("tasksCancelAction")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
