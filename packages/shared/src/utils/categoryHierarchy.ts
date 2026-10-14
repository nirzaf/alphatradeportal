import type { Language } from "../i18n";
import { localizeCategory } from "../i18n";
import type { CategoryHierarchyNode, LocalizedCategoryValues } from "../types";

export function categoryPathLabel(
  name: string,
  language: Language,
  hierarchy: readonly CategoryHierarchyNode[] = [],
  localized?: LocalizedCategoryValues | null,
): string {
  const node = hierarchy.find((category) => category.name === name);
  return (node?.path?.length ? node.path : [name])
    .map((part) =>
      localizeCategory(
        part,
        language,
        hierarchy.find((category) => category.name === part)?.localized ??
          (part === name ? localized : undefined),
      ),
    )
    .join(" › ");
}
