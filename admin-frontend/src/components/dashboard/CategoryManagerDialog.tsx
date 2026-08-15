import { useState } from "react";
import { Dialog, useLanguage } from "@alphatrade/shared";
import type { ProductCategory } from "@/api/catalog";
import { Check, Loader2, Lock, LockOpen, Pencil, Plus, X } from "lucide-react";

type Props = {
  categories: ProductCategory[];
  loading: boolean;
  saving: boolean;
  actionId: number | null;
  newCategoryName: string;
  onNameChange: (value: string) => void;
  onCreate: (event: React.FormEvent) => void;
  onToggle: (category: ProductCategory) => void;
  onRename?: (category: ProductCategory, newName: string) => Promise<void> | void;
  onClose: () => void;
};

export default function CategoryManagerDialog({
  categories,
  loading,
  saving,
  actionId,
  newCategoryName,
  onNameChange,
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
        await onRename(category, trimmed);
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
      <div className="categoryManager">
        <form className="categoryCreateRow" onSubmit={onCreate} aria-busy={saving}>
          <label>
            <span>{t("newCategory")}</span>
            <input
              name="category-name"
              autoComplete="off"
              value={newCategoryName}
              onChange={(event) => onNameChange(event.target.value)}
              placeholder={t("categoryNamePlaceholder")}
              maxLength={100}
              required
            />
          </label>
          <button type="submit" disabled={!newCategoryName.trim() || saving}>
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

        {loading && (
          <div className="asyncRegion" role="status" aria-live="polite">
            {t("loadingPortal")}
          </div>
        )}

        <div className="categoryManageList">
          {categories.map((category) => {
            const isEditing = editingId === category.id;
            const isBusy = actionId === category.id || (isEditing && isRenaming);

            return (
              <div
                key={category.id}
                className={`categoryManageItem ${!category.active ? "isDisabled" : ""}`}
              >
                {isEditing ? (
                  <form
                    className="categoryInlineEditForm"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveRename(category);
                    }}
                  >
                    <input
                      type="text"
                      className="categoryInlineEditInput"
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
                    <div className="categoryInlineEditActions">
                      <button
                        type="submit"
                        className="categorySaveNameBtn"
                        disabled={isBusy || !editingName.trim()}
                        title={t("saveChanges")}
                        aria-label={t("saveChanges")}
                      >
                        {isBusy ? (
                          <Loader2 size={13} className="spinning" aria-hidden="true" />
                        ) : (
                          <Check size={13} aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        className="categoryCancelNameBtn"
                        disabled={isBusy}
                        onClick={cancelEditing}
                        title={t("cancel")}
                        aria-label={t("cancel")}
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    </div>
                    {renameError && <small className="fieldError">{renameError}</small>}
                  </form>
                ) : (
                  <div className="categoryItemDetails">
                    <span
                      className="categoryItemNameGroup"
                      onDoubleClick={() => !actionId && startEditing(category)}
                      title={t("edit")}
                      style={{ cursor: "pointer" }}
                    >
                      <strong className="categoryItemName">{category.name}</strong>
                      <small className={`categoryStatusBadge ${category.active ? "isActive" : "isDisabled"}`}>
                        {category.active ? t("active") : t("disabled")}
                      </small>
                    </span>

                    <button
                      type="button"
                      className="categoryRenameTriggerBtn"
                      onClick={() => startEditing(category)}
                      disabled={actionId !== null}
                      title={t("edit")}
                      aria-label={`${t("edit")} ${category.name}`}
                    >
                      <Pencil size={13} aria-hidden="true" />
                    </button>
                  </div>
                )}

                <div className="categoryItemActions">
                  <button
                    type="button"
                    className={`iosLockButton ${category.active ? "isUnlocked" : "isLocked"}`}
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
                      <Loader2 size={15} className="spinning" aria-hidden="true" />
                    ) : category.active ? (
                      <LockOpen size={15} className="iosLockIcon" aria-hidden="true" />
                    ) : (
                      <Lock size={15} className="iosLockIcon" aria-hidden="true" />
                    )}
                    <span className="srOnly">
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
