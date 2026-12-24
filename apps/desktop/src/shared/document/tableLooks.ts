import type { ChalkLeeTableStyle } from "@chalklee/format";
import { chalkLeeTint } from "./colorTint";

export type ChalkLeeTableLook = NonNullable<ChalkLeeTableStyle["look"]>;
export type ChalkLeeTableHeader = NonNullable<ChalkLeeTableStyle["header"]>;

/** The ways a paper draws its tables, the standard thin grid first. */
export const CHALKLEE_TABLE_LOOKS: ReadonlyArray<{ id: ChalkLeeTableLook; name: string }> = [
  { id: "grid", name: "网格" }, { id: "threeLine", name: "三线" }, { id: "header", name: "表头" }, { id: "stripes", name: "斑马" }, { id: "frame", name: "外框" }
];

/** The looks to choose from: each way of drawing, and the ones with a header in white on its colour or lines between the rows. */
export const CHALKLEE_TABLE_STYLES: ReadonlyArray<{ id: string; name: string; style: Pick<ChalkLeeTableStyle, "filled" | "ruled"> & { look: ChalkLeeTableLook } }> = [
  { id: "grid", name: "网格", style: { look: "grid" } },
  { id: "frame", name: "外框", style: { look: "frame" } },
  { id: "threeLine", name: "三线", style: { look: "threeLine" } },
  { id: "ruled", name: "横线", style: { look: "threeLine", ruled: true } },
  { id: "header", name: "表头", style: { look: "header" } },
  { id: "filled", name: "色块表头", style: { look: "header", filled: true } },
  { id: "stripes", name: "斑马", style: { look: "stripes" } },
  { id: "filledStripes", name: "色块斑马", style: { look: "stripes", filled: true } }
];

/** A style drawn as one of the looks above, its colour and where its header is kept. */
export function chalkLeeTableStyleWith(style: ChalkLeeTableStyle, choice: (typeof CHALKLEE_TABLE_STYLES)[number]): ChalkLeeTableStyle {
  const { look: _look, filled: _filled, ruled: _ruled, ...rest } = style;
  return { ...rest, ...choice.style };
}

/** The look above a style is drawn in. */
export function chalkLeeTableStyleChoice(style: ChalkLeeTableStyle | null | undefined) {
  const settled = chalkLeeTableStyleSettled(style);
  return CHALKLEE_TABLE_STYLES.find(item => item.style.look === (settled?.look ?? "grid") && Boolean(item.style.filled) === Boolean(settled?.filled) && Boolean(item.style.ruled) === Boolean(settled?.ruled))!;
}

/** A style as the paper and a table drawn its own way carry it, for tables.css. */
export function chalkLeeTableStyleAttributes(style: ChalkLeeTableStyle | null | undefined) {
  const settled = chalkLeeTableStyleSettled(style);
  return { "data-table-look": settled?.look ?? "grid", "data-table-header": settled?.header ?? "row", "data-table-extra": settled?.filled ? "filled" : settled?.ruled ? "ruled" : undefined };
}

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
  const filled = style?.filled === true && (look === "header" || look === "stripes"), ruled = style?.ruled === true && look === "threeLine";
  return look || color || header ? { ...look ? { look } : {}, ...color ? { color } : {}, ...header ? { header } : {}, ...filled ? { filled } : {}, ...ruled ? { ruled } : {} } : undefined;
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
    line: look === "header" ? chalkLeeTint(accent, .4) : look === "stripes" ? chalkLeeTint(accent, .35) : accent,
    /** The lines inside a heavy frame, paler than it. */
    innerLine: look === "frame" ? chalkLeeTint(accent, .45) : null,
    /** White words on the colour itself. */
    filled: tinted && style?.filled === true,
    /** The fine lines between a three-line table's rows. */
    rowLine: look === "threeLine" && style?.ruled === true ? chalkLeeTint(accent, .35) : null,
    headerFill: tinted && style?.filled === true ? accent : look === "header" ? chalkLeeTint(accent, .14) : look === "stripes" ? chalkLeeTint(accent, .18) : null,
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
  return { look: settled?.look ?? "grid", ...settled?.color ? { color: settled.color } : {}, header: settled?.header ?? "row", ...settled?.filled ? { filled: true } : {}, ...settled?.ruled ? { ruled: true } : {} };
}
