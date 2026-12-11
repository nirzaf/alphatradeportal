import { PermissionGate } from "@alphatrade/shared";
import { Archive, ArchiveRestore, Package, Pencil } from "lucide-react";
import { IconButton, localizeCategory, sellingUnitLabel, useLanguage } from "@alphatrade/shared";
import type { AdminProductDetail } from "@/api/catalog";
import type { ReactNode } from "react";

type Props = {
  product: AdminProductDetail;
  onOpen: (product: AdminProductDetail) => void;
  onEdit: (product: AdminProductDetail) => void;
  onStatus: (product: AdminProductDetail, active: boolean) => void;
  selection?: ReactNode;
  promotion?: ReactNode;
};

export default function CatalogMobileCard({
  product,
  onOpen,
  onEdit,
  onStatus,
  selection,
  promotion,
}: Props) {
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const images = Array.from(
    new Set(
      [...(product.images ?? []), product.image].filter((url): url is string => Boolean(url)),
    ),
  );
  const statusLabel = product.active
    ? product.stock > 0
      ? t("active")
      : t("outOfStock")
    : t("archived");
  const statusClass = product.active
    ? product.stock > 0
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : "bg-amber-50 text-amber-700 border-amber-200"
    : "bg-slate-100 text-slate-600 border-slate-200";

  return (
    <article className="rounded-xl border border-border bg-white p-3 shadow-sm">
      {selection && <div className="flex justify-end">{selection}</div>}
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-3 text-left focus-visible:outline focus-visible:outline-3 focus-visible:outline-brand/25 focus-visible:outline-offset-2"
        onClick={() => onOpen(product)}
        aria-label={t("openProductDetailsAction", { name: product.name })}
      >
        <span className="relative flex size-[clamp(5rem,26vw,7rem)] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
          {images[0] ? (
            <img
              src={images[0]}
              alt={product.name}
              className="size-full object-contain"
              width={160}
              height={160}
              loading="lazy"
              decoding="async"
            />
          ) : (
            <Package size={28} className="text-slate-400" aria-hidden="true" />
          )}
          {images.length > 1 && (
            <span className="absolute bottom-1 right-1 rounded-full bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-white">
              +{images.length - 1}
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block line-clamp-2 break-words text-sm font-bold text-ink">
            {product.name}
          </strong>
          <span className="mt-1 block break-words text-[11px] text-slate-500">
            {product.sku} · {product.pack}
          </span>
        </span>
      </button>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-xs">
        <div>
          <dt className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            {t("category")}
          </dt>
          <dd className="mt-0.5 truncate font-semibold text-slate-700">
            {localizeCategory(product.category, language)}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            {t("stock")}
          </dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-slate-700">
            {formatNumber(product.stock)}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            {t("price")}
          </dt>
          <dd className="mt-0.5 font-bold tabular-nums text-ink">
            {formatCurrency(product.price)} /{" "}
            {sellingUnitLabel(
              product.priceUnit,
              product.piecesPerUnit,
              product.customUnitLabel,
              t,
              formatNumber,
            )}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            {t("status")}
          </dt>
          <dd>
            <span
              className={`mt-0.5 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusClass}`}
            >
              {statusLabel}
            </span>
          </dd>
        </div>
      </dl>
      <div className="mt-2 flex justify-end gap-1 border-t border-slate-100 pt-2">
        <PermissionGate
          anyOf={[
            "catalog.write",
            "catalog.prices.write",
            "inventory.adjust",
            "inventory.alerts.manage",
            "media.write",
          ]}
        >
          <IconButton
            className="size-11 rounded-lg"
            label={t("edit")}
            tooltip={t("editProductAction", { name: product.name })}
            icon={<Pencil size={15} />}
            onClick={() => onEdit(product)}
          />
        </PermissionGate>
        <PermissionGate
          anyOf={["catalog.write", "catalog.prices.write", "inventory.adjust", "media.write"]}
        >
          <IconButton
            className="size-11 rounded-lg"
            variant={product.active ? "danger" : "success"}
            label={product.active ? t("archive") : t("restore")}
            tooltip={
              product.active
                ? t("archiveProductAction", { name: product.name })
                : t("restoreProductAction", { name: product.name })
            }
            icon={product.active ? <Archive size={15} /> : <ArchiveRestore size={15} />}
            onClick={() => onStatus(product, !product.active)}
          />
        </PermissionGate>
      </div>
      {promotion}
    </article>
  );
}
