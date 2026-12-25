import { chalkLeeSheetPicture } from "./cover";
import { chalkLeePageSize } from "./decorations";
import { chalkLeeSvgIssues } from "./graphic";
import type { ChalkLeeAppearance, ChalkLeeDocument, ChalkLeeHeadingNode, ChalkLeeHeadingNumbering, ChalkLeePageAppearance, ChalkLeeSpacing, ChalkLeeTableOfContents, ChalkLeeTableOfContentsStyle } from "./types";

export const CHALKLEE_TOC_TITLE = "目录";
export const CHALKLEE_TOC_TITLE_MAX_LENGTH = 20;
/** An entry of one line takes this height; one whose words run on is taller. */
export const CHALKLEE_TOC_ROW_PT = 24;
/** The title and the space under it, on the first contents page. */
export const CHALKLEE_TOC_TITLE_BLOCK_PT = 56;
/** The same for a title drawn large, in two squares over each other. */
export const CHALKLEE_TOC_STACK_TITLE_PT = 110;
/** Entries' sizes by their depth, where the look sets none. */
const TOC_SIZES_PT = [12, 11, 10.5] as const;
/** Rows lower than this stand close, their leaders running up to the words and the number. */
const TOC_DENSE_ROW_PT = 20;

/** What a heading's words are made of: text, raised or lowered as in H₂O, and formulas. */
export type ChalkLeeTocPart = { text: string; script?: "super" | "sub" } | { latex: string };
/** A top-level heading of the body: `text` is its words alone, `parts` its formulas too. */
export type ChalkLeeTocHeading = { id: string; level: number; text: string; parts: ChalkLeeTocPart[]; omitted?: boolean };
/** A heading as listed: `depth` 0 is the highest level listed. */
export type ChalkLeeTocEntry = Omit<ChalkLeeTocHeading, "omitted"> & { depth: number; number?: string };

/**
 * A contents list's look with every choice made. A title on blocks or framed or ruled entries are drawn in the
 * template's main colour, `primary`, unless the look names one of its own.
 */
export function chalkLeeTocLook(style: ChalkLeeTableOfContentsStyle | undefined, primary?: string) {
  const color = style?.color ?? "#1c2024";
  const drawn = (style?.titleLook ?? "plain") !== "plain" || (style?.firstLevelLook ?? "plain") !== "plain";
  const accentColor = style?.accentColor ?? (drawn && primary ? primary : color);
  const rowHeightPt = style?.rowHeightPt ?? CHALKLEE_TOC_ROW_PT;
  return {
    leader: style?.leader ?? "dots",
    titleAlign: style?.titleAlign ?? "center",
    firstLevelBold: style?.firstLevelBold ?? true,
    titleLook: style?.titleLook ?? "plain",
    firstLevelLook: style?.firstLevelLook ?? "plain",
    color,
    accentColor,
    firstLevelColor: style?.firstLevelColor ?? accentColor,
    fontFamilies: style?.fontFamilies,
    firstLevelFontFamilies: style?.firstLevelFontFamilies ?? style?.fontFamilies,
    titleOnEveryPage: style?.titleOnEveryPage ?? false,
    fontSizePt: style?.fontSizePt,
    sizesPt: style?.fontSizePt ? TOC_SIZES_PT.map(() => style.fontSizePt!) : [...TOC_SIZES_PT],
    rowHeightPt,
    dense: rowHeightPt < TOC_DENSE_ROW_PT,
    groupSpacePt: style?.groupSpacePt ?? 0,
    indent: style?.indent ?? true,
    sideMarginPt: style?.sideMarginPt
  };
}

/** The margins of the contents pages: the page's, or at both sides the look's own. */
export function chalkLeeTocMargins(page: Pick<ChalkLeePageAppearance, "marginsPt">, style: ChalkLeeTableOfContentsStyle | undefined): ChalkLeeSpacing {
  const side = style?.sideMarginPt;
  return side === undefined ? page.marginsPt : { ...page.marginsPt, left: side, right: side };
}

/** The height the title takes with the space under it. */
export function chalkLeeTocTitleHeightPt(style: ChalkLeeTableOfContentsStyle | undefined): number {
  return style?.titleLook === "stack" ? CHALKLEE_TOC_STACK_TITLE_PT : CHALKLEE_TOC_TITLE_BLOCK_PT;
}

