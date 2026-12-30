import type { EditorState } from "@tiptap/pm/state";
import { chalkLeeDesignTableRules, type ChalkLeeDesignedLook } from "@chalklee/format";
import {
  CHALKLEE_COVER_FIELD_MAX_LENGTH, CHALKLEE_DEFAULT_HEADER_FOOTER, CHALKLEE_RUNNING_SLOTS, CHALKLEE_TOC_TITLE, CHALKLEE_TOC_TITLE_MAX_LENGTH, chalkLeeTitleText, chalkLeeHeaderFooter, chalkLeeRunningLineVisible,
  type ChalkLeeRunningSlot, type ChalkLeeRunningText,
  type ChalkLeeCover, type ChalkLeeCoverField, type ChalkLeeCoverStyle, type ChalkLeeCitationStyle, type ChalkLeeTableStyle, type ChalkLeeDifficultyStyle, type ChalkLeeHeaderFooter, type ChalkLeePageNumberStyle, type ChalkLeeRunningLine, type ChalkLeeRunningLineStyle,
  chalkLeeDesignNumberRules, type ChalkLeeDesign, type ChalkLeePageAppearance, type ChalkLeePageDecoration, type ChalkLeeQuestionNumbering, type ChalkLeeTableOfContents, type ChalkLeeTableOfContentsStyle
} from "@chalklee/format";
import {
  chalkLeeHasHeaderGround, chalkLeeHasPageDecoration, chalkLeePageWithSealRoom, chalkLeePaperMarks, chalkLeePaperMarksRedrawn, chalkLeePaperWithDecorationPreset, chalkLeeSealOf, chalkLeeWatermarkOf, chalkLeeWithPaperMarks, chalkLeeWithSeal, chalkLeeWithWatermark,
  type ChalkLeeSeal, type ChalkLeeWatermark
} from "../../../shared/document/paperMarks";
import { chalkLeeWithPageDecoration, type ChalkLeeDecorationChange } from "../../../shared/document/pagePictures";
import { chalkLeeLookPalette } from "../../../shared/document/palettes";
import { chalkLeeDifficultyStyleSettled } from "../../../shared/document/printedDifficulty";
import { chalkLeeCitationStyleSettled } from "../../../shared/document/citation";
import { chalkLeeDesignWithTableRules } from "../../../shared/document/designedLooks";
import { chalkLeeTableStyleSettled } from "../../../shared/document/tableLooks";
import { putAwayDesigned } from "./documentLooks";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

/** Cover, contents, header, footer and the questions' citations and difficulty: what a teacher turns on or off for the paper itself. */
export type ChalkLeePaperElements = {
  cover: ChalkLeeCover | null; tableOfContents: ChalkLeeTableOfContents | null; header: boolean; footer: boolean;
  citations: boolean;
  difficulty: boolean;
  /** Those no question of the document has yet, so turned on they print nothing. */
  none?: readonly ("citations" | "difficulty")[];
  /** 密封线, and the words of a 水印 (empty for none or a picture). */
  seal: boolean;
  watermark: string;
  watermarkImage: boolean;
  /** Null until a drawing is chosen. False keeps the drawings for later. */
  decoration: boolean | null;
};
/** Empty words take off a watermark of either kind. */
export type ChalkLeePaperElementsPatch = Partial<Omit<ChalkLeePaperElements, "none" | "watermarkImage" | "decoration">> & { decoration?: boolean };

/** A header turned on names the document at its left; a footer counts the pages as documents do by default. */
const STANDARD_HEADER = { left: "{title}" };

export function chalkLeePaperElements(layout: ChalkLeeEditorLayout | null | undefined): ChalkLeePaperElements {
  const headerFooter = chalkLeeHeaderFooter({ headerFooter: layout?.headerFooter });
  return {
    cover: layout?.cover ?? null,
    tableOfContents: layout?.tableOfContents ?? null,
    header: chalkLeeRunningLineVisible(headerFooter.header),
    footer: chalkLeeRunningLineVisible(headerFooter.footer),
    citations: !layout?.hideCitations,
    difficulty: Boolean(layout?.showDifficulty),
    decoration: chalkLeeHasPageDecoration(layout?.pageDecorations) ? !layout?.hidePageDecorations : null,
    ...chalkLeePaperMarks(layout?.pageDecorations)
  };
}

