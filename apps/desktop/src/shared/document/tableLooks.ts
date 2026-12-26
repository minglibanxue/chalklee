import { chalkLeeCssFamilies, type ChalkLeeTableHeaderWords, type ChalkLeeTableStyle } from "@chalklee/format";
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
  return { "data-table-look": settled?.look ?? "grid", "data-table-header": settled?.header ?? "row", "data-table-extra": settled?.filled ? "filled" : settled?.ruled ? "ruled" : undefined,
    "data-table-outline": settled?.outline === false ? "none" : undefined,
    "data-table-fill": settled?.headerFill ? isDark(settled.headerFill) ? "dark" : "light" : undefined,
    "data-table-words": wordsSet(settled?.headerWords), "data-table-align": settled?.cellAlign };
}

/** Which cells head a table. */
export const CHALKLEE_TABLE_HEADERS: ReadonlyArray<{ id: ChalkLeeTableHeader; name: string }> = [
  { id: "row", name: "首行" }, { id: "column", name: "首列" }, { id: "both", name: "首行和首列" }, { id: "none", name: "无" }
];

/** The near-black of a table's lines where it has no colour of its own, as tables have always printed. */
export const CHALKLEE_TABLE_INK = "#2f3237";

/** The width of an ordinary line where a style gives none: what 网格 is drawn in. */
export const CHALKLEE_TABLE_LINE_PT = .75;

/** The room above and below a cell's words where a style gives none, and how much more there is at their sides. */
export const CHALKLEE_TABLE_ROOM_PT = 3.75;
export const CHALKLEE_TABLE_SIDE_ROOM_PT = 1.5;

/** Whether a look draws lines round the table that may be left out: three-line and stripes have none at the sides, and a frame is one. */
export const chalkLeeTableOutlineOptional = (style: ChalkLeeTableStyle | null | undefined) => (style?.look ?? "grid") === "grid" || style?.look === "header";

/** Whether words on the colour are white: it is dark enough that black ones would be hard to read. */
const isDark = (color: string) => {
  const [red, green, blue] = [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16));
  return red * .299 + green * .587 + blue * .114 < 160;
};

/** What the header's words are written in of their own, for tables.css. */
const wordsSet = (words: ChalkLeeTableHeaderWords | undefined) =>
  [words?.fontFamilies && "face", words?.fontSizePt && "size", words?.fontWeight && "weight", words?.color && "color"].filter(Boolean).join(" ") || undefined;

/** The header's words kept to what is set. */
function headerWordsSettled(words: { [K in keyof ChalkLeeTableHeaderWords]?: ChalkLeeTableHeaderWords[K] | null } | null | undefined): ChalkLeeTableHeaderWords | undefined {
  const { fontFamilies, fontSizePt, fontWeight, color } = words ?? {};
  const settled: ChalkLeeTableHeaderWords = {
    ...fontFamilies?.length ? { fontFamilies } : {}, ...typeof fontSizePt === "number" && fontSizePt >= 5 && fontSizePt <= 72 ? { fontSizePt } : {},
    ...fontWeight === "normal" || fontWeight === "bold" ? { fontWeight } : {}, ...color && /^#[0-9a-f]{6}$/i.test(color) ? { color: color.toLowerCase() } : {}
  };
  return Object.keys(settled).length ? settled : undefined;
}

/** A change to a table's style as asked for part by part: a header's words not mentioned stay as they are. */
export function chalkLeeTableStylePatched(style: ChalkLeeTableStyle | null | undefined, patch: { [K in keyof ChalkLeeTableStyle]?: ChalkLeeTableStyle[K] | null }): ChalkLeeTableStyle {
  const headerWords = patch.headerWords ? { ...style?.headerWords, ...patch.headerWords } : patch.headerWords;
  return { ...style, ...patch, ...headerWords !== undefined ? { headerWords } : {} } as ChalkLeeTableStyle;
}

