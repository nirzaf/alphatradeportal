import { useEffectiveAccess } from "@alphatrade/shared";
import {
  categoryPathLabel,
  isPriceUnit,
  localizeCategory,
  priceUnitLabelKey,
  sellingUnitLabel,
} from "@alphatrade/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconButton, useLanguage } from "@alphatrade/shared";
import type {
  Language,
  LocalizedProductValues,
  ProductImageAsset,
  PriceUnit,
} from "@alphatrade/shared";
import type { ProductCategory } from "@/api/catalog";
import { Image as ImageIcon, Upload, X } from "lucide-react";

import { colomboInputToUtc } from "./scheduledOfferForm";

export type ProductFormState = {
  offer_price?: string;
  offer_starts_at?: string;
  offer_ends_at?: string;
  sku: string;
  name: string;
  description: string;
  category: string;
  additional_category_ids: number[];
  pack: string;
  price_unit: PriceUnit;
  pieces_per_unit: string;
  custom_unit_label: string;
  old_price?: string;
  badge?: string;
  minimum_order?: string;
  order_increment?: string;
  max_quantity?: string;
  featured_rank?: string;
  price: string;
  stock: string;
  low_stock_threshold?: string;
  show_stock_to_buyers: boolean;
  image_urls: string[];
  localized?: LocalizedProductValues | null;
};
export type ProductFormErrors = Partial<
  Record<
    | ProductFormField
    | "price_unit"
    | "images"
    | "additional_category_ids"
    | `localized.${Language}.${"name" | "description" | "pack"}`,
    string
  >
>;
export type ProductFormField = Exclude<
  keyof ProductFormState,
  "image_urls" | "show_stock_to_buyers" | "localized" | "additional_category_ids" | "price_unit"
>;

type Props = {
  value: ProductFormState;
  categories: ProductCategory[];
  categoriesLoading?: boolean;
  categoriesError?: string;
  onRetryCategories?: () => void;
  errors: ProductFormErrors;
  skuEditable: boolean;
  skuOptional?: boolean;
  skuAvailable?: boolean | null;
  showLowStockThreshold?: boolean;
  disabled?: boolean;
  validationAttempt?: number;
  imagesLoading?: boolean;
  imageUploading: boolean;
  pendingPreviews: string[];
  imageAssets?: ProductImageAsset[];
  onFieldChange: (field: ProductFormField, value: string) => void;
  onPriceUnitChange: (value: PriceUnit) => void;
  onAdditionalCategoriesChange: (ids: number[]) => void;
  onLocalizedFieldChange?: (
    language: Language,
    field: "name" | "description" | "pack",
    value: string,
  ) => void;
  onToggleShowStock?: (show: boolean) => void;
  onImageUpload: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onRemoveImage: (url: string) => void;
  onOpenMediaPicker?: () => void;
};

type CategoryLineage = {
  root: ProductCategory | null;
  child: ProductCategory | null;
  leaf: ProductCategory | null;
  valid: boolean;
};

function resolveCategoryLineage(name: string, categories: ProductCategory[]): CategoryLineage {
  const empty: CategoryLineage = { root: null, child: null, leaf: null, valid: false };
  if (!name) return empty;

  const selected = categories.find((category) => category.name === name);
  if (!selected) return empty;

  const chain = [selected];
  const visited = new Set([selected.id]);
  let current = selected;
  while (current.parentId != null) {
    if (chain.length >= 3 || visited.has(current.parentId)) return empty;
    const parent = categories.find((category) => category.id === current.parentId);
    if (!parent) return empty;
    chain.push(parent);
    visited.add(parent.id);
    current = parent;
  }

  const ordered = chain.reverse();
  if (ordered.some((category, index) => category.depth != null && category.depth !== index + 1)) {
    return empty;
  }

  return {
    root: ordered[0] ?? null,
    child: ordered[1] ?? null,
    leaf: ordered[2] ?? null,
    valid: ordered.length > 0,
  };
}

function categoryLineageValid(category: ProductCategory, categories: ProductCategory[]) {
  return resolveCategoryLineage(category.name, categories).valid;
}

function isEffectivelyActive(category: ProductCategory, categories: ProductCategory[]) {
  if (category.effectiveActive != null) return category.effectiveActive;

  const visited = new Set<number>();
  let current: ProductCategory | undefined = category;
  while (current) {
    if (visited.has(current.id) || current.active !== true) return false;
    visited.add(current.id);
    if (current.parentId == null) return true;
    current = categories.find((candidate) => candidate.id === current?.parentId);
  }
  return false;
}

