import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useLanguage, type TranslationKey } from "@alphatrade/shared";
import type { Task, TaskCreate, TaskPatch, TaskPerson } from "@/api/tasks";
import { button, control } from "../inventory/inventoryUi";
import { colomboInputToUtc, utcToColomboInput } from "../scheduledOfferForm";

type Props = {
  task: Task | null;
  pending: TaskCreate | null;
  people: TaskPerson[];
  peoplePage: number;
  peopleTotal: number;
  peopleLoading: boolean;
  busy: boolean;
  stale: boolean;
  error: TranslationKey | null;
  onPeoplePage: (page: number) => void;
  onDirty: (dirty: boolean) => void;
  onCreate: (body: TaskCreate) => void;
  onPatch: (id: string, body: TaskPatch) => void;
  onRetry: () => void;
  onReload: () => void;
  onDiscard: () => void;
};

export default function TaskEditor(props: Props) {
  const { t } = useLanguage();
  const { onDirty } = props;
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [original] = useState(props.task);
  const [title, setTitle] = useState(props.pending?.title ?? original?.title ?? "");
  const [description, setDescription] = useState(
    props.pending?.description ?? original?.description ?? "",
  );
  const [assignee, setAssignee] = useState(
    props.pending?.assignee_id ?? original?.assignee_id ?? "",
  );
  const [assigneeName, setAssigneeName] = useState(original?.assignee_name ?? "");
  const [priority, setPriority] = useState<TaskCreate["priority"]>(
    props.pending?.priority ?? original?.priority ?? "normal",
  );
  const [due, setDue] = useState(utcToColomboInput(props.pending?.due_at ?? original?.due_at));
  const [reminderEnabled, setReminderEnabled] = useState(
    props.pending?.reminder_enabled ?? original?.reminder_enabled ?? false,
  );
  const [reason, setReason] = useState(props.pending?.reason ?? "");
  const [invalid, setInvalid] = useState<TranslationKey | null>(null);
  const alertId = useId();
  const message = invalid ?? props.error;
  const fieldError = (...keys: TranslationKey[]) =>
    message && keys.includes(message) ? { "aria-invalid": true, "aria-describedby": alertId } : {};
  const dirty = Boolean(
    props.pending ||
    title !== (original?.title ?? "") ||
    description !== (original?.description ?? "") ||
    assignee !== (original?.assignee_id ?? "") ||
    priority !== (original?.priority ?? "normal") ||
    due !== utcToColomboInput(original?.due_at) ||
    reminderEnabled !== (original?.reminder_enabled ?? false) ||
    reason,
  );
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (invalid || props.error) alert.current?.focus();
  }, [invalid, props.error]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (props.pending || props.busy || props.stale) return;
    const normalizedTitle = title.trim();
    const normalizedReason = reason.trim();
    const dueAt = due ? colomboInputToUtc(due) : null;
    if (!normalizedTitle || normalizedTitle.includes("\0") || [...normalizedTitle].length > 160)
      return setInvalid("tasksTitleInvalid");
    if (description.includes("\0") || [...description].length > 2000)
      return setInvalid("tasksDescriptionInvalid");
    if (!assignee) return setInvalid("tasksAssigneeInvalid");
    if (due && !dueAt) return setInvalid("tasksDueInvalid");
    if (reminderEnabled && !dueAt) return setInvalid("tasksReminderNeedsDue");
    if (
      normalizedReason.includes("\0") ||
      [...normalizedReason].length < 10 ||
      [...normalizedReason].length > 500
    )
      return setInvalid("tasksReasonInvalid");
    setInvalid(null);
    if (!original) {
      props.onCreate({
        operation_id: crypto.randomUUID(),
        title: normalizedTitle,
        description,
        assignee_id: assignee,
        priority,
        due_at: dueAt,
        reminder_enabled: reminderEnabled,
        reason: normalizedReason,
      });
      return;
    }
    const body: TaskPatch = { expected_version: original.version, reason: normalizedReason };
    if (normalizedTitle !== original.title) body.title = normalizedTitle;
    if (description !== original.description) body.description = description;
    if (assignee !== original.assignee_id) body.assignee_id = assignee;
    if (priority !== original.priority) body.priority = priority;
    if (due !== utcToColomboInput(original.due_at)) body.due_at = dueAt;
    if (reminderEnabled !== original.reminder_enabled) body.reminder_enabled = reminderEnabled;
    if (Object.keys(body).length === 2) {
      setInvalid("tasksNoChanges");
      return;
    }
    props.onPatch(original.id, body);
  }

  const selected = props.people.find((person) => person.id === assignee);
  const missingSelected = assignee && !selected;
  const totalPages = Math.max(1, Math.ceil(props.peopleTotal / 100));
  const disabled = props.busy || Boolean(props.pending);
  return (
    <form
      onSubmit={submit}
      onChange={() => setInvalid(null)}
      className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4"
    >
      <h2 ref={heading} tabIndex={-1} className="text-lg font-bold text-ink">
        {t(original ? "tasksEdit" : "tasksNew")}
      </h2>
      {message && (
        <p
          id={alertId}
          ref={alert}
          tabIndex={-1}
          role="alert"
          className="rounded-xl bg-red-50 p-3 text-sm text-red-900"
        >
          {t(message)}
        </p>
      )}
      {props.busy && (
        <p role="status" className="text-sm text-slate-700">
          {t("tasksSaving")}
        </p>
      )}
      {props.pending && !props.busy && props.error !== "tasksUncertain" && (
        <p role="status" className="text-sm text-slate-700">
          {t("tasksUncertain")}
        </p>
      )}
      <label className="block space-y-1 text-sm font-semibold">
        <span>{t("tasksName")}</span>
        <input
          className={control}
          value={title}
          {...fieldError("tasksTitleInvalid")}
          maxLength={160}
          disabled={disabled}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <label className="block space-y-1 text-sm font-semibold">
        <span>{t("tasksDescription")}</span>
        <textarea
          className={control}
          value={description}
          {...fieldError("tasksDescriptionInvalid")}
          maxLength={2000}
          disabled={disabled}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <label className="block space-y-1 text-sm font-semibold">
        <span>{t("tasksAssignee")}</span>
        <select
          className={control}
          value={assignee}
          {...fieldError("tasksAssigneeInvalid", "tasksAssigneeContextBlocked")}
          disabled={disabled || props.peopleLoading}
          onChange={(event) => {
            setAssignee(event.target.value);
            setAssigneeName(
              props.people.find((person) => person.id === event.target.value)?.display_name ?? "",
            );
          }}
        >
          <option value="">{t("tasksChooseAssignee")}</option>
          {missingSelected && <option value={assignee}>{assigneeName || assignee}</option>}
          {props.people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.display_name}
            </option>
          ))}
        </select>
      </label>
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            type="button"
            className={button}
            disabled={disabled || props.peoplePage <= 1}
            onClick={() => props.onPeoplePage(props.peoplePage - 1)}
          >
            {t("tasksPrevious")}
          </button>
          <span>{t("tasksAssigneePage", { page: props.peoplePage, total: totalPages })}</span>
          <button
            type="button"
            className={button}
            disabled={disabled || props.peoplePage >= totalPages}
            onClick={() => props.onPeoplePage(props.peoplePage + 1)}
          >
            {t("tasksNext")}
          </button>
        </div>
      )}
      <label className="block space-y-1 text-sm font-semibold">
        <span>{t("tasksPriority")}</span>
        <select
          className={control}
          value={priority}
          disabled={disabled}
          onChange={(event) => setPriority(event.target.value as TaskCreate["priority"])}
        >
          <option value="low">{t("tasksLow")}</option>
          <option value="normal">{t("tasksNormal")}</option>
          <option value="high">{t("tasksHigh")}</option>
        </select>
      </label>
      <label className="block space-y-1 text-sm font-semibold">
        <span>{t("tasksDue")}</span>
        <input
          type="datetime-local"
          className={control}
          value={due}
          {...fieldError("tasksDueInvalid", "tasksReminderNeedsDue")}
          disabled={disabled}
          onChange={(event) => setDue(event.target.value)}
        />
      </label>
      <label className="flex min-h-11 items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm">
        <input
          type="checkbox"
          className="mt-1 size-5 accent-brand"
          checked={reminderEnabled}
          {...fieldError("tasksReminderNeedsDue")}
          disabled={disabled}
          onChange={(event) => setReminderEnabled(event.target.checked)}
        />
        <span>
          <span className="block font-semibold">{t("tasksReminderEnable")}</span>
          <span className="block text-xs font-normal text-slate-600">{t("tasksReminderHint")}</span>
        </span>
      </label>
      <label className="block space-y-1 text-sm font-semibold">
        <span>{t("tasksReason")}</span>
        <textarea
          className={control}
          value={reason}
          {...fieldError("tasksReasonInvalid")}
          maxLength={500}
          disabled={disabled}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        {props.pending ? (
          <button type="button" className={button} disabled={props.busy} onClick={props.onRetry}>
            {t("tasksRetry")}
          </button>
        ) : (
          <button
            type="submit"
            className={button}
            disabled={props.busy || props.stale || props.peopleLoading}
          >
            {t(original ? "tasksSave" : "tasksCreate")}
          </button>
        )}
        {props.stale && (
          <button type="button" className={button} disabled={props.busy} onClick={props.onReload}>
            {t("tasksReload")}
          </button>
        )}
        {!props.pending && (
          <button type="button" className={button} disabled={props.busy} onClick={props.onDiscard}>
            {t("tasksDiscard")}
          </button>
        )}
      </div>
    </form>
  );
}
