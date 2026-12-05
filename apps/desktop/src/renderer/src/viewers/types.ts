import type { QuestionPart, SourceBox, SourcePlace, SourceQuestionRegion, SourceRegionPart } from "../editor/sourceLinks";
import type { SourceScrollBlock } from "../app/sourceScrollSync";
import type { DocumentTextBlock, WordSourceBlock } from "../editor/wordSourceLinks";

/** A place in a block of a Word original: the block, and that share of the way through it. */
export interface WordBlockPlace { block: string; at: number }
/** Blocks of a Word original from the `from`-th to the `to`-th as printed, as a question runs over them. */
export interface WordBlockRange { from: number; to: number }
import type { DormantPaperView } from "../editor/dormantPaper";
import type { QuestionSnapshot } from "../../../shared/questionBank/search";
import type { ChalkLeeLayoutReport } from "../../../shared/document/layoutReport";
import type { AssistantSelection } from "../../../shared/agent/assistant";

export interface OutlineItem {
  id: string;
  label: string;
  level: number;
  kind?: "heading" | "question";
  parentId?: string;
  questionGroup?: boolean;
  childQuestionIds?: string[];
  /** The unnumbered passage a listed question belongs to. */
  groupId?: string;
  /** A passage question answered only at a blank in the passage shows on the paper as that blank. */
  blankId?: string;
  /** The number a question shows on the paper, counted or set by hand; absent where none is printed. */
  number?: string;
  target?: unknown;
}

export function outlinesEqual(current: OutlineItem[], next: OutlineItem[]): boolean {
  return current.length === next.length && current.every((item, index) => {
    const candidate = next[index];
    return candidate !== undefined
      && item.id === candidate.id
      && item.label === candidate.label
      && item.level === candidate.level
      && item.kind === candidate.kind
      && item.number === candidate.number
      && item.parentId === candidate.parentId
      && item.questionGroup === candidate.questionGroup
      && item.groupId === candidate.groupId
      && item.blankId === candidate.blankId
      && (item.childQuestionIds ?? []).join("\0") === (candidate.childQuestionIds ?? []).join("\0")
      && Object.is(item.target, candidate.target);
  });
}

export interface PreviewState {
  zoom: number;
  zoomMode: "manual" | "fit-width";
  currentPage: number;
  pageCount: number;
  /** A long PDF whose pages are mostly scans; known a moment after it opens, left out for anything else. */
  scanned?: boolean;
  showAnswers?: boolean;
  showAnalysis?: boolean;
  /** Room left to write in: blank rows and the empty rows of ruled lines. */
  showAnswerSpace?: boolean;
  /** The teacher's notes under questions; absent when no question has one. */
  showNotes?: boolean;
}

export function displayZoomPercent(zoom: number): number {
  if (!Number.isFinite(zoom)) return 100;
  return Math.round(Math.min(200, Math.max(25, zoom)));
}

export function previewStatesEqual(left: PreviewState, right: PreviewState): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]) as Set<keyof PreviewState>;
  return [...keys].every((key) => Object.is(left[key], right[key]));
}

/**
 * Viewer engines can report the same state more than once while relaying out.
 * Preserve the current object when nothing changed so those reports cannot
 * feed a synchronous React render loop.
 */
export function mergePreviewState(current: PreviewState, partial: Partial<PreviewState>): PreviewState {
  const keys = Object.keys(partial) as Array<keyof PreviewState>;
  if (keys.every((key) => Object.is(current[key], partial[key]))) return current;
  return { ...current, ...partial };
}

/**
 * Page buttons may be pressed again before a smooth viewer scroll reports its
 * new visible page. Advance from the last requested page in that case instead
 * of repeatedly requesting the stale visible page.
 */
export function resolvePreviewPageStep(
  currentPage: number,
  pageCount: number,
  pendingPage: number | null,
  delta: -1 | 1
): number {
  const lastPage = Math.max(1, Math.floor(pageCount));
  const basePage = pendingPage ?? currentPage;
  return Math.max(1, Math.min(lastPage, Math.round(basePage) + delta));
}

