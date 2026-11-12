import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLanguage } from "@alphatrade/shared";
import { getLocations, type InventoryLocation } from "@/api/inventory";
import { button, canRetainInventoryRead, control, InventoryError, denied } from "./inventoryUi";

export default function LocationPicker({
  context,
  disabled,
  onSelect,
  onForbidden,
  initial,
  error,
}: {
  context: string;
  initial?: InventoryLocation;
  disabled: boolean;
  onSelect: (node: InventoryLocation | null) => void;
  onForbidden: () => void;
  error?: string;
}) {
  const { t } = useLanguage();
  const errorId = useId();
  const [parent, setParent] = useState<string | undefined>(initial?.parent_id ?? undefined);
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState<InventoryLocation | null>(initial ?? null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const focusAfterLoad = useRef(false);
  const query = useQuery({
    queryKey: ["admin", "inventory", context, "location-picker", parent, page],
    queryFn: ({ signal }) => getLocations({ parent, page, search: "" }, signal),
    placeholderData: (previous) => previous,
    retry: false,
    gcTime: 0,
    enabled: !disabled,
  });
  useEffect(() => {
    if (chosen) changeRef.current?.focus();
  }, [chosen]);
  useEffect(() => {
    if (!chosen && !query.isFetching && focusAfterLoad.current) {
      focusAfterLoad.current = false;
      selectRef.current?.focus();
    }
  }, [chosen, query.isFetching]);
  useEffect(() => {
    if (denied(query.error)) onForbidden();
  }, [query.error, onForbidden]);
  if (denied(query.error)) return <InventoryError error={query.error} />;
  const data = canRetainInventoryRead(query.error) ? query.data : undefined;
  return (
    <div className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-3">
      <p className="text-sm font-semibold">{t("inventoryDestination")}</p>
      <InventoryError error={query.error} stale={Boolean(!chosen && data)} />
      {query.isPending && query.isFetching && <p role="status">{t("loading")}</p>}
      {chosen ? (
        <>
          <p className="break-words text-sm">{chosen.path.join(" / ")}</p>
          <button
            type="button"
            className={button}
            ref={changeRef}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onClick={() => {
              focusAfterLoad.current = true;
              setChosen(null);
              onSelect(null);
            }}
          >
            {t("inventoryChangeBin")}
          </button>
        </>
      ) : (
        data && (
          <>
            <p className="break-words text-sm text-slate-600">
              {data.parent?.path.join(" / ") ?? t("locationRoots")}
            </p>
            <label className="block text-sm">
              {t("inventoryChooseLocation")}
              <select
                className={`${control} mt-1`}
                ref={selectRef}
                disabled={disabled || query.isFetching || query.isError}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                value=""
                onChange={(event) => {
                  const node = data.rows.find((row) => row.id === event.target.value);
                  if (!node) return;
                  if (node.kind === "bin") {
                    setChosen(node);
                    onSelect(node);
                  } else {
                    focusAfterLoad.current = true;
                    setParent(node.id);
                    setPage(1);
                  }
                }}
              >
                <option value="">{t("inventoryChooseLocation")}</option>
                {data.rows
                  .filter((node) => node.active && !node.is_system_unallocated)
                  .map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.name} · {node.code}
                    </option>
                  ))}
              </select>
            </label>
            {!query.isError &&
              !data.rows.some((node) => node.active && !node.is_system_unallocated) && (
                <p className="text-sm">{t("inventoryNoBins")}</p>
              )}
            <div className="flex flex-wrap gap-2">
              {parent && (
                <button
                  className={button}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setParent(data.parent?.parent_id ?? undefined);
                    setPage(1);
                  }}
                >
                  {t("inventoryParentLocation")}
                </button>
              )}
              {page > 1 && (
                <button
                  className={button}
                  type="button"
                  disabled={disabled || query.isFetching}
                  onClick={() => setPage(page - 1)}
                >
                  {t("paginationPrevious")}
                </button>
              )}
              {data.total_count > page * data.limit && (
                <button
                  className={button}
                  type="button"
                  disabled={disabled || query.isFetching}
                  onClick={() => setPage(page + 1)}
                >
                  {t("paginationNext")}
                </button>
              )}
            </div>
          </>
        )
      )}
      {query.isError && (
        <button
          className={button}
          type="button"
          disabled={disabled || query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t("retry")}
        </button>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
