/** Formulas a teacher keeps at hand on this computer, the latest kept first. */
export const CHALKLEE_MATH_FAVORITES_KEY = "chalklee.math.favorites";
export const CHALKLEE_MATH_FAVORITES_LIMIT = 30;

type Reading = Pick<Storage, "getItem">;
type Writing = Pick<Storage, "setItem">;
const storage = () => typeof localStorage === "undefined" ? null : localStorage;

export function readMathFavorites(from: Reading | null = storage()): string[] {
  try {
    const value: unknown = JSON.parse(from?.getItem(CHALKLEE_MATH_FAVORITES_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).slice(0, CHALKLEE_MATH_FAVORITES_LIMIT) : [];
  } catch { return []; }
}

/** Keeps `latex` first, once; the oldest goes when there are too many. */
export function keepMathFavorite(list: readonly string[], latex: string): string[] {
  const value = latex.trim();
  if (!value) return [...list];
  return [value, ...list.filter(item => item !== value)].slice(0, CHALKLEE_MATH_FAVORITES_LIMIT);
}

export function writeMathFavorites(list: readonly string[], to: Writing | null = storage()) {
  try { to?.setItem(CHALKLEE_MATH_FAVORITES_KEY, JSON.stringify(list)); } catch { /* Kept for this session only. */ }
}
