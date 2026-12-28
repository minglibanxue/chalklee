export { CHALKLEE_BOX_KEYWORD_LIMIT, CHALKLEE_BOX_KEYWORD_MAX_LENGTH, CHALKLEE_BOX_ROLE_KEYWORDS, chalkLeeDefaultBoxKeywords, chalkLeeLabelKind, normalizeChalkLeeBoxKeywords } from "./blockKinds";
export { chalkLeeHeadingNumberer, chineseNumber } from "@chalklee/format";
import { CHALKLEE_ROLE_NAMES } from "./specialParagraphs";
import { chalkLeeCssDeclarations, CHALKLEE_STANDARD_APPEARANCE, chalkLeeLegacyFrameBoxStyle, sameChalkLeeValue, type ChalkLeeAnswerBracketPlace, type ChalkLeeAppearance, type ChalkLeeBoxStyle, type ChalkLeeCitationStyle, type ChalkLeeDesign, type ChalkLeeDesignedLook, type ChalkLeeDifficultyStyle, type ChalkLeeDocument, type ChalkLeeHeaderFooter, type ChalkLeeHeadingNumbering, type ChalkLeePageAppearance, type ChalkLeePageDecoration, type ChalkLeeQuestionNumbering, type ChalkLeeRootNode, type ChalkLeeSpacing, type ChalkLeeStyleTable, type ChalkLeeTableOfContentsStyle, type ChalkLeeTableStyle, type ChalkLeeTextAppearance } from "@chalklee/format";
import { chalkLeeCategoryDefaultLabel, chalkLeeCategoryName, chalkLeeCategoryNumbering, chalkLeeCategoryStyleKey, chalkLeeStyleTableIsEmpty, chalkLeeStyleTableWithStrong, isChalkLeeNumberedCategory } from "@chalklee/format";
import { chalkLeeClassesForTemplate, chalkLeeStyleNames, chalkLeeTakeClasses } from "./classLooks";
import { chalkLeeBoxGroup, chalkLeeBoxKindWord, chalkLeeBoxStyleForKind, chalkLeeBoxStyleRows, chalkLeeBoxStyleShows, chalkLeeBoxStyleWords, chalkLeeBoxTitleWord, chalkLeeLabelKind, normalizeChalkLeeBoxKeywords } from "./blockKinds";
import { chalkLeeDesignedLooksForTemplate, chalkLeeDesignedLooksInTemplate } from "./designedLooks";
import { chalkLeeTakeStyles, type ChalkLeeStylesTaken } from "./styleApply";
import { chalkLeeFrameNumbering, chalkLeeFrameWithNumbering, chalkLeeStyleCopy, type ChalkLeeFrameNumbering } from "./numbering";
import { CHALKLEE_RESERVED_LAYOUT_NAMES, chalkLeeLayoutNameNow } from "./builtinLayouts";
import { chalkLeeDecorationsKeepingMarks, chalkLeePageWithSealRoom, isChalkLeeSeal, chalkLeePaperMarksRedrawn } from "./paperMarks";
import { chalkLeeDocumentChineseFont, documentFontParts } from "./bodyFonts";

/** A plain frame that stays clear on a black-and-white printer, for documents without box styles. */
export const CHALKLEE_DEFAULT_BOX_STYLE: ChalkLeeBoxStyle = {
  border: { style: "solid", widthPt: .75, color: "#4b5563" },
  borderRadiusPt: 4,
  paddingPt: { top: 12, right: 14, bottom: 10, left: 14 },
  spaceBeforePt: 12,
  spaceAfterPt: 12,
  frame: { label: "", design: "line", labelPosition: "top-left", labelStyle: "plain", accentColor: "#374151" }
};

export function chalkLeeDocumentBoxStyle(appearance: Pick<ChalkLeeAppearance, "boxStyles" | "defaults">, styleRef: string | undefined): ChalkLeeBoxStyle {
  const styles = appearance.boxStyles ?? {};
  return (styleRef ? styles[styleRef] : undefined)
    ?? (appearance.defaults.boxStyleRef ? styles[appearance.defaults.boxStyleRef] : undefined)
    ?? CHALKLEE_DEFAULT_BOX_STYLE;
}

/**
 * A 模板: everything about how a document looks that can move to another document.
 * Content, and the year and grade stay with each document.
 */
export type ChalkLeeLayout = {
  name: string;
  design?: ChalkLeeDesign;
  /** The named paragraph styles the template gives every paragraph, and the list looks beside them. */
  styles?: ChalkLeeStyleTable;
  /**
   * The words a new document starts with: the template's own skeleton, such as its 一、知识梳理 head and the boxes it
   * always opens with. Only a document made from the template takes it; applying the template to one that has content
   * changes its look and never writes words into it.
   */
  content?: ChalkLeeRootNode;
  /** Paper settings the layout brings; settings it leaves out stay as the document has them. */
  page?: Partial<Pick<ChalkLeePageAppearance, "size" | "orientation" | "widthPt" | "heightPt" | "columnCount" | "columnGapPt" | "columnRule" | "titleAcrossColumns" | "printBackground" | "differentOddEven">> & { marginsPt?: Partial<ChalkLeeSpacing> };
  /**
   * The body text's fonts, size, line height and space after paragraphs, all together: no space after when absent,
   * and the computer's default fonts when it has none of its own. A layout without it leaves the document's, as the
   * built-in ones do; one without a colour leaves the document's colour.
   */
  body?: ChalkLeeLayoutBody;
  boxStyles?: Record<string, ChalkLeeBoxStyle>;
  boxStyleRef?: string;
  /** Templates saved before 0.7 kept which titles each framed style is for here; each style has its own now (`appliesTo`). */
  boxKeywords?: Record<string, string[]>;
  /** Absent: the plain page-count footer. `{}`: no header or footer. */
  headerFooter?: ChalkLeeHeaderFooter;
  headingNumbering?: ChalkLeeHeadingNumbering;
  /** Absent: the standard bold "1." question numbers. */
  questionNumbering?: ChalkLeeQuestionNumbering;
  /** Drawings on the page itself, such as name fields in the left margin. */
  pageDecorations?: ChalkLeePageDecoration[];
  /** Keep the drawings but show only the seal and watermark. */
  hidePageDecorations?: boolean;
  /** How the template's tables are drawn; absent leaves a document's own. */
  tableStyle?: ChalkLeeTableStyle;
  /** How difficulties and citations are drawn where a document prints them; absent leaves a document's own. */
  difficultyStyle?: ChalkLeeDifficultyStyle;
  citationStyle?: ChalkLeeCitationStyle;
  /** Where the template prints the bracket of choice and 判断 questions; absent leaves a document's own. */
  answerBracket?: ChalkLeeAnswerBracketPlace;
  /** How wide those brackets are; absent leaves a document's own. */
  answerBracketWidth?: number;
  /** The teacher's answers printed in the brackets and on the lines; absent leaves a document's own. */
  answersInStem?: { color?: string };
  /** What the template marks answers and analyses with; absent leaves a document's own. */
  solutionLabels?: ChalkLeeAppearance["solutionLabels"];
  /** Looks designed for the document it was made of that another took the place of there, to be chosen again. */
  designedLooks?: ChalkLeeDesignedLook[];
  /** The template prints a group's answers and analyses under each subquestion; absent leaves a document's own. */
  subquestionSolutions?: "each";
  /** Formulas' letters and figures in the face of the words; absent leaves a document's own. */
  mathFont?: "text";
  mathLine?: "text";
  /** How the template's contents page looks, taken by a contents page the document has or is given later. */
  tableOfContentsStyle?: ChalkLeeTableOfContentsStyle;
};

