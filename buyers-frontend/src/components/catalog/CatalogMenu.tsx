import { useEffect, useId, useRef, useState } from "react";
import { CategoryIcon } from "./CategoryIcon";
import { ChevronDown, LayoutGrid } from "lucide-react";
import { localizeCategory, useLanguage, type CategoryHierarchyNode } from "@alphatrade/shared";
import { sortCategoriesByProductCount } from "./categoryOrdering";

type Props = {
  categories: string[];
  hierarchy?: CategoryHierarchyNode[];
  counts: Record<string, number>;
  onSelect: (value: string) => void;
};

export function CatalogMenu({ categories, hierarchy, counts, onSelect }: Props) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  const nodes = new Map(hierarchy?.map((node) => [node.name, node]));
  const ids = new Set(hierarchy?.map((node) => node.id));
  const children = new Map<number, string[]>();
  const label = (name: string) => localizeCategory(name, language, nodes.get(name)?.localized);
  const sort = (names: string[]) =>
    sortCategoriesByProductCount(names, (name) => name, counts, label, language);
  const roots: string[] = [];
  for (const name of nodes.size ? nodes.keys() : categories) {
    if (name === "All products" || name === "Favourites") continue;
    const parent = nodes.get(name)?.parentId;
    if (parent == null || !ids.has(parent)) roots.push(name);
    else {
      const siblings = children.get(parent) ?? [];
      siblings.push(name);
      children.set(parent, siblings);
    }
  }
  if (!roots.length) return null;
  const ordered = sort(roots);
  function category(name: string, depth: number) {
    const node = nodes.get(name);
    const nested = node && depth < 3 ? children.get(node.id) : undefined;
    return (
      <li
        key={name}
        className={depth === 1 ? "break-inside-avoid border-b border-border-subtle py-1" : ""}
      >
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            onSelect(name);
          }}
          className={`min-h-11 w-full rounded px-2 text-left text-sm hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand [overflow-wrap:anywhere] ${depth === 1 ? "flex items-center gap-2 font-bold text-brand-dark" : depth === 2 ? "font-semibold" : "text-slate-600"}`}
        >
          {depth === 1 && <CategoryIcon name={name} className="size-6 shrink-0" />}
          {label(name)}
        </button>
        {nested && (
          <ul className="ml-3 border-l border-border pl-1">
            {sort(nested).map((child) => category(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  }

  return (
    <div
      ref={wrapper}
      className="relative z-20 hidden min-w-0 items-center gap-3 md:flex"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 shrink-0 items-center gap-2 text-sm font-bold text-brand-dark focus-visible:outline-2"
      >
        <LayoutGrid size={17} aria-hidden="true" />
        {t("storeBrowseCategories")} <ChevronDown size={15} aria-hidden="true" />
      </button>
      <div
        id={id}
        hidden={!open}
        className="absolute inset-x-0 top-full max-h-[60dvh] overflow-y-auto rounded-b-xl border border-border bg-white px-4 py-2 shadow-xl"
      >
        {open && (
          <ul className="columns-3 gap-4 lg:columns-4">
            {ordered.map((name) => category(name, 1))}
          </ul>
        )}
      </div>
      <div className="flex min-w-0 gap-4 overflow-x-auto">
        {ordered.slice(0, 8).map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => {
              setOpen(false);
              onSelect(name);
            }}
            className="min-h-11 max-w-48 shrink-0 truncate text-xs font-semibold text-slate-600 hover:text-brand-dark focus-visible:outline-2 focus-visible:-outline-offset-2"
          >
            {label(name)}
          </button>
        ))}
      </div>
    </div>
  );
}
