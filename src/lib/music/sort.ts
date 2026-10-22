const titleCollator = new Intl.Collator("zh-CN-u-co-pinyin", { numeric: true, sensitivity: "base" });
export function sortByTitle<T>(items: readonly T[], title: (item: T) => string, descending = false): T[] {
  return [...items].sort((a, b) => titleCollator.compare(title(a).trim(), title(b).trim()) * (descending ? -1 : 1));
}
