import { useEffect, useRef, useState } from "react";
import {
  AsyncButton,
  Dialog,
  Pagination,
  useLanguage,
  type TranslationKey,
} from "@alphatrade/shared";
import {
  createTarget,
  getTarget,
  getTargets,
  patchTarget,
  type SalesTarget,
  type TargetMetric,
  type TargetCreate,
} from "@/api/sales";
import {
  useSalesAccess,
  useSalesCommand,
  useSalesDirty,
  useSalesQuery,
} from "@/hooks/useSalesData";
import { RequestError } from "@alphatrade/shared/api";
import type { AdminQueryUpdate } from "../adminDashboardQuery";
import {
  buttonClass,
  cardClass,
  controlClass,
  Field,
  ReasonField,
  SalesError,
  StaffPicker,
} from "./SalesControls";
import {
  colomboToday,
  exactNumber,
  periodEnd,
  periodStart,
  readSalesQuery,
  validDate,
  validMoney,
  validPieces,
  visualPercent,
} from "./salesState";
const progressLabels: Record<SalesTarget["progress_status"], TranslationKey> = {
  upcoming: "salesUpcoming",
  in_progress: "salesInProgress",
  achieved: "salesAchieved",
  ended_below_target: "salesEnded",
  incomplete_data: "salesIncomplete",
  cancelled: "salesCancelled",
};
type TargetDraft = {
  owner: string;
  period: string;
  periodKind: "weekly" | "monthly";
  value: string;
  pieces: string;
  reason: string;
};
type TargetCreateContext = {
  draft: TargetDraft;
  operationId: string;
  submitted: TargetCreate | null;
  unresolved: boolean;
  dirty: boolean;
};
export default function TargetsTab({
  state: s,
  update,
  onDirtyChange,
}: {
  state: ReturnType<typeof readSalesQuery>;
  onDirtyChange?: (dirty: boolean) => void;
  update: (updates: Record<string, AdminQueryUpdate>) => void;
}) {
  const { t } = useLanguage();
  const access = useSalesAccess();
  const filters = {
    period_kind: s.targetKind,
    period_start: s.targetPeriod,
    page: s.targetPage,
    limit: 25,
    ...(s.targetOwner ? { user_id: s.targetOwner } : {}),
    ...(s.targetStatus ? { target_status: s.targetStatus as "active" | "cancelled" } : {}),
  };
  const valid =
    validDate(s.targetPeriod) && periodStart(s.targetKind, s.targetPeriod) === s.targetPeriod;
  const query = useSalesQuery(
    "targets",
    filters,
    (signal) => getTargets(filters, signal),
    ["reports.read"],
    valid,
  );
  const [editing, setEditing] = useState<SalesTarget | null>(null);
  const [creating, setCreating] = useState(false);
  const [creation, setCreation] = useState<TargetCreateContext | null>(null);
  const [editDirty, setEditDirty] = useState(false);
  const [saved, setSaved] = useState<TranslationKey>();
  useSalesDirty(Boolean(creation?.dirty || creation?.unresolved || editDirty), onDirtyChange);
  const filter = (updates: Record<string, AdminQueryUpdate>) =>
    update({ ...updates, targetPage: 1 });
  return (
    <div className="space-y-4">
      <section className={cardClass}>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Field label={t("salesTargets")}>
            <select
              className={controlClass}
              value={s.targetKind}
              onChange={(e) => {
                const kind = e.target.value as "weekly" | "monthly";
                filter({ targetKind: kind, targetPeriod: periodStart(kind) });
              }}
            >
              <option value="monthly">{t("salesMonthly")}</option>
              <option value="weekly">{t("salesWeekly")}</option>
            </select>
          </Field>
          <Field label={t("salesPeriod")}>
            <input
              className={controlClass}
              type="date"
              value={s.targetPeriod}
              onChange={(e) => filter({ targetPeriod: e.target.value })}
            />
          </Field>
          <StaffPicker
            value={String(s.targetOwner || "")}
            onChange={(value) => filter({ targetOwner: value })}
          />
          <Field label={t("filterByStatus")}>
            <select
              className={controlClass}
              value={s.targetStatus}
              onChange={(e) => filter({ targetStatus: e.target.value })}
            >
              <option value="">{t("allStatuses")}</option>
              <option value="active">{t("active")}</option>
              <option value="cancelled">{t("salesCancelled")}</option>
            </select>
          </Field>
        </div>
        <p className="text-sm text-slate-600">
          {t("salesTimezone")} · {s.targetPeriod} – {periodEnd(s.targetKind, s.targetPeriod)} (
          {t("salesPeriodEnd")})
        </p>
        <p className="text-sm text-slate-600">
          {t("salesScope")} {t("salesRestatement")}
        </p>
        {!valid && <SalesError message="salesInvalidPeriod" />}
        <div className="flex flex-wrap gap-2">
          <button
            className={buttonClass}
            disabled={!valid || query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t("refresh")}
          </button>
          {access.writable && access.can("sales.targets.manage") && (
            <button
              className={buttonClass}
              onClick={() => {
                if (!creation)
                  setCreation({
                    operationId: crypto.randomUUID(),
                    draft: {
                      owner: "",
                      period: s.targetPeriod,
                      periodKind: s.targetKind,
                      value: "",
                      pieces: "",
                      reason: "",
                    },
                    submitted: null,
                    unresolved: false,
                    dirty: false,
                  });
                setCreating(true);
              }}
            >
              {t("salesTargetCreate")}
            </button>
          )}
        </div>
      </section>
      {query.isPending && valid && <p role="status">{t("loading")}</p>}
      {saved && <p role="status">{t(saved)}</p>}
      {query.isError && (
        <p role="alert">
          {t(query.data ? "salesStale" : "salesUnavailable")} {query.data?.as_of_utc}
        </p>
      )}
      {query.data?.rows.length === 0 && <p className={cardClass}>{t("salesTargetEmpty")}</p>}
      {query.data?.rows.map((target) => (
        <article key={target.target_id} className={cardClass}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-ink">{target.staff_name}</h2>
              <p className="text-sm">
                {target.period_start} – {target.period_end_exclusive} ({t("salesPeriodEnd")}) ·{" "}
                {target.timezone}
              </p>
              {target.account_status !== "active" && (
                <p className="text-sm">{t("salesInactive")}</p>
              )}
            </div>
            <strong className="text-sm">{t(progressLabels[target.progress_status])}</strong>
          </div>
          <TargetProgress target={target} />
          <p className="text-sm text-slate-600">
            {t("salesAsOf")}: {target.as_of_utc} · {t("salesVersion")}: {target.version}
          </p>
          <button className={buttonClass} onClick={() => setEditing(target)}>
            {t(
              access.writable && access.can("sales.targets.manage")
                ? "salesTargetEdit"
                : "salesAmendments",
            )}
          </button>
        </article>
      ))}
      {query.data && (
        <Pagination
          page={query.data.page}
          pageSize={query.data.limit}
          totalCount={query.data.total_count}
          onPageChange={(page) => update({ targetPage: page })}
        />
      )}
      {creating && creation && (
        <TargetForm
          onDirtyChange={onDirtyChange}
          initial={null}
          kind={s.targetKind}
          start={s.targetPeriod}
          creation={creation}
          onCreationChange={setCreation}
          onClose={() => {
            setCreating(false);
            if (!creation.unresolved) setCreation(null);
          }}
          onSuccess={() => {
            setSaved("salesTargetCreated");
            setCreation(null);
            setCreating(false);
          }}
        />
      )}
      {editing && (
        <TargetForm
          onDirtyChange={setEditDirty}
          initial={editing}
          kind={editing.period_kind}
          start={editing.period_start}
          onClose={() => setEditing(null)}
          onSuccess={() => {
            setSaved("salesTargetAmended");
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
export function TargetProgress({ target }: { target: SalesTarget }) {
  const { t } = useLanguage();
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">{t("salesScope")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {target.value && <MetricProgress metric={target.value} label={t("salesValueGoal")} />}{" "}
        {target.quantity && <MetricProgress metric={target.quantity} label={t("salesPieceGoal")} />}
      </div>
      <p className="text-sm text-slate-600">{t("salesRestatement")}</p>
    </div>
  );
}
export function MetricProgress({ metric: m, label }: { metric: TargetMetric; label: string }) {
  const { t, language } = useLanguage();
  const format = (v: string | null) =>
    `${m.unit === "LKR" ? "LKR " : ""}${exactNumber(v, language, m.unit === "LKR" ? 2 : undefined)}`;
  return (
    <section className="space-y-2 rounded-xl border border-slate-200 p-3" aria-label={label}>
      <h3 className="text-sm font-bold">
        {label}: {format(m.target)}
      </h3>
      <p className="text-sm">
        {t("salesAchieved")}: {format(m.achieved)} · {t("salesRemaining")}: {format(m.remaining)} ·{" "}
        {t("salesExceeded")}: {format(m.exceeded)}
      </p>
      {m.complete && m.percent !== null ? (
        <>
          <p className="text-sm font-bold">{exactNumber(m.percent, language)}%</p>
          <progress
            aria-label={label}
            max={100}
            value={visualPercent(m.percent)}
            className="h-3 w-full"
          />
        </>
      ) : (
        <>
          <p className="text-sm text-amber-900">{t("salesIncomplete")}</p>
          <p className="text-sm">
            {t("salesKnown")}: {format(m.known_achieved)}
          </p>
        </>
      )}
    </section>
  );
}
function TargetForm({
  initial,
  kind,
  start,
  creation,
  onCreationChange,
  onClose,
  onSuccess,
  onDirtyChange,
}: {
  initial: SalesTarget | null;
  onDirtyChange?: (dirty: boolean) => void;
  kind: "weekly" | "monthly";
  start: string;
  creation?: TargetCreateContext;
  onCreationChange?: (value: TargetCreateContext) => void;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useLanguage();
  const access = useSalesAccess();
  const command = useSalesCommand();
  const detail = useSalesQuery(
    "target",
    { id: initial?.target_id },
    (signal) => getTarget(initial!.target_id, signal),
    ["reports.read"],
    !!initial,
  );
  const [editDraft, setEditDraft] = useState<TargetDraft>({
    owner: String(initial?.user_id ?? ""),
    period: start,
    periodKind: kind,
    value: initial?.value_target ?? "",
    pieces: initial?.quantity_target_pieces ?? "",
    reason: "",
  });
  const { owner, period, periodKind, value, pieces, reason } = creation?.draft ?? editDraft;
  const [status, setStatus] = useState<"active" | "cancelled">(initial?.target_status ?? "active");
  const [version, setVersion] = useState(initial?.version ?? 1);
  const [validation, setValidation] = useState<TranslationKey | null>(null);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  const pendingClose = useRef(false);
  useEffect(() => {
    if (!discard && pendingClose.current) {
      // Let the child dialog restore focus inside this still-mounted form first.
      pendingClose.current = false;
      onClose();
    }
  }, [discard, onClose]);
  useSalesDirty(dirty || command.pending, initial ? onDirtyChange : undefined);
  const end = periodEnd(periodKind, period);
  const closed = !!initial && initial.period_end_exclusive <= colomboToday();
  const writable = access.writable && access.can("sales.targets.manage") && !closed;
  const error = validation ?? command.error;
  const fieldError = (key: TranslationKey) => (error === key ? key : undefined);
  const periodError =
    fieldError("salesTargetPeriodInvalid") ?? fieldError("salesTargetPeriodTooFar");
  const inlineError =
    error === "salesReasonInvalid" ||
    error === "salesTargetValueInvalid" ||
    error === "salesTargetPiecesInvalid" ||
    (initial && error === "salesTargetStatusInvalid") ||
    (!initial && (error === "salesEligibleOwner" || Boolean(periodError)));
  const close = () => {
    if (command.pending) return;
    if (creation?.unresolved) onClose();
    else if (dirty || creation?.dirty) setDiscard(true);
    else onClose();
  };
  const change = (fn: () => void) => {
    setValidation(null);
    command.clearError();
    setDirty(true);
    fn();
  };
  const changeDraft = (updates: Partial<TargetDraft>) => {
    setValidation(null);
    command.clearError();
    if (creation) {
      if (!creation.unresolved)
        onCreationChange?.({ ...creation, draft: { ...creation.draft, ...updates }, dirty: true });
    } else {
      setDirty(true);
      setEditDraft((current) => ({ ...current, ...updates }));
    }
  };
  const submitCreate = (body: TargetCreate) => {
    if (!creation || !onCreationChange) return;
    const context = { ...creation, submitted: body, unresolved: true };
    onCreationChange(context);
    void command.run(
      "sales.targets.manage",
      async (signal) => {
        try {
          return await createTarget(body, signal);
        } catch (error) {
          // These responses conclusively reject this create; absence from a list does not.
          const rejected =
            error instanceof RequestError &&
            (error.status === 422 ||
              error.status === 404 ||
              (error.status === 409 &&
                ["SALES_TARGET_EXISTS", "SALES_TARGET_PERIOD_CLOSED"].includes(error.code ?? "")));
          if (rejected && !signal.aborted)
            onCreationChange({
              ...context,
              operationId: crypto.randomUUID(),
              submitted: null,
              unresolved: false,
            });
          throw error;
        }
      },
      onSuccess,
    );
  };

  return (
    <>
      <Dialog
        title={t(initial ? "salesTargetEdit" : "salesTargetCreate")}
        closeLabel={t("close")}
        onClose={close}
      >
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setValidation(null);
            if (creation?.unresolved) return;
            if (!value && !pieces) return setValidation("salesGoalInvalid");
            if (value && !validMoney(value)) return setValidation("salesTargetValueInvalid");
            if (pieces && !validPieces(pieces)) return setValidation("salesTargetPiecesInvalid");
            if (!owner) {
              setValidation("salesEligibleOwner");
              return;
            }
            if (!validDate(period) || periodStart(periodKind, period) !== period) {
              setValidation("salesTargetPeriodInvalid");
              return;
            }
            if (reason.trim().length < 10 || reason.trim().length > 500) {
              setValidation("salesReasonInvalid");
              return;
            }
            if (initial)
              void command.run(
                "sales.targets.manage",
                (signal) =>
                  patchTarget(
                    initial.target_id,
                    {
                      expected_version: version,
                      value_target: value || null,
                      quantity_target_pieces: pieces ? Number(pieces) : null,
                      target_status: status,
                      reason: reason.trim(),
                    },
                    signal,
                  ),
                onSuccess,
              );
            else if (creation)
              submitCreate({
                user_id: Number(owner),
                period_kind: periodKind,
                period_start: period,
                currency: "LKR",
                value_target: value || null,
                quantity_target_pieces: pieces ? Number(pieces) : null,
                reason: reason.trim(),
                operation_id: creation.operationId,
              });
          }}
        >
          <p className="text-sm">
            {t("salesTimezone")} · {period} – {end} ({t("salesPeriodEnd")})
          </p>
          <p className="text-sm">{t("salesRestatement")}</p>
          {closed && <p role="status">{t("salesClosed")}</p>}
          <fieldset
            disabled={!writable || command.pending || creation?.unresolved}
            className="space-y-4"
          >
            {!initial ? (
              <>
                <StaffPicker
                  value={owner}
                  onChange={(owner) => changeDraft({ owner })}
                  assignable
                  allowEmpty={false}
                  error={fieldError("salesEligibleOwner")}
                />
                <Field label={t("salesTargets")}>
                  <select
                    className={controlClass}
                    value={periodKind}
                    onChange={(e) =>
                      changeDraft({
                        periodKind: e.target.value as typeof kind,
                        period: periodStart(e.target.value as typeof kind),
                      })
                    }
                  >
                    <option value="weekly">{t("salesWeekly")}</option>
                    <option value="monthly">{t("salesMonthly")}</option>
                  </select>
                </Field>
                <Field label={t("salesPeriod")} error={periodError}>
                  <input
                    className={controlClass}
                    value={period}
                    type="date"
                    required
                    onChange={(e) => changeDraft({ period: e.target.value })}
                  />
                </Field>
              </>
            ) : (
              <p>
                {initial.staff_name} · {t("salesVersion")}: {version}
              </p>
            )}
            <Field label={t("salesValueGoal")} error={fieldError("salesTargetValueInvalid")}>
              <input
                className={controlClass}
                value={value}
                inputMode="decimal"
                pattern="(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?"
                onChange={(e) => changeDraft({ value: e.target.value })}
              />
            </Field>
            <Field label={t("salesPieceGoal")} error={fieldError("salesTargetPiecesInvalid")}>
              <input
                className={controlClass}
                value={pieces}
                inputMode="numeric"
                pattern="[1-9][0-9]*"
                onChange={(e) => changeDraft({ pieces: e.target.value })}
              />
            </Field>
            {initial && (
              <Field label={t("filterByStatus")} error={fieldError("salesTargetStatusInvalid")}>
                <select
                  className={controlClass}
                  value={status}
                  onChange={(e) => change(() => setStatus(e.target.value as typeof status))}
                >
                  <option value="active">{t("active")}</option>
                  <option value="cancelled">{t("salesCancelled")}</option>
                </select>
              </Field>
            )}
            <ReasonField
              value={reason}
              onChange={(reason) => changeDraft({ reason })}
              error={fieldError("salesReasonInvalid")}
            />
          </fieldset>
          <SalesError
            message={
              inlineError
                ? null
                : error && error !== "salesUnknownOutcome"
                  ? error
                  : creation?.unresolved && !command.pending
                    ? "salesTargetUnconfirmed"
                    : command.error
            }
          />
          {initial && (
            <button
              type="button"
              className={buttonClass}
              disabled={command.pending}
              onClick={async () => {
                const result = await detail.refetch();
                if (!result.isError && result.data) {
                  setVersion(result.data.version);
                  setEditDraft((current) => ({
                    ...current,
                    value: result.data!.value_target ?? "",
                    pieces: result.data!.quantity_target_pieces ?? "",
                  }));
                  setStatus(result.data.target_status);
                  command.clearError();
                }
              }}
            >
              {t("accessReload")}
            </button>
          )}
          {writable && (
            <AsyncButton
              className={buttonClass}
              type={creation?.unresolved ? "button" : "submit"}
              onClick={
                creation?.unresolved && creation.submitted
                  ? () => submitCreate(creation.submitted!)
                  : undefined
              }
              pending={command.pending}
              pendingLabel={t("saving")}
              disabled={!creation?.unresolved && !(creation?.dirty ?? dirty)}
            >
              {t(creation?.unresolved ? "salesRetryTargetCreate" : "saveChanges")}
            </AsyncButton>
          )}
          {initial && (
            <details>
              <summary className="min-h-11 cursor-pointer py-3">{t("salesAmendments")}</summary>
              {detail.isPending && <p>{t("loading")}</p>}
              {detail.isError && <SalesError message="salesUnavailable" />}
              {detail.data?.amendments?.map((a, i) => (
                <div key={i} className="border-t py-3 text-sm">
                  <p>
                    {a.created_at} · {a.actor_id}
                  </p>
                  <p>{a.reason}</p>
                </div>
              ))}
            </details>
          )}
        </form>
      </Dialog>
      {discard && (
        <Dialog title={t("salesDiscard")} closeLabel={t("close")} onClose={() => setDiscard(false)}>
          <div className="flex flex-wrap gap-3">
            <button className={buttonClass} onClick={() => setDiscard(false)}>
              {t("cancel")}
            </button>
            <button
              className={buttonClass}
              onClick={() => {
                pendingClose.current = true;
                setDiscard(false);
              }}
            >
              {t("discardChanges")}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
