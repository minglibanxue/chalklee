import { chalkLeeQuestionCategoryOf, chalkLeeStyleTableIsEmpty, type ChalkLeeAnswerBracketPlace, type ChalkLeeAppearance, type ChalkLeeBoxStyle, type ChalkLeeCover, type ChalkLeeDesignedLook, type ChalkLeeCitationStyle, type ChalkLeeTableStyle, type ChalkLeeDifficultyStyle, type ChalkLeeDocument, type ChalkLeeHeaderFooter, type ChalkLeeHeadingNumbering, type ChalkLeePageDecoration, type ChalkLeeQuestionNumbering, type ChalkLeeQuestionOwnLook, type ChalkLeeStyleTable, type ChalkLeeTableOfContents } from "@chalklee/format";
import { chalkLeeFrameAppearance } from "./questionAppearance";
import { isChalkLeeAnswerBracketPlace } from "../../../shared/document/answerBracket";
import { CHALKLEE_DEFAULT_BOX_STYLE } from "../../../shared/document/layouts";

export { CHALKLEE_DEFAULT_BOX_STYLE };

/**
 * Document-wide presentation the teacher or ChalkLee AI can change while the paper is open.
 * Held as a document attribute so these changes undo together with the content.
 */
export type ChalkLeeEditorLayout = {
  boxStyles: Record<string, ChalkLeeBoxStyle>;
  /** The named paragraph styles every paragraph resolves to, and the list looks beside them. */
  styles?: ChalkLeeStyleTable;
  boxStyleRef?: string;
  headerFooter?: ChalkLeeHeaderFooter;
  headingNumbering?: ChalkLeeHeadingNumbering;
  questionNumbering?: ChalkLeeQuestionNumbering;
  cover?: ChalkLeeCover;
  tableOfContents?: ChalkLeeTableOfContents;
  pageDecorations?: ChalkLeePageDecoration[];
  /** Keep the drawings but show only the seal and watermark. */
  hidePageDecorations?: boolean;
  /** The questions' citations are kept but not printed. */
  hideCitations?: boolean;
  /** How the tables are drawn; absent, as a thin grid headed by its first row. */
  tableStyle?: ChalkLeeTableStyle;
  /** How the citations are printed; absent, in （）. */
  citationStyle?: ChalkLeeCitationStyle;
  /** Where the bracket choice and 判断 questions are answered in is printed; absent, where the stem has it. */
  answerBracket?: ChalkLeeAnswerBracketPlace;
  /** The room inside it in characters; absent, as each is written. */
  answerBracketWidth?: number;
  answersInStem?: ChalkLeeAppearance["answersInStem"];
  solutionLabels?: ChalkLeeAppearance["solutionLabels"];
  /** `text`: letters and figures in formulas in the face of the words around them. */
  mathFont?: "text";
  mathLine?: "text";
  /** A group's subquestions have their answers and analyses under each; absent, together after the group. */
  subquestionSolutions?: "each";
  /** Each question's difficulty is printed after its number as ★. */
  showDifficulty?: boolean;
  /** How the difficulty is printed; absent, as ★. */
  difficultyStyle?: ChalkLeeDifficultyStyle;
  /** Chosen on the room the paper gives worked questions; absent, it follows the paper (see `autoAnswerSpaceStyle`). */
  answerSpaceStyle?: "blank" | "lines";
  /** Less or more of that room than the paper reckons; absent, as reckoned. */
  answerSpaceAmount?: "less" | "more";
  /** Where the paper's pictures and tables stand, chosen for all of them; absent, each as it is. */
  pictureAlign?: ChalkLeeBlockAlign;
  tableAlign?: ChalkLeeBlockAlign;
  /** Looks designed for this document that another took the place of (see `designedLooks`). */
  designedLooks?: ChalkLeeDesignedLook[];
  /** Template editing only: custom box-title matching keywords per sample box id; never written to `.chalklee` files. */
  templateBoxKeywords?: Record<string, string[]>;
};

