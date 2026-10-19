export function sortCategoriesByProductCount<T>(
  categories: readonly T[],
  getName: (category: T) => string,
  counts: Readonly<Record<string, number>>,
  getLabel: (name: string) => string,
  locale: string,
): T[] {
  return [...categories].sort((left, right) => {
    const leftName = getName(left);
    const rightName = getName(right);
    const countDifference = (counts[rightName] ?? 0) - (counts[leftName] ?? 0);
    if (countDifference !== 0) return countDifference;

    const labelDifference = getLabel(leftName).localeCompare(getLabel(rightName), locale, {
      numeric: true,
      sensitivity: "base",
    });
    return labelDifference || leftName.localeCompare(rightName);
  });
}
