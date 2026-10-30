import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useLanguage } from "@alphatrade/shared";
import { readAdminQuery, updateAdminQuery } from "../adminDashboardQuery";
import { button, control, kinds } from "./inventoryUi";

export function validInventoryDates(from: string, to: string) {
  if (!from && !to) return true;
  const valid = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value > "0000-00-00" &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
  return (
    valid(from) &&
    valid(to) &&
    to >= from &&
    (Date.parse(to) - Date.parse(from)) / 86400000 < 366 &&
    to !== "9999-12-31"
  );
}
export default function InventoryFilters({ history }: { history: boolean }) {
  const { t } = useLanguage();
  const route = useLocation();
  const navigate = useNavigate();
  const state = readAdminQuery(new URLSearchParams(route.search));
  const [product, setProduct] = useState(state.inventoryProduct ?? "");
  const [location, setLocation] = useState(state.inventoryLocation ?? "");
  const [from, setFrom] = useState(state.inventoryFrom);
  const [to, setTo] = useState(state.inventoryTo);
  const [command, setCommand] = useState(state.inventoryCommand ?? "");
  const [kind, setKind] = useState(state.inventoryKind);
  const [descendants, setDescendants] = useState(state.inventoryDescendants);
  const [initialized, setInitialized] = useState(
    state.inventoryInitialized === undefined ? "" : String(state.inventoryInitialized),
  );
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setProduct(state.inventoryProduct ?? "");
    setLocation(state.inventoryLocation ?? "");
    setFrom(state.inventoryFrom);
    setTo(state.inventoryTo);
    setCommand(state.inventoryCommand ?? "");
    setKind(state.inventoryKind);
    setDescendants(state.inventoryDescendants);
    setInitialized(
      state.inventoryInitialized === undefined ? "" : String(state.inventoryInitialized),
    );
    setInvalid(false);
  }, [
    state.inventoryProduct,
    state.inventoryLocation,
    state.inventoryFrom,
    state.inventoryTo,
    state.inventoryKind,
    state.inventoryCommand,
    state.inventoryDescendants,
    state.inventoryInitialized,
  ]);
  const identity = (value: string) =>
    !value || (/^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n);
  return (
    <form
      className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (
          !identity(product) ||
          !identity(location) ||
          (history &&
            (!identity(command) || !validInventoryDates(from, to) || (kind && !(kind in kinds))))
        ) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        navigate({
          pathname: route.pathname,
          search: `?${updateAdminQuery(route.search, {
            inventoryProduct: product || undefined,
            inventoryLocation: location || undefined,
            inventoryFrom: from || undefined,
            inventoryTo: to || undefined,
            inventoryKind: kind || undefined,
            inventoryCommand: command || undefined,
            inventoryDescendants: descendants,
            inventoryInitialized: initialized || undefined,
            inventoryPage: 1,
          })}`,
        });
      }}
    >
      <label className="min-w-0 text-sm font-semibold">
        {t("inventoryProductId")}
        <input
          className={`${control} mt-1`}
          inputMode="numeric"
          maxLength={19}
          value={product}
          onChange={(e) => setProduct(e.target.value)}
        />
      </label>
      <label className="min-w-0 text-sm font-semibold">
        {t("inventoryLocationId")}
        <input
          className={`${control} mt-1`}
          inputMode="numeric"
          maxLength={19}
          value={location}
          onChange={(e) => setLocation(e.target.value)}
        />
      </label>
      {history ? (
        <>
          <label className="text-sm font-semibold">
            {t("inventoryCommandId")}
            <input
              className={control}
              inputMode="numeric"
              maxLength={19}
              value={command}
              onChange={(event) => setCommand(event.target.value)}
            />
          </label>
          <label className="min-w-0 text-sm font-semibold">
            {t("inventoryKind")}
            <select
              className={`${control} mt-1`}
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="">{t("inventoryAllKinds")}</option>
              {Object.entries(kinds).map(([value, key]) => (
                <option key={value} value={value}>
                  {t(key)}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0 text-sm font-semibold">
            {t("inventoryFrom")}
            <input
              type="date"
              className={`${control} mt-1`}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="min-w-0 text-sm font-semibold">
            {t("inventoryTo")}
            <input
              type="date"
              className={`${control} mt-1`}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
        </>
      ) : (
        <>
          <label className="min-w-0 text-sm font-semibold">
            {t("inventoryReadiness")}
            <select
              className={`${control} mt-1`}
              value={initialized}
              onChange={(e) => setInitialized(e.target.value)}
            >
              <option value="">{t("inventoryAnyReadiness")}</option>
              <option value="true">{t("inventoryInitialized")}</option>
              <option value="false">{t("inventoryNotInitialized")}</option>
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={descendants}
              onChange={(e) => setDescendants(e.target.checked)}
            />
            {t("inventoryDescendants")}
          </label>
        </>
      )}
      <div className="flex items-end">
        <button className={button} type="submit">
          {t("applyFilters")}
        </button>
      </div>
      {invalid && (
        <p role="alert" className="text-sm text-red-900 sm:col-span-2">
          {t("inventoryInvalid")}
        </p>
      )}
    </form>
  );
}
