import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pagination, useLanguage } from "@alphatrade/shared";
import { getBalances, type InventoryLocation } from "@/api/inventory";
import LocationPicker from "./LocationPicker";
import { canRetainInventoryRead, denied, InventoryError, UnitBasis } from "./inventoryUi";

export default function CountScope({
  context,
  disabled,
  selected,
  location,
  onSelect,
  onLocation,
  onForbidden,
}: {
  context: string;
  disabled: boolean;
  selected: string[];
  location: InventoryLocation | null;
  onSelect: (ids: string[]) => void;
  onLocation: (node: InventoryLocation | null) => void;
  onForbidden: () => void;
}) {
  const { t } = useLanguage();
  const [page, setPage] = useState(1);
  const products = useQuery({
    queryKey: ["admin", "inventory", context, "count-products", page],
    queryFn: ({ signal }) => getBalances({ initialized: true, page, limit: 25 }, signal),
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    if (denied(products.error)) onForbidden();
  }, [products.error, onForbidden]);
  if (denied(products.error)) return <InventoryError error={products.error} />;
  const data = canRetainInventoryRead(products.error) ? products.data : undefined;
  const rows = [...new Map((data?.rows ?? []).map((row) => [row.product_id, row])).values()];
  return (
    <div className="space-y-3">
      <LocationPicker
        context={context}
        disabled={disabled}
        onSelect={onLocation}
        onForbidden={onForbidden}
      />
      {location && <p className="break-words text-sm">{location.path.join(" / ")}</p>}
      <p className="text-sm">{t("inventoryCountSelection", { count: selected.length })}</p>
      <p className="text-sm text-slate-600">{t("inventoryCountSelectionHelp")}</p>
      <InventoryError error={products.error} stale={Boolean(data)} />
      {products.isPending && <p role="status">{t("loading")}</p>}
      {rows.map((row) => (
        <div key={row.product_id} className="min-w-0 rounded-xl border p-3">
          <label className="flex min-h-11 min-w-0 items-start gap-3">
            <input
              className="mt-1 size-5 shrink-0"
              type="checkbox"
              checked={selected.includes(row.product_id)}
              disabled={
                disabled ||
                !row.active ||
                (!selected.includes(row.product_id) && selected.length >= 500)
              }
              onChange={(event) =>
                onSelect(
                  event.target.checked
                    ? [...selected, row.product_id]
                    : selected.filter((id) => id !== row.product_id),
                )
              }
            />
            <span className="min-w-0 break-words text-sm">
              <span className="font-semibold">
                {row.sku} · {row.product_name}
              </span>

              {!row.active && <span>{t("inventoryCountProductUnavailable")}</span>}
            </span>
          </label>
          <UnitBasis row={row} />
        </div>
      ))}
      {data && (
        <Pagination
          page={page}
          pageSize={data.limit}
          totalCount={data.total_count}
          disabled={disabled || products.isFetching}
          onPageChange={setPage}
        />
      )}
      {products.isError && (
        <button
          type="button"
          className="min-h-11 underline"
          disabled={disabled || products.isFetching}
          onClick={() => void products.refetch()}
        >
          {t("retry")}
        </button>
      )}
    </div>
  );
}
