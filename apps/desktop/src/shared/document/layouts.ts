export { chalkLeeHeadingNumberer, chineseNumber } from "@chalklee/format";
import type { ChalkLeeAppearance, ChalkLeeBoxStyle, ChalkLeeDesign, ChalkLeeDocument, ChalkLeeHeaderFooter, ChalkLeeHeadingNumbering, ChalkLeePageAppearance, ChalkLeePageDecoration, ChalkLeeQuestionNumbering, ChalkLeeQuestionStyle, ChalkLeeSpacing } from "@chalklee/format";
import { chalkLeeQuestionStyleCopy } from "./numbering";

/** A plain frame that stays clear on a black-and-white printer, for documents without box styles. */
export const CHALKLEE_DEFAULT_BOX_STYLE: ChalkLeeQuestionStyle = {
  border: { style: "solid", widthPt: .75, color: "#4b5563" },
  borderRadiusPt: 4,
  paddingPt: { top: 12, right: 14, bottom: 10, left: 14 },
  spaceBeforePt: 12,
  spaceAfterPt: 12,
  frame: { label: "", design: "line", labelPosition: "top-left", labelStyle: "plain", accentColor: "#374151" }
};

export function chalkLeeDocumentBoxStyle(appearance: Pick<ChalkLeeAppearance, "boxStyles" | "defaults">, styleRef: string | undefined): ChalkLeeQuestionStyle {
  const styles = appearance.boxStyles ?? {};
  return (styleRef ? styles[styleRef] : undefined)
    ?? (appearance.defaults.boxStyleRef ? styles[appearance.defaults.boxStyleRef] : undefined)
    ?? CHALKLEE_DEFAULT_BOX_STYLE;
}

/**
 * A 版式: everything about how a document looks that can move to another document.
 * Content, question frames chosen per question, and the year and grade stay with each document.
 */
export type ChalkLeeLayout = {
  name: string;
  design?: ChalkLeeDesign;
  /** Paper settings the layout brings; settings it leaves out stay as the document has them. */
  page?: Partial<Pick<ChalkLeePageAppearance, "size" | "orientation" | "widthPt" | "heightPt" | "columnCount" | "columnGapPt" | "printBackground">> & { marginsPt?: Partial<ChalkLeeSpacing> };
  boxStyles?: Record<string, ChalkLeeBoxStyle>;
  boxStyleRef?: string;
  /** Framed question styles (例题 and the like); a framed question takes the one with its title. */
  questionStyles?: Record<string, ChalkLeeQuestionStyle>;
  /** Absent: the plain page-count footer. `{}`: no header or footer. */
  headerFooter?: ChalkLeeHeaderFooter;
  headingNumbering?: ChalkLeeHeadingNumbering;
  /** Absent: the standard bold "1." question numbers. */
  questionNumbering?: ChalkLeeQuestionNumbering;
  /** Drawings on the page itself, such as name fields in the left margin. */
  pageDecorations?: ChalkLeePageDecoration[];
};

const decorated = (style: ChalkLeeQuestionStyle | undefined) => Boolean(style?.frame || style?.border || style?.backgroundColor);

export function chalkLeeLayoutFromDocument(document: ChalkLeeDocument, name: string): ChalkLeeLayout {
  const { appearance } = document;
  const { background: _background, ...page } = appearance.page;
  const frames = Object.fromEntries(Object.entries(appearance.questionStyles).filter(([, style]) => decorated(style)));
  return structuredClone({
    name,
    ...(appearance.design ? { design: { ...appearance.design, name } } : {}),
    page,
    ...(appearance.boxStyles && Object.keys(appearance.boxStyles).length ? { boxStyles: appearance.boxStyles } : {}),
    ...(appearance.defaults.boxStyleRef ? { boxStyleRef: appearance.defaults.boxStyleRef } : {}),
    ...(Object.keys(frames).length ? { questionStyles: frames } : {}),
    ...(appearance.headerFooter ? { headerFooter: appearance.headerFooter } : {}),
    ...(appearance.headingNumbering ? { headingNumbering: appearance.headingNumbering } : {}),
    ...(appearance.questionNumbering ? { questionNumbering: appearance.questionNumbering } : {}),
    ...(appearance.pageDecorations?.length ? { pageDecorations: appearance.pageDecorations } : {})
  });
}

/** The name a document's look goes by, for document properties. */
export function chalkLeeLayoutName(document: ChalkLeeDocument): string | null {
  return document.appearance.design?.name?.trim() || null;
}

const trimmed = (value: string | undefined) => (value ?? "").trim();