export type ChalkLeeLayoutBody = { fontFamilies?: string[]; fontSizePt: number; lineHeight: number; paragraphSpaceAfterPt?: number; color?: string };

/** The document's body text as a layout keeps it: its fonts only when it chose its own. */
export function chalkLeeLayoutBodyOf(body: ChalkLeeTextAppearance): ChalkLeeLayoutBody {
  return {
    ...(sameChalkLeeValue(body.fontFamilies, CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies) ? {} : { fontFamilies: [...body.fontFamilies] }),
    fontSizePt: body.fontSizePt, lineHeight: body.lineHeight, ...(body.paragraphSpaceAfterPt ? { paragraphSpaceAfterPt: body.paragraphSpaceAfterPt } : {}),
    ...(body.color !== CHALKLEE_STANDARD_APPEARANCE.body.color ? { color: body.color } : {})
  };
}

/**
 * The body text a document has once it takes `layout`. What the layout it is in, `previous`, set and is still so goes
 * back to the standard first, so a template looks the same whichever one was tried before (小学楷体三号, then 无).
 * Then the layout sets what it chose: its size, line height and paragraph spacing, and its fonts only when it chose
 * any; a template made on the computer's fonts leaves each document's own, as a template without body text does.
 * The Chinese and the Latin face each go their own way, as 正文 sets them: a template choosing 楷体 alone keeps the
 * document's Arial, and its 楷体 goes back when it is left even after the Latin face was changed.
 */
export function chalkLeeLayoutAppliedBody(body: ChalkLeeTextAppearance, layout: ChalkLeeLayout, previous?: ChalkLeeLayout): ChalkLeeTextAppearance {
  const standard = CHALKLEE_STANDARD_APPEARANCE.body;
  const spacing = (from: { fontSizePt: number; lineHeight: number; paragraphSpaceAfterPt?: number }) =>
    ({ fontSizePt: from.fontSizePt, lineHeight: from.lineHeight, paragraphSpaceAfterPt: from.paragraphSpaceAfterPt ?? 0 });
  const own = fontChoices(body.fontFamilies);
  let { latin, chinese } = own;
  let sizes = spacing(body), { color } = body;
  if (previous?.body) {
    const was = previous.body.fontFamilies ? fontChoices(previous.body.fontFamilies) : null;
    if (was?.latin && sameChalkLeeValue(latin, was.latin)) latin = null;
    if (was?.chinese && sameChalkLeeValue(chinese, was.chinese)) chinese = null;
    if (sameChalkLeeValue(sizes, spacing(previous.body))) sizes = spacing(standard);
    if (previous.body.color && color === previous.body.color) ({ color } = standard);
  }
  if (layout.body) {
    const chosen = layout.body.fontFamilies ? fontChoices(layout.body.fontFamilies) : null;
    if (chosen?.latin) latin = chosen.latin;
    if (chosen?.chinese) chinese = chosen.chinese;
    sizes = spacing(layout.body);
    if (layout.body.color) ({ color } = layout.body);
  }
  const standardParts = documentFontParts(standard.fontFamilies);
  const fontFamilies = sameChalkLeeValue({ latin, chinese }, own) ? body.fontFamilies : [...latin ?? standardParts.latin, ...chinese ?? standardParts.chinese];
  const { paragraphSpaceAfterPt: _space, ...rest } = body;
  const next = { ...rest, fontFamilies: [...fontFamilies], fontSizePt: sizes.fontSizePt, lineHeight: sizes.lineHeight, color,
    ...(sizes.paragraphSpaceAfterPt ? { paragraphSpaceAfterPt: sizes.paragraphSpaceAfterPt } : {}) };
  return sameChalkLeeValue(next, body) ? body : next;
}

/** The faces a body chose for each script, `null` for one that follows this computer's default. */
function fontChoices(fontFamilies: readonly string[]): { latin: string[] | null; chinese: string[] | null } {
  const parts = documentFontParts(fontFamilies);
  return { latin: parts.latinFollows ? null : parts.latin, chinese: chalkLeeDocumentChineseFont(fontFamilies) === null ? null : parts.chinese };
}

/** Whether the body text is the application's, its fonts the computer's: then a layout made from the document leaves each document's own. */
export function chalkLeeStandardBody(body: ChalkLeeTextAppearance): boolean {
  return sameChalkLeeValue(chalkLeeLayoutBodyOf(body), chalkLeeLayoutBodyOf(CHALKLEE_STANDARD_APPEARANCE.body));
}

/**
 * A layout as saved before 2026-12-05 also framed questions (例题, 变式训练) with question styles; those are box styles
 * now, `question.example` becoming `box.example` unless the layout already has a box style by that name.
 */