/** One undoable step. */
export function chalkLeePaperElementsTransaction(state: EditorState, patch: ChalkLeePaperElementsPatch) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const current = chalkLeePaperElements(layout);
  const next: ChalkLeeEditorLayout = { ...layout };
  let changed = false;
  if ((patch.header !== undefined && patch.header !== current.header) || (patch.footer !== undefined && patch.footer !== current.footer)) {
    const headerFooter: ChalkLeeHeaderFooter = { ...chalkLeeHeaderFooter({ headerFooter: layout.headerFooter }) };
    if (patch.header !== undefined && patch.header !== current.header) {
      if (patch.header) headerFooter.header = { ...headerFooter.header, ...STANDARD_HEADER };
      else delete headerFooter.header;
    }
    if (patch.footer !== undefined && patch.footer !== current.footer) {
      if (patch.footer) headerFooter.footer = { ...headerFooter.footer, ...CHALKLEE_DEFAULT_HEADER_FOOTER.footer };
      else delete headerFooter.footer;
    }
    // Back to exactly the default footer: follow the standard again rather than keep a copy.
    if (JSON.stringify(headerFooter) === JSON.stringify(CHALKLEE_DEFAULT_HEADER_FOOTER)) delete next.headerFooter;
    else next.headerFooter = headerFooter;
    changed = true;
  }
  if (patch.cover !== undefined && JSON.stringify(patch.cover) !== JSON.stringify(current.cover)) {
    if (patch.cover) next.cover = structuredClone(patch.cover);
    else delete next.cover;
    changed = true;
  }
  if (patch.tableOfContents !== undefined && JSON.stringify(patch.tableOfContents) !== JSON.stringify(current.tableOfContents)) {
    if (patch.tableOfContents) next.tableOfContents = structuredClone(patch.tableOfContents);
    else delete next.tableOfContents;
    changed = true;
  }
  if (patch.citations !== undefined && patch.citations !== current.citations) {
    if (patch.citations) delete next.hideCitations;
    else next.hideCitations = true;
    changed = true;
  }
  if (patch.difficulty !== undefined && patch.difficulty !== current.difficulty) {
    if (patch.difficulty) next.showDifficulty = true;
    else delete next.showDifficulty;
    changed = true;
  }
  if (patch.decoration !== undefined && current.decoration !== null && patch.decoration !== current.decoration) {
    if (patch.decoration) delete next.hidePageDecorations;
    else next.hidePageDecorations = true;
    changed = true;
  }
  const marks = { ...(patch.seal !== undefined && patch.seal !== current.seal ? { seal: patch.seal } : {}), ...(patch.watermark !== undefined && (patch.watermark.trim() !== current.watermark || !patch.watermark.trim() && current.watermarkImage) ? { watermark: patch.watermark } : {}) };
  const transaction = state.tr;
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  if (Object.keys(marks).length && page) {
    const target = marks.seal ? chalkLeePageWithSealRoom(page) : page;
    if (!target) return null;
    if (target !== page) transaction.setDocAttribute("runtimePage", target);
    const before = target === page ? layout.pageDecorations : chalkLeePaperMarksRedrawn(layout.pageDecorations, target);
    const decorations = chalkLeeWithPaperMarks(before, target, marks);
    if (decorations.length) next.pageDecorations = decorations;
    else delete next.pageDecorations;
    changed = true;
  }
  if (!changed) return null;
  return transaction.setDocAttribute("runtimeLayout", next);
}

/** A cover, contents, header, footer, seal, watermark, the page's 装饰, or the questions' citations or difficulty, selected to show its own panel. */
export type ChalkLeePaperElement = "cover" | "toc" | "header" | "footer" | "seal" | "watermark" | "decoration" | "citations" | "difficulty";

/** A look shown on the paper while its thumbnail is pointed at; never written to the document. */
export type ChalkLeePaperStylePreview =
  | { element: "header" | "footer"; style: ChalkLeeRunningLineStyle }
  | { element: "cover"; style: ChalkLeeCoverStyle }
  | { element: "toc"; style: ChalkLeeTableOfContentsStyle }
  | { element: "seal" | "watermark" | "decoration"; decorations: ChalkLeePageDecoration[] }
  | { element: "questionNumbering"; style: ChalkLeeQuestionNumbering }
  | { element: "citations"; style: ChalkLeeCitationStyle | undefined }
  | { element: "tables"; style: ChalkLeeTableStyle | undefined }
  | { element: "difficulty"; style: ChalkLeeDifficultyStyle | undefined };