/**
 * What a box or frame title is for, so 易错提醒 finds a layout's 注意 and 典例精讲 its 例题. Checked in this order;
 * a title that says none of these has no kind.
 */
const LABEL_KINDS: ReadonlyArray<[string, RegExp]> = [
  ["note", /注意|易错|易混|警示|提醒|误区|陷阱|警告|温馨|提示/],
  ["goal", /目标|要求|课标|考纲|考点|重难点|重点难点/],
  ["example", /例/],
  ["practice", /练|训练|检测|巩固|变式|作业|提升|拓展/],
  ["method", /方法|技巧|规律|步骤|总结|小结|归纳|反思|策略|思路|点拨|解题/],
  ["knowledge", /定义|定理|性质|公式|概念|知识|要点|梳理|回顾|结论|法则|推论|基础/]
];
export function chalkLeeLabelKind(label: string | undefined): string | null {
  const text = trimmed(label);
  return text ? LABEL_KINDS.find(([, pattern]) => pattern.test(text))?.[0] ?? null : null;
}

/** The style for a title: the one with the same title, else the first whose title means the same. */
function styleForLabel(styles: Record<string, { frame?: { label?: string } }>, label: string): string | undefined {
  const text = trimmed(label);
  if (!text) return undefined;
  const entries = Object.entries(styles);
  const same = entries.find(([, style]) => trimmed(style.frame?.label) === text);
  if (same) return same[0];
  const kind = chalkLeeLabelKind(text);
  return kind ? entries.find(([, style]) => chalkLeeLabelKind(style.frame?.label) === kind)?.[0] : undefined;
}

/** The box style a layout gives a box with this title, as applying it would. */
export function chalkLeeLayoutBoxStyle(layout: Pick<ChalkLeeLayout, "boxStyles" | "boxStyleRef">, label: string): ChalkLeeBoxStyle {
  const styles = layout.boxStyles ?? {};
  const ref = styleForLabel(styles, label) ?? layout.boxStyleRef;
  return (ref ? styles[ref] : undefined) ?? CHALKLEE_DEFAULT_BOX_STYLE;
}

const HAND_NUMBER = /^\s*(?:[一二三四五六七八九十百]+\s*[、.．]|[（(]\s*[一二三四五六七八九十]+\s*[)）]|\d+(?:\.\d+)*\s*[、.．\s]|第\s*[一二三四五六七八九十百\d]+\s*[章节讲课单元部分篇])/;

/** A number written by hand that automatic numbering takes the place of: 一、 （一） 1. 1.2; 第三章 stays, being part of the title. */
const REPLACEABLE_NUMBER = /^\s*(?:[一二三四五六七八九十百]+\s*[、.．]|[（(]\s*[一二三四五六七八九十]+\s*[)）]|\d+(?:\.\d+)*(?:\s*[、.．]|\s))\s*/;

/** How many characters at the start of a heading are a hand-written number that automatic numbering replaces. */
export function chalkLeeHandNumberLength(text: string): number {
  return REPLACEABLE_NUMBER.exec(text)?.[0].length ?? 0;
}

/** Whether the headings that would be numbered already start with a number written by hand. */
export function chalkLeeHeadingsNumberedByHand(document: ChalkLeeDocument, fromLevel = 2): boolean {
  const texts: string[] = [];
  for (const node of document.content.content) {
    if (node.type !== "heading" || Number(node.attrs?.level) < fromLevel) continue;
    texts.push(((node.content ?? []) as Array<{ text?: string }>).map(child => child.text ?? "").join(""));
  }
  return texts.length > 0 && texts.filter(text => HAND_NUMBER.test(text)).length * 2 >= texts.length;
}

/**
 * Give a document another layout as one change. Each box keeps its title and takes the layout's box style with the
 * same title (注意 → 注意), else one whose title means the same (易错提醒 → 注意), otherwise the default box style.
 */