export function chalkLeeLayoutFramesAsBoxes(layout: ChalkLeeLayout & { questionStyles?: Record<string, Record<string, unknown>> }): ChalkLeeLayout {
  const { questionStyles, ...current } = layout;
  if (!questionStyles) return layout;
  const boxStyles = { ...(current.boxStyles ?? {}) };
  for (const [ref, style] of Object.entries(questionStyles)) {
    const boxStyle = chalkLeeLegacyFrameBoxStyle(style);
    if (!boxStyle) continue;
    const base = `box.${ref.replace(/^question\./, "")}`;
    let target = base;
    for (let suffix = 2; boxStyles[target] && !sameChalkLeeValue(boxStyles[target], boxStyle); suffix++) target = `${base}.${suffix}`;
    boxStyles[target] = boxStyle;
  }
  return { ...current, ...(Object.keys(boxStyles).length ? { boxStyles } : {}) };
}

/**
 * The document's look as a layout. Its body text comes along once the document set its own, or always with
 * `keepBody`, for a layout that brought its own body text and keeps it even when set back to the standard one.
 *
 * The looks its blocks and questions have become the template's, each saying which names it is for: `parent`, the
 * template the document is in (in its colours), keeps all of its own, used or not; a kind in one of them is one more
 * name that one is for, and a kind with a look of its own is one more look. With `keepContent` the template's words
 * are the document's, whose questions are of the document's classes, so those stay as they are.
 */
export function chalkLeeLayoutFromDocument(document: ChalkLeeDocument, name: string, { keepBody = false, keepContent = false, parent }: { keepBody?: boolean; keepContent?: boolean; parent?: ChalkLeeLayout } = {}): ChalkLeeLayout {
  const { appearance } = document;
  const { background: _background, ...page } = appearance.page;
  const boxes = keepContent ? { styles: appearance.boxStyles ?? {}, defaultRef: appearance.defaults.boxStyleRef } : boxStylesForTemplate(document);
  const classes = keepContent ? null : chalkLeeClassesForTemplate(document, appearance.styles, parent?.styles, { own: appearance.boxStyles, parent: parent?.boxStyles });
  const styles = classes ? withParentFrames(classes, parent, boxes.styles) : appearance.styles;
  const designedLooks = chalkLeeDesignedLooksForTemplate(appearance.designedLooks);
  return structuredClone({
    name,
    ...(appearance.design ? { design: { ...appearance.design, name, css: classes ? classes.css(appearance.design.css) : appearance.design.css } } : {}),
    ...(styles && !chalkLeeStyleTableIsEmpty(styles) ? { styles } : {}),
    ...(keepContent ? { content: document.content } : {}),
    page,
    ...(keepBody || !chalkLeeStandardBody(appearance.body) ? { body: chalkLeeLayoutBodyOf(appearance.body) } : {}),
    ...(Object.keys(boxes.styles).length ? { boxStyles: boxes.styles } : {}),
    ...(boxes.defaultRef ? { boxStyleRef: boxes.defaultRef } : {}),
    ...(appearance.headerFooter ? { headerFooter: appearance.headerFooter } : {}),
    ...(appearance.headingNumbering ? { headingNumbering: appearance.headingNumbering } : {}),
    ...(appearance.questionNumbering ? { questionNumbering: appearance.questionNumbering } : {}),
    ...(appearance.pageDecorations?.length ? { pageDecorations: appearance.pageDecorations } : {}),
    ...(appearance.hidePageDecorations ? { hidePageDecorations: true } : {}),
    ...(appearance.tableStyle ? { tableStyle: appearance.tableStyle } : {}),
    ...(appearance.difficultyStyle ? { difficultyStyle: appearance.difficultyStyle } : {}),
    ...(appearance.citationStyle ? { citationStyle: appearance.citationStyle } : {}),
    ...(appearance.answerBracket ? { answerBracket: appearance.answerBracket } : {}),
    ...(appearance.answerBracketWidth ? { answerBracketWidth: appearance.answerBracketWidth } : {}),
    ...(appearance.answersInStem ? { answersInStem: appearance.answersInStem } : {}),
    ...(appearance.solutionLabels ? { solutionLabels: appearance.solutionLabels } : {}),
    ...(appearance.subquestionSolutions ? { subquestionSolutions: appearance.subquestionSolutions } : {}),
    ...(appearance.mathFont ? { mathFont: appearance.mathFont } : {}),
    ...(appearance.mathLine ? { mathLine: appearance.mathLine } : {}),
    ...(appearance.tableOfContents?.style ? { tableOfContentsStyle: appearance.tableOfContents.style } : {}),
    ...(designedLooks.length ? { designedLooks } : {})
  });
}

/** A frame a class kept from the template it came from and the document no longer has, brought beside the document's. */
function withParentFrames({ table, taken }: { table: ChalkLeeStyleTable | undefined; taken: ReadonlySet<number> }, parent: ChalkLeeLayout | undefined, styles: Record<string, ChalkLeeBoxStyle>): ChalkLeeStyleTable | undefined {
  if (!table?.categories || !parent?.boxStyles) return table;
  const categories = { ...table.categories };
  for (const [key, entry] of Object.entries(categories)) {
    const given = !taken.has(Number(key)) && entry.boxStyleRef ? parent.boxStyles[entry.boxStyleRef] : undefined;
    if (given) categories[key] = { ...entry, boxStyleRef: keptStyle(styles, entry.boxStyleRef!, given) };
  }
  return { ...table, categories };
}

const COPIED_STYLE = /^box\.(preset|mine)-/;

/**
 * The framed styles a template made of the document has: those it took from its template, each now also for the names
 * the document gives it, and one for each kind with a look of its own, which is the new look of the style of its very
 * name where there is one. A look set on one block alone is that block's, not a template's.
 */