export default function ProductFormFields({
  value,
  categories,
  categoriesLoading = false,
  categoriesError = "",
  onRetryCategories,
  errors,
  skuEditable,
  skuOptional = skuEditable,
  skuAvailable,
  showLowStockThreshold = false,
  disabled,
  validationAttempt = 0,
  imagesLoading,
  imageUploading,
  pendingPreviews,
  imageAssets = [],
  onFieldChange,
  onPriceUnitChange,
  onAdditionalCategoriesChange,
  onLocalizedFieldChange,
  onToggleShowStock,
  onImageUpload,
  onRemoveImage,
  onOpenMediaPicker,
}: Props) {
  const access = useEffectiveAccess();
  const canChangeField = (field: string) =>
    access.can(
      [
        "price",
        "old_price",
        "offer_price",
        "offer_starts_at",
        "offer_ends_at",
        "price_unit",
        "pieces_per_unit",
        "custom_unit_label",
      ].includes(field)
        ? "catalog.prices.write"
        : field === "low_stock_threshold"
          ? "inventory.alerts.manage"
          : ["stock", "show_stock_to_buyers"].includes(field)
            ? "inventory.adjust"
            : "catalog.write",
    );
  const { t, language, formatCurrency, formatNumber } = useLanguage();
  const start = colomboInputToUtc(value.offer_starts_at ?? "");
  const end = colomboInputToUtc(value.offer_ends_at ?? "");
  const now = Date.now();
  const status =
    !value.offer_price || !start || !end
      ? "offerNotScheduled"
      : now < Date.parse(start)
        ? "offerScheduled"
        : now < Date.parse(end)
          ? "offerActive"
          : "offerExpired";
  const [editorLanguage, setEditorLanguage] = useState<Language>("en");
  const [categorySearch, setCategorySearch] = useState("");
  const [additionalCategoriesExpanded, setAdditionalCategoriesExpanded] = useState(
    () => value.additional_category_ids.length > 0 || Boolean(errors.additional_category_ids),
  );
  const fieldsetRef = useRef<HTMLFieldSetElement>(null);
  const productNameRef = useRef<HTMLInputElement>(null);
  const previousValidationAttemptRef = useRef(validationAttempt);
  useEffect(() => {
    if (validationAttempt <= previousValidationAttemptRef.current) return;
    previousValidationAttemptRef.current = validationAttempt;
    const localePath = Object.keys(errors).find((key) => key.startsWith("localized."));
    if (localePath) setEditorLanguage(localePath.split(".")[1] as Language);
    else if (errors.name || errors.description || errors.pack) setEditorLanguage("en");
    const frame = requestAnimationFrame(() => {
      if (errors.name) productNameRef.current?.focus();
      else fieldsetRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [validationAttempt, errors]);

  useEffect(() => {
    if (value.additional_category_ids.length > 0 || errors.additional_category_ids) {
      setAdditionalCategoriesExpanded(true);
    }
  }, [value.additional_category_ids.length, errors.additional_category_ids]);

  const categoryLineage = resolveCategoryLineage(value.category, categories);
  const currentCategory = categories.find((category) => category.name === value.category);
  const currentCategoryIsInactive = Boolean(
    categoryLineage.valid && currentCategory && !isEffectivelyActive(currentCategory, categories),
  );
  const validCategoryIds = useMemo(
    () =>
      new Set(
        categories
          .filter((category) => categoryLineageValid(category, categories))
          .map((category) => category.id),
      ),
    [categories],
  );
  const activeRoots = categories.filter(
    (category) =>
      category.parentId == null &&
      validCategoryIds.has(category.id) &&
      isEffectivelyActive(category, categories),
  );
  const categoryControlsDisabled =
    categoriesLoading || Boolean(categoriesError) || !categories.length;
  const selectedPath = categoryLineage.valid
    ? [categoryLineage.root, categoryLineage.child, categoryLineage.leaf]
        .filter((category): category is ProductCategory => category !== null)
        .map((category) => localizeCategory(category.name, language, category.localized))
    : [];
  const childOptions =
    categoryLineage.valid && categoryLineage.root
      ? categories.filter(
          (category) =>
            category.parentId === categoryLineage.root?.id &&
            validCategoryIds.has(category.id) &&
            isEffectivelyActive(category, categories),
        )
      : [];
  const leafOptions =
    categoryLineage.valid && categoryLineage.child
      ? categories.filter(
          (category) =>
            category.parentId === categoryLineage.child?.id &&
            validCategoryIds.has(category.id) &&
            isEffectivelyActive(category, categories),
        )
      : [];
  const showChildSelector = Boolean(
    categoryLineage.root && (childOptions.length || categoryLineage.child),
  );
  const showLeafSelector = Boolean(
    categoryLineage.child && (leafOptions.length || categoryLineage.leaf),
  );
  const selectedCategoryIsUnresolved = Boolean(
    value.category && !categoryLineage.valid && !categoriesLoading && !categoriesError,
  );
  const additionalCategoryOptions = categories
    .filter((category) => category.name !== value.category)
    .filter(
      (category) =>
        validCategoryIds.has(category.id) || value.additional_category_ids.includes(category.id),
    )
    .filter((category) => {
      const path = categoryPathLabel(category.name, language, categories, category.localized);
      return path.toLocaleLowerCase().includes(categorySearch.trim().toLocaleLowerCase());
    });
  function localizedError(field: "name" | "description" | "pack") {
    return editorLanguage === "en" ? errors[field] : errors[`localized.${editorLanguage}.${field}`];
  }
  const localizedValues = value.localized?.[editorLanguage];
  const localizedMissing = (["name", "description", "pack"] as const).filter(
    (field) => !value.localized?.[editorLanguage]?.[field],
  ).length;

  function localizedField(field: "name" | "description" | "pack") {
    if (editorLanguage === "en") return value[field];
    return localizedValues?.[field] ?? "";
  }

  function updateLocalized(field: "name" | "description" | "pack", next: string) {
    if (editorLanguage === "en") onFieldChange(field, next);
    else onLocalizedFieldChange?.(editorLanguage, field, next);
  }

  return (
    <fieldset ref={fieldsetRef} className="space-y-4" disabled={disabled}>
      <legend className="sr-only">{t("productDetails")}</legend>

      <label className="block text-xs font-bold text-slate-700 space-y-1.5">
        <span className="flex items-center gap-2">
          <span>{t("sku")}</span>
          {skuEditable && skuOptional && (
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-500">
              {t("optional")}
            </span>
          )}
        </span>
        <input
          name="sku"
          autoComplete="off"
          spellCheck={false}
          value={value.sku}
          onChange={(event) => onFieldChange("sku", event.target.value)}
          aria-invalid={Boolean(errors.sku) || skuAvailable === false}
          aria-describedby={
            errors.sku
              ? "product-sku-error"
              : skuEditable && skuAvailable === false
                ? "product-sku-availability-error"
                : undefined
          }
          required={skuEditable && !skuOptional}
          readOnly={!skuEditable}
          className={`w-full rounded-xl border ${errors.sku || skuAvailable === false ? "border-red-300" : "border-slate-300"} ${!skuEditable ? "bg-slate-100 text-slate-500 cursor-not-allowed" : "bg-white text-ink"} px-3.5 py-2.5 text-xs placeholder:text-slate-400 focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/20 focus-visible:outline-none transition-colors`}
          disabled={!canChangeField("sku")}
        />
        {errors.sku && (
          <small id="product-sku-error" className="block text-xs font-semibold text-red-600 mt-1">
            {errors.sku}
          </small>
        )}
        {skuEditable && skuAvailable === false && (
          <small
            id="product-sku-availability-error"
            className="block text-xs font-semibold text-red-600 mt-1"
          >
            {t("skuAlreadyExists")}
          </small>
        )}
        {skuEditable && skuAvailable === true && value.sku.trim() && (
          <small className="block text-xs font-semibold text-emerald-600 mt-1">
            {t("skuAvailable")}
          </small>
        )}
        {skuEditable && skuOptional && !value.sku.trim() && !errors.sku && (
          <small className="block text-xs font-semibold text-slate-500 mt-1">
            {t("skuOptionalHint")}
          </small>
        )}
      </label>

      <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-700">
            {t("productName")} / {t("productDescription")}
          </span>
          <span className="text-[11px] font-semibold text-slate-500">
            {editorLanguage !== "en" && localizedMissing > 0
              ? t("businessContentTranslationsHint")
              : ""}
          </span>
        </div>
        <div className="flex flex-wrap gap-2" aria-label={t("language")}>
          {(["en", "si", "ta"] as Language[]).map((language) => (
            <button
              key={language}
              type="button"
              aria-pressed={editorLanguage === language}
              onClick={() => setEditorLanguage(language)}
              className={`min-h-11 rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${editorLanguage === language ? "bg-brand text-white" : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"}`}
            >
              {t(language === "en" ? "english" : language === "si" ? "sinhala" : "tamil")}
            </button>
          ))}
        </div>
        <label className="block text-xs font-bold text-slate-700 space-y-1.5">
          <span>{t("productName")}</span>
          <input
            name="product-name"
            autoComplete="off"
            ref={productNameRef}
            value={localizedField("name")}
            onChange={(event) => updateLocalized("name", event.target.value)}
            aria-invalid={Boolean(localizedError("name"))}
            aria-describedby={localizedError("name") ? "product-name-error" : undefined}
            required={editorLanguage === "en"}
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-ink placeholder:text-slate-400 focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none transition-colors"
            disabled={!access.can("catalog.write")}
          />
          {localizedError("name") && (
            <small
              id="product-name-error"
              className="block text-xs font-semibold text-red-600 mt-1"
              role="alert"
            >
              {localizedError("name")}
            </small>
          )}
        </label>

        <label className="block text-xs font-bold text-slate-700 space-y-1.5">
          <span>{t("productDescription")}</span>
          <textarea
            name="product-description"
            autoComplete="off"
            value={localizedField("description")}
            onChange={(event) => updateLocalized("description", event.target.value)}
            rows={3}
            aria-invalid={Boolean(localizedError("description"))}
            aria-describedby={
              localizedError("description")
                ? "product-description-error product-description-hint"
                : "product-description-hint"
            }
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-ink placeholder:text-slate-400 focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none transition-colors resize-y"
            disabled={!access.can("catalog.write")}
          />
          {localizedError("description") && (
            <small
              id="product-description-error"
              role="alert"
              className="block text-xs font-semibold text-red-600"
            >
              {localizedError("description")}
            </small>
          )}
          <small
            id="product-description-hint"
            className="block text-[11px] font-medium text-slate-500 mt-1"
          >
            {t("productDescriptionHint")}
          </small>
        </label>
        <label className="block text-xs font-bold text-slate-700 space-y-1.5">
          <span>{t("packSize")}</span>
          <input
            name="localized-pack"
            aria-invalid={Boolean(localizedError("pack"))}
            aria-describedby={localizedError("pack") ? "product-localized-pack-error" : undefined}
            autoComplete="off"
            value={localizedField("pack")}
            onChange={(event) => updateLocalized("pack", event.target.value)}
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-ink"
            disabled={!access.can("catalog.write")}
          />
          {localizedError("pack") && (
            <small id="product-localized-pack-error" role="alert">
              {localizedError("pack")}
            </small>
          )}
        </label>
      </div>

      <section aria-labelledby="product-category-placement-title" className="space-y-3">
        <div className="space-y-1">
          <h3 id="product-category-placement-title" className="text-sm font-bold text-slate-800">
            {t("categoryPlacement")}
          </h3>
          <p className="text-xs leading-relaxed text-slate-500">{t("categoryPlacementHint")}</p>
        </div>

        {categoriesLoading && (
          <p role="status" className="text-xs text-slate-600">
            {t("categoriesLoading")}
          </p>
        )}
        {categoriesError && (
          <div
            id="product-category-fetch-error"
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 text-xs text-red-700"
          >
            <span>{categoriesError}</span>
            {onRetryCategories && (
              <button
                type="button"
                disabled={categoriesLoading}
                onClick={onRetryCategories}
                className="min-h-11 rounded-lg px-3 font-semibold underline underline-offset-2 disabled:opacity-60"
              >
                {t("retryCategories")}
              </button>
            )}
          </div>
        )}
        {selectedCategoryIsUnresolved && (
          <p
            id="product-category-warning"
            role="alert"
            className="text-xs leading-relaxed text-amber-800"
          >
            {currentCategory
              ? t("categoryHierarchyUnavailable", { category: value.category })
              : t("categoryMissingHint", { category: value.category })}
          </p>
        )}
        {currentCategoryIsInactive && (
          <p
            id="product-category-warning"
            role="status"
            className="text-xs leading-relaxed text-amber-800"
          >
            {t("categoryInactiveHint", { category: value.category })}
          </p>
        )}

        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
          <ol aria-label={t("categoryPlacement")} className="space-y-3">
            <li className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3">
              <div className="relative flex justify-center">
                <span
                  aria-hidden="true"
                  className="z-10 flex size-9 items-center justify-center rounded-full bg-brand text-sm font-extrabold text-white ring-4 ring-slate-50"
                >
                  1
                </span>
                {showChildSelector && (
                  <span
                    aria-hidden="true"
                    className="absolute top-9 bottom-[-0.75rem] w-px bg-slate-300"
                  />
                )}
              </div>
              <label className="block min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition-colors focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/10 sm:p-4">
                <span className="block text-sm font-bold text-slate-800">
                  {t("mainCategoryRequired")}
                </span>
                <select
                  name="category"
                  aria-label={t("mainCategoryRequired")}
                  autoComplete="off"
                  value={
                    categoryLineage.valid ? (categoryLineage.root?.name ?? "") : value.category
                  }
                  disabled={categoryControlsDisabled || !canChangeField("category")}
                  aria-invalid={Boolean(errors.category)}
                  aria-describedby={[
                    "product-category-hint",
                    errors.category ? "product-category-error" : "",
                    categoriesError ? "product-category-fetch-error" : "",
                    selectedCategoryIsUnresolved || currentCategoryIsInactive
                      ? "product-category-warning"
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onChange={(event) => onFieldChange("category", event.target.value)}
                  required
                  className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-ink transition-colors focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100"
                >
                  <option value="" disabled>
                    {t("selectMainCategory")}
                  </option>
                  {!categoryLineage.valid && value.category && (
                    <option value={value.category} disabled>
                      {localizeCategory(value.category, language)} (
                      {categoriesLoading || categoriesError
                        ? t("categoryCurrentValue")
                        : t("categoryUnavailable")}
                      )
                    </option>
                  )}
                  {categoryLineage.valid &&
                    categoryLineage.root &&
                    !activeRoots.some((category) => category.id === categoryLineage.root?.id) && (
                      <option value={categoryLineage.root.name} disabled>
                        {localizeCategory(
                          categoryLineage.root.name,
                          language,
                          categoryLineage.root.localized,
                        )}{" "}
                        ({t("disabled")})
                      </option>
                    )}
                  {activeRoots.map((category) => (
                    <option key={category.id} value={category.name}>
                      {localizeCategory(category.name, language, category.localized)}
                    </option>
                  ))}
                </select>
                <span
                  id="product-category-hint"
                  className="block text-xs font-normal leading-relaxed text-slate-500"
                >
                  {t("categoryRootRequiredHint")}
                </span>
                {errors.category && (
                  <small
                    id="product-category-error"
                    className="block text-xs font-semibold text-red-600"
                  >
                    {errors.category}
                  </small>
                )}
              </label>
            </li>

            {showChildSelector && categoryLineage.root && (
              <li className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3">
                <div className="relative flex justify-center">
                  <span
                    aria-hidden="true"
                    className="z-10 flex size-9 items-center justify-center rounded-full border border-brand/30 bg-white text-sm font-bold text-brand ring-4 ring-slate-50"
                  >
                    2
                  </span>
                  {showLeafSelector && (
                    <span
                      aria-hidden="true"
                      className="absolute top-9 bottom-[-0.75rem] w-px bg-slate-300"
                    />
                  )}
                </div>
                <label className="block min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition-colors focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/10 sm:p-4">
                  <span className="block text-sm font-bold text-slate-800">
                    {t("subcategoryOptional")}
                  </span>
                  <select
                    aria-label={t("subcategoryOptional")}
                    autoComplete="off"
                    value={categoryLineage.child?.name ?? ""}
                    disabled={categoryControlsDisabled || !canChangeField("category")}
                    onChange={(event) =>
                      onFieldChange("category", event.target.value || categoryLineage.root!.name)
                    }
                    className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-ink transition-colors focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100"
                  >
                    <option value="">{t("useMainCategory")}</option>
                    {categoryLineage.child &&
                      !isEffectivelyActive(categoryLineage.child, categories) && (
                        <option value={categoryLineage.child.name} disabled>
                          {localizeCategory(
                            categoryLineage.child.name,
                            language,
                            categoryLineage.child.localized,
                          )}{" "}
                          ({t("disabled")})
                        </option>
                      )}
                    {childOptions.map((category) => (
                      <option key={category.id} value={category.name}>
                        {localizeCategory(category.name, language, category.localized)}
                      </option>
                    ))}
                  </select>
                  <span className="block text-xs font-normal leading-relaxed text-slate-500">
                    {t("subcategoryOptionalHint")}
                  </span>
                </label>
              </li>
            )}

            {showLeafSelector && categoryLineage.child && (
              <li className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3">
                <div className="flex justify-center">
                  <span
                    aria-hidden="true"
                    className="flex size-9 items-center justify-center rounded-full border border-brand/30 bg-white text-sm font-bold text-brand ring-4 ring-slate-50"
                  >
                    3
                  </span>
                </div>
                <label className="block min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm transition-colors focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/10 sm:p-4">
                  <span className="block text-sm font-bold text-slate-800">
                    {t("specificSubcategoryOptional")}
                  </span>
                  <select
                    aria-label={t("specificSubcategoryOptional")}
                    autoComplete="off"
                    value={categoryLineage.leaf?.name ?? ""}
                    disabled={categoryControlsDisabled || !canChangeField("category")}
                    onChange={(event) =>
                      onFieldChange("category", event.target.value || categoryLineage.child!.name)
                    }
                    className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-ink transition-colors focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100"
                  >
                    <option value="">{t("useSelectedSubcategory")}</option>
                    {categoryLineage.leaf &&
                      !isEffectivelyActive(categoryLineage.leaf, categories) && (
                        <option value={categoryLineage.leaf.name} disabled>
                          {localizeCategory(
                            categoryLineage.leaf.name,
                            language,
                            categoryLineage.leaf.localized,
                          )}{" "}
                          ({t("disabled")})
                        </option>
                      )}
                    {leafOptions.map((category) => (
                      <option key={category.id} value={category.name}>
                        {localizeCategory(category.name, language, category.localized)}
                      </option>
                    ))}
                  </select>
                  <span className="block text-xs font-normal leading-relaxed text-slate-500">
                    {t("specificSubcategoryOptionalHint")}
                  </span>
                </label>
              </li>
            )}
          </ol>

          {selectedPath.length > 0 && (
            <div
              role="status"
              aria-live="polite"
              className="mt-3 rounded-xl border border-brand/15 bg-brand/5 px-3.5 py-3 text-sm font-semibold leading-relaxed text-slate-800 sm:ml-12"
            >
              {t("selectedPrimaryCategory", { path: selectedPath.join(" › ") })}
            </div>
          )}
          {!categoriesLoading && !categoriesError && activeRoots.length === 0 && (
            <p className="text-xs text-slate-600">{t("noActiveMainCategories")}</p>
          )}
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <h3 className="text-xs font-bold text-slate-700">
              {t("additionalCategoriesOptionalCount", {
                count: value.additional_category_ids.length,
              })}
            </h3>
            <p className="text-xs leading-relaxed text-slate-500">
              {t("additionalCategoriesHint")}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-expanded={additionalCategoriesExpanded}
              aria-controls="additional-category-options"
              onClick={() => setAdditionalCategoriesExpanded((expanded) => !expanded)}
              className="min-h-11 rounded-lg px-3 text-xs font-semibold text-brand underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {additionalCategoriesExpanded ? t("hideCategoryListings") : t("showCategoryListings")}
            </button>
            <button
              type="button"
              onClick={() => onAdditionalCategoriesChange([])}
              disabled={!value.additional_category_ids.length}
              className="min-h-11 rounded-lg px-3 text-xs font-semibold text-brand underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:text-slate-400"
            >
              {t("clearAdditionalCategories")}
            </button>
          </div>
        </div>
        {value.additional_category_ids.length > 0 && (
          <ul
            className="flex flex-wrap gap-2"
            aria-label={t("additionalCategoriesOptionalCount", {
              count: value.additional_category_ids.length,
            })}
          >
            {value.additional_category_ids.map((categoryId) => {
              const category = categories.find((item) => item.id === categoryId);
              const label = category
                ? categoryPathLabel(category.name, language, categories, category.localized)
                : t("unavailableCategoryWithId", { id: categoryId });
              return (
                <li
                  key={categoryId}
                  className="flex max-w-full items-center gap-1 rounded-full border border-brand/20 bg-white pl-3 pr-1 text-xs font-medium text-slate-700"
                >
                  <span className="break-words">{label}</span>
                  <button
                    type="button"
                    aria-label={t("removeAdditionalCategory", { category: label })}
                    onClick={() =>
                      onAdditionalCategoriesChange(
                        value.additional_category_ids.filter((id) => id !== categoryId),
                      )
                    }
                    className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div
          id="additional-category-options"
          hidden={!additionalCategoriesExpanded}
          className="space-y-2"
        >
          <input
            type="search"
            autoComplete="off"
            value={categorySearch}
            onChange={(event) => setCategorySearch(event.target.value)}
            aria-label={t("searchCategories")}
            placeholder={t("searchCategories")}
            aria-invalid={Boolean(errors.additional_category_ids)}
            aria-describedby={
              errors.additional_category_ids ? "additional-categories-error" : undefined
            }
            className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-ink focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none"
            disabled={!access.can("catalog.write")}
          />
          {errors.additional_category_ids && (
            <p
              id="additional-categories-error"
              role="alert"
              className="text-xs font-semibold text-red-600"
            >
              {errors.additional_category_ids}
            </p>
          )}
          <div
            role="group"
            aria-label={t("additionalCategoriesOptionalCount", {
              count: value.additional_category_ids.length,
            })}
            className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2"
          >
            {additionalCategoryOptions.map((category) => {
              const selected = value.additional_category_ids.includes(category.id);
              const active =
                validCategoryIds.has(category.id) && isEffectivelyActive(category, categories);
              return (
                <label
                  key={category.id}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 text-xs text-slate-700 hover:bg-slate-50 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
                >
                  <input
                    type="checkbox"
                    checked={selected}
                    disabled={(!active && !selected) || !access.can("catalog.write")}
                    onChange={(event) => {
                      const next = new Set(value.additional_category_ids);
                      if (event.target.checked) next.add(category.id);
                      else next.delete(category.id);
                      onAdditionalCategoriesChange([...next].sort((a, b) => a - b));
                    }}
                    className="size-5 shrink-0 accent-brand"
                  />
                  <span>
                    {categoryPathLabel(category.name, language, categories, category.localized)}
                    {!active ? ` (${t("disabled")})` : ""}
                  </span>
                </label>
              );
            })}
            {additionalCategoryOptions.length === 0 && (
              <p className="px-2 py-3 text-xs text-slate-500">{t("noMatchingCategories")}</p>
            )}
          </div>
        </div>
      </section>

      <label className="block space-y-1.5 text-xs font-bold text-slate-700">
        <span>
          {t("packSize")} <span className="font-normal text-slate-400">({t("optional")})</span>
        </span>
        <input
          name="pack"
          autoComplete="off"
          value={value.pack}
          onChange={(event) => onFieldChange("pack", event.target.value)}
          aria-invalid={Boolean(errors.pack)}
          aria-describedby={errors.pack ? "product-pack-error" : undefined}
          className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-ink placeholder:text-slate-400 focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none transition-colors"
          disabled={!canChangeField("pack")}
        />
        {errors.pack && (
          <small id="product-pack-error" className="mt-1 block text-xs font-semibold text-red-600">
            {errors.pack}
          </small>
        )}
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="block text-xs font-bold text-slate-700 space-y-1.5">
          <span>{t("price")}</span>
          <input
            name="price"
            autoComplete="off"
            type="number"
            min="0.01"
            step="0.01"
            inputMode="decimal"
            value={value.price}
            onChange={(event) => onFieldChange("price", event.target.value)}
            aria-invalid={Boolean(errors.price)}
            aria-describedby={errors.price ? "product-price-error" : undefined}
            required
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-ink placeholder:text-slate-400 focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none transition-colors"
            disabled={!canChangeField("price")}
          />
          {errors.price && (
            <small
              id="product-price-error"
              className="block text-xs font-semibold text-red-600 mt-1"
            >
              {errors.price}
            </small>
          )}
        </label>

        <label className="block text-xs font-bold text-slate-700 space-y-1.5">
          <span>{t("priceUnitLabel")}</span>
          <select
            name="price_unit"
            autoComplete="off"
            value={value.price_unit}
            onChange={(event) => {
              const nextUnit = event.target.value;
              if (isPriceUnit(nextUnit)) onPriceUnitChange(nextUnit);
            }}
            aria-label={t("priceUnitLabel")}
            aria-invalid={Boolean(errors.price_unit)}
            aria-describedby={[
              "product-price-unit-help",
              errors.price_unit ? "product-price-unit-error" : null,
            ]
              .filter(Boolean)
              .join(" ")}
            required
            className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-xs text-ink focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none transition-colors"
            disabled={!canChangeField("price_unit")}
          >
            {value.price_unit !== "each" &&
              !["pcs", "card", "case", "box", "bottle", "pack", "bundle", "custom"].includes(
                value.price_unit,
              ) && (
                <option key={value.price_unit} value={value.price_unit}>
                  {t(priceUnitLabelKey(value.price_unit))}
                </option>
              )}
            {(
              ["each", "pcs", "card", "case", "box", "bottle", "pack", "bundle", "custom"] as const
            ).map((unit) => (
              <option key={unit} value={unit}>
                {t(priceUnitLabelKey(unit))}
              </option>
            ))}
          </select>
          <small id="product-price-unit-help" className="block text-xs font-normal text-slate-500">
            {t("priceUnitHelp")}
          </small>
          {errors.price_unit && (
            <small
              id="product-price-unit-error"
              role="alert"
              className="block text-xs font-semibold text-red-600"
            >
              {errors.price_unit}
            </small>
          )}
        </label>

        {value.price_unit !== "each" && (
          <>
            <label className="block text-xs font-bold text-slate-700 space-y-1.5">
              <span>{t("piecesPerSellingUnit")}</span>
              <input
                name="pieces_per_unit"
                type="number"
                min={1}
                max={2147483647}
                step={1}
                required
                inputMode="numeric"
                value={value.pieces_per_unit}
                onChange={(event) => {
                  const nextCount = event.target.value;
                  if (
                    ["10pc", "12pc", "24pc", "40pc", "60pc"].includes(value.price_unit) &&
                    nextCount !== value.pieces_per_unit
                  ) {
                    onPriceUnitChange("pcs");
                  }
                  onFieldChange("pieces_per_unit", nextCount);
                }}
                aria-label={t("piecesPerSellingUnit")}
                aria-invalid={Boolean(errors.pieces_per_unit)}
                aria-describedby={errors.pieces_per_unit ? "pieces-per-unit-error" : undefined}
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-xs text-ink focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none transition-colors"
                disabled={!canChangeField("pieces_per_unit")}
              />
              {errors.pieces_per_unit && (
                <small
                  id="pieces-per-unit-error"
                  role="alert"
                  className="block text-xs text-red-600"
                >
                  {errors.pieces_per_unit}
                </small>
              )}
            </label>
            {value.price_unit === "custom" && (
              <label className="block text-xs font-bold text-slate-700 space-y-1.5">
                <span>{t("customSellingUnitName")}</span>
                <input
                  name="custom_unit_label"
                  type="text"
                  maxLength={40}
                  required
                  value={value.custom_unit_label}
                  onChange={(event) => onFieldChange("custom_unit_label", event.target.value)}
                  aria-label={t("customSellingUnitName")}
                  aria-invalid={Boolean(errors.custom_unit_label)}
                  aria-describedby={errors.custom_unit_label ? "custom-unit-name-error" : undefined}
                  className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-xs text-ink focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none transition-colors"
                  disabled={!canChangeField("custom_unit_label")}
                />
                {errors.custom_unit_label && (
                  <small
                    id="custom-unit-name-error"
                    role="alert"
                    className="block text-xs text-red-600"
                  >
                    {errors.custom_unit_label}
                  </small>
                )}
              </label>
            )}
          </>
        )}
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <p>{t("priceUnitChangeWarning")}</p>
          {(() => {
            const count = /^\d+$/.test(value.pieces_per_unit)
              ? Number(value.pieces_per_unit)
              : undefined;
            const unit = sellingUnitLabel(
              value.price_unit,
              count,
              value.custom_unit_label,
              t,
              formatNumber,
            );
            return unit ? (
              <p className="mt-1 font-semibold">
                {t("sellingUnitPricePreview", {
                  price: formatCurrency(Number(value.price) || 0),
                  unit,
                })}
              </p>
            ) : null;
          })()}
        </div>

        <label className="block text-xs font-bold text-slate-700 space-y-1.5">
          <span>
            {t("stock")} <span className="text-slate-400 font-normal">({t("optional")})</span>
          </span>
          <input
            name="stock"
            autoComplete="off"
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            value={value.stock}
            placeholder="0"
            onChange={(event) => onFieldChange("stock", event.target.value)}
            aria-invalid={Boolean(errors.stock)}
            aria-describedby={errors.stock ? "product-stock-error" : undefined}
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-ink placeholder:text-slate-400 focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none transition-colors"
            disabled={!canChangeField("stock")}
          />
          {errors.stock && (
            <small
              id="product-stock-error"
              className="block text-xs font-semibold text-red-600 mt-1"
            >
              {errors.stock}
            </small>
          )}
        </label>
        {showLowStockThreshold && (
          <label className="block space-y-1.5 text-xs font-bold text-slate-700">
            <span>{t("lowStockThreshold")}</span>
            <input
              name="low_stock_threshold"
              autoComplete="off"
              type="number"
              min="0"
              max="2147483647"
              step="1"
              inputMode="numeric"
              value={value.low_stock_threshold ?? ""}
              onChange={(event) => onFieldChange("low_stock_threshold", event.target.value)}
              aria-invalid={Boolean(errors.low_stock_threshold)}
              aria-describedby={
                errors.low_stock_threshold
                  ? "product-low-stock-threshold-help product-low-stock-threshold-error"
                  : "product-low-stock-threshold-help"
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-ink placeholder:text-slate-400 focus:border-brand focus:ring-3 focus:ring-brand/20 focus:outline-none transition-colors"
              disabled={!canChangeField("low_stock_threshold")}
            />
            <small
              id="product-low-stock-threshold-help"
              className="block font-normal text-slate-600"
            >
              {t("lowStockThresholdHelp")}
            </small>
            {errors.low_stock_threshold && (
              <small
                id="product-low-stock-threshold-error"
                role="alert"
                className="block font-semibold text-red-600"
              >
                {errors.low_stock_threshold}
              </small>
            )}
          </label>
        )}
      </div>

      <section
        className="space-y-3 rounded-xl border border-slate-200 p-4"
        aria-label={t("scheduledOffer")}
      >
        <h3 className="text-xs font-bold text-slate-800">{t("scheduledOffer")}</h3>
        <p className="text-xs text-slate-600">{t("offerTimezoneHelp")}</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {(
            [
              ["offer_price", "scheduledOfferPrice", "number"],
              ["offer_starts_at", "offerStartsAt", "datetime-local"],
              ["offer_ends_at", "offerEndsAt", "datetime-local"],
            ] as const
          ).map(([field, label, type]) => (
            <label key={field} className="block space-y-1.5 text-xs font-bold text-slate-700">
              <span>{t(label)}</span>
              <input
                name={field}
                autoComplete="off"
                aria-label={t(label)}
                type={type}
                value={value[field] ?? ""}
                min={field === "offer_price" ? "0.01" : undefined}
                step={field === "offer_price" ? "0.01" : "60"}
                onChange={(event) => onFieldChange(field, event.target.value)}
                aria-invalid={Boolean(errors[field])}
                aria-describedby={errors[field] ? `product-${field}-error` : undefined}
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus-visible:ring-2 focus-visible:ring-brand"
                disabled={!canChangeField(field)}
              />
              {errors[field] && (
                <small id={`product-${field}-error`} role="alert" className="block text-red-600">
                  {errors[field]}
                </small>
              )}
            </label>
          ))}
        </div>
        <p className="text-xs text-slate-600">{t("offerPreviewHelp")}</p>
        <p className="text-xs font-semibold" role="status">
          {t(status)} · {formatCurrency(Number(value.price) || 0)}
          {value.offer_price ? ` → ${formatCurrency(Number(value.offer_price) || 0)}` : ""}
        </p>
        <button
          type="button"
          disabled={
            disabled || (!value.offer_price && !value.offer_starts_at && !value.offer_ends_at)
          }
          className="min-h-11 rounded-xl border border-slate-300 px-3 text-xs font-bold focus-visible:ring-2 focus-visible:ring-brand"
          onClick={() => {
            onFieldChange("offer_price", "");
            onFieldChange("offer_starts_at", "");
            onFieldChange("offer_ends_at", "");
          }}
        >
          {t("removeScheduledOffer")}
        </button>
      </section>

      <div className="space-y-3">
        <h3 className="text-xs font-bold text-slate-800">{t("productCommercialDetails")}</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {(
            [
              ["old_price", "oldPriceLabel", "", "0", "0.01"],
              ["badge", "badge", "", undefined, undefined],
              ["minimum_order", "minimumOrder", "1", "1", "1"],
              ["order_increment", "orderIncrement", "1", "1", "1"],
              ["max_quantity", "maxQuantity", "", "1", "1"],
              ["featured_rank", "featuredRank", "100", "0", "1"],
            ] as const
          ).map(([field, label, fallback, minimum, step]) => (
            <label key={field} className="block text-xs font-bold text-slate-700 space-y-1.5">
              <span>{t(label)}</span>
              <input
                autoComplete="off"
                name={field}
                aria-label={t(label)}
                value={value[field] ?? fallback}
                type={field === "badge" ? "text" : "number"}
                inputMode={
                  field === "badge" ? "text" : field === "old_price" ? "decimal" : "numeric"
                }
                min={minimum}
                step={step}
                max={field === "old_price" || field === "badge" ? undefined : 2147483647}
                maxLength={field === "badge" ? 40 : undefined}
                onChange={(event) => onFieldChange(field, event.target.value)}
                aria-invalid={Boolean(errors[field])}
                aria-describedby={errors[field] ? `product-${field}-error` : undefined}
                className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-ink focus-visible:ring-2 focus-visible:ring-brand"
                disabled={!canChangeField(field)}
              />
              {errors[field] && (
                <small
                  id={`product-${field}-error`}
                  role="alert"
                  className="block text-xs font-semibold text-red-600"
                >
                  {errors[field]}
                </small>
              )}
            </label>
          ))}
        </div>
      </div>

      <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/50">
        <label className="flex items-start gap-3 cursor-pointer select-none">
          <input
            type="checkbox"
            name="show_stock_to_buyers"
            checked={value.show_stock_to_buyers}
            onChange={(event) => onToggleShowStock?.(event.target.checked)}
            className="mt-0.5 size-4 rounded border-slate-300 text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            disabled={!canChangeField("show_stock_to_buyers")}
          />
          <div className="space-y-0.5">
            <span className="block text-xs font-bold text-slate-800">{t("showStockToBuyers")}</span>
            <span className="block text-[11px] text-slate-500 font-normal">
              {t("showStockToBuyersHint")}
            </span>
          </div>
        </label>
      </div>

      <div className="pt-2 border-t border-slate-100">
        <div className="flex items-center justify-between mb-1">
          <span className="block text-xs font-bold text-slate-700">{t("productImages")}</span>
          <small className="text-[11px] font-semibold text-slate-500" aria-live="polite">
            {imagesLoading
              ? t("loadingProductImages")
              : t("attachedImageCount", { count: value.image_urls.length })}
          </small>
        </div>
        <small className="block text-[11px] text-slate-500 mb-3">{t("productImagesHint")}</small>
        {errors.images && (
          <small className="block text-xs font-semibold text-red-600 mb-3" role="alert">
            {errors.images}
          </small>
        )}

        <div className="flex flex-wrap items-center gap-2.5 mb-3">
          <label className="inline-flex items-center gap-2 min-h-11 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors cursor-pointer relative overflow-hidden focus-within:ring-2 focus-within:ring-brand">
            <Upload size={14} aria-hidden="true" />
            {imageUploading ? t("uploading") : t("uploadImages")}
            <input
              type="file"
              name={skuEditable ? "product-images" : "edit-product-images"}
              accept="image/jpeg,image/png,image/webp,image/avif"
              multiple
              onChange={onImageUpload}
              disabled={imageUploading || !access.can("media.write")}
              className="sr-only"
            />
          </label>

          {onOpenMediaPicker && (
            <button
              type="button"
              className="inline-flex items-center gap-2 min-h-11 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={onOpenMediaPicker}
              disabled={imageUploading}
            >
              <ImageIcon size={14} aria-hidden="true" /> {t("pickFromMedia")}
            </button>
          )}
        </div>

        <div
          className="flex flex-wrap items-center gap-3"
          aria-label={t("productImages")}
          aria-busy={imagesLoading}
        >
          {pendingPreviews.map((url) => (
            <div
              className="relative size-20 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 flex items-center justify-center animate-pulse"
              key={url}
            >
              <img
                src={url}
                alt={t("uploading")}
                className="size-full object-cover opacity-60"
                width={64}
                height={64}
                loading="lazy"
              />
              <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-[10px] font-bold text-white uppercase">
                {t("uploading")}
              </span>
            </div>
          ))}
          {value.image_urls.map((url, index) => {
            const asset = imageAssets.find((item) => item.originalUrl === url);
            const previewUrl =
              asset?.status === "approved" && asset.optimizedUrl ? asset.optimizedUrl : url;
            return (
              <div
                className="relative size-20 rounded-xl overflow-hidden border border-slate-200 bg-slate-50 flex items-center justify-center group"
                key={url}
              >
                <img
                  src={previewUrl}
                  alt={t("productImageNumber", { number: index + 1 })}
                  className="size-full object-cover"
                  width={64}
                  height={64}
                  loading="lazy"
                />
                {index === 0 && (
                  <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded-md bg-slate-900/80 text-white text-[9px] font-bold uppercase">
                    {t("primaryImage")}
                  </span>
                )}
                {asset?.status === "approved" && (
                  <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded-md bg-emerald-700/80 text-white text-[9px] font-bold">
                    {t("enhancementApproved")}
                  </span>
                )}
                <div className="absolute top-1 right-1 opacity-90 group-hover:opacity-100">
                  <IconButton
                    className="size-11 rounded-md bg-white/90 shadow-2xs"
                    variant="danger"
                    label={t("removeProductImageAction", { number: index + 1 })}
                    tooltip={t("removeProductImageAction", { number: index + 1 })}
                    icon={<X size={14} />}
                    disabled={imageUploading}
                    onClick={() => onRemoveImage(url)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </fieldset>
  );
}
