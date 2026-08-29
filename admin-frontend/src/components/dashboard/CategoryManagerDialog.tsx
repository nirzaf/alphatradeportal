import { useState } from "react";
import { Dialog, useLanguage } from "@alphatrade/shared";
import type { Language, LocalizedCategoryValues } from "@alphatrade/shared";
import type { ProductCategory } from "@/api/catalog";
import { Check, Loader2, Lock, LockOpen, Pencil, Plus, X } from "lucide-react";

type Props = {
  categories: ProductCategory[];
  loading: boolean;
  saving: boolean;
  actionId: number | null;
  newCategoryName: string;
  onNameChange: (value: string) => void;
  localized?: LocalizedCategoryValues;
  onLocalizedChange?: (language: Language, value: string) => void;
  onCreate: (event: React.SubmitEvent<HTMLFormElement>) => void;
  onToggle: (category: ProductCategory) => void;
  onRename?: (
    category: ProductCategory,
    newName: string,
    localized: LocalizedCategoryValues,
  ) => Promise<void> | void;
  onClose: () => void;
};

export default function CategoryManagerDialog({
  categories,
  loading,
  saving,
  actionId,
  newCategoryName,
  onNameChange,
  localized,
  onLocalizedChange,
  onCreate,
  onToggle,
  onRename,
  onClose,
}: Props) {
  const { t } = useLanguage();
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState("");
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [editorLanguage, setEditorLanguage] = useState<Language>("en");
  const categoryLocalized = localized ?? {};

  function startEditing(category: ProductCategory) {
    setEditingId(category.id);
    setEditingName(category.name);
    setRenameError(null);
  }

  function cancelEditing() {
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
    if (trimmed === category.name) {
      cancelEditing();
      return;
    }
    setIsRenaming(true);
    setRenameError(null);
    try {
      if (onRename) {
        await onRename(category, trimmed, category.localized ?? {});
      }
      setEditingId(null);
      setEditingName("");
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : t("unableSaveCategory"));
    } finally {
      setIsRenaming(false);
    }
  }

  return (
    <Dialog
      kicker={t("catalogManagement")}
      title={t("manageCategories")}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <div className="space-y-4">
        <form className="flex gap-2.5 items-end" onSubmit={onCreate} aria-busy={saving}>
          <label className="flex-1 space-y-1">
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
          {categories.map((category) => {
            const isEditing = editingId === category.id;
            const isBusy = actionId === category.id || (isEditing && isRenaming);

            return (
              <div
                key={category.id}
                className={`flex items-center justify-between gap-3 p-3 rounded-xl border ${!category.active ? "border-slate-200 bg-slate-50/70 opacity-75" : "border-slate-200 bg-white"} transition-colors`}
              >
                {isEditing ? (
                  <form
                    className="flex-1 flex items-center gap-2"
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
                    <span className="flex items-center gap-2 truncate">
                      <strong className="text-xs font-bold text-ink truncate">
                        {category.name}
                      </strong>
                      <small
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${category.active ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-600 border-slate-200"}`}
                      >
                        {category.active ? t("active") : t("disabled")}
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

                <div className="flex items-center shrink-0">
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
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}