export interface ZoomPoint {
  clientX: number;
  clientY: number;
}

export interface QuestionInsertionResult {
  inserted: number;
  /** False when the questions went after the caret's block, true when appended. */
  appended: boolean;
  /** New ids of the inserted questions, in order. */
  questionIds: string[];
}

/** Default: after the caret's block when the editor has been focused, otherwise at the end. */
export type QuestionInsertionPlacement = { afterId: string } | { beforeId: string } | { atEnd: true };

export interface SourceCaptureRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SourceCapturedImage {
  data: Uint8Array;
  mediaType: "image/png";
  /** Real physical width on the original paper in typographic points. */
  widthPt: number;
  fileName: string;
  /** The actual screen rectangle that was captured (after clipping to the matched page); none for areas of pages. */
  clippedRect?: SourceCaptureRect;
}

export type ImageCaptureTarget =
  | { mode: "replace"; label: string }
  | { mode: "insert"; label: string }
  | { mode: "copy"; label: string };

/** A click on a page of a PDF original, in thousandths of the page's width and height. */
export interface SourcePoint { page: number; x: number; y: number }

/** An element laid over one page of a PDF original, as large as the page. */
export interface SourceFrameLayer { page: number; element: HTMLElement }

/**
 * A question or group of a document framed where it is printed on a PDF original: its name as numbered (第 7 题, 第 7–11 题,
 * 例 1), its area on each page and column it runs down, and whether 拆开 can take it apart.
 */
export interface SourceQuestionFrame { id: string; name: string; parts: SourceRegionPart[]; splittable: boolean }

/** Pictures printed side by side and read into one paragraph whose places are not each known: where the row is, and its
 * pictures in order with their widths on paper. */
export interface SourceFigureRow { page: number; box: SourceBox; figures: { id: string; widthPt: number }[] }
/** Pictures framed on the original to take to another question: how many, the questions they are in now, and where to. */
export interface SourceFigureOffer { count: number; from: string; target?: { id: string; name: string }; reason?: string }
/** A picture of a document framed where it was cut from a PDF original, and the question it is in. */
export interface SourceFigureFrame { id: string; page: number; box: SourceBox; question?: string }
/** A picture the box framed on the original is of: 替换题图 replaces it with what is framed. */
export interface SourceReplaceOffer { id: string; name: string }
/**
 * The question a box framed on the original is of, and all of it as framed there with the box: 重新识别 has ChalkLee AI
 * read it again from the original, where it is at hand (`recognizable`). `missing` when the box holds what the document
 * lacks, as a picture the conversion left out, which can be put in the question as it is (放进).
 */
export interface SourceQuestionOffer {
  id: string; name: string; parts: SourceRegionPart[]; missing: boolean; recognizable: boolean;
  /** Where the box holds what the document lacks: the question's one picture whose place on the original is not known. */
  unplacedFigure?: string;
}
/** The question or picture the teacher is at in the document. */
export interface SourceTarget { question?: string; figure?: string }

