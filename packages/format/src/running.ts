import { chalkLeePageMargins, chalkLeePageSize } from "./decorations";
import type { ChalkLeeAppearance, ChalkLeeHeaderFooter, ChalkLeePageAppearance, ChalkLeeRunningLine, ChalkLeeRunningRule, ChalkLeeRunningText } from "./types";

/** What a document without its own header and footer prints: the page count, centred in the footer. */
export const CHALKLEE_DEFAULT_HEADER_FOOTER: ChalkLeeHeaderFooter = {
  footer: { center: "第 {page} 页／共 {pages} 页" }
};

/** Where a header's or footer's texts stand: three across the body, and one in the outer margin beside it. */
export const CHALKLEE_RUNNING_SLOTS = ["left", "center", "right", "outer"] as const;
export type ChalkLeeRunningSlot = typeof CHALKLEE_RUNNING_SLOTS[number];

const fields = { page: "页码", pages: "总页数", title: "标题", chapter: "大标题", section: "标题 1" } as const;
export type ChalkLeeRunningField = keyof typeof fields;

export function chalkLeeHeaderFooter(appearance: Pick<ChalkLeeAppearance, "headerFooter">): ChalkLeeHeaderFooter {
  return appearance.headerFooter ?? CHALKLEE_DEFAULT_HEADER_FOOTER;
}

/** What a page shows for the fields; a page outside any 大标题 or 标题 1 has them empty. */
export type ChalkLeeRunningValues = { page: number; pages: number; title: string; chapter?: string; section?: string };

/**
 * Header or footer, the line a page shows: on an even page of a book whose odd and even pages differ (the page's
 * `differentOddEven`), the even text in the odd line's look.
 */
export function chalkLeeRunningLineFor(headerFooter: ChalkLeeHeaderFooter, place: "header" | "footer", page: number, differentOddEven: boolean | undefined): ChalkLeeRunningLine | undefined {
  const line = headerFooter[place];
  if (!differentOddEven || page % 2 === 1) return line;
  const even = place === "header" ? headerFooter.evenHeader : headerFooter.evenFooter;
  const text: ChalkLeeRunningText = even ?? (line ? chalkLeeMirroredRunningText(line) : {});
  const shown: ChalkLeeRunningLine = { ...line };
  for (const slot of CHALKLEE_RUNNING_SLOTS) {
    if (text[slot]) shown[slot] = text[slot];
    else delete shown[slot];
  }
  return shown;
}

/** A line's text with left and right exchanged: an even page's, so what is at a book's outer edge stays there. */
export function chalkLeeMirroredRunningText(line: ChalkLeeRunningText): ChalkLeeRunningText {
  const text: ChalkLeeRunningText = {};
  if (line.right) text.left = line.right;
  if (line.center) text.center = line.center;
  if (line.left) text.right = line.left;
  if (line.outer) text.outer = line.outer;
  return text;
}

/**
 * For each page of the body, the 大标题 and 标题 1 it is in: the first to start on the page, else the last before it.
 * A 标题 1 belongs to the 大标题 above it, so a page that starts a chapter shows only that chapter's.
 */
export function chalkLeeRunningHeadings(headings: readonly { level: number; text: string; page: number }[], pages: number): Array<{ chapter: string; section: string }> {
  const result: Array<{ chapter: string; section: string }> = [];
  let chapter = "", section = "", next = 0;
  for (let page = 1; page <= pages; page++) {
    let shownChapter: string | null = null, shownSection: string | null = null;
    for (; next < headings.length && headings[next].page <= page; next++) {
      const { level, text, page: on } = headings[next];
      if (level === 1) {
        if (on === page && shownChapter === null) { shownChapter = text; shownSection = null; }
        chapter = text;
        section = "";
      } else if (level === 2) {
        if (on === page && shownSection === null) shownSection = text;
        section = text;
      }
    }
    result.push({ chapter: shownChapter ?? chapter, section: shownSection ?? (shownChapter === null ? section : "") });
  }
  return result;
}

/** A line shows when one of its slots has text. */
export function chalkLeeRunningLineVisible(line: ChalkLeeRunningLine | undefined): line is ChalkLeeRunningLine {
  return Boolean(line && CHALKLEE_RUNNING_SLOTS.some(slot => line[slot]?.trim()));
}

/** How one header or footer looks, every choice filled in, so screen, print and Word draw it the same. */
export type ChalkLeeRunningLook = {
  fontSizePt: number;
  color: string;
  fontWeight: "normal" | "bold";
  letterSpacingEm: number;
  rule: Required<ChalkLeeRunningRule> | null;
};

export const CHALKLEE_RUNNING_FONT_SIZE_PT = 9;
export const CHALKLEE_RUNNING_COLOR = "#1f2937";
const RULE_COLOR = "#374151";