function boxStylesForTemplate(document: ChalkLeeDocument): { styles: Record<string, ChalkLeeBoxStyle>; defaultRef: string | undefined } {
  const all = document.appearance.boxStyles ?? {};
  const defaultRef = document.appearance.defaults.boxStyleRef && all[document.appearance.defaults.boxStyleRef] ? document.appearance.defaults.boxStyleRef : undefined;
  const framed = new Set(Object.values(document.appearance.styles?.categories ?? {}).flatMap(entry => entry?.boxStyleRef ? [entry.boxStyleRef] : []));
  const kinds = new Map<string, { ref: string | undefined; numbered: boolean }>();
  const alone = new Set<string>(), shared = new Set<string>();
  for (const node of document.content.content) {
    if (node.type !== "box") continue;
    const ref = node.attrs.styleRef && all[node.attrs.styleRef] ? node.attrs.styleRef : defaultRef;
    if (ref) (node.attrs.ownStyle ? alone : shared).add(ref);
    if (node.attrs.ownStyle) continue;
    const word = chalkLeeBoxKindWord(node.attrs, chalkLeeDocumentBoxStyle(document.appearance, ref).frame?.label);
    if (word && !kinds.has(word)) kinds.set(word, { ref, numbered: Boolean(ref && all[ref]?.frame?.numbered) });
  }
  const own = (ref: string) => Boolean(all[ref].basedOn) || COPIED_STYLE.test(ref);
  // A kind's own look is listed with its kind below; one no kind has left is nobody's.
  const styles = Object.fromEntries(Object.entries(all).filter(([ref]) => ref === defaultRef || framed.has(ref)
    || !own(ref) && !(alone.has(ref) && !shared.has(ref) && !trimmed(all[ref].frame?.label))));
  for (const [word, { ref }] of kinds) {
    if (!ref) continue;
    if (styles[ref] && (ref === defaultRef || !own(ref))) {
      const found = chalkLeeBoxStyleForKind(styles, defaultRef, word);
      if ((found ?? defaultRef) === ref) continue;
      const words = chalkLeeBoxStyleWords(styles, ref, defaultRef).words;
      styles[ref] = { ...styles[ref], appliesTo: normalizeChalkLeeBoxKeywords([...words, word]) };
      continue;
    }
    const { basedOn: _basedOn, ...look } = structuredClone(all[ref]);
    const named = chalkLeeBoxStyleRows(styles, defaultRef, chalkLeeBoxGroup(word)).find(row => row.name === word)?.ref;
    const key = named ?? freeStyleRef(styles, word);
    styles[key] = { ...look, frame: { ...(look.frame ?? { design: "line", labelPosition: "top-left", labelStyle: "plain" }), label: word },
      ...named && styles[named]?.appliesTo ? { appliesTo: styles[named].appliesTo } : {} };
  }
  return { styles, defaultRef };
}

/** A name for one more framed style: its kind's where it has one (box.method), else a number of its own. */
export function freeStyleRef(styles: Record<string, unknown>, word: string): string {
  const base = `box.${chalkLeeLabelKind(word) ?? "custom"}`;
  let key = base;
  for (let index = 2; styles[key]; index++) key = `${base}-${index}`;
  return key;
}

/** The name a document's look goes by, for document properties. */
export function chalkLeeLayoutName(document: ChalkLeeDocument): string | null {
  const name = document.appearance.design?.name?.trim();
  return name ? chalkLeeLayoutNameNow(name) : null;
}

const trimmed = (value: string | undefined) => (value ?? "").trim();

/**
 * The styles that are questions' looks, not framed types of their own: the classes' frames, the styles printing their
 * titles or called as a class is or prints (例, 练习), whether one is framed in them now or not, and a numbered style
 * that has a plain twin of the same title.
 */
export function chalkLeeQuestionFrameStyles(layout: { boxStyles?: Record<string, ChalkLeeBoxStyle>; styles?: ChalkLeeStyleTable | null } | null | undefined): Set<string> {
  const styles = layout?.boxStyles ?? {};
  const labelOf = (name: string) => (styles[name]?.frame?.label ?? "").trim();
  const classFrames = Object.values(layout?.styles?.categories ?? {}).map(entry => entry?.boxStyleRef).filter((name): name is string => Boolean(name));
  const classes = [2, 3, ...Object.keys(layout?.styles?.categories ?? {}).map(Number)].filter(isChalkLeeNumberedCategory);
  const forQuestions = new Set([...classFrames.map(labelOf), ...classes.flatMap(category => [
    chalkLeeCategoryDefaultLabel(category), chalkLeeCategoryNumbering(layout?.styles ?? undefined, category)?.label ?? "", chalkLeeCategoryName(layout?.styles ?? undefined, category)])].filter(Boolean));
  const plain = new Set(Object.keys(styles).filter(name => !styles[name]?.frame?.numbered).map(labelOf).filter(Boolean));
  return new Set([...classFrames, ...Object.keys(styles).filter(name => forQuestions.has(labelOf(name)) || styles[name]?.frame?.numbered && plain.has(labelOf(name)))]);
}

/** The style a framed block of this name takes in a template, as applying it would give. */
export function chalkLeeLayoutBoxStyle(layout: Pick<ChalkLeeLayout, "boxStyles" | "boxStyleRef" | "boxKeywords">, name: string): ChalkLeeBoxStyle {
  const { boxStyles: styles = {}, boxStyleRef } = chalkLeeLayoutNow(layout);
  const ref = chalkLeeBoxStyleForKind(styles, boxStyleRef, name) ?? boxStyleRef;
  return (ref ? styles[ref] : undefined) ?? CHALKLEE_DEFAULT_BOX_STYLE;
}

/** A template as it is now: one saved before kept the words of its framed styles apart, `boxKeywords`; each style has its own. */
export function chalkLeeLayoutNow<T extends Pick<ChalkLeeLayout, "boxStyles" | "boxKeywords">>(layout: T): T {
  if (!layout.boxKeywords) return layout;
  const { boxKeywords, ...rest } = layout;
  const boxStyles = Object.fromEntries(Object.entries(layout.boxStyles ?? {}).map(([ref, style]) =>
    [ref, boxKeywords[ref] && !style.appliesTo ? { ...style, appliesTo: normalizeChalkLeeBoxKeywords(boxKeywords[ref]) } : style]));
  return { ...rest, ...Object.keys(boxStyles).length ? { boxStyles } : {} } as T;
}

const HAND_NUMBER = /^\s*(?:[一二三四五六七八九十百]+\s*[、.．]|[（(]\s*[一二三四五六七八九十]+\s*[)）]|\d+(?:\.\d+)*\s*[、.．\s]|第\s*[一二三四五六七八九十百\d]+\s*[章节讲课单元部分篇])/;

/** A number written by hand that automatic numbering takes the place of: 一、 （一） 1. 1.2; 第三章 stays, being part of the title. */
const REPLACEABLE_NUMBER = /^\s*(?:[一二三四五六七八九十百]+\s*[、.．]|[（(]\s*[一二三四五六七八九十]+\s*[)）]|\d+(?:\.\d+)*(?:\s*[、.．]|\s))\s*/;