/** The layout as the paper shows it, with a previewed look in place of the element's own. */
export function chalkLeeLayoutWithPaperPreview(layout: ChalkLeeEditorLayout, preview: ChalkLeePaperStylePreview | null): ChalkLeeEditorLayout {
  if (!preview) return layout;
  if (preview.element === "questionNumbering") return { ...layout, questionNumbering: preview.style };
  if (preview.element === "difficulty") return { ...layout, difficultyStyle: preview.style };
  if (preview.element === "citations") return { ...layout, citationStyle: preview.style };
  if (preview.element === "tables") return { ...layout, tableStyle: preview.style };
  if ("decorations" in preview) return { ...layout, pageDecorations: preview.decorations };
  if (preview.element === "cover") return layout.cover ? { ...layout, cover: withCoverStyle(layout.cover, preview.style) } : layout;
  if (preview.element === "toc") return layout.tableOfContents ? { ...layout, tableOfContents: withTocStyle(layout.tableOfContents, preview.style) } : layout;
  const headerFooter = chalkLeeHeaderFooter({ headerFooter: layout.headerFooter });
  const line = headerFooter[preview.element];
  if (!chalkLeeRunningLineVisible(line)) return layout;
  return { ...layout, headerFooter: { ...headerFooter, [preview.element]: withRunningStyle(line, preview.style) } };
}

/** How the questions' difficulty is printed, as chosen; the standard ★ in the words' colour takes it off the document. */
/**
 * The tables in another look, colour or header, one undoable step; the standard grid leaves nothing behind. What the
 * document's own CSS drew them with is put away, or drawn again where `designed` is given.
 */
export function chalkLeeTableStyleTransaction(state: EditorState, style: ChalkLeeTableStyle | undefined, designed?: ChalkLeeDesignedLook) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const settled = chalkLeeTableStyleSettled(designed ? designed.tableStyle : style);
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null, own = chalkLeeDesignTableRules(design?.css).own;
  const css = own || designed ? chalkLeeDesignWithTableRules(design?.css, designed?.css ?? "") : design?.css ?? "";
  if (css === (design?.css ?? "") && JSON.stringify(settled) === JSON.stringify(chalkLeeTableStyleSettled(layout.tableStyle))) return null;
  const { tableStyle: _old, ...rest } = layout;
  const transaction = state.tr.setDocAttribute("runtimeLayout", settled ? { ...rest, tableStyle: settled } : rest);
  if (css !== (design?.css ?? "")) {
    transaction.setDocAttribute("runtimeDesign", css || design?.name ? { ...(design?.name ? { name: design.name } : {}), css } : null);
    putAwayDesigned(transaction, state, ["tables"]);
  }
  return transaction;
}

/** The citations in another look or colour, one undoable step; the standard brackets leave nothing behind. */
export function chalkLeeCitationStyleTransaction(state: EditorState, style: ChalkLeeCitationStyle | undefined) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const settled = chalkLeeCitationStyleSettled(style);
  if (JSON.stringify(settled) === JSON.stringify(chalkLeeCitationStyleSettled(layout.citationStyle))) return null;
  const { citationStyle: _old, ...rest } = layout;
  return state.tr.setDocAttribute("runtimeLayout", settled ? { ...rest, citationStyle: settled } : rest);
}

export function chalkLeeDifficultyStyleTransaction(state: EditorState, style: ChalkLeeDifficultyStyle | undefined) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const settled = chalkLeeDifficultyStyleSettled(style);
  if (JSON.stringify(settled) === JSON.stringify(chalkLeeDifficultyStyleSettled(layout.difficultyStyle))) return null;
  const { difficultyStyle: _old, ...rest } = layout;
  return state.tr.setDocAttribute("runtimeLayout", settled ? { ...rest, difficultyStyle: settled } : rest);
}

/** The paper's drawings with its seal set as asked, for a look shown on the paper or chosen; none without a seal. */
export function chalkLeeSealDecorations(state: EditorState, seal: Partial<ChalkLeeSeal>): ChalkLeePageDecoration[] | null {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  if (!layout || !page || !chalkLeeSealOf(layout.pageDecorations)) return null;
  return chalkLeeWithSeal(layout.pageDecorations, page, seal);
}

