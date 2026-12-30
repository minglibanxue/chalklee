import type { QuestionPart, SourceBox, SourcePlace, SourceQuestionRegion, SourceRegionPart } from "../editor/sourceLinks";
import type { SourceScrollBlock } from "../app/sourceScrollSync";
import type { DocumentTextBlock, WordSourceBlock } from "../editor/wordSourceLinks";
import type { SourceFrameReplaced } from "../editor/sourceFraming";
import type { ChalkLeePickedColumns } from "../editor/columnOptions";
import type { PickedNumberMode, PickedNumbers } from "../editor/pickedNumbers";

/** A place in a block of a Word original: the block, and that share of the way through it. */
export interface WordBlockPlace { block: string; at: number }
import type { DormantPaperView } from "../editor/dormantPaper";
import type { QuestionBankLocation, QuestionSnapshot, ReplacementQuestion } from "../../../shared/questionBank/search";
import type { KnowledgeSnapshot } from "../../../shared/questionBank/knowledge";
import type { ChalkLeeLayoutReport } from "../../../shared/document/layoutReport";
import type { AssistantSelection } from "../../../shared/agent/assistant";
import type { SourceFrameHandOff } from "../../../shared/agent/sourceFrameHandOff";

export interface OutlineItem {
  id: string;
  label: string;
  level: number;
  kind?: "heading" | "question";
  /** Root block containing a section, even when its title is off screen. */
  headingBlock?: number;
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
  if (current === next) return true;
  return current.length === next.length && current.every((item, index) => {
    const candidate = next[index];
    return candidate !== undefined
      && item.id === candidate.id
      && item.label === candidate.label
      && item.level === candidate.level
      && item.kind === candidate.kind
      && item.headingBlock === candidate.headingBlock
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
  /** Only the measured prefix of a long paper is available. */
  partialPages?: boolean;
  /** A long PDF whose pages are mostly scans; known a moment after it opens, left out for anything else. */
  scanned?: boolean;
  /** ChalkLee only: how the paper shows, which is what it prints and exports as. */
  paperView?: import("../editor/outputChoice").PaperView;
  /** ChalkLee only: whether some question has answers or analysis written, which makes two versions of the paper. */
  solutionsPresent?: import("../editor/outputChoice").TeacherContentPresent;
  /** ChalkLee only: some question has the teacher's note. */
  notesPresent?: boolean;
  /** ChalkLee only: some answer or analysis ChalkLee AI wrote waits to be checked, labelled “（AI）” unless the paper hides the marks. */
  aiMarksPresent?: boolean;
  /** ChalkLee only: the document itself holds an answer area, aside from rooms added for the view. */
  answerSpacePresent?: boolean;
  /** Every second question shaded, to tell them apart while reading; absent with fewer than two questions. */
  showQuestionStripes?: boolean;
  /** ChalkLee only: the ruler above the paper, with the indents and tab stops of the paragraph at the caret. */
  showRuler?: boolean;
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
  /** The name the replaced question went by, as 第 3 题, when they took its place. */
  replaced?: string;
}

/**
 * Default: after the caret's block when the editor has been focused, otherwise at the end. `replaceId` puts them in
 * place of that question, a subquestion's whole group, keeping its number.
 */
/**
 * Where a piece of knowledge goes: after a block, at the end, past a piece and its examples (with the caret in it,
 * rather than splitting it), or in place of a piece, whose examples stay after the new one.
 */
export type KnowledgeInsertionPlacement = { afterId: string } | { atEnd: true } | { afterKnowledgeId: string } | { replaceKnowledgeId: string };

export type QuestionInsertionPlacement = { afterId: string } | { beforeId: string } | { atEnd: true } | { replaceId: string; kept?: boolean };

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
  | { mode: "insert"; label: string; /** No caret has been placed: it goes to the end of the document. */ atEnd?: boolean }
  | { mode: "copy"; label: string };

/** A click on a page of a PDF original, in thousandths of the page's width and height. */
export interface SourcePoint { page: number; x: number; y: number }

/** An element laid over one page of a PDF original, as large as the page. */
export interface SourceFrameLayer { page: number; element: HTMLElement }

/**
 * What ChalkLee AI reading what is framed on the original does: replaces what of the document it stands for (`ids`,
 * named as `replacing`, as "第 6 题"), framed on the document with it (`chosen`) or printed in the box; where the document
 * has none of it, puts what it reads `place` (as "第 7 题后面"); on a page the conversion kept no places for, finds where
 * it is itself (`unplaced`, the box `where` on the original). Else why it cannot (`reason`).
 * `groups`: the boxes, as indexes of those framed, that make each place it reads, one picture each, as
 * `sourceFrameGroups` gives them. Where there is more than one, `ids` are all they replace and `places` says what is done
 * at each, as "替换第 3 题" or "放在第 9 题后面".
 */
/**
 * `fixes`: how many of the places are framed on the document alone, for ChalkLee AI to put right against the original
 * rather than read from a picture of it; `fix` where that is the one place.
 */
export interface SourceFrameOffer { ids: string[]; replacing?: string; chosen?: boolean; place?: string; unplaced?: boolean; where?: string; reason?: string; groups: number[][]; places?: string[]; fix?: boolean; fixes?: number }
/**
 * What a box drawn on the original stands for in the document, framed there right after it where the conversion kept no
 * places for its page: what to replace. By ids, which stay as the document changes.
 */
export interface SourceFrameChoice { selected: SourceFrameReplaced[] }
/** What the teacher gave a box drawn on the original: what it stands for in the document, and a note for ChalkLee AI. */
export interface SourceFrameGiven { choice?: SourceFrameChoice; note?: string }
/**
 * A box drawn on a Word original: the blocks of words of the document starting in it, and the one starting last above it
 * (null when none does, left out when where the blocks are printed is not known).
 */
export interface WordFrameBox extends SourceFrameGiven { blocks: string[]; after?: string | null }
/** A box drawn on a PDF original: its area of a page. */
export interface SourceFramePart extends SourceRegionPart, SourceFrameGiven {}
/**
 * A box drawn on the document beside the original, where the teacher saw something wrong: the blocks of the document at
 * least half in it, and the one last above it where it holds none (null when none is).
 */
export interface DocumentFrameBox { blocks: string[]; after?: string | null; note?: string }
/**
 * What of the document the boxes drawn on an original cover, one for each box: on a PDF, its area of a page, read
 * against where the conversion put each block; on a Word original, the blocks of words in it.
 */
export type SourceFrameArea = ({ parts: SourceFramePart[]; sourceId?: string } | { boxes: WordFrameBox[] }) & {
  /** Boxes drawn on the document, counted after those on the original. */
  documents?: DocumentFrameBox[];
  /** What the teacher wrote for all the places together. */
  said?: string;
};
/**
 * The picture of the boxes framed (as indexes of them) that make one place ChalkLee AI reads: of the original, or of the
 * document where the place is framed on it alone.
 */
export interface SourceFrameShot { image: SourceCapturedImage; boxes: number[] }
/** Told how ChalkLee AI's run on what is framed ends: whether it changed the document, and when that change is put back. */
export interface SourceFrameFollow { onEnded(edited: boolean): void; onUndone(): void }

export interface PreviewController {
  zoomIn(anchor?: ZoomPoint): void;
  zoomOut(anchor?: ZoomPoint): void;
  beginZoomGesture(anchor?: ZoomPoint): void;
  setZoom(percent: number, anchor?: ZoomPoint): void;
  endZoomGesture(): void;
  fitWidth(): void;
  /** ChalkLee editors only: changes how the paper shows, as the switches under it do. */
  changePaperView?(change: Partial<import("../editor/outputChoice").PaperView>): void;
  /** ChalkLee editors only: shows the paper as these output options put it out. */
  showOutput?(options: import("../../../shared/document/output").DocumentOutputOptions): void;
  setQuestionStripesVisible?(visible: boolean): void;
  setRulerVisible?(visible: boolean): void;
  goToPage(page: number): void;
  /** Word and Markdown originals: go to these printed words and mark them, the `occurrence`-th time they are printed
   * counting from 0 (the first time when printed fewer times); false when they are not in the document. */
  goToText?(text: string, occurrence?: number): boolean;
  goToOutline(target: unknown): void;
  /** ChalkLee editors only: select a question or box for the properties, leaving focus where it is. With an id, that
   * one; else the one selected last; else the one the teacher is looking at, the topmost in view. Scrolled to when it is
   * out of view; false when the paper has none. Quietly, it is only shown in the properties: the caret and the view stay
   * where they are. */
  selectForProperties?(kind: "question" | "box" | "knowledge", id?: string, options?: { quiet?: boolean }): boolean;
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
  /** ChalkLee editors only: told each time the document changes, a frame late at most, while framing; null stops it. */
  setDocumentChangeListener?(listener: (() => void) | null): void;
  /** ChalkLee editors only: undo or redo the last change, as Cmd+Z in the document does; false when there is none. */
  undo?(): boolean;
  redo?(): boolean;
  /**
   * ChalkLee editors only: the places the boxes drawn on an original are, as indexes of them, for ChalkLee AI to read
   * each from a picture of its own: boxes over what follows on in the document (a question printed over two columns,
   * material and the questions after it) are one place, the rest each their own. On a PDF a place's boxes and the places
   * go as the original is read; on a Word original, as the document goes.
   */
  sourceFrameGroups?(area: SourceFrameArea): number[][];
  /**
   * ChalkLee editors with ChalkLee AI at hand: what ChalkLee AI reading the boxes drawn would replace, or where it would
   * put what it reads, place by place.
   */
  sourceFrameOffer?(area: SourceFrameArea): SourceFrameOffer | null;
  /**
   * ChalkLee editors only: put the picture of each place framed where the offer says and have ChalkLee AI read them, in
   * place of what they stand for; false where the places are no longer those the pictures are of.
   */
  recognizeSourceFrame?(shots: SourceFrameShot[], area: SourceFrameArea, follow?: SourceFrameFollow): boolean;
  /**
   * ChalkLee editors only: put the picture of each place framed where the offer says, for an AI app outside ChalkLee to
   * read them from the document; what to tell it, or null where the places are no longer those the pictures are of.
   */
  handOffSourceFrame?(shots: SourceFrameShot[], area: SourceFrameArea): SourceFrameHandOff | null;
  /** ChalkLee editors only: mark these blocks, as what an action on the original changes, in sight; none lets go of them. */
  showSourceTargets?(ids: readonly string[]): void;
  /**
   * ChalkLee editors only: what of the document a rect of the window covers, for a box drawn on it: the blocks at least
   * half in it, the block last above it, and where those blocks show (null where none is in it).
   */
  documentFrameBlocks?(rect: SourceCaptureRect): { blocks: string[]; after: string | null; bounds: SourceCaptureRect | null };
  /** ChalkLee editors only: these blocks of the document, framed on it, as what the box drawn on the original at hand stands for. */
  documentFrameChoice?(blocks: readonly string[]): SourceFrameChoice | null;
  /** ChalkLee editors only: whether the conversion knows where the blocks printed in a box on a PDF original are. */
  sourceFramePlaced?(part: SourceRegionPart, sourceId?: string): boolean;
  /** ChalkLee editors only: a click on the document while it is framed, which puts the caret there or selects the picture. */
  placeDocumentCaret?(point: { x: number; y: number }): void;
  /** ChalkLee editors only: insertion caret position in scroll-content coordinates while a screenshot can be inserted. */
  documentCaretRect?(): { left: number; top: number; height: number } | null;
  /** ChalkLee editors only: where in the window a place to check after converting shows, brought into sight; null where it is not found. */
  /**
   * ChalkLee editors only: where a question the document does not have is printed on one of its PDF originals, from
   * where the questions numbered before and after it are; null where neither says.
   */
  missingQuestionArea?(number: string, sourceId: string): { page: number; box: SourceBox } | null;
  /** ChalkLee editors only: where what the document has is printed on a page of one of its PDF originals. */
  printedBoxes?(page: number, sourceId: string): SourceBox[];
  /** ChalkLee editors only: whether the document has a place to check, as a question that was converted. */
  conversionPlaceFound?(place: { question?: string; page?: number; nodeId?: string; assetId?: string; whole?: boolean }): boolean;
  /**
   * ChalkLee editors only: what one press makes of a place left as words, 设为题目 or 放进第 3 题, or of an answer left
   * waiting, 放进第 3 题, as one undoable step; null where the document has nothing of the kind there. `reason` says what
   * is there where that is not what the conversion wrote.
   */
  conversionPlaceFix?(place: { nodeId?: string; question?: string; reason: string }): { label: string; reason?: string; apply(): boolean } | null;
  /** ChalkLee editors only: told when answers left waiting went into their questions, with which places to check that settles. */
  setAnswersPlacedListener?(listener: ((settles: (place: { nodeId?: string; question?: string }) => boolean) => void) | null): void;
  conversionPlaceRect?(place: { question?: string; page?: number; nodeId?: string; assetId?: string; whole?: boolean }): SourceCaptureRect | null;
  /** ChalkLee editors only: original page or printed passage for the current selection, and where on the page when known. */
  sourcePlace?(): { page?: number; sourceText?: string; box?: SourceBox; sourceId?: string } | null;
  /** ChalkLee editors only: told the original's place of each block the caret moves into while comparing; null stops it. */
  setSourcePlaceListener?(listener: ((place: SourcePlace) => void) | null): void;
  /** ChalkLee editors only: go to the block printed at this place of a PDF original and mark it; undefined where none is known. */
  /** `sourceId`: which of the document's originals the point is on. */
  revealSourcePoint?(point: SourcePoint, sourceId?: string): SourcePlace | undefined;
  /** ChalkLee editors only: go to this block and mark it, as found on the original where the teacher clicks it; false where it is gone. */
  revealSourceNode?(nodeId: string): boolean;
  /** ChalkLee editors only: told the blocks the caret is in, innermost first, each time they change while comparing; null stops it. */
  setSourceNodesListener?(listener: ((ids: readonly string[]) => void) | null): void;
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
  /** Word originals only: bring this place of a block into view, a third of the way down; left where it is when in sight. */
  showWordBlock?(place: WordBlockPlace | null): void;
  /** Word originals only: told the block where the teacher clicks a page, the `index`-th as printed, `at` that share of the way down it; null stops it. */
  setWordBlockListener?(listener: ((place: WordBlockPlace & { index: number }) => void) | null): void;
  /** ChalkLee editors only: each block printed on this original, with its top down the scrolling paper, for scrolling the two together. */
  sourceScrollBlocks?(sourceId: string): SourceScrollBlock[];
  /**
   * PDF originals only: bring this place of a page into view, with as much of its question's area (`region`) as there is
   * room for, or the page where no place is known; left where it is when in sight. Nothing is marked on the page: where
   * the conversion put a block can be a line off.
   */
  showSourceRegion?(place: { page: number; box?: SourceBox; region?: SourceQuestionRegion }): void;
  /**
   * PDF originals with text only: where a question is printed on a page, by its printed number, as a box in thousandths
   * of the page, above the first of `taken` below its number, where what the document has is printed; null where no
   * line of the page starts with it.
   */
  printedQuestionRegion?(page: number, number: string, taken?: readonly SourceBox[]): Promise<SourceBox | null>;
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
  /** ChalkLee editors only: ask for a name to keep the document's look under, as a template of the teacher's own. */
  saveAsTemplate?(): void;
  /** ChalkLee editors only: a question's topics and type as the paper has them now, for the library beside it. */
  questionReplaceRequest?(questionId: string): import("../editor/questionReplace").QuestionReplaceRequest | null;
  /** ChalkLee editors only: go to a place a conversion left to check, a numbered question or a page kept as an image; false when it is gone. */
  revealConversionPlace?(place: { question?: string; page?: number; sourceId?: string; nodeId?: string; assetId?: string; whole?: boolean }): boolean;
  /** ChalkLee editors only: the whole questions and groups a teacher can tick, in paper order, named as read (第 3 题). */
  pickableQuestions?(): Array<{ id: string; label: string }>;
  /** ChalkLee editors only: the document's 题类 and their names, for setting ticked questions to one; 例题 and 练习 when it has none. */
  questionCategories?(): Array<{ category: number; name: string }>;
  /** ChalkLee editors only: set these questions to a 题类 (第几种), or to 题目 with `null`, as one undoable step; how many changed. */
  setQuestionCategory?(ids: readonly string[], category: number | null): number;
  /** Whole questions on this paper whose automatic numbers can be shown or hidden together. */
  questionNumberSelection?(ids: readonly string[]): PickedNumbers | null;
  setQuestionNumbers?(ids: readonly string[], mode: PickedNumberMode): number;
  /** The checked questions eligible for local columns, or null when the paper has no such choice. */
  questionColumnSelection?(ids: readonly string[]): ChalkLeePickedColumns | null;
  /**
   * ChalkLee editors only: set those of these questions that stand together in columns, or with 1 take their columns
   * away, as one undoable step. `ids` are the questions it is for; `changed` is false where they already were so.
   */
  setQuestionColumns?(ids: readonly string[], count: number): { ids: string[]; changed: boolean };
  /** Read a question from this editor's current revision, including unsaved pictures. */
  readPaperQuestion?(source: QuestionBankLocation): Promise<QuestionSnapshot>;
  /** Capture the whole question the edit will replace, and check it again after the teacher decides. */
  questionToReplace?(id: string, incoming: readonly QuestionSnapshot[], removed: (id: string) => boolean): {
    label: string; question: ReplacementQuestion | null; current(): boolean; savedAt(): number | null;
  };
  /** ChalkLee editors only: insert question-bank snapshots as one undoable step. */
  insertQuestions?(snapshots: readonly QuestionSnapshot[], placement?: QuestionInsertionPlacement): QuestionInsertionResult;
  /** ChalkLee editors only: put a piece of knowledge from the library where the caret is, as one undoable step; the new ids of its blocks. */
  insertKnowledge?(snapshot: KnowledgeSnapshot, placement?: KnowledgeInsertionPlacement): { blockIds: string[] };
  /** ChalkLee editors only: a piece of knowledge on the paper as the library beside it lists its like, by its first block. */
  knowledgeReplaceRequest?(knowledgeId: string): { id: string; title: string; tags: string[] } | null;
  /** ChalkLee editors only: the basket's questions and knowledge in its order, as one undoable step. */
  insertBasket?(parts: readonly import("../../../shared/questionBank/questionCopy").BasketInsertionPart[], placement?: QuestionInsertionPlacement): QuestionInsertionResult & { knowledge: number };
  /** ChalkLee editors only: what an AI asks about the pictures of the document. */
  figures?(request: import("../../../shared/redraw/figureAgent").FigureAgentRequest): Promise<unknown>;
  /** ChalkLee editors only: where content falls on the pages shown. */
  layoutReport?(): ChalkLeeLayoutReport | null;
  /** ChalkLee editors only: wait for the fonts, figures and page breaks used by PDF export. */
  waitForPrintLayout?(): Promise<HTMLElement>;
  /** ChalkLee editors only: 放映 the pages full screen, one per screen, from the current page. */
  present?(): void;
  /** ChalkLee editors only: opens a board on the question being read, a blank one where there is none. */
  openWhiteboard?(): void;
  /** ChalkLee editors only: where the caret or selection is, for “这里”“这段”“这页” in a message to ChalkLee AI. */
  describeSelection?(): AssistantSelection | null;
}

export interface ViewerCallbacks {
  onController(controller: PreviewController | null): void;
  onState(state: Partial<PreviewState>): void;
  onOutline(items: OutlineItem[]): void;
  onError(message: string): void;
}