/** How many characters at the start of a heading are a hand-written number that automatic numbering replaces. */
export function chalkLeeHandNumberLength(text: string): number {
  return REPLACEABLE_NUMBER.exec(text)?.[0].length ?? 0;
}

/**
 * Whether the headings that would be numbered already start with a number written by hand: half of them, or half of the
 * outermost ones, as 一、 and 二、 over smaller headings that have none.
 */
export function chalkLeeHeadingsNumberedByHand(document: ChalkLeeDocument, fromLevel = 2): boolean {
  const headings: Array<{ level: number; byHand: boolean }> = [];
  for (const node of document.content.content) {
    if (node.type !== "heading" || Number(node.attrs?.level) < fromLevel) continue;
    const level = Number(node.attrs?.level);
    headings.push({ level, byHand: HAND_NUMBER.test(((node.content ?? []) as Array<{ text?: string }>).map(child => child.text ?? "").join("")) });
  }
  const outermost = Math.min(...headings.map(heading => heading.level));
  const mostly = (list: typeof headings) => list.length > 0 && list.filter(heading => heading.byHand).length * 2 >= list.length;
  return mostly(headings) || mostly(headings.filter(heading => heading.level === outermost));
}

/** What the application wrote on every new document's title until 2026-12-18, the same as the paper draws a title anyway. */
const PLAIN_TITLE = { lineHeight: 1.95, spaceBeforePt: 0, spaceAfterPt: 0 } as const;
const PLAIN_TITLE_SIZE_PT = 16;

/** The document's title while it still has the spacing the application gave it, which is nobody's choice. */
export function chalkLeePlainTitle(document: Pick<ChalkLeeDocument, "content">): ChalkLeeDocument["content"]["content"][number] | null {
  const first = document.content.content[0];
  if (first?.type !== "heading" || Number(first.attrs?.level) !== 1) return null;
  const attrs = first.attrs as Record<string, unknown>;
  return Object.entries(PLAIN_TITLE).every(([key, value]) => attrs[key] === value) ? first : null;
}

/**
 * Takes that spacing and size off, so the template's title is the one seen: set on the title itself they would win
 * over it. A size the teacher chose stays.
 */
function withoutPlainTitleLook(document: ChalkLeeDocument): void {
  const title = chalkLeePlainTitle(document);
  if (!title) return;
  const attrs = title.attrs as Record<string, unknown>;
  for (const key of Object.keys(PLAIN_TITLE)) delete attrs[key];
  for (const run of ((title as { content?: unknown[] }).content ?? []) as Array<{ marks?: Array<{ type: string; attrs?: Record<string, unknown> }> }>) {
    if (!run.marks) continue;
    run.marks = run.marks.flatMap(mark => {
      if (mark.type !== "textStyle" || mark.attrs?.fontSizePt !== PLAIN_TITLE_SIZE_PT) return [mark];
      const { fontSizePt: _size, ...rest } = mark.attrs;
      return Object.values(rest).some(value => value !== null && value !== undefined) ? [{ ...mark, attrs: rest }] : [];
    });
    if (!run.marks.length) delete run.marks;
  }
}

/**
 * Every new document's title is centred on the title itself, so a template setting titles from the left (左齐) takes
 * that off, and the next template puts it back.
 */
function alignTitleAs(document: ChalkLeeDocument, layout: ChalkLeeLayout, previous: ChalkLeeLayout | undefined): void {
  const title = document.content.content[0];
  if (title?.type !== "heading" || Number(title.attrs?.level) !== 1) return;
  const fromLeft = (template: ChalkLeeLayout | undefined) => chalkLeeCssDeclarations(template?.design?.css, ["h1"]).get("text-align") === "left";
  if (fromLeft(layout)) {
    if (title.attrs.textAlign === "center") delete title.attrs.textAlign;
  } else if (fromLeft(previous) && !title.attrs.textAlign) title.attrs.textAlign = "center";
}

/**
 * Give a document another layout as one change. Each block keeps its kind and title, and takes the layout's style for
 * kinds of that name (注意 → 注意), else the one whose words its name holds (易错提醒 → 注意, 记忆口诀 → 要点). A kind
 * the layout has no look for keeps the document's own; one in the document's default look, or in a look `previous`
 * gave it, takes the layout's default. Kinds of question find their class by name the same way. Numbering by the title
 * (例1, 例2) belongs to the boxes as much as to the look, so it stays as it was. `previous` is the layout the document
 * is in, for its body text (see `chalkLeeLayoutAppliedBody`) and for what looks were its. `restore` takes the document
 * back to the layout it is in: what was set since goes, also where the layout says nothing, and only the names and the
 * looks given to one block or question alone stay.
 */
export function applyChalkLeeLayout(document: ChalkLeeDocument, given: ChalkLeeLayout, was?: ChalkLeeLayout, onTaken?: (taken: ChalkLeeStylesTaken) => void, restore = false): ChalkLeeDocument {
  return documentInLayout(document, given, was, restore, "copy", onTaken);
}

/** The editor reads this result as immutable. Unchanged blocks keep their
 * identities so a change of look can reuse their existing editor nodes. */
export function chalkLeeEditorDocumentInLayout(document: ChalkLeeDocument, given: ChalkLeeLayout, mode: "preview" | "apply",
  was?: ChalkLeeLayout, restore = false): ChalkLeeDocument {
  return documentInLayout(document, given, was, restore, mode);
}