/** One undoable step that changes how the seal is drawn: its look, what it asks for, its colour, its pages. */
export function chalkLeeSealTransaction(state: EditorState, seal: Partial<ChalkLeeSeal>) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const decorations = chalkLeeSealDecorations(state, seal);
  if (!layout || !decorations || JSON.stringify(decorations) === JSON.stringify(layout.pageDecorations)) return null;
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, pageDecorations: decorations });
}

/** One undoable step that changes the watermark: its words or picture, place, size, angle, depth or pages. */
export function chalkLeeWatermarkTransaction(state: EditorState, change: Partial<ChalkLeeWatermark>) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  if (!layout || !page || !chalkLeeWatermarkOf(layout.pageDecorations) && change.kind !== "image") return null;
  const decorations = chalkLeeWithWatermark(layout.pageDecorations, page, change);
  if (JSON.stringify(decorations) === JSON.stringify(layout.pageDecorations ?? [])) return null;
  const next = { ...layout };
  if (decorations.length) next.pageDecorations = decorations;
  else delete next.pageDecorations;
  return state.tr.setDocAttribute("runtimeLayout", next);
}

/**
 * One undoable step on what is drawn on the page: a new 装饰 picture added at the end (no index), the picture at the
 * index set as asked, or, with nothing asked, the drawing at the index taken off.
 */
export function chalkLeePageDecorationTransaction(state: EditorState, index: number | null, change: ChalkLeeDecorationChange | null) {
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  return page ? withPageDecorations(state, decorations => chalkLeeWithPageDecoration(decorations, page, index, change)) : null;
}

/** The page and its drawings with a built-in decoration added in the document's colours, or taken off. */
function decorationPresetToggled(state: EditorState, id: string) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  if (!layout || !page) return null;
  return chalkLeePaperWithDecorationPreset(layout.pageDecorations, page, id, chalkLeeLookPalette((state.doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css, { exact: true }));
}

/** For a preview, drawn on the page as it is: a note column in the margin it has before it makes room there. */
export function chalkLeeDecorationPresetDecorations(state: EditorState, id: string): ChalkLeePageDecoration[] | null {
  const next = decorationPresetToggled(state, id), page = state.doc.attrs.runtimePage as ChalkLeePageAppearance;
  return next ? next.page === page ? next.decorations : chalkLeePaperMarksRedrawn(next.decorations, page) : null;
}

/** One undoable step that adds a built-in decoration, or takes it off where it is drawn, with the margin a note column needs. */
export function chalkLeeDecorationPresetTransaction(state: EditorState, id: string) {
  const next = decorationPresetToggled(state, id);
  if (!next) return null;
  const transaction = state.tr;
  if (next.page !== state.doc.attrs.runtimePage) transaction.setDocAttribute("runtimePage", next.page);
  const done = withPageDecorations(state, () => next.decorations, transaction);
  // The header's words go white and bold on a band drawn under them, and back to the usual colour when it goes.
  const layout = done && transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const line = layout?.headerFooter?.header;
  const was = chalkLeeHasHeaderGround((state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.pageDecorations);
  const now = chalkLeeHasHeaderGround(layout?.pageDecorations);
  if (!layout || !line || !chalkLeeRunningLineVisible(line) || was === now) return done;
  const style: ChalkLeeRunningLineStyle = now ? { ...line.style, color: "#ffffff", fontWeight: "bold" } : { ...line.style };
  if (!now && style.color?.toLowerCase() === "#ffffff") delete style.color;
  return transaction.setDocAttribute("runtimeLayout", { ...layout, headerFooter: { ...layout.headerFooter, header: { ...line, style } } });
}

function withPageDecorations(state: EditorState, change: (decorations: readonly ChalkLeePageDecoration[] | undefined) => ChalkLeePageDecoration[], transaction = state.tr) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const decorations = change(layout.pageDecorations);
  if (JSON.stringify(decorations) === JSON.stringify(layout.pageDecorations ?? [])) return null;
  const next = { ...layout };
  if (decorations.length) next.pageDecorations = decorations;
  else delete next.pageDecorations;
  return transaction.setDocAttribute("runtimeLayout", next);
}

/** One undoable step that gives a header or footer a new look; its words stay as they are. */
export function chalkLeeRunningStyleTransaction(state: EditorState, place: "header" | "footer", style: ChalkLeeRunningLineStyle) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const headerFooter = chalkLeeHeaderFooter({ headerFooter: layout.headerFooter });
  const line = headerFooter[place];
  if (!chalkLeeRunningLineVisible(line)) return null;
  const next = withRunningStyle(line, style);
  if (JSON.stringify(next) === JSON.stringify(line)) return null;
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, headerFooter: { ...headerFooter, [place]: next } });
}

