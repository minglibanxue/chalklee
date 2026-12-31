const grade = { key: "grade", label: "年级" } as const;
export const LIBRARY_FILTER_ROWS = [
  grade, { key: "year", label: "年份" }, { key: "region", label: "地区" }, { key: "type", label: "题型" },
  { key: "difficulty", label: "难度" }, { key: "solution", label: "答案解析" }, { key: "archive", label: "归档" }
] as const;
export const KNOWLEDGE_FILTER_ROWS = [{ key: "kind", label: "种类" }, grade] as const;
export type QuestionLibraryFilterKey = (typeof LIBRARY_FILTER_ROWS | typeof KNOWLEDGE_FILTER_ROWS)[number]["key"];

export const FILTER_ROWS_KEY = "chalklee.question-library.filters-open";
export const DEFAULT_FILTER_ROWS: readonly QuestionLibraryFilterKey[] = ["grade", "type", "difficulty", "kind"];
const rowKeys = new Set([...LIBRARY_FILTER_ROWS, ...KNOWLEDGE_FILTER_ROWS].map(row => row.key));

/** Older preferences and backups store just the expanded state of the whole panel. */
export function parseFilterRows(text: string): readonly QuestionLibraryFilterKey[] {
  const value: unknown = JSON.parse(text);
  if (typeof value === "boolean") return value ? DEFAULT_FILTER_ROWS : [];
  if (!Array.isArray(value) || value.length > rowKeys.size || !value.every(key => rowKeys.has(key)) || new Set(value).size !== value.length) {
    throw new Error("搜题属性设置无效。");
  }
  return value;
}
