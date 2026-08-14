import { Dialog, useLanguage } from "@alphatrade/shared";
import type { ProductCategory } from "@/api/catalog";
import { CircleOff, Plus, RotateCcw } from "lucide-react";

type Props = { categories: ProductCategory[]; loading: boolean; saving: boolean; actionId: number | null; newCategoryName: string; onNameChange: (value: string) => void; onCreate: (event: React.FormEvent) => void; onToggle: (category: ProductCategory) => void; onClose: () => void };

export default function CategoryManagerDialog({ categories, loading, saving, actionId, newCategoryName, onNameChange, onCreate, onToggle, onClose }: Props) {
  const { t } = useLanguage();
  return <Dialog kicker={t("catalogManagement")} title={t("manageCategories")} closeLabel={t("close")} onClose={onClose}><div className="categoryManager"><form className="categoryCreateRow" onSubmit={onCreate} aria-busy={saving}><label><span>{t("newCategory")}</span><input name="category-name" autoComplete="off" value={newCategoryName} onChange={event => onNameChange(event.target.value)} placeholder={t("categoryNamePlaceholder")} maxLength={100} required /></label><button type="submit" disabled={!newCategoryName.trim() || saving}>{saving ? t("saving") : <><Plus size={14} aria-hidden="true" />{t("addCategory")}</>}</button></form>{loading && <div className="asyncRegion" role="status" aria-live="polite">{t("loadingPortal")}</div>}<div className="categoryManageList">{categories.map(category => <div key={category.id}><span><b>{category.name}</b><small>{category.active ? t("active") : t("disabled")}</small></span><button type="button" disabled={actionId !== null} onClick={() => onToggle(category)}>{actionId === category.id ? t("saving") : category.active ? <><CircleOff size={14} aria-hidden="true" />{t("disable")}</> : <><RotateCcw size={14} aria-hidden="true" />{t("reactivate")}</>}</button></div>)}</div></div></Dialog>;
}