function documentInLayout(document: ChalkLeeDocument, given: ChalkLeeLayout, was: ChalkLeeLayout | undefined, restore: boolean,
  mode: "copy" | "preview" | "apply", onTaken?: (taken: ChalkLeeStylesTaken) => void): ChalkLeeDocument {
  const layout = chalkLeeLayoutNow(given), previous = was && chalkLeeLayoutNow(was);
  const next: ChalkLeeDocument = mode === "copy" ? structuredClone(document) : {
    ...document, appearance: structuredClone(document.appearance),
    content: { ...document.content, content: document.content.content.map((node, index) => {
      if (mode === "apply" && index === 0 && node.type === "heading") return structuredClone(node);
      if (node.type === "box") return { ...node, attrs: { ...node.attrs } };
      if ((node.type === "question" || node.type === "questionGroup") && node.attrs.ownLook?.boxStyleRef)
        return { ...node, attrs: { ...node.attrs, ownLook: { ...node.attrs.ownLook } } };
      return node;
    }) }
  };
  if (mode !== "preview") {
    withoutPlainTitleLook(next);
    alignTitleAs(next, layout, previous);
  }
  const before = document.appearance;
  const styles = structuredClone(layout.boxStyles ?? {});
  const defaultRef = layout.boxStyleRef && styles[layout.boxStyleRef] ? layout.boxStyleRef : undefined;
  const after = { boxStyles: styles, defaults: { ...next.appearance.defaults, boxStyleRef: defaultRef } };
  for (const node of next.content.content) {
    if (node.type !== "box") continue;
    const current = chalkLeeDocumentBoxStyle(before, node.attrs.styleRef);
    const label = typeof node.attrs.label === "string" ? node.attrs.label : current.frame?.label ?? "";
    const kind = chalkLeeBoxKindWord(node.attrs, current.frame?.label);
    const own = ownBoxStyle(before, node.attrs.styleRef, previous);
    // One looking as another kind of the template does (a 方法 drawn as 注意) goes on looking as that kind.
    let ref = chalkLeeBoxStyleForKind(styles, defaultRef, node.attrs.ownStyle ? own ? "" : chalkLeeBoxTitleWord(current.frame?.label ?? "") : kind)
      ?? (!restore && node.attrs.styleRef && styles[node.attrs.styleRef] && !(node.attrs.ownStyle && own) ? node.attrs.styleRef : undefined);
    // A look set on this block alone stays its own in any template.
    if (!ref && own && (node.attrs.ownStyle || !restore && (trimmed(label) || node.attrs.kind))) ref = keptStyle(styles, node.attrs.styleRef!, own);
    if (node.attrs.ownStyle && ref === (chalkLeeBoxStyleForKind(styles, defaultRef, kind) ?? defaultRef)) delete node.attrs.ownStyle;
    const numbering = chalkLeeFrameNumbering(current.frame);
    if (numbering && !sameChalkLeeValue(chalkLeeFrameNumbering(chalkLeeDocumentBoxStyle(after, ref).frame) ?? {}, numbering)) ref = numberedCopy(styles, ref ?? defaultRef, numbering);
    if (ref) node.attrs.styleRef = ref;
    else delete node.attrs.styleRef;
    // The title is the teacher's; it stays even when the new style would show another one.
    const style = chalkLeeDocumentBoxStyle(after, ref);
    if (typeof node.attrs.label !== "string" && trimmed(style.frame?.label) !== trimmed(label)) node.attrs.label = label;
    // Knowledge can always be told from 正文: where the new look draws neither a line nor a fill, it prints its name.
    if (node.attrs.kind && !trimmed(label) && chalkLeeBoxGroup(kind) === "knowledge" && !chalkLeeBoxStyleShows(style)) node.attrs.label = kind;
  }
  // A frame given to one question alone stays its own in any template.
  for (const node of next.content.content) {
    if (node.type !== "question" && node.type !== "questionGroup" || !node.attrs.ownLook?.boxStyleRef) continue;
    const frame = before.boxStyles?.[node.attrs.ownLook.boxStyleRef];
    if (frame) node.attrs.ownLook.boxStyleRef = keptStyle(styles, node.attrs.ownLook.boxStyleRef, frame);
    else delete node.attrs.ownLook.boxStyleRef;
  }
  const appearance = next.appearance;
  // Nothing on the paper shows them: a preview has no need of what is put away.
  const designed = mode === "preview" ? undefined
    : chalkLeeDesignedLooksInTemplate(before.designedLooks, { ...before, css: before.design?.css }, previous && { ...previous, css: previous.design?.css }, layout.designedLooks);
  if (designed) appearance.designedLooks = structuredClone(designed);
  if (layout.design?.css.trim()) appearance.design = { ...layout.design, name: layout.name };
  // 无 leaves no name: the document is in no template, as one that never took any.
  else if (layout.name && !CHALKLEE_RESERVED_LAYOUT_NAMES.includes(layout.name)) appearance.design = { name: layout.name, css: "" };
  else delete appearance.design;
  // A template's own paper geometry (facing-page margins, columns, broadsheet size) returns to standard when switching
  // away, unless the teacher changed it since, so a workbook or two-column broadsheet does not stick onto the next look.
  if (previous?.page) {
    const was = previous.page, standard = CHALKLEE_STANDARD_APPEARANCE.page, marginsPt = { ...appearance.page.marginsPt };
    if (was.marginsPt) for (const side of ["top", "right", "bottom", "left"] as const) if (was.marginsPt[side] !== undefined && marginsPt[side] === was.marginsPt[side]) marginsPt[side] = standard.marginsPt[side];
    appearance.page = { ...appearance.page, marginsPt };
    if (was.differentOddEven && appearance.page.differentOddEven) delete appearance.page.differentOddEven;
    if (was.columnCount !== undefined && appearance.page.columnCount === was.columnCount) delete appearance.page.columnCount;
    if (was.columnGapPt !== undefined && appearance.page.columnGapPt === was.columnGapPt) delete appearance.page.columnGapPt;
    if (was.columnRule !== undefined && sameChalkLeeValue(appearance.page.columnRule, was.columnRule)) delete appearance.page.columnRule;
    if (was.titleAcrossColumns && (appearance.page.columnCount ?? 1) <= 1) delete appearance.page.titleAcrossColumns;
    if (was.size !== undefined && appearance.page.size === was.size) appearance.page.size = standard.size;
    if (was.orientation !== undefined && appearance.page.orientation === was.orientation) appearance.page.orientation = standard.orientation;
  }
  // A template in columns says where its title stands, one saved without a word of it in its column.
  if ((layout.page?.columnCount ?? 1) > 1) delete appearance.page.titleAcrossColumns;
  if (layout.page) appearance.page = { ...appearance.page, ...structuredClone(layout.page), marginsPt: { ...appearance.page.marginsPt, ...layout.page.marginsPt } };
  appearance.body = chalkLeeLayoutAppliedBody(appearance.body, layout, previous);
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
  // A template that draws its tables its own way brings that; one that says nothing leaves the document's own, though
  // not the last template's.
  if (layout.tableStyle) appearance.tableStyle = { ...layout.tableStyle };
  else if (restore || previous?.tableStyle && sameChalkLeeValue(appearance.tableStyle, previous.tableStyle)) delete appearance.tableStyle;
  // 密封线 and 水印 are the paper's own and stay; every other drawing on the page is the look's.
  const keptDecorations = chalkLeeDecorationsKeepingMarks(before.pageDecorations, layout.pageDecorations);
  // A template may leave no room beside its columns. In that case retain the existing paper geometry.
  if (keptDecorations.some(isChalkLeeSeal)) appearance.page = chalkLeePageWithSealRoom(appearance.page) ?? structuredClone(before.page);
  const decorations = chalkLeePaperMarksRedrawn(keptDecorations, appearance.page);
  if (decorations.length) appearance.pageDecorations = structuredClone(decorations);
  else delete appearance.pageDecorations;
  if (layout.hidePageDecorations) appearance.hidePageDecorations = true;
  else delete appearance.hidePageDecorations;
  // A contents page takes the template's look, as a table does; whether there is one is the document's.
  if (appearance.tableOfContents) {
    const contents = appearance.tableOfContents;
    if (layout.tableOfContentsStyle) contents.style = structuredClone(layout.tableOfContentsStyle);
    else if (restore || previous?.tableOfContentsStyle && sameChalkLeeValue(contents.style, previous.tableOfContentsStyle)) delete contents.style;
  }
  // How difficulties and citations are drawn comes along as the tables' look does; whether they print is the paper's.
  if (layout.difficultyStyle) appearance.difficultyStyle = { ...layout.difficultyStyle };
  else if (restore) delete appearance.difficultyStyle;
  if (layout.citationStyle) appearance.citationStyle = { ...layout.citationStyle };
  else if (restore) delete appearance.citationStyle;
  if (layout.answerBracket) appearance.answerBracket = layout.answerBracket;
  else if (restore || previous?.answerBracket && appearance.answerBracket === previous.answerBracket) delete appearance.answerBracket;
  if (layout.answerBracketWidth) appearance.answerBracketWidth = layout.answerBracketWidth;
  else if (restore || previous?.answerBracketWidth && appearance.answerBracketWidth === previous.answerBracketWidth) delete appearance.answerBracketWidth;
  if (layout.answersInStem) appearance.answersInStem = { ...layout.answersInStem };
  else if (restore || previous?.answersInStem && JSON.stringify(appearance.answersInStem) === JSON.stringify(previous.answersInStem)) delete appearance.answersInStem;
  if (layout.solutionLabels) appearance.solutionLabels = { ...layout.solutionLabels };
  else if (restore || previous?.solutionLabels && sameChalkLeeValue(appearance.solutionLabels, previous.solutionLabels)) delete appearance.solutionLabels;
  if (layout.subquestionSolutions) appearance.subquestionSolutions = layout.subquestionSolutions;
  else if (restore || previous?.subquestionSolutions && appearance.subquestionSolutions === previous.subquestionSolutions) delete appearance.subquestionSolutions;
  if (layout.mathFont) appearance.mathFont = layout.mathFont;
  else if (restore || previous?.mathFont && appearance.mathFont === previous.mathFont) delete appearance.mathFont;
  if (layout.mathLine) appearance.mathLine = layout.mathLine;
  else if (restore || previous?.mathLine && appearance.mathLine === previous.mathLine) delete appearance.mathLine;
  // A template's style sheet replaces the document's, and the hand-set formatting that would win over it goes with it,
  // so every paragraph shows the template the moment it is taken. A template without styles leaves the paragraphs as
  // they are: there would be nothing to put in place of what was taken off. Each kind of question takes the class the
  // template has for its name, keeping what it is called and prints.
  const own = restore ? chalkLeeStyleNames(appearance.styles) : appearance.styles;
  // A template that only frames classes (例题框) leaves the paragraphs' styles as they are, but for the headings its
  // CSS draws: each class it sets takes what it sets, the rest of the class staying the document's.
  const styled = Boolean(layout.styles && !chalkLeeStyleTableIsEmpty(layout.styles));
  const whole = styled && Boolean(Object.keys(layout.styles!.paragraphs ?? {}).length || Object.keys(layout.styles!.lists ?? {}).length);
  const classes = chalkLeeTakeClasses(next, styled && !whole ? withoutHeadingsDrawnBy(own, layout) : own, styled ? layout.styles : undefined, previous?.styles, whole);
  if (appearance.design?.css) appearance.design = { ...appearance.design, css: classes.css(appearance.design.css) };
  if (whole) {
    const table = withOwnRoles(withFramesOf(classes.table, styles), own, layout, previous)!;
    if (table) appearance.styles = table;
    else delete appearance.styles;
    if (mode === "preview") return next;
    const taken = chalkLeeTakeStyles(next, table);
    onTaken?.(taken.taken);
    return taken.document;
  }
  const kept = styled ? withStrongOf(withFramesOf(classes.table, styles), layout.styles, previous?.styles)
    : withOwnRoles(withFramesOf(chalkLeeClassesOnly(classes.table), styles), own, layout, previous);
  if (kept) appearance.styles = kept;
  else delete appearance.styles;
  return next;
}