export interface PreviewController {
  zoomIn(anchor?: ZoomPoint): void;
  zoomOut(anchor?: ZoomPoint): void;
  beginZoomGesture(anchor?: ZoomPoint): void;
  setZoom(percent: number, anchor?: ZoomPoint): void;
  endZoomGesture(): void;
  fitWidth(): void;
  setAnswersVisible?(visible: boolean): void;
  setAnalysisVisible?(visible: boolean): void;
  setAnswerSpaceVisible?(visible: boolean): void;
  setNotesVisible?(visible: boolean): void;
  goToPage(page: number): void;
  /** Word and Markdown originals: go to these printed words and mark them, the `occurrence`-th time they are printed
   * counting from 0 (the first time when printed fewer times); false when they are not in the document. */
  goToText?(text: string, occurrence?: number): boolean;
  goToOutline(target: unknown): void;
  /** ChalkLee editors only: select a question or box for the properties, leaving focus where it is. With an id, that
   * one; else the one selected last; else the one the teacher is looking at, the topmost in view. Scrolled to when it is
   * out of view; false when the paper has none. */
  selectForProperties?(kind: "question" | "box", id?: string): boolean;
  /** The viewer's scroll area (ChalkLee outline rail and source capture wheel forwarding). */
  scrollElement?(): HTMLElement | null;
  /** PDF and Word originals: capture a viewport rectangle from the rendered source page as PNG. */
  captureRect?(rect: SourceCaptureRect): Promise<SourceCapturedImage | null>;
  /** PDF originals: these areas of its pages as one PNG, one under another, at most `dpi` dots an inch (300). */
  captureSourceParts?(parts: SourceRegionPart[], dpi?: number): Promise<SourceCapturedImage | null>;
  /** True when `captureRect` snapshots the window pixels and needs selection overlays hidden first. */
  captureNeedsCleanViewport?: boolean;
  /** ChalkLee editors only: where a screenshot captured from the side-by-side original will land. */
  imageCaptureTarget?(): ImageCaptureTarget;
  /** ChalkLee editors only: replace the selected figure or insert a captured figure at the caret. */
  applyCapturedImage?(image: SourceCapturedImage, mode: "replace" | "insert"): boolean;
  /**
   * ChalkLee editors only: 合成一道题 for an area framed on a PDF original, over the blocks printed in it (not counting
   * answers printed at the back): what it would put together (as "材料和第 7–11 题") and the questions it takes in, or why
   * it cannot; null when the area holds nothing to make one question of, as a question framed alone.
   */
  sourceMergeOffer?(parts: SourceRegionPart[], sourceId?: string): { names: string; questions?: string[]; reason?: string } | null;
  /** ChalkLee editors only: make what is printed in the framed area one question; its id, or null when it cannot. */
  mergeSourceQuestions?(parts: SourceRegionPart[], sourceId?: string): string | null;
  /** ChalkLee editors only: 拆开 this group, as its menu does; false when it cannot be taken apart. */
  splitSourceQuestion?(id: string): boolean;
  /**
   * ChalkLee editors only: told each question and group printed on this original, framed where it is printed, now and
   * each time the document changes; null stops it.
   */
  setQuestionFramesListener?(sourceId: string, listener: ((frames: SourceQuestionFrame[], figures: SourceFigureFrame[]) => void) | null): void;
  /** ChalkLee editors only: select this question or picture, leaving the focus where it is; scrolled to when out of view. */
  selectSourceTarget?(target: SourceTarget): boolean;
  /** ChalkLee editors only: told the question or picture the teacher goes to in the document while framing; null stops it. */
  setSourceTargetListener?(listener: ((target: SourceTarget) => void) | null): void;
  /** ChalkLee editors only: the picture a box framed on the original is of, to replace with what is framed; null where none. */
  sourceReplaceOffer?(parts: SourceRegionPart[], sourceId?: string): SourceReplaceOffer | null;
  /**
   * ChalkLee editors only: replace this picture with one framed on the original at `part`, at the same scale on the page,
   * and keep where it was framed as its place; false when it cannot.
   */
  replaceSourceFigure?(id: string, image: SourceCapturedImage, part: SourceRegionPart, sourceId?: string): boolean;
  /** ChalkLee editors only: the one question a box framed on the original is of, or null. */
  sourceQuestionOffer?(parts: SourceRegionPart[], sourceId?: string): SourceQuestionOffer | null;
  /** ChalkLee editors only: put a picture framed at `part` into this question, where it is printed among its blocks. */
  placeSourceFigure?(questionId: string, image: SourceCapturedImage, part: SourceRegionPart, sourceId?: string): boolean;
  /** ChalkLee editors: whether ChalkLee AI is at hand to read questions again from the original. */
  sourceQuestionsRecognizable?: boolean;
  /** ChalkLee editors with ChalkLee AI at hand: have it read this question again from its picture on the original. */
  recognizeSourceQuestion?(questionId: string, image: SourceCapturedImage): boolean;
  /** ChalkLee editors only: undo or redo the last change, as Cmd+Z in the document does; false when there is none. */
  undo?(): boolean;
  redo?(): boolean;
  /** ChalkLee editors only: rows of pictures on these pages of the original whose places are each still to be found. */
  sourceFigureRows?(sourceId: string, pages: number[]): SourceFigureRow[];
  /** ChalkLee editors only: where pictures are printed on the original, as found from its print. */
  placeSourceFigures?(sourceId: string, places: { id: string; page: number; box: SourceBox }[]): void;
  /**
   * ChalkLee editors only: for an area framed on the original that holds pictures and nothing else, 移到 the question
   * selected (`own`), else to the one the caption printed by them names (`captions`, the numbers of "第5题图"); null when
   * the area holds more than pictures or they are where they should be.
   */
  sourceFigureOffer?(parts: SourceRegionPart[], sourceId: string | undefined, own: string | undefined, captions: number[]): SourceFigureOffer | null;
  /** ChalkLee editors only: take the framed pictures to that question; where they went, or null. */
  moveSourceFigures?(parts: SourceRegionPart[], sourceId: string | undefined, own: string | undefined, captions: number[]): { id: string; name: string } | null;
  /**
   * PDF originals: the text printed in these areas of its pages, as its text layer holds it; empty for a scan. Words a
   * little under each area count, `below` thousandths of the page (by default as far as a caption under a picture).
   */
  sourceTextWithin?(parts: SourceRegionPart[], below?: number): Promise<string>;
  /**
   * ChalkLee editors with ChalkLee AI at hand: for an area framed on the original that the document lacks, where the
   * questions recognized in it would go (as "第 7 题后面") or why they cannot; null when the document has what it holds.
   */
  sourceRecognizeOffer?(parts: SourceRegionPart[], sourceId?: string): { place: string; reason?: string } | null;
  /** ChalkLee editors only: put the framed picture there and have ChalkLee AI make questions of it in its place. */
  recognizeSourceCapture?(image: SourceCapturedImage, parts: SourceRegionPart[], sourceId?: string): boolean;
  /** ChalkLee editors only: original page or printed passage for the current selection, and where on the page when known. */
  sourcePlace?(): { page?: number; sourceText?: string; box?: SourceBox; sourceId?: string } | null;
  /** ChalkLee editors only: told the original's place of each block the caret moves into while comparing; null stops it. */
  setSourcePlaceListener?(listener: ((place: SourcePlace) => void) | null): void;
  /** ChalkLee editors only: go to the block printed at this place of a PDF original and mark it; undefined where none is known. */
  /** `sourceId`: which of the document's originals the point is on. */
  revealSourcePoint?(point: SourcePoint, sourceId?: string): SourcePlace | undefined;
  /** ChalkLee editors only: go to this block and mark it, as found on the original where the teacher clicks it; false where it is gone. */
  revealSourceNode?(nodeId: string): boolean;
  /**
   * ChalkLee editors only: told the blocks the caret is in, innermost first, each time they change while comparing, with
   * the parts of questions it is in as `questionParts` gives them; null stops it.
   */
  setSourceNodesListener?(listener: ((ids: readonly string[], parts: readonly QuestionPart[]) => void) | null): void;
  /** ChalkLee editors only: the parts of questions this block is in, innermost first. */
  questionParts?(nodeId: string): QuestionPart[];
  /** ChalkLee editors only: each block of words, in order, for finding it in a Word original; the same list while the document is unchanged. */
  documentTextBlocks?(): readonly DocumentTextBlock[];
  /** ChalkLee editors only: the top of each of these blocks down the scrolling paper; undefined for one not shown. */
  nodeTops?(ids: readonly string[]): Array<number | undefined>;
  /** Word originals only: each block as printed, in reading order; the same list while the pages are unchanged. */
  wordSourceBlocks?(): readonly WordSourceBlock[];
  /** Word originals only: where a block runs down the scrolling pages, from `at` that share of the way through its words. */
  wordBlockSpan?(place: WordBlockPlace): { top: number; bottom: number } | undefined;
  /**
   * Word originals only: bring this place of a block into view and mark the block, within the outlined area of its
   * question over the `region` blocks, by reading order, when given; left where it is when in sight. Null takes the marks away.
   */
  showWordBlock?(place: WordBlockPlace | null, region?: WordBlockRange): void;
  /** Word originals only: told the block where the teacher clicks a page, the `index`-th as printed, `at` that share of the way down it; null stops it. */
  setWordBlockListener?(listener: ((place: WordBlockPlace & { index: number }) => void) | null): void;
  /** ChalkLee editors only: each block printed on this original, with its top down the scrolling paper, for scrolling the two together. */
  sourceScrollBlocks?(sourceId: string): SourceScrollBlock[];
  /**
   * PDF originals only: bring this place of a page into view and mark it, within the outlined area of its question when
   * given, or the page where no place is known; left where it is when in sight.
   */
  showSourceRegion?(place: { page: number; box?: SourceBox; region?: SourceQuestionRegion }): void;
  /** PDF originals only: where this place of a page, or the page, runs down the scrolling pages. */
  sourceRegionSpan?(place: { page: number; box?: SourceBox }): { top: number; bottom: number } | undefined;
  /** PDF originals only: told where the teacher clicks a page, in thousandths of the page; null stops it. */
  setSourcePointListener?(listener: ((point: SourcePoint) => void) | null): void;
  /**
   * PDF originals only: an element over each page, kept there while pages are drawn again, for framing questions on;
   * told the elements as the pages appear. The marks of the place the document is at give way meanwhile. The returned
   * function takes them away.
   */
  sourceFrameLayers?(listener: (layers: SourceFrameLayer[]) => void): () => void;
  /** A pristine paper can recreate its view from the unchanged archive. */
  captureDormantView?(): DormantPaperView | null;
  /** ChalkLee editors only: select a question, mark the search terms in it and bring the first match into view. */
  revealQuestion?(questionId: string, terms?: { words: readonly string[]; tokens: readonly string[] }): void;
  /** ChalkLee editors only: go to a place a conversion left to check, a numbered question or a page kept as an image; false when it is gone. */
  revealConversionPlace?(place: { question?: string; page?: number; nodeId?: string; assetId?: string; whole?: boolean }): boolean;
  /** ChalkLee editors only: the whole questions and groups a teacher can tick, in paper order, named as read (第 3 题). */
  pickableQuestions?(): Array<{ id: string; label: string }>;
  /** ChalkLee editors only: insert question-bank snapshots as one undoable step. */
  insertQuestions?(snapshots: readonly QuestionSnapshot[], placement?: QuestionInsertionPlacement): QuestionInsertionResult;
  /** ChalkLee editors only: what an AI asks about the pictures of the document. */
  figures?(request: import("../../../shared/redraw/figureAgent").FigureAgentRequest): Promise<unknown>;
  /** ChalkLee editors only: where content falls on the pages shown. */
  layoutReport?(): ChalkLeeLayoutReport | null;
  /** ChalkLee editors only: wait for the fonts, figures and page breaks used by PDF export. */
  waitForPrintLayout?(): Promise<HTMLElement>;
  /** ChalkLee editors only: 放映 the pages full screen, one per screen, from the current page. */
  present?(): void;
  /** ChalkLee editors only: where the caret or selection is, for “这里”“这段”“这页” in a message to ChalkLee AI. */
  describeSelection?(): AssistantSelection | null;
}

export interface ViewerCallbacks {
  onController(controller: PreviewController | null): void;
  onState(state: Partial<PreviewState>): void;
  onOutline(items: OutlineItem[]): void;
  onError(message: string): void;
}
