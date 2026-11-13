import {
  cloneElement,
  isValidElement,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Pagination, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { getSalesOptions } from "@/api/sales";
import { useSalesQuery } from "@/hooks/useSalesData";
export const controlClass =
  "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50";
export const buttonClass =
  "min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-ink hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50";
export const cardClass = "rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3";
export function Field({
  label,
  children,
  error,
}: {
  label: string;
  children: ReactNode;
  error?: TranslationKey;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1 text-sm font-semibold text-slate-700">
      <label htmlFor={id}>{label}</label>
      {isValidElement(children)
        ? cloneElement(
            children as ReactElement<{
              id?: string;
              "aria-invalid"?: boolean;
              "aria-describedby"?: string;
            }>,
            {
              id,
              ...(error ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {}),
            },
          )
        : children}
      <SalesError id={`${id}-error`} message={error} />
    </div>
  );
}
export function SalesError({
  id,
  message,
}: {
  id?: string;
  message: TranslationKey | null | undefined;
}) {
  const { t } = useLanguage();
  return message ? (
    <p
      id={id}
      role="alert"
      className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
    >
      {t(message)}
    </p>
  ) : null;
}
export function ReasonField({
  value,
  onChange,
  disabled,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  error?: TranslationKey;
}) {
  const { t } = useLanguage();
  const id = useId();
  return (
    <Field label={t("salesReason")} error={error}>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        minLength={10}
        maxLength={500}
        required
        rows={3}
        disabled={disabled}
        className={controlClass}
      />
    </Field>
  );
}
export function StaffPicker({
  value,
  onChange,
  assignable = false,
  allowEmpty = true,
  label,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  assignable?: boolean;
  allowEmpty?: boolean;
  label?: string;
  error?: TranslationKey;
}) {
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const query = useSalesQuery("staff-options", { search, page }, (signal) =>
    getSalesOptions(search, page, signal),
  );
  const selected = query.data?.staff.find((staff) => String(staff.id) === value);
  return (
    <div className="space-y-2">
      <Field label={t("salesStaffSearch")}>
        <input
          className={controlClass}
          value={search}
          maxLength={80}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          type="search"
        />
      </Field>
      <Field label={label ?? t("salesOwner")} error={error}>
        <select
          className={controlClass}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required={!allowEmpty}
          disabled={!query.data}
        >
          <option value="">{t(assignable ? "salesUnassigned" : "salesAllStaff")}</option>
          {value && !selected && (
            <option value={value} disabled={assignable}>
              #{value} · {t("salesInactive")}
            </option>
          )}
          {query.data?.staff.map((staff) => (
            <option key={staff.id} value={staff.id} disabled={assignable && !staff.assignable}>
              {staff.display_name}
              {!staff.assignable ? ` · ${t("salesInactive")}` : ""}
            </option>
          ))}
        </select>
      </Field>
      {query.isPending && <p role="status">{t("loading")}</p>}
      {query.isError && (
        <>
          <SalesError message="salesUnavailable" />
          <button className={buttonClass} type="button" onClick={() => void query.refetch()}>
            {t("refresh")}
          </button>
        </>
      )}
      {query.data && query.data.staff_total_count > 25 && (
        <Pagination
          page={page}
          pageSize={25}
          totalCount={query.data.staff_total_count}
          onPageChange={setPage}
        />
      )}
    </div>
  );
}