/** The table with bold words as the template draws them; one saying nothing of them takes off only what the last gave. */
function withStrongOf(table: ChalkLeeStyleTable | undefined, taken: ChalkLeeStyleTable | undefined, previous: ChalkLeeStyleTable | undefined): ChalkLeeStyleTable | undefined {
  if (taken?.strong) return chalkLeeStyleTableWithStrong(table, structuredClone(taken.strong));
  return table?.strong && previous?.strong && sameChalkLeeValue(table.strong, previous.strong) ? chalkLeeStyleTableWithStrong(table, null) : table;
}

/** The table with nothing but its classes and their looks: what a template without styles of its own leaves a document. */
function chalkLeeClassesOnly(table: ChalkLeeStyleTable | undefined): ChalkLeeStyleTable | undefined {
  if (!table) return table;
  const kept: ChalkLeeStyleTable = { version: 1, paragraphs: Object.fromEntries(Object.entries(table.paragraphs).filter(([key]) => chalkLeeCategoryStyleKey(key) !== null)),
    ...table.categories ? { categories: table.categories } : {} };
  return chalkLeeStyleTableIsEmpty(kept) ? undefined : kept;
}

/**
 * The table with the document's own looks for its special paragraphs (说明, 引文) that the layout gives none, by its
 * style sheet or its CSS: a layout's 副标题 is its own, a 说明 it says nothing of stays as the teacher set it. A look the
 * layout the document was in gave it is that layout's, and goes with it.
 */
