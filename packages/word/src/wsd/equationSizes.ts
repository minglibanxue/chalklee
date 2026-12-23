import type { WordPrintTypography } from "../model";

/** Only a trailing decimal number has an alignment point. The line
 * is represented by its top-level symbols, with null for subexpressions. */
export function alignmentMark(symbols: (string | null)[], decimal: boolean): number {
  if (!decimal) return symbols.findIndex(symbol => !!symbol && /^[<=≤≥≈]$/.test(symbol));
  for (let i = symbols.length - 1; i >= 0; i--) {
    const symbol = symbols[i];
    if (symbol === ".") return i;
    if (!symbol || !/^\d+$/.test(symbol)) break;
  }
  return -1;
}

/** The small style on an operator is relative to its enclosing box. */
export function limitScale(typography: WordPrintTypography | undefined, style: string | undefined, nested: boolean) {
  const script = nested ? typography?.nestedScript : typography?.script;
  const side = nested ? typography?.nestedSideLimit : typography?.sideLimit;
  return (style === "4" ? side ?? script : script) ?? .6;
}

export function fenceGroup(sign: string | null) {
  return sign === "{" || sign === "}" ? 3 : /[⟨⟩]/.test(sign ?? "") ? 2 :
    sign === "(" || sign === ")" ? 1 : 0;
}

/** Extents in em, measured above and below the mathematical axis. */
export function fenceSize(top: number, bottom: number, group: number, typography?: WordPrintTypography) {
  if (group < 0) return { top, bottom };
  const mode = ((typography?.fenceModes ?? 0x65) >> (2 * group)) & 3;
  if (!mode || Math.abs(top - bottom) < (typography?.fenceTolerance ?? .2)) {
    top = bottom = Math.max(top, bottom);
  } else if (mode === 3) {
    top = bottom = (top + bottom) / 2;
  } else if (top > bottom) bottom += .2;
  else top += .2;
  return { top, bottom };
}
