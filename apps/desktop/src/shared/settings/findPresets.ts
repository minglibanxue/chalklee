import { findPatternSource } from "../document/findPattern";

/** Search conditions the teacher keeps at hand in the find bar, shared by every document and both editors. */
export const MAX_FIND_PRESETS = 50;
export const MAX_FIND_PRESET_QUERY_LENGTH = 500;

export interface FindPreset {
  id: string;
  /** The words looked for: plain text or, with `regexp`, the teacher's regular expression. */
  query: string;
  regexp: boolean;
  /** ISO time the condition was last saved, the latest first in the list. */
  savedAt: string;
}

export interface FindPresetInput {
  query: string;
  regexp: boolean;
}

/** The problem with a condition asked to be saved, in words for the teacher; null when it can be. */
export function findPresetProblem(input: FindPresetInput): string | null {
  if (typeof input?.query !== "string" || !input.query.trim()) return "请先输入要查找的内容。";
  if (input.query.length > MAX_FIND_PRESET_QUERY_LENGTH) return `查找内容不超过 ${MAX_FIND_PRESET_QUERY_LENGTH} 个字。`;
  if (typeof input.regexp !== "boolean") return "请选择是否使用正则表达式。";
  if (input.regexp && findPatternSource(input.query) === null) return "正则表达式写法有误。";
  return null;
}