/** Where a picture or a table stands across the line. */
export type ChalkLeeBlockAlign = "left" | "center" | "right";
export const isChalkLeeBlockAlign = (value: unknown): value is ChalkLeeBlockAlign => value === "left" || value === "center" || value === "right";

export function chalkLeeEditorLayout(document: ChalkLeeDocument): ChalkLeeEditorLayout {
  const { appearance } = document;
  return {
    boxStyles: structuredClone(appearance.boxStyles ?? {}),
    ...(appearance.styles && !chalkLeeStyleTableIsEmpty(appearance.styles) ? { styles: structuredClone(appearance.styles) } : {}),
    ...(appearance.defaults.boxStyleRef ? { boxStyleRef: appearance.defaults.boxStyleRef } : {}),
    ...(appearance.headerFooter ? { headerFooter: structuredClone(appearance.headerFooter) } : {}),
    ...(appearance.headingNumbering ? { headingNumbering: { ...appearance.headingNumbering } } : {}),
    ...(appearance.questionNumbering ? { questionNumbering: { ...appearance.questionNumbering } } : {}),
    ...(appearance.cover ? { cover: structuredClone(appearance.cover) } : {}),
    ...(appearance.tableOfContents ? { tableOfContents: structuredClone(appearance.tableOfContents) } : {}),
    ...(appearance.pageDecorations?.length ? { pageDecorations: structuredClone(appearance.pageDecorations) } : {}),
    ...(appearance.hidePageDecorations ? { hidePageDecorations: true } : {}),
    ...(appearance.hideCitations ? { hideCitations: true } : {}),
    ...(appearance.citationStyle ? { citationStyle: { ...appearance.citationStyle } } : {}),
    ...(isChalkLeeAnswerBracketPlace(appearance.answerBracket) ? { answerBracket: appearance.answerBracket } : {}),
    ...(appearance.answerBracketWidth ? { answerBracketWidth: appearance.answerBracketWidth } : {}),
    ...(appearance.answersInStem ? { answersInStem: { ...appearance.answersInStem } } : {}),
    ...(appearance.solutionLabels ? { solutionLabels: { ...appearance.solutionLabels } } : {}),
    ...(appearance.subquestionSolutions === "each" ? { subquestionSolutions: "each" as const } : {}),
    ...(appearance.mathFont === "text" ? { mathFont: "text" as const } : {}),
    ...(appearance.mathLine === "text" ? { mathLine: "text" as const } : {}),
    ...(appearance.tableStyle ? { tableStyle: { ...appearance.tableStyle } } : {}),
    ...(appearance.showDifficulty ? { showDifficulty: true } : {}),
    ...(appearance.difficultyStyle ? { difficultyStyle: { ...appearance.difficultyStyle } } : {}),
    ...(appearance.answerSpaceStyle === "lines" || appearance.answerSpaceStyle === "blank" ? { answerSpaceStyle: appearance.answerSpaceStyle } : {}),
    ...(appearance.answerSpaceAmount === "less" || appearance.answerSpaceAmount === "more" ? { answerSpaceAmount: appearance.answerSpaceAmount } : {}),
    ...(isChalkLeeBlockAlign(appearance.pictureAlign) ? { pictureAlign: appearance.pictureAlign } : {}),
    ...(isChalkLeeBlockAlign(appearance.tableAlign) ? { tableAlign: appearance.tableAlign } : {}),
    ...(appearance.designedLooks?.length ? { designedLooks: structuredClone(appearance.designedLooks) } : {})
  };
}

