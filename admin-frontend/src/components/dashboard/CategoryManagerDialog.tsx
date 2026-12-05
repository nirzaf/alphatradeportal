import { Fragment, useId, useState } from "react";
import {
  Dialog,
  IconButton,
  RecoveryGuidance,
  useLanguage,
  localizeCategory,
  categoryPathLabel,
} from "@alphatrade/shared";
import type { Language, LocalizedCategoryValues } from "@alphatrade/shared";
import type { ProductCategory } from "@/api/catalog";
import {
  Check,
  ChevronRight,
  Loader2,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";

function CategoryParentFields({
  categories,
  parentId,
  onChange,
  disabled,
  editing = false,
}: {
  categories: ProductCategory[];
  parentId: number | null;
  onChange: (id: number | null) => void;
  disabled: boolean;
  editing?: boolean;
}) {
  const { t, language } = useLanguage();
  const hintId = useId();
  const parent = categories.find((node) => node.id === parentId);
  const rootId = parent?.parentId ?? parent?.id ?? null;
  const root = categories.find((node) => node.id === rootId);
  const available = (node: ProductCategory) =>
    (node.effectiveActive ?? node.active) || node.id === parentId || node.id === rootId;
  const roots = categories.filter((node) => node.parentId == null && available(node));
  const children = categories.filter((node) => node.parentId === rootId && available(node));
  const level = parent ? (parent.parentId == null ? 2 : 3) : 1;
  return (
    <fieldset
      disabled={disabled}
      className="w-full min-w-0 space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3"
    >
      <legend className="px-1 text-xs font-bold text-slate-700">
        {t("managerCategoryPlacement")}
      </legend>
      <label className="block space-y-1 text-xs font-bold text-slate-700">
        <span>{t("categoryLevelOneParent")}</span>
        <select
          value={rootId ?? ""}
          aria-describedby={hintId}
          className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm"
          onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
        >
          <option value="">{t("categoryRoot")}</option>
          {roots.map((node) => (
            <option key={node.id} value={node.id} disabled={!(node.effectiveActive ?? node.active)}>
              {localizeCategory(node.name, language, node.localized)}
            </option>
          ))}
        </select>
      </label>
      {root && children.length > 0 && (
        <label className="block space-y-1 text-xs font-bold text-slate-700">
          <span>{t("categoryLevelTwoParent")}</span>
          <select
            value={parent?.parentId != null ? (parentId ?? "") : ""}
            aria-describedby={hintId}
            className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm"
            onChange={(event) => onChange(event.target.value ? Number(event.target.value) : rootId)}
          >
            <option value="">{t("categoryDirectChild")}</option>
            {children.map((node) => (
              <option
                key={node.id}
                value={node.id}
                disabled={!(node.effectiveActive ?? node.active)}
              >
                {localizeCategory(node.name, language, node.localized)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div id={hintId} className="space-y-1 text-xs text-slate-600" aria-live="polite">
        <p className="font-bold text-ink">
          {t(editing ? "categoryResultLevel" : "categoryCreatingLevel", { level })}
        </p>
        <p className="break-words">
          {parent
            ? t("categoryPlacementUnder", {
                parent: categoryPathLabel(parent.name, language, categories, parent.localized),
              })
            : t("categoryPlacementRoot")}
        </p>
        <p>{t("managerCategoryPlacementHint")}</p>
      </div>
    </fieldset>
  );
}

type Props = {
  categories: ProductCategory[];
  loading: boolean;
  error?: string;
  onReset?: () => void;
  saving: boolean;
  deleteRecovery?: { categoryId: number; requestId: string | null } | null;
  onViewProducts?: (category: ProductCategory, activity: "active" | "all") => string | null;
  actionId: number | null;
  newCategoryName: string;
  onNameChange: (value: string) => void;
  localized?: LocalizedCategoryValues;
  onLocalizedChange?: (language: Language, value: string) => void;
  onCreate: (
    event: React.SubmitEvent<HTMLFormElement>,
    parentId?: number | null,
  ) => Promise<boolean | void> | void;
  onToggle: (category: ProductCategory) => void;
  onRename?: (
    category: ProductCategory,
    newName: string,
    localized: LocalizedCategoryValues,
    parentId?: number | null,
  ) => Promise<void> | void;
  onDelete?: (category: ProductCategory) => Promise<boolean | void> | boolean | void;
  onClose: () => void;
};

export default function CategoryManagerDialog({
  categories,
  loading,
  error,
  onReset,
  saving,
  deleteRecovery,
  onViewProducts,
  actionId,
  newCategoryName,
  onNameChange,
  localized,
  onLocalizedChange,
  onCreate,
  onToggle,
  onRename,
  onDelete,
  onClose,
}: Props) {
  const { t, language } = useLanguage();
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState("");
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [editorLanguage, setEditorLanguage] = useState<Language>("en");
  const [parentId, setParentId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [editingParentId, setEditingParentId] = useState<number | null>(null);
  const [editingLocalized, setEditingLocalized] = useState<LocalizedCategoryValues>({});
  const [deleteRequestId, setDeleteRequestId] = useState<number | null>(null);
  const visibleCategories = categories.filter((category) =>
    (category.ancestorIds ?? []).every((id) => expanded.has(id)),
  );
  const categoryLocalized = localized ?? {};

  function selectParent(nextParentId: number | null) {
    setParentId(nextParentId);
    if (nextParentId === null) return;

    const selectedParent = categories.find((category) => category.id === nextParentId);
    if (!selectedParent) return;
    setExpanded(
      (current) => new Set([...current, ...(selectedParent.ancestorIds ?? []), selectedParent.id]),
    );
  }

  function clearCreationDraft() {
    onReset?.();
    onNameChange("");
    onLocalizedChange?.("ta", "");
    onLocalizedChange?.("si", "");
  }

  function resetCreation() {
    clearCreationDraft();
    setParentId(null);
  }

  function startEditing(category: ProductCategory) {
    setEditingId(category.id);
    setEditingName(category.name);
    setEditingLocalized(category.localized ?? {});
    setEditingParentId(category.parentId ?? null);
    setRenameError(null);
  }

  function cancelEditing() {
    onReset?.();
    setEditingId(null);
    setEditingName("");
    setRenameError(null);
  }

  async function saveRename(category: ProductCategory) {
    const trimmed = editingName.trim();
    if (!trimmed) {
      setRenameError(t("categoryNamePlaceholder"));
      return;
    }
    if (
      trimmed === category.name &&
      editingParentId === (category.parentId ?? null) &&
      JSON.stringify(editingLocalized) === JSON.stringify(category.localized ?? {})
    ) {
      cancelEditing();
      return;
    }
    setIsRenaming(true);
    setRenameError(null);
    try {
      if (onRename) {
        await onRename(category, trimmed, editingLocalized, editingParentId);
      }
      setEditingId(null);
      setEditingName("");
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : t("unableSaveCategory"));
    } finally {
      setIsRenaming(false);
    }
  }

  async function confirmDelete(category: ProductCategory) {
    if (!onDelete || saving || actionId !== null) return;
    const deleted = await onDelete(category);
    if (deleted === false) return;
    setDeleteRequestId(null);
    setExpanded((current) => {
      const next = new Set(current);
      next.delete(category.id);
      return next;
    });
    if (parentId === category.id) resetCreation();
  }

  return (
    <Dialog
      kicker={t("catalogManagement")}
      title={t("manageCategories")}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <div className="space-y-4">
        <button type="button" className="min-h-11 font-semibold text-brand" onClick={resetCreation}>
          {t("categoryAddRoot")}
        </button>
        <CategoryParentFields
          categories={categories}
          parentId={parentId}
          onChange={selectParent}
          disabled={saving}
        />
        <form
          className="flex flex-col sm:flex-row gap-2.5 sm:items-end"
          onSubmit={(event) => {
            void Promise.resolve(onCreate(event, parentId)).then((saved) => {
              if (saved === true) clearCreationDraft();
            });
          }}
          aria-busy={saving}
        >
          <label className="w-full flex-1 min-w-0 space-y-1">
            <span className="block text-xs font-bold text-slate-700">{t("newCategory")}</span>
            <input
              name="category-name"
              autoComplete="off"
              value={newCategoryName}
              onChange={(event) => onNameChange(event.target.value)}
              placeholder={t("categoryNamePlaceholder")}
              maxLength={100}
              required
              className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none transition-colors"
            />
          </label>
          <button
            type="submit"
            disabled={!newCategoryName.trim() || saving}
            className="min-h-11 px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            {saving ? (
              t("saving")
            ) : (
              <>
                <Plus size={14} aria-hidden="true" />
                {t("addCategory")}
              </>
            )}
          </button>
        </form>
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
          <div className="flex flex-wrap gap-2" aria-label={t("language")}>
            {(["en", "si", "ta"] as Language[]).map((language) => (
              <button
                key={language}
                type="button"
                aria-pressed={editorLanguage === language}
                onClick={() => setEditorLanguage(language)}
                className={`min-h-11 rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${editorLanguage === language ? "bg-brand text-white" : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"}`}
              >
                {t(language === "en" ? "english" : language === "si" ? "sinhala" : "tamil")}
              </button>
            ))}
          </div>
          <label className="block text-xs font-bold text-slate-700 space-y-1">
            <span>{t("category")}</span>
            <input
              name={`localized-category-${editorLanguage}`}
              autoComplete="off"
              value={
                editorLanguage === "en"
                  ? newCategoryName
                  : (categoryLocalized[editorLanguage] ?? "")
              }
              onChange={(event) =>
                editorLanguage === "en"
                  ? onNameChange(event.target.value)
                  : onLocalizedChange?.(editorLanguage, event.target.value)
              }
              className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            />
          </label>
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={resetCreation}
          disabled={saving}
          aria-label={`${t("cancel")} ${t("newCategory")}`}
          className="min-h-11 px-3 text-xs"
        >
          {t("cancel")}
        </button>
        {loading && (
          <div
            className="py-6 text-center text-xs text-slate-500 animate-pulse"
            role="status"
            aria-live="polite"
          >
            {t("loadingPortal")}
          </div>
        )}

        <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
          {visibleCategories.map((category) => {
            const isEditing = editingId === category.id;
            const isBusy = actionId !== null || (isEditing && isRenaming);

            const deleteRecoveryHref =
              deleteRecovery?.categoryId === category.id ? onViewProducts?.(category, "all") : null;

            return (
              <Fragment key={category.id}>
                <div
                  style={{ marginLeft: ((category.depth ?? 1) - 1) * 14 }}
                  className={`flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border ${!(category.effectiveActive ?? category.active) ? "border-slate-200 bg-slate-50/70 opacity-75" : "border-slate-200 bg-white"} transition-colors`}
                >
                  {categories.some((child) => child.parentId === category.id) && (
                    <IconButton
                      label={t("categoryExpand", { name: category.name })}
                      aria-expanded={expanded.has(category.id)}
                      icon={
                        <ChevronRight
                          size={16}
                          className={expanded.has(category.id) ? "rotate-90" : ""}
                        />
                      }
                      onClick={() =>
                        setExpanded((current) => {
                          const next = new Set(current);
                          if (next.has(category.id)) next.delete(category.id);
                          else next.add(category.id);
                          return next;
                        })
                      }
                    />
                  )}
                  {isEditing ? (
                    <form
                      className="flex-1 flex flex-wrap items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveRename(category);
                      }}
                    >
                      <input
                        type="text"
                        className="flex-1 h-11 rounded-xl border border-brand bg-white px-3 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-brand/20"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        maxLength={100}
                        autoFocus
                        disabled={isBusy}
                        aria-label={t("editCategory")}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") cancelEditing();
                        }}
                      />
                      <CategoryParentFields
                        categories={categories.filter(
                          (node) =>
                            node.id !== category.id &&
                            !(node.ancestorIds ?? []).includes(category.id),
                        )}
                        parentId={editingParentId}
                        onChange={setEditingParentId}
                        disabled={isBusy}
                        editing
                      />
                      {(["ta", "si"] as Language[]).map((locale) => (
                        <label key={locale} className="text-xs">
                          {t(locale === "ta" ? "tamil" : "sinhala")}
                          <input
                            className="w-full min-h-11 border rounded px-2"
                            value={editingLocalized[locale] ?? ""}
                            onChange={(event) =>
                              setEditingLocalized((current) => ({
                                ...current,
                                [locale]: event.target.value,
                              }))
                            }
                          />
                        </label>
                      ))}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="submit"
                          className="size-11 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 grid place-items-center cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                          disabled={isBusy || !editingName.trim()}
                          title={t("saveChanges")}
                          aria-label={t("saveChanges")}
                        >
                          {isBusy ? (
                            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          ) : (
                            <Check size={14} aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          className="size-11 rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200 grid place-items-center cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500"
                          disabled={isBusy}
                          onClick={cancelEditing}
                          title={t("cancel")}
                          aria-label={t("cancel")}
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </div>
                      {renameError && (
                        <small className="block text-xs text-red-600 font-semibold">
                          {renameError}
                        </small>
                      )}
                    </form>
                  ) : (
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        title={(category.path ?? [category.name]).join(" › ")}
                        className="flex items-center gap-2 truncate"
                      >
                        <strong className="text-xs font-bold text-ink truncate">
                          {localizeCategory(category.name, language, category.localized)}
                        </strong>
                        <small
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${(category.effectiveActive ?? category.active) ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-600 border-slate-200"}`}
                        >
                          {(category.effectiveActive ?? category.active)
                            ? t("active")
                            : t("disabled")}
                        </small>
                      </span>

                      <button
                        type="button"
                        className="size-11 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 grid place-items-center cursor-pointer transition-colors border border-transparent hover:border-slate-200 bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        onClick={() => startEditing(category)}
                        disabled={actionId !== null}
                        title={t("edit")}
                        aria-label={`${t("edit")} ${category.name}`}
                      >
                        <Pencil size={14} aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1 shrink-0">
                    {(category.depth ?? 1) < 3 && (category.effectiveActive ?? category.active) && (
                      <button
                        type="button"
                        disabled={saving || actionId !== null}
                        className="min-h-11 text-xs px-2 text-brand"
                        onClick={() => {
                          selectParent(category.id);
                          onNameChange("");
                        }}
                      >
                        {t("categoryAddChild")}
                      </button>
                    )}
                    <button
                      type="button"
                      className={`size-11 rounded-xl border grid place-items-center cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${category.active ? "bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200" : "bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100"}`}
                      disabled={actionId !== null || isEditing}
                      onClick={() => onToggle(category)}
                      title={
                        actionId === category.id
                          ? t("saving")
                          : category.active
                            ? t("disable")
                            : t("reactivate")
                      }
                      aria-label={
                        actionId === category.id
                          ? t("saving")
                          : category.active
                            ? t("disable")
                            : t("reactivate")
                      }
                    >
                      {actionId === category.id ? (
                        <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                      ) : category.active ? (
                        <LockOpen size={14} aria-hidden="true" />
                      ) : (
                        <Lock size={14} aria-hidden="true" />
                      )}
                      <span className="sr-only">
                        {actionId === category.id
                          ? t("saving")
                          : category.active
                            ? t("disable")
                            : t("reactivate")}
                      </span>
                    </button>
                    {onDelete &&
                      (category.depth ?? 1) > 1 &&
                      (deleteRequestId === category.id ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="basis-full text-[11px] text-slate-600">
                            {t("categoryDeleteWarning")}
                          </span>
                          <button
                            type="button"
                            className="min-h-11 rounded-xl px-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"
                            disabled={saving || actionId !== null || isEditing}
                            onClick={() => void confirmDelete(category)}
                          >
                            {t("confirmDeleteCategory")}
                          </button>
                          <button
                            type="button"
                            className="min-h-11 rounded-xl px-2 text-xs text-slate-600"
                            disabled={saving || actionId !== null}
                            onClick={() => setDeleteRequestId(null)}
                          >
                            {t("cancel")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="size-11 rounded-xl border border-red-100 text-red-700 hover:bg-red-50 grid place-items-center cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                          disabled={saving || actionId !== null || isEditing}
                          onClick={() => setDeleteRequestId(category.id)}
                          title={
                            categories.some((child) => child.parentId === category.id)
                              ? t("categoryHasChildren")
                              : t("deleteCategory")
                          }
                          aria-label={t("deleteSubcategory", { name: category.name })}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      ))}
                  </div>
                </div>
                {deleteRecovery?.categoryId === category.id && (
                  <RecoveryGuidance
                    titleKey="categoryDeleteRecoveryTitle"
                    descriptionKey="categoryDeleteRecoveryDescription"
                    severity="warning"
                    steps={[
                      { key: "categoryDeleteRecoveryStepAccess" },
                      { key: "categoryDeleteRecoveryStepReassign" },
                      { key: "categoryDeleteRecoveryStepRetry" },
                    ]}
                    requestId={deleteRecovery.requestId}
                    actions={
                      deleteRecoveryHref
                        ? [
                            {
                              type: "link",
                              id: "view-assigned-products",
                              labelKey: "categoryViewAssignedProducts",
                              href: deleteRecoveryHref,
                              target: "_blank",
                              primary: true,
                            },
                          ]
                        : []
                    }
                    defaultExpanded
                  />
                )}
              </Fragment>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}