/** The line's own style first, then the settings shared by the header and footer, then the standard. */
export function chalkLeeRunningLook(headerFooter: ChalkLeeHeaderFooter, line: ChalkLeeRunningLine | undefined): ChalkLeeRunningLook {
  const style = line?.style ?? {};
  const color = style.color ?? headerFooter.color ?? CHALKLEE_RUNNING_COLOR;
  const rule = style.rule ?? (line?.rule ? {} : null);
  return {
    fontSizePt: style.fontSizePt ?? headerFooter.fontSizePt ?? CHALKLEE_RUNNING_FONT_SIZE_PT,
    color,
    fontWeight: style.fontWeight ?? "normal",
    letterSpacingEm: style.letterSpacingEm ?? 0,
    rule: rule && {
      style: rule.style ?? "solid",
      widthPt: rule.widthPt ?? .5,
      color: rule.color ?? headerFooter.ruleColor ?? headerFooter.color ?? RULE_COLOR,
      bothSides: rule.bothSides ?? false
    }
  };
}

/** Between the header and the body, and the body and the footer: the line's own, or a little over a quarter of the margin, 4 to 12pt. */
export function chalkLeeRunningGapPt(marginPt: number, line?: ChalkLeeRunningLine) {
  return line?.style?.gapPt ?? Math.max(4, Math.min(12, marginPt * .28));
}

/** The room between a header or footer rule and its words. */
export const CHALKLEE_RUNNING_RULE_PADDING_PT = 3;

/**
 * Where the header or the footer of a body page stands on its sheet, in points from its top left: the box its words
 * and rules take, which a band drawn under it as a page decoration has to cover. Its words take 1.4 lines of their size.
 * The page, counted from 1, matters with `differentOddEven`, whose even pages have their margins the other way round.
 */
export function chalkLeeRunningLineBox(page: Pick<ChalkLeePageAppearance, "size" | "orientation" | "widthPt" | "heightPt" | "marginsPt" | "differentOddEven">, headerFooter: ChalkLeeHeaderFooter, place: "header" | "footer", pageNumber = 1) {
  const sheet = chalkLeePageSize(page), margins = chalkLeePageMargins(page, pageNumber);
  const line = chalkLeeRunningLineFor(headerFooter, place, pageNumber, page.differentOddEven), look = chalkLeeRunningLook(headerFooter, line);
  const rule = look.rule ? CHALKLEE_RUNNING_RULE_PADDING_PT + chalkLeeRunningRuleWidthPt(look.rule) : 0;
  const height = look.fontSizePt * 1.4 + rule * (look.rule?.bothSides ? 2 : 1);
  const top = place === "header" ? margins.top - chalkLeeRunningGapPt(margins.top, line) - height : sheet.height - margins.bottom + chalkLeeRunningGapPt(margins.bottom, line);
  const round = (value: number) => Math.round(value * 10) / 10;
  return { leftPt: round(margins.left), rightPt: round(sheet.width - margins.right), topPt: round(top), bottomPt: round(top + height) };
}

/** The CSS border width of a rule: a double rule's two lines and the gap between them share it. */
export function chalkLeeRunningRuleWidthPt(rule: Required<ChalkLeeRunningRule>): number {
  return rule.style === "double" ? Math.round((rule.widthPt * 3 + 1) * 100) / 100 : rule.widthPt;
}

/** Split a slot's text into literal runs and fields, so print, screen and Word render the same parts. */
export function chalkLeeRunningParts(text: string): Array<string | { field: ChalkLeeRunningField }> {
  const parts: Array<string | { field: ChalkLeeRunningField }> = [];
  let rest = text;
  const pattern = /\{(page|pages|title|chapter|section)\}/;
  for (let match = rest.match(pattern); match; match = rest.match(pattern)) {
    if (match.index) parts.push(rest.slice(0, match.index));
    parts.push({ field: match[1] as ChalkLeeRunningField });
    rest = rest.slice(match.index! + match[0].length);
  }
  if (rest) parts.push(rest);
  return parts;
}

export function chalkLeeRunningText(text: string, values: ChalkLeeRunningValues): string {
  return chalkLeeRunningParts(text).map(part => typeof part === "string" ? part : String(values[part.field] ?? "")).join("");
}

/** Whether text uses a field that differs from page to page or chapter to chapter. */
export function chalkLeeRunningTextVaries(text: string): boolean {
  return /\{(page|pages|chapter|section)\}/.test(text);
}

/** Teachers edit fields by their Chinese names; the file keeps the English ones. */
export function chalkLeeRunningTextForEditing(text: string): string {
  return text.replace(/\{(page|pages|title|chapter|section)\}/g, (_, field: ChalkLeeRunningField) => `{${fields[field]}}`);
}

export function chalkLeeRunningTextFromEditing(text: string): string {
  const names: Record<string, string> = { ...Object.fromEntries(Object.entries(fields).map(([field, name]) => [name, field])), 标题1: "section" };
  return text.replace(/[{｛]\s*(页码|总页数|大标题|标题\s*1|标题|page|pages|title|chapter|section)\s*[}｝]/g, (_, name: string) => `{${names[name.replace(/\s+/g, "")] ?? names[name] ?? name}}`);
}