/** Write the editor's layout back into the document as the file stores it. */
export function withChalkLeeEditorLayout(document: ChalkLeeDocument, layout: ChalkLeeEditorLayout | null | undefined): ChalkLeeDocument {
  if (!layout) return document;
  const { boxStyles: _boxStyles, styles: _styles, headerFooter: _headerFooter, headingNumbering: _headingNumbering, questionNumbering: _questionNumbering, cover: _cover, tableOfContents: _tableOfContents, pageDecorations: _pageDecorations, hidePageDecorations: _hidePageDecorations, hideCitations: _hideCitations, mathFont: _mathFont, mathLine: _mathLine, citationStyle: _citationStyle, answerBracket: _answerBracket, answerBracketWidth: _answerBracketWidth, subquestionSolutions: _subquestionSolutions, answersInStem: _answersInStem, solutionLabels: _solutionLabels, tableStyle: _tableStyle, showDifficulty: _showDifficulty, difficultyStyle: _difficultyStyle, answerSpaceStyle: _answerSpaceStyle, answerSpaceAmount: _answerSpaceAmount, pictureAlign: _pictureAlign, tableAlign: _tableAlign, designedLooks: _designedLooks, ...appearance } = document.appearance;
  const { boxStyleRef: _boxStyleRef, ...defaults } = document.appearance.defaults;
  return {
    ...document,
    appearance: {
      ...appearance,
      defaults: { ...defaults, ...(layout.boxStyleRef && layout.boxStyles[layout.boxStyleRef] ? { boxStyleRef: layout.boxStyleRef } : {}) },
      ...(Object.keys(layout.boxStyles).length ? { boxStyles: layout.boxStyles } : {}),
      ...(layout.styles && !chalkLeeStyleTableIsEmpty(layout.styles) ? { styles: layout.styles } : {}),
      ...(layout.headerFooter ? { headerFooter: layout.headerFooter } : {}),
      ...(layout.headingNumbering ? { headingNumbering: layout.headingNumbering } : {}),
      ...(layout.questionNumbering && Object.keys(layout.questionNumbering).length ? { questionNumbering: layout.questionNumbering } : {}),
      ...(layout.cover ? { cover: layout.cover } : {}),
      ...(layout.tableOfContents ? { tableOfContents: layout.tableOfContents } : {}),
      ...(layout.pageDecorations?.length ? { pageDecorations: layout.pageDecorations } : {}),
      ...(layout.hidePageDecorations ? { hidePageDecorations: true } : {}),
      ...(layout.hideCitations ? { hideCitations: true } : {}),
      ...(layout.citationStyle && Object.keys(layout.citationStyle).length ? { citationStyle: layout.citationStyle } : {}),
      ...(layout.answerBracket ? { answerBracket: layout.answerBracket } : {}),
      ...(layout.answerBracketWidth ? { answerBracketWidth: layout.answerBracketWidth } : {}),
      ...(layout.answersInStem ? { answersInStem: layout.answersInStem } : {}),
      ...(layout.solutionLabels && Object.keys(layout.solutionLabels).length ? { solutionLabels: layout.solutionLabels } : {}),
      ...(layout.subquestionSolutions === "each" ? { subquestionSolutions: "each" as const } : {}),
      ...(layout.mathFont === "text" ? { mathFont: "text" as const } : {}),
      ...(layout.mathLine === "text" ? { mathLine: "text" as const } : {}),
      ...(layout.tableStyle && Object.keys(layout.tableStyle).length ? { tableStyle: layout.tableStyle } : {}),
      ...(layout.showDifficulty ? { showDifficulty: true } : {}),
      ...(layout.difficultyStyle && Object.keys(layout.difficultyStyle).length ? { difficultyStyle: layout.difficultyStyle } : {}),
      ...(layout.answerSpaceStyle === "lines" || layout.answerSpaceStyle === "blank" ? { answerSpaceStyle: layout.answerSpaceStyle } : {}),
      ...(layout.answerSpaceAmount === "less" || layout.answerSpaceAmount === "more" ? { answerSpaceAmount: layout.answerSpaceAmount } : {}),
      ...(isChalkLeeBlockAlign(layout.pictureAlign) ? { pictureAlign: layout.pictureAlign } : {}),
      ...(isChalkLeeBlockAlign(layout.tableAlign) ? { tableAlign: layout.tableAlign } : {}),
      ...(layout.designedLooks?.length ? { designedLooks: layout.designedLooks } : {})
    }
  };
}