/** What a style is drawn with beside its attributes, for tables.css; `whole`, every one of them, so none shows through from the paper. */
export function chalkLeeTableStyleVariables(style: ChalkLeeTableStyle | null | undefined, whole = false): Record<string, string> {
  const settled = chalkLeeTableStyleSettled(style);
  const values: Record<string, string | undefined> = {
    "--chalklee-table-color": settled?.color, "--chalklee-table-fill": settled?.headerFill,
    "--chalklee-table-room": settled?.cellPaddingPt !== undefined ? `${settled.cellPaddingPt}pt` : undefined,
    "--chalklee-table-side-room": settled?.cellPaddingPt !== undefined ? `${settled.cellPaddingPt + CHALKLEE_TABLE_SIDE_ROOM_PT}pt` : undefined,
    "--chalklee-table-head-face": settled?.headerWords?.fontFamilies ? chalkLeeCssFamilies(settled.headerWords.fontFamilies) : undefined,
    "--chalklee-table-head-size": settled?.headerWords?.fontSizePt ? `${settled.headerWords.fontSizePt}pt` : undefined,
    "--chalklee-table-head-weight": settled?.headerWords?.fontWeight ? settled.headerWords.fontWeight === "bold" ? "700" : "400" : undefined,
    "--chalklee-table-head-color": settled?.headerWords?.color,
    "--chalklee-table-weight": settled?.lineWidthPt ? String(Math.round(settled.lineWidthPt / CHALKLEE_TABLE_LINE_PT * 100) / 100) : undefined
  };
  return Object.fromEntries(Object.entries(values).flatMap(([name, value]) => value ? [[name, value]] : whole ? [[name, "initial"]] : []));
}

/** A table style kept to what can be drawn; nothing for the standard grid headed by its first row. */
export function chalkLeeTableStyleSettled(style: ChalkLeeTableStyle | null | undefined): ChalkLeeTableStyle | undefined {
  const look = CHALKLEE_TABLE_LOOKS.some(item => item.id === style?.look) && style?.look !== "grid" ? style!.look : undefined;
  const color = style?.color && /^#[0-9a-f]{6}$/i.test(style.color) ? style.color.toLowerCase() : undefined;
  const header = CHALKLEE_TABLE_HEADERS.some(item => item.id === style?.header) && style?.header !== "row" ? style!.header : undefined;
  const filled = style?.filled === true && (look === "header" || look === "stripes"), ruled = style?.ruled === true && look === "threeLine";
  const headerFill = header !== "none" && style?.headerFill && /^#[0-9a-f]{6}$/i.test(style.headerFill) ? style.headerFill.toLowerCase() : undefined;
  const lineWidthPt = typeof style?.lineWidthPt === "number" && style.lineWidthPt >= .25 && style.lineWidthPt <= 6 && style.lineWidthPt !== CHALKLEE_TABLE_LINE_PT ? style.lineWidthPt : undefined;
  const cellPaddingPt = typeof style?.cellPaddingPt === "number" && style.cellPaddingPt >= 0 && style.cellPaddingPt <= 24 && style.cellPaddingPt !== CHALKLEE_TABLE_ROOM_PT ? style.cellPaddingPt : undefined;
  const open = style?.outline === false && chalkLeeTableOutlineOptional({ look });
  const headerWords = header !== "none" ? headerWordsSettled(style?.headerWords) : undefined;
  const cellAlign = style?.cellAlign === "all" || style?.cellAlign === "header" && header !== "none" ? style.cellAlign : undefined;
  return look || color || header || headerFill || lineWidthPt || cellPaddingPt !== undefined || open || headerWords || cellAlign ? {
    ...look ? { look } : {}, ...color ? { color } : {}, ...header ? { header } : {}, ...filled ? { filled } : {}, ...ruled ? { ruled } : {}, ...headerFill ? { headerFill } : {}, ...lineWidthPt ? { lineWidthPt } : {},
    ...cellPaddingPt !== undefined ? { cellPaddingPt } : {}, ...open ? { outline: false } : {}, ...headerWords ? { headerWords } : {}, ...cellAlign ? { cellAlign } : {}
  } : undefined;
}

/**
 * What a table in this style is drawn with, as the paper draws it (tables.css), for Word and the thumbnails: its
 * colour, the lines in it or a pale shade of it, the header and every other row on paler shades, and whether the
 * header is bold. `main` is the template's main colour, which a header or stripes take where the style has none.
 */