/**
 * One undoable step that numbers every question of the document another way. What the document's CSS drew the numbers
 * with is put away, so the chosen look shows as it is; 例题 and the other classes keep how theirs are drawn.
 */
export function chalkLeeQuestionNumberingTransaction(state: EditorState, numbering: ChalkLeeQuestionNumbering) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const css = chalkLeeDesignNumberRules(design?.css, 1).rest;
  const sameNumbers = JSON.stringify(layout.questionNumbering ?? {}) === JSON.stringify(numbering);
  const sameCss = css === (design?.css ?? "");
  if (sameNumbers && sameCss) return null;
  const transaction = state.tr;
  if (!sameNumbers) {
    const { questionNumbering: _questionNumbering, ...rest } = layout;
    transaction.setDocAttribute("runtimeLayout", Object.keys(numbering).length ? { ...rest, questionNumbering: { ...numbering } } : rest);
  }
  if (!sameCss) {
    transaction.setDocAttribute("runtimeDesign", css.trim() || design?.name ? { ...(design?.name ? { name: design.name } : {}), css } : null);
    putAwayDesigned(transaction, state, ["number.1"]);
  }
  return transaction;
}

/** One undoable step that hides the header and footer on the first page, or shows them there again. */
export function chalkLeeRunningFirstPageTransaction(state: EditorState, hidden: boolean) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const headerFooter: ChalkLeeHeaderFooter = { ...chalkLeeHeaderFooter({ headerFooter: layout.headerFooter }) };
  if (Boolean(headerFooter.differentFirstPage) === hidden) return null;
  if (hidden) headerFooter.differentFirstPage = true;
  else delete headerFooter.differentFirstPage;
  const next: ChalkLeeEditorLayout = { ...layout };
  if (JSON.stringify(headerFooter) === JSON.stringify(CHALKLEE_DEFAULT_HEADER_FOOTER)) delete next.headerFooter;
  else next.headerFooter = headerFooter;
  return state.tr.setDocAttribute("runtimeLayout", next);
}

/** One undoable step that draws a header's or footer's page number plainly or in a badge, keeping its look otherwise. */
export function chalkLeePageNumberTransaction(state: EditorState, place: "header" | "footer", pageNumber: ChalkLeePageNumberStyle | null) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const headerFooter = chalkLeeHeaderFooter({ headerFooter: layout.headerFooter });
  const line = headerFooter[place];
  if (!chalkLeeRunningLineVisible(line)) return null;
  const style: ChalkLeeRunningLineStyle = { ...line.style };
  if (pageNumber) style.pageNumber = pageNumber;
  else delete style.pageNumber;
  const next: ChalkLeeRunningLine = { ...line, style };
  if (!Object.keys(style).length) delete next.style;
  if (JSON.stringify(next) === JSON.stringify(line)) return null;
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, headerFooter: { ...headerFooter, [place]: next } });
}

/** The slot of a header's or footer's text that writes the page number; none where it writes none. */
export function chalkLeePageNumberSlot(line: ChalkLeeRunningText | undefined): ChalkLeeRunningSlot | null {
  return CHALKLEE_RUNNING_SLOTS.find(slot => /\{page\}/.test(line?.[slot] ?? "")) ?? null;
}

/**
 * One undoable step that moves the page number of a header or footer: the text writing it goes to `slot`, trading
 * places with what is there. A book's own even-page text moves the facing way, so the number stays at the same edge.
 */
export function chalkLeePageNumberPlaceTransaction(state: EditorState, place: "header" | "footer", slot: ChalkLeeRunningSlot) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const headerFooter = chalkLeeHeaderFooter({ headerFooter: layout.headerFooter });
  const line = headerFooter[place];
  if (!chalkLeeRunningLineVisible(line)) return null;
  const moved = <T extends ChalkLeeRunningText>(text: T, to: ChalkLeeRunningSlot): T => {
    const from = chalkLeePageNumberSlot(text);
    if (!from || from === to) return text;
    const next = { ...text }, there = text[to];
    next[to] = text[from];
    if (there) next[from] = there;
    else delete next[from];
    return next;
  };
  const evenPlace = place === "header" ? "evenHeader" : "evenFooter", even = headerFooter[evenPlace];
  const facing: ChalkLeeRunningSlot = slot === "left" ? "right" : slot === "right" ? "left" : slot;
  const next: ChalkLeeHeaderFooter = { ...headerFooter, [place]: moved(line, slot), ...even ? { [evenPlace]: moved(even, facing) } : {} };
  if (JSON.stringify(next) === JSON.stringify(headerFooter)) return null;
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, headerFooter: next });
}