/** The name of the style a box shows: its own if the document has it, otherwise the document's default. */
export function chalkLeeBoxStyleName(layout: ChalkLeeEditorLayout | null | undefined, styleRef: unknown): string | null {
  const styles = layout?.boxStyles ?? {};
  if (typeof styleRef === "string" && styles[styleRef]) return styleRef;
  return layout?.boxStyleRef && styles[layout.boxStyleRef] ? layout.boxStyleRef : null;
}

export function chalkLeeBoxStyle(layout: ChalkLeeEditorLayout | null | undefined, styleRef: unknown): ChalkLeeBoxStyle {
  const styles = layout?.boxStyles ?? {};
  return (typeof styleRef === "string" ? styles[styleRef] : undefined)
    ?? (layout?.boxStyleRef ? styles[layout.boxStyleRef] : undefined)
    ?? CHALKLEE_DEFAULT_BOX_STYLE;
}

/** Runtime attributes for a box node view; never written to the file. */
export function chalkLeeBoxAppearance(layout: ChalkLeeEditorLayout | null | undefined, styleRef: unknown) {
  return chalkLeeBoxStyleAppearance(chalkLeeBoxStyle(layout, styleRef));
}

/** Runtime attributes for one box style, also for a style only previewed on a box. */
export function chalkLeeBoxStyleAppearance(style: ChalkLeeBoxStyle) {
  // A box always has a frame so its title has a place, even when a style only sets a border.
  const withFrame: ChalkLeeBoxStyle = style.frame ? style : { ...style, frame: { label: "", design: "line", labelPosition: "top-left", labelStyle: "plain" } };
  return chalkLeeFrameAppearance(withFrame);
}

/**
 * The frame look a class of questions has (例题 in a frame), or null for a class without one. 一类 may have one too:
 * each question boxed, its number still before its stem.
 */
export function chalkLeeClassFrameName(layout: ChalkLeeEditorLayout | null | undefined, category: unknown): string | null {
  const kind = chalkLeeQuestionCategoryOf(category);
  const ref = layout?.styles?.categories?.[String(kind)]?.boxStyleRef;
  return ref && layout?.boxStyles?.[ref] ? ref : null;
}

/** The frame a question draws: its own, none when it is said to have none, or its class's. */
export function chalkLeeQuestionFrameName(layout: ChalkLeeEditorLayout | null | undefined, category: unknown, ownLook: unknown): string | null {
  const own = (ownLook as ChalkLeeQuestionOwnLook | null | undefined)?.boxStyleRef;
  return own === "" ? null : own && layout?.boxStyles?.[own] ? own : chalkLeeClassFrameName(layout, category);
}

/** What a question of a framed class draws: its frame's look and the style it is named by; null when it has none. */
export type ChalkLeeClassFrame = { name: string; style: Record<string, string | number>; frame: NonNullable<ReturnType<typeof chalkLeeBoxStyleAppearance>["runtimeFrame"]> };

export function chalkLeeClassFrame(layout: ChalkLeeEditorLayout | null | undefined, category: unknown, ownLook?: unknown): ChalkLeeClassFrame | null {
  const name = chalkLeeQuestionFrameName(layout, category, ownLook);
  if (!name) return null;
  const { runtimeStyle, runtimeFrame } = chalkLeeBoxStyleAppearance(layout!.boxStyles[name]);
  return runtimeFrame ? { name, style: runtimeStyle as Record<string, string | number>, frame: runtimeFrame } : null;
}

/** The effective title of a box: its own, otherwise its style's. */
export function chalkLeeBoxLabel(layout: ChalkLeeEditorLayout | null | undefined, attrs: { styleRef?: unknown; label?: unknown }) {
  return typeof attrs.label === "string" ? attrs.label : chalkLeeBoxStyle(layout, attrs.styleRef).frame?.label ?? "";
}