export function applyChalkLeeLayout(document: ChalkLeeDocument, layout: ChalkLeeLayout): ChalkLeeDocument {
  const next = structuredClone(document);
  const before = document.appearance;
  const styles = structuredClone(layout.boxStyles ?? {});
  const defaultRef = layout.boxStyleRef && styles[layout.boxStyleRef] ? layout.boxStyleRef : undefined;
  for (const node of next.content.content) {
    if (node.type !== "box") continue;
    const label = typeof node.attrs.label === "string" ? node.attrs.label : chalkLeeDocumentBoxStyle(before, node.attrs.styleRef).frame?.label ?? "";
    const ref = styleForLabel(styles, label) ?? (node.attrs.styleRef && styles[node.attrs.styleRef] ? node.attrs.styleRef : undefined);
    if (ref) node.attrs.styleRef = ref;
    else delete node.attrs.styleRef;
    // The title is the teacher's; it stays even when the new style would show another one.
    const shown = chalkLeeDocumentBoxStyle({ boxStyles: styles, defaults: { ...next.appearance.defaults, boxStyleRef: defaultRef } }, ref).frame?.label ?? "";
    if (typeof node.attrs.label !== "string" && trimmed(shown) !== trimmed(label)) node.attrs.label = label;
  }
  applyQuestionFrames(next, layout.questionStyles ?? {});
  const appearance = next.appearance;
  if (layout.design?.css.trim()) appearance.design = { ...layout.design, name: layout.name };
  else if (layout.name) appearance.design = { name: layout.name, css: "" };
  else delete appearance.design;
  if (layout.page) appearance.page = { ...appearance.page, ...structuredClone(layout.page), marginsPt: { ...appearance.page.marginsPt, ...layout.page.marginsPt } };
  if (Object.keys(styles).length) appearance.boxStyles = styles;
  else delete appearance.boxStyles;
  if (defaultRef) appearance.defaults.boxStyleRef = defaultRef;
  else delete appearance.defaults.boxStyleRef;
  if (layout.headerFooter) appearance.headerFooter = structuredClone(layout.headerFooter);
  else delete appearance.headerFooter;
  // Numbering belongs to the headings as much as to the look: a layout without it leaves the document's, and
  // headings already numbered by hand are not numbered twice.
  if (layout.headingNumbering && !chalkLeeHeadingsNumberedByHand(next, layout.headingNumbering.fromLevel ?? 2)) appearance.headingNumbering = { ...layout.headingNumbering };
  if (layout.questionNumbering) appearance.questionNumbering = { ...layout.questionNumbering };
  else delete appearance.questionNumbering;
  if (layout.pageDecorations?.length) appearance.pageDecorations = structuredClone(layout.pageDecorations);
  else delete appearance.pageDecorations;
  return next;
}

/**
 * Framed questions take the layout's frame with the same title (例题 → 例题), else one whose title means the same
 * (典例精讲 → 例题), and keep their own title.
 * The layout's frames are added beside the document's styles, so earlier versions still find theirs.
 */
function applyQuestionFrames(document: ChalkLeeDocument, frames: Record<string, ChalkLeeQuestionStyle>) {
  const styles = document.appearance.questionStyles;
  const added: Record<string, ChalkLeeQuestionStyle> = {};
  for (const [ref, style] of Object.entries(frames)) {
    let target = ref;
    for (let suffix = 2; styles[target] && JSON.stringify(styles[target]) !== JSON.stringify(style); suffix++) target = `${ref}.${suffix}`;
    styles[target] = structuredClone(style);
    if (trimmed(style.frame?.label)) added[target] = styles[target];
  }
  if (!Object.keys(added).length) return;
  const visit = (node: any) => {
    if (node.type === "question" || node.type === "questionGroup") {
      const current = styles[node.attrs.styleRef ?? document.appearance.defaults.questionStyleRef];
      if (decorated(current)) {
        const label = typeof node.attrs.frameLabel === "string" ? node.attrs.frameLabel : current.frame?.label ?? "";
        const ref = styleForLabel(added, label) ?? (current.frame ? styleForLabel(added, current.frame.label) : undefined);
        if (ref) {
          // Numbering by the frame (例1, 例2) belongs to the questions as much as to the look, so it stays as it was.
          const numbered = current.frame?.numbered;
          node.attrs.styleRef = numbered === undefined || styles[ref].frame?.numbered === numbered ? ref : numberedCopy(styles, ref, numbered);
          if (typeof node.attrs.frameLabel !== "string" && trimmed(styles[ref].frame?.label) !== trimmed(label)) node.attrs.frameLabel = label;
        }
      }
    }
    node.content?.forEach(visit);
  };
  document.content.content.forEach(visit);
}

/** A layout frame that numbers its questions, or does not, beside the document's styles. */
function numberedCopy(styles: Record<string, ChalkLeeQuestionStyle>, ref: string, numbered: boolean) {
  const style = { ...styles[ref], frame: { ...styles[ref].frame!, numbered } };
  const copy = chalkLeeQuestionStyleCopy(styles, ref, style, numbered ? "numbered" : "unnumbered");
  if (copy.added) styles[copy.ref] = style;
  return copy.ref;
}

/** Shipped with the app and named by how they look, so any paper can take any of them. Teachers' own layouts follow. */
export { CHALKLEE_BUILTIN_LAYOUTS } from "./builtinLayouts";