/** One undoable step that gives the cover a new look; its words stay. */
export function chalkLeeCoverStyleTransaction(state: EditorState, style: ChalkLeeCoverStyle) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout?.cover) return null;
  const next = withCoverStyle(layout.cover, style);
  if (JSON.stringify(next) === JSON.stringify(layout.cover)) return null;
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, cover: next });
}

/**
 * One undoable step that changes a cover's words. The title follows the document title until it is changed
 * here, and again once it is set back to it; an emptied field is no longer shown.
 */
export function chalkLeeCoverFieldTransaction(state: EditorState, field: ChalkLeeCoverField, text: string, documentTitle: string) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout?.cover) return null;
  const words = text.replace(/[\r\n\t\u2028\u2029]+/g, " ").trim();
  const next: ChalkLeeCover = { ...layout.cover };
  // Compare an inherited title before applying any limit to the field.
  if (field === "title" ? words === documentTitle.trim() : !words) delete next[field];
  else if (field === "title" || field === "subtitle") next[field] = chalkLeeTitleText(words, CHALKLEE_COVER_FIELD_MAX_LENGTH[field]);
  else next[field] = words.slice(0, CHALKLEE_COVER_FIELD_MAX_LENGTH[field]);
  if (JSON.stringify(next) === JSON.stringify(layout.cover)) return null;
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, cover: next });
}

/** One undoable step that gives the contents a new look; what it lists stays. */
export function chalkLeeTocStyleTransaction(state: EditorState, style: ChalkLeeTableOfContentsStyle) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout?.tableOfContents) return null;
  const next = withTocStyle(layout.tableOfContents, style);
  if (JSON.stringify(next) === JSON.stringify(layout.tableOfContents)) return null;
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, tableOfContents: next });
}

/** One undoable step that changes how many heading levels the contents lists or its title; an emptied title is not shown. */
export function chalkLeeTocTransaction(state: EditorState, change: { levels?: 1 | 2 | 3; title?: string }) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout?.tableOfContents) return null;
  const next: ChalkLeeTableOfContents = { ...layout.tableOfContents };
  if (change.levels !== undefined) {
    if (change.levels === 2) delete next.levels;
    else next.levels = change.levels;
  }
  if (change.title !== undefined) {
    const title = chalkLeeTitleText(change.title.replace(/[\r\n\t\u2028\u2029]+/g, " ").trim(), CHALKLEE_TOC_TITLE_MAX_LENGTH);
    if (title === CHALKLEE_TOC_TITLE) delete next.title;
    else next.title = title;
  }
  if (JSON.stringify(next) === JSON.stringify(layout.tableOfContents)) return null;
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, tableOfContents: next });
}

/** The style replaces the line's own rule switch, so the two never disagree. */
/** A new look for the line; a page number badge, faces and a distance it had stay unless the look sets its own. */
function withRunningStyle(line: ChalkLeeRunningLine, style: ChalkLeeRunningLineStyle): ChalkLeeRunningLine {
  const { rule: _rule, style: _style, ...rest } = line;
  const pageNumber = "pageNumber" in style ? style.pageNumber : line.style?.pageNumber;
  const kept = Object.fromEntries((["fontFamilies", "gapPt"] as const).flatMap(key => key in style || line.style?.[key] === undefined ? [] : [[key, line.style[key]]]));
  return { ...rest, style: structuredClone({ ...kept, ...Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined)), ...(pageNumber ? { pageNumber } : {}) }) };
}

function withCoverStyle(cover: ChalkLeeCover, style: ChalkLeeCoverStyle): ChalkLeeCover {
  const { style: _style, ...rest } = cover;
  return Object.keys(style).length ? { ...rest, style: structuredClone(style) } : rest;
}

function withTocStyle(toc: ChalkLeeTableOfContents, style: ChalkLeeTableOfContentsStyle): ChalkLeeTableOfContents {
  const { style: _style, ...rest } = toc;
  return Object.keys(style).length ? { ...rest, style: structuredClone(style) } : rest;
}
