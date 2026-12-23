import type { WordBorder, WordCell } from "../model";
import type { Binary } from "./binary";
import { StyleReader } from "./styleReader";
import { paperScale } from "./metrics";
import { inkOpacity, printColor } from "./styles";

interface Rule { type: number; width: number; ink: number }
interface CellStyle { fill?: number; rules: (Rule | undefined)[] }

/** CSS and SVG put the alpha byte last. Indexed ink has a different
 * alpha field from explicit ARGB, including partially transparent fills. */
export function tableColor(ink: number, colors: { palette: string[]; theme: string }) {
  const alpha = Math.round(inkOpacity(ink) * 255);
  return printColor(ink, colors) + (alpha === 255 ? "" : alpha.toString(16).padStart(2, "0"));
}

/** The dictionary immediately before the indent styles has sparse keys.
 * Its six pens are left, top, right, bottom and the two diagonals. A pen
 * can copy any earlier pen, including one with no visible stroke. */
export function readCellStyles(reader: StyleReader) {
  return reader.list((): CellStyle => {
    const mask = reader.word();
    if (mask & 0x8000) throw new RangeError();
    const fill = mask & 0x4000 ? reader.ink("rgb") >>> 0 : undefined;
    let flags = mask;
    const rules: CellStyle["rules"] = [];
    for (const bits of [1, 2, 2, 3, 3, 3]) {
      const field = flags & ((1 << bits) - 1);
      flags >>= bits;
      if (!field || field === 7) rules.push(undefined);
      else if (field === 1) rules.push({ type: reader.byte(), width: reader.byte(), ink: reader.ink("rgb") >>> 0 });
      else if (field - 2 < rules.length) rules.push(rules[field - 2]);
      else throw new RangeError();
    }
    return { fill, rules };
  });
}

export function cellStyles(data: Binary, end: number) {
  let budget = 16384;
  for (let start = end - 8; start >= Math.max(20, end - 65536) && budget > 0; start--) {
    const count = data.word(start), last = data.word(start + 2);
    if (!count || count > last + 1 || last > 4096 || start + 4 + count * 4 > end || data.word(start + 4)) continue;
    const reader = new StyleReader(data, start, end);
    try {
      const styles = readCellStyles(reader);
      if (reader.pos === end && styles.has(last)) return styles;
    } catch { /* Not a complete dictionary. */ }
    budget -= Math.max(1, (reader.pos - start) / 4);
  }
  return new Map<number, CellStyle>();
}

export function cellAppearance(style: CellStyle | undefined, colors: { palette: string[]; theme: string }):
    Pick<WordCell, "borders" | "background" | "diagonalDown" | "diagonalUp"> {
  if (!style) return {};
  const [left, top, right, bottom, down, up] = style.rules.map((rule): WordBorder =>
    !rule?.type || !rule.ink ? { style: "none", width: 0, color: "transparent", space: 0 } : {
      style: rule.type === 1 ? "solid" : rule.type <= 3 ? "dotted" : "dashed",
      width: Math.max(1, rule.width) * 40 * paperScale, color: tableColor(rule.ink, colors), space: 0
    });
  return {
    borders: { left, top, right, bottom },
    ...(down.width ? { diagonalDown: down } : {}),
    ...(up.width ? { diagonalUp: up } : {}),
    ...(style.fill ? { background: tableColor(style.fill, colors) } : {})
  };
}