export function chalkLeeTableLook(style: ChalkLeeTableStyle | null | undefined, main = "#113264") {
  const look = style?.look ?? "grid", header = style?.header ?? "row";
  const tinted = look === "header" || look === "stripes";
  const accent = style?.color ?? (tinted ? main : CHALKLEE_TABLE_INK), fill = style?.headerFill ?? null;
  return {
    look, header, accent,
    headerRow: header === "row" || header === "both",
    headerColumn: header === "column" || header === "both",
    line: look === "header" ? chalkLeeTint(accent, .4) : look === "stripes" ? chalkLeeTint(accent, .35) : accent,
    /** The lines inside a heavy frame, paler than it. */
    innerLine: look === "frame" ? chalkLeeTint(accent, .45) : null,
    /** White words on the colour itself. */
    filled: fill ? isDark(fill) : tinted && style?.filled === true,
    /** The fine lines between a three-line table's rows. */
    rowLine: look === "threeLine" && style?.ruled === true ? chalkLeeTint(accent, .35) : null,
    /** Drawn with no line round it. */
    open: style?.outline === false && chalkLeeTableOutlineOptional(style),
    /** The room round a cell's words, above and below and at the sides, where the style gives any. */
    room: style?.cellPaddingPt !== undefined ? [style.cellPaddingPt, style.cellPaddingPt + CHALKLEE_TABLE_SIDE_ROOM_PT] as const : null,
    /** How many times as wide as usual its lines are. */
    weight: (style?.lineWidthPt ?? CHALKLEE_TABLE_LINE_PT) / CHALKLEE_TABLE_LINE_PT,
    headerFill: fill ? fill : tinted && style?.filled === true ? accent : look === "header" ? chalkLeeTint(accent, .14) : look === "stripes" ? chalkLeeTint(accent, .18) : null,
    stripeFill: look === "stripes" ? chalkLeeTint(accent, .07) : null,
    bold: tinted,
    headerWords: header === "none" ? null : headerWordsSettled(style?.headerWords) ?? null,
    /** Whose words are centred. */
    centred: style?.cellAlign ?? null
  };
}

/** How a table is drawn: its own style where it has one, otherwise the document's. */
export function chalkLeeTableStyleShown(own: ChalkLeeTableStyle | null | undefined, documentStyle: ChalkLeeTableStyle | null | undefined): ChalkLeeTableStyle {
  return chalkLeeTableStyleSettled(own ?? documentStyle) ?? {};
}

/**
 * The style a table keeps of its own when drawn `style`: none where that is how the document draws its tables, so it
 * goes on following them; otherwise every part of it written out, so none of the document's shows through. A document
 * whose own CSS draws its tables (`designed`) draws them in none of these styles, so any of them is the table's own.
 */
export function chalkLeeTableOwnStyle(style: ChalkLeeTableStyle | null | undefined, documentStyle: ChalkLeeTableStyle | null | undefined, designed = false): ChalkLeeTableStyle | undefined {
  const settled = chalkLeeTableStyleSettled(style);
  if (designed ? !style : JSON.stringify(settled ?? {}) === JSON.stringify(chalkLeeTableStyleSettled(documentStyle) ?? {})) return undefined;
  return { look: settled?.look ?? "grid", ...settled?.color ? { color: settled.color } : {}, header: settled?.header ?? "row", ...settled?.filled ? { filled: true } : {}, ...settled?.ruled ? { ruled: true } : {},
    ...settled?.headerFill ? { headerFill: settled.headerFill } : {}, ...settled?.lineWidthPt ? { lineWidthPt: settled.lineWidthPt } : {},
    ...settled?.cellPaddingPt !== undefined ? { cellPaddingPt: settled.cellPaddingPt } : {}, ...settled?.outline === false ? { outline: false } : {},
    ...settled?.headerWords ? { headerWords: settled.headerWords } : {}, ...settled?.cellAlign ? { cellAlign: settled.cellAlign } : {} };
}
