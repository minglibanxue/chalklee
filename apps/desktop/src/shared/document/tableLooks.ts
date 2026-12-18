import type { ChalkLeeTableStyle } from "@chalklee/format";
import { chalkLeeTint } from "./colorTint";

export type ChalkLeeTableLook = NonNullable<ChalkLeeTableStyle["look"]>;
export type ChalkLeeTableHeader = NonNullable<ChalkLeeTableStyle["header"]>;

/** The ways a paper draws its tables, the standard thin grid first. */
export const CHALKLEE_TABLE_LOOKS: ReadonlyArray<{ id: ChalkLeeTableLook; name: string }> = [
  { id: "grid", name: "网格" }, { id: "threeLine", name: "三线" }, { id: "header", name: "表头" }, { id: "stripes", name: "斑马" }, { id: "frame", name: "外框" }
];

/** Which cells head a table. */
export const CHALKLEE_TABLE_HEADERS: ReadonlyArray<{ id: ChalkLeeTableHeader; name: string }> = [
  { id: "row", name: "首行" }, { id: "column", name: "首列" }, { id: "both", name: "首行和首列" }, { id: "none", name: "无" }
];

/** The near-black of a table's lines where it has no colour of its own, as tables have always printed. */
export const CHALKLEE_TABLE_INK = "#2f3237";

/** A table style kept to what can be drawn; nothing for the standard grid headed by its first row. */
export function chalkLeeTableStyleSettled(style: ChalkLeeTableStyle | null | undefined): ChalkLeeTableStyle | undefined {
  const look = CHALKLEE_TABLE_LOOKS.some(item => item.id === style?.look) && style?.look !== "grid" ? style!.look : undefined;
  const color = style?.color && /^#[0-9a-f]{6}$/i.test(style.color) ? style.color.toLowerCase() : undefined;
  const header = CHALKLEE_TABLE_HEADERS.some(item => item.id === style?.header) && style?.header !== "row" ? style!.header : undefined;
  return look || color || header ? { ...look ? { look } : {}, ...color ? { color } : {}, ...header ? { header } : {} } : undefined;
}

/**
 * What a table in this style is drawn with, as the paper draws it (tables.css), for Word and the thumbnails: its
 * colour, the lines in it or a pale shade of it, the header and every other row on paler shades, and whether the
 * header is bold. `main` is the template's main colour, which a header or stripes take where the style has none.
 */
export function chalkLeeTableLook(style: ChalkLeeTableStyle | null | undefined, main = "#113264") {
  const look = style?.look ?? "grid", header = style?.header ?? "row";
  const tinted = look === "header" || look === "stripes";
  const accent = style?.color ?? (tinted ? main : CHALKLEE_TABLE_INK);
  return {
    look, header, accent,
    headerRow: header === "row" || header === "both",
    headerColumn: header === "column" || header === "both",
    line: look === "header" ? chalkLeeTint(accent, .55) : look === "stripes" ? chalkLeeTint(accent, .35) : accent,
    headerFill: look === "header" ? chalkLeeTint(accent, .14) : look === "stripes" ? chalkLeeTint(accent, .18) : null,
    stripeFill: look === "stripes" ? chalkLeeTint(accent, .07) : null,
    bold: tinted
  };
}

/** How a table is drawn: its own style where it has one, otherwise the document's. */
export function chalkLeeTableStyleShown(own: ChalkLeeTableStyle | null | undefined, documentStyle: ChalkLeeTableStyle | null | undefined): ChalkLeeTableStyle {
  return chalkLeeTableStyleSettled(own ?? documentStyle) ?? {};
}

/**
 * The style a table keeps of its own when drawn `style`: none where that is how the document draws its tables, so it
 * goes on following them; otherwise every part of it written out, so none of the document's shows through.
 */
export function chalkLeeTableOwnStyle(style: ChalkLeeTableStyle | null | undefined, documentStyle: ChalkLeeTableStyle | null | undefined): ChalkLeeTableStyle | undefined {
  const settled = chalkLeeTableStyleSettled(style);
  if (JSON.stringify(settled ?? {}) === JSON.stringify(chalkLeeTableStyleSettled(documentStyle) ?? {})) return undefined;
  return { look: settled?.look ?? "grid", ...settled?.color ? { color: settled.color } : {}, header: settled?.header ?? "row" };
}