/** The contents' drawing over the whole sheet, as a picture; null when it has none. */
export function chalkLeeTocPicture(page: ChalkLeePageAppearance, style: ChalkLeeTableOfContentsStyle | undefined, title: string): string | null {
  return chalkLeeSheetPicture(page, style?.svg, title);
}

export function chalkLeeTocIssues(toc: ChalkLeeTableOfContents | undefined): string[] {
  return toc?.style?.svg ? chalkLeeSvgIssues(toc.style.svg).map(issue => `目录的底图${issue}`) : [];
}

export function chalkLeeTocLevels(toc: ChalkLeeTableOfContents | undefined): 1 | 2 | 3 {
  return toc?.levels ?? 2;
}

export function chalkLeeTocTitle(toc: ChalkLeeTableOfContents): string {
  return (toc.title ?? CHALKLEE_TOC_TITLE).trim();
}

/** The body's top-level headings, in order. */
export function chalkLeeDocumentHeadings(document: Pick<ChalkLeeDocument, "content">): ChalkLeeTocHeading[] {
  return document.content.content.flatMap(node => node.type === "heading" ? [chalkLeeTocHeading(node)] : []);
}

/** A heading as a contents list reads it: its words and formulas on one line, without pictures or how they are set. */
export function chalkLeeTocHeading(node: Pick<ChalkLeeHeadingNode, "attrs" | "content">): ChalkLeeTocHeading {
  const parts: ChalkLeeTocPart[] = [];
  const add = (text: string, script?: "super" | "sub") => {
    const last = parts.at(-1);
    // Spaces, tabs and line breaks run together, also across differently set words.
    const words = text.replace(/\s+/g, " ").replace(!last || "text" in last && last.text.endsWith(" ") ? /^ / : /^$/, "");
    if (!words) return;
    if (last && "text" in last && last.script === script) last.text += words;
    else parts.push({ text: words, ...(script ? { script } : {}) });
  };
  for (const child of node.content ?? []) {
    if (child.type === "text") add(child.text, child.marks?.some(mark => mark.type === "superscript") ? "super" : child.marks?.some(mark => mark.type === "subscript") ? "sub" : undefined);
    else if (child.type === "hardBreak") add(" ");
    else if (child.type === "mathInline" && child.attrs.latex.trim()) parts.push({ latex: child.attrs.latex });
    else if (child.type === "blank") add(child.attrs.shape === "box" ? "□" : child.attrs.shape === "circle" ? "○" : `__${child.attrs.label || "__"}__`);
  }
  const last = parts.at(-1);
  if (last && "text" in last && !(last.text = last.text.trimEnd())) parts.pop();
  return {
    id: node.attrs.id, level: node.attrs.level, parts,
    text: parts.map(part => "text" in part ? part.text : "").join("").replace(/\s+/g, " ").trim(),
    ...(node.attrs.omitFromContents ? { omitted: true } : {})
  };
}

/** Which headings are left out of the contents: those the teacher took off it, and those under them. */
export function chalkLeeTocOmitted(headings: Pick<ChalkLeeTocHeading, "level" | "omitted">[]): boolean[] {
  let under = Infinity;
  return headings.map(({ level, omitted }) => {
    if (level > under) return true;
    under = omitted ? level : Infinity;
    return Boolean(omitted);
  });
}

/**
 * The headings a contents list shows. A level-1 heading that opens the body and is its only one is the document's
 * title, not a section, so it is left out. The levels are counted from the highest heading left, and headings with
 * automatic numbers carry them as the body shows them. `ending`, the solutions collected after the body, is listed
 * last, with the highest.
 */