function withOwnRoles(table: ChalkLeeStyleTable | undefined, own: ChalkLeeStyleTable | undefined, layout: Pick<ChalkLeeLayout, "styles" | "design">, previous: ChalkLeeLayout | undefined): ChalkLeeStyleTable | undefined {
  const css = layout.design?.css ?? "";
  const kept = Object.entries(own?.paragraphs ?? {}).filter(([key, style]) => {
    const role = /^role\.(.+)$/.exec(key)?.[1];
    const given = previous?.styles?.paragraphs?.[key];
    return role && !layout.styles?.paragraphs?.[key] && !css.includes(`[data-role="${role}"]`) && !css.includes(`[data-pstyle="${key}"]`)
      && !(given && sameChalkLeeValue(given.look, style.look));
  });
  const paragraphs = { ...(table?.paragraphs ?? {}), ...Object.fromEntries(kept) };
  // A name the teacher gave (说明 → 提示) stays over whatever look the template has for it.
  let named = false;
  for (const [key, style] of Object.entries(own?.paragraphs ?? {})) {
    const role = /^role\.(.+)$/.exec(key)?.[1];
    const name = style.name?.trim();
    if (!role || !name || paragraphs[key]?.name === name || name === previous?.styles?.paragraphs?.[key]?.name || name === layout.styles?.paragraphs?.[key]?.name) continue;
    if (name === (CHALKLEE_ROLE_NAMES[role] ?? role)) continue;
    paragraphs[key] = { ...(paragraphs[key] ?? { id: key, look: {} }), name };
    named = true;
  }
  if (!kept.length && !named) return table;
  return { ...(table ?? { version: 1 }), paragraphs };
}

/**
 * The document's style sheet without the heading levels the template draws: set by hand under the last template, they
 * would win over this one, and the paper would not be what its thumbnail shows.
 */
function withoutHeadingsDrawnBy(own: ChalkLeeStyleTable | undefined, layout: Pick<ChalkLeeLayout, "design">): ChalkLeeStyleTable | undefined {
  if (!own?.paragraphs) return own;
  const kept = Object.entries(own.paragraphs).filter(([key]) => !/^h[1-6]$/.test(key) || !chalkLeeCssDeclarations(layout.design?.css, [key]).size);
  return kept.length === Object.keys(own.paragraphs).length ? own : { ...own, paragraphs: Object.fromEntries(kept) };
}

/** A class's frame is one of the template's box styles: one the template does not have is not drawn, so it goes. */
function withFramesOf(table: ChalkLeeStyleTable | undefined, boxStyles: Record<string, ChalkLeeBoxStyle>): ChalkLeeStyleTable | undefined {
  if (!table?.categories) return table;
  let changed = false;
  const categories = Object.fromEntries(Object.entries(table.categories).flatMap(([key, set]) => {
    if (!set?.boxStyleRef || boxStyles[set.boxStyleRef]) return [[key, set]];
    changed = true;
    const { boxStyleRef: _gone, ...rest } = set;
    return Object.keys(rest).length || Number(key) > 3 ? [[key, rest]] : [];
  }));
  if (!changed) return table;
  const next = { ...table, categories };
  return chalkLeeStyleTableIsEmpty(next) ? undefined : next;
}

/**
 * A layout's box style that numbers its boxes as a box did (例1, 变式1-1, 【例1】), or does not, beside the layout's
 * styles: the default one when no ref.
 */
/** The document's look for a box that is its own: not its default, and not one the layout it was in gave it. */
function ownBoxStyle(appearance: Pick<ChalkLeeAppearance, "boxStyles" | "defaults">, ref: string | undefined, previous: ChalkLeeLayout | undefined): ChalkLeeBoxStyle | undefined {
  const style = ref && ref !== appearance.defaults?.boxStyleRef ? appearance.boxStyles?.[ref] : undefined;
  if (!style || Object.values(previous?.boxStyles ?? {}).some(given => sameChalkLeeValue(given, style))) return undefined;
  return style;
}

/** The document's own box style put beside the layout's under its own key, or another where the layout uses that one. */
function keptStyle(styles: Record<string, ChalkLeeBoxStyle>, ref: string, style: ChalkLeeBoxStyle): string {
  let key = ref;
  for (let suffix = 2; styles[key] && !sameChalkLeeValue(styles[key], style); suffix++) key = `${ref}.${suffix}`;
  if (!styles[key]) styles[key] = structuredClone(style);
  return key;
}

function numberedCopy(styles: Record<string, ChalkLeeBoxStyle>, ref: string | undefined, numbering: ChalkLeeFrameNumbering) {
  const base = ref ? styles[ref] : undefined;
  const source = base ?? CHALKLEE_DEFAULT_BOX_STYLE;
  const style: ChalkLeeBoxStyle = { ...structuredClone(source), frame: chalkLeeFrameWithNumbering(source.frame, numbering) };
  const copy = chalkLeeStyleCopy(styles, ref ?? "box.default", style, numbering.numbered ? "numbered" : "unnumbered");
  if (copy.added) styles[copy.ref] = style;
  return copy.ref;
}

/** Shipped with the app and named by how they look, so any paper can take any of them. Teachers' own layouts follow. */
/** A template by its name where nothing beside it says it is one: 斜标模板; 我的模板 says so itself. */
export const chalkLeeTemplateCalled = (name: string) => /模板\s*$/.test(name) ? name : `${name}模板`;

export { CHALKLEE_BUILTIN_LAYOUT_GROUPS, CHALKLEE_BUILTIN_LAYOUTS, CHALKLEE_FORMER_LAYOUT_NAMES, CHALKLEE_NO_LAYOUT, CHALKLEE_RESERVED_LAYOUT_NAMES, chalkLeeBuiltinLayoutGroup, chalkLeeLayoutNameNow, type ChalkLeeBuiltinLayoutGroup } from "./builtinLayouts";