export function chalkLeeTocEntries(headings: ChalkLeeTocHeading[], toc: ChalkLeeTableOfContents | undefined, numbering?: ChalkLeeHeadingNumbering,
  ending?: { id: string; title: string }): ChalkLeeTocEntry[] {
  const numbers = chalkLeeHeadingNumbers(headings, numbering), left = chalkLeeTocOmitted(headings);
  const titleOnly = headings[0]?.level === 1 && headings.filter(heading => heading.level === 1).length === 1;
  const listed = headings.map((heading, index) => ({ ...heading, number: numbers[index] }))
    .filter((heading, index) => heading.parts.length && !left[index] && !(titleOnly && index === 0));
  const top = listed.length ? Math.min(...listed.map(heading => heading.level)) : 2;
  const levels = chalkLeeTocLevels(toc);
  const entries: ChalkLeeTocEntry[] = listed.filter(heading => heading.level < top + levels).map(heading => ({
    id: heading.id, level: heading.level, text: heading.text, parts: heading.parts, depth: heading.level - top,
    ...(heading.number ? { number: heading.number } : {})
  }));
  if (ending) entries.push({ id: ending.id, level: top, text: ending.title, parts: [{ text: ending.title }], depth: 0 });
  return entries;
}

/** The numbers headings show with automatic numbering on, as the body's numbering style writes them. */
export function chalkLeeHeadingNumbers(headings: Pick<ChalkLeeTocHeading, "level">[], numbering?: ChalkLeeHeadingNumbering): Array<string | undefined> {
  const number = chalkLeeHeadingNumberer(numbering);
  return headings.map(({ level }) => number(level) || undefined);
}

const digits = "零一二三四五六七八九";
/** 1 → 一, 10 → 十, 12 → 十二, 21 → 二十一; enough for section numbers. */
export function chineseNumber(value: number): string {
  if (!Number.isInteger(value) || value < 1 || value > 99) return String(value);
  if (value < 10) return digits[value];
  const tens = Math.floor(value / 10), ones = value % 10;
  return `${tens > 1 ? digits[tens] : ""}十${ones ? digits[ones] : ""}`;
}

/** Counts headings in order and returns each one's printed number, as the paper's CSS counters show it. */
export function chalkLeeHeadingNumberer(numbering: ChalkLeeHeadingNumbering | undefined) {
  const from = numbering?.fromLevel ?? 2;
  const counters = [0, 0, 0];
  return (level: number): string => {
    if (!numbering) return "";
    const rank = level - from;
    if (rank < 0 || rank > 2) return "";
    counters[rank] += 1;
    for (let deeper = rank + 1; deeper < 3; deeper++) counters[deeper] = 0;
    if (numbering.style === "decimal") return counters.slice(0, rank + 1).join(".");
    return rank === 0 ? `${chineseNumber(counters[0])}、` : rank === 1 ? `（${chineseNumber(counters[1])}）` : `${counters[2]}.`;
  };
}

/**
 * Entries split into the pages a contents list takes, by their heights; always at least one page, the first under the
 * title. `spaceBeforePt` is what an entry leaves over it, nothing at the top of a page.
 */
export function chalkLeeTocPages<T>(entries: T[], appearance: Pick<ChalkLeeAppearance, "page" | "tableOfContents">, heightPt: (entry: T) => number = () => CHALKLEE_TOC_ROW_PT,
  spaceBeforePt: (entry: T) => number = () => 0): T[][] {
  const { height } = chalkLeePageSize(appearance.page);
  const body = height - appearance.page.marginsPt.top - appearance.page.marginsPt.bottom;
  const toc = appearance.tableOfContents;
  const title = toc && chalkLeeTocTitle(toc) ? chalkLeeTocTitleHeightPt(toc.style) : 0;
  const pages: T[][] = [[]];
  let room = body - title;
  for (const entry of entries) {
    const needed = heightPt(entry);
    if (pages.at(-1)!.length && needed + spaceBeforePt(entry) > room + .01) { pages.push([]); room = body - (toc?.style?.titleOnEveryPage ? title : 0); }
    room -= needed + (pages.at(-1)!.length ? spaceBeforePt(entry) : 0);
    pages.at(-1)!.push(entry);
  }
  return pages;
}

/** Pages before the body: the cover, then the contents list, which takes `contentsPages`. */
export function chalkLeeFrontPageCount(appearance: Pick<ChalkLeeAppearance, "cover" | "tableOfContents">, contentsPages = 1): number {
  return (appearance.cover ? 1 : 0) + (appearance.tableOfContents ? contentsPages : 0);
}
