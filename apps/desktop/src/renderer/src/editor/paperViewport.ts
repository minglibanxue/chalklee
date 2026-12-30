import { MIN_ISOLATED_PAPER_BLOCKS } from "./questionStripes";
import { chalkLeeParagraphLook, chalkLeeQuestionStyleKeys, chalkLeeStyleKeyFor, type ChalkLeeStyleTable } from "@chalklee/format";
import type { Content, Editor, EditorEvents, JSONContent } from "@tiptap/core";
import { Fragment, Schema, type Node } from "@tiptap/pm/model";
import { EditorState, NodeSelection, type Plugin, type Transaction } from "@tiptap/pm/state";
import { DecorationSet, type Decoration, type EditorView } from "@tiptap/pm/view";
import { removedPaperQuestions } from "./questionNumberStep";
import { initialPaperEnd, paperBlockOffset } from "./paperRange";
import { pictureVisibility, picturePagePosition } from "./imageTargets";
import { trackMeasurementImages } from "./imageDisplayUrls";

// The editor, its plugins and all transactions always see the original document.
// Only the root view's synchronous child reconciliation sees these two inert
// boundaries. They account for exactly the positions of the omitted blocks.
const boundaryType = new Schema({
  nodes: {
    doc: { content: "paperBoundary*" }, text: {},
    paperBoundary: { attrs: { size: {} }, toDOM: () => ["div", {
      "data-paper-boundary": "", "aria-hidden": "true", hidden: "", style: "display:none!important"
    }] }
  }
}).nodes.paperBoundary;

function boundary(size: number) {
  const node = boundaryType.create({ size });
  return Object.defineProperty(node, "nodeSize", { value: size });
}

export function visiblePaperBlocks(doc: Node, from: number, to: number, tail?: Node | null) {
  const blocks = doc.content.content.slice(from, to);
  const start = paperBlockOffset(doc, from);
  const end = start + blocks.reduce((sum, block) => sum + block.nodeSize, 0);
  if (start) blocks.unshift(boundary(start));
  const rest = doc.content.size - end;
  if (rest) blocks.push(tail?.type === boundaryType && tail.nodeSize === rest ? tail : boundary(rest));
  return { start, end, node: doc.copy(Fragment.fromArray(blocks)) };
}

type Marks = {
  locals(node: Node): readonly Decoration[];
  forChild(pos: number, child: Node): unknown;
};
type ParsedRange = { node: HTMLElement; from: number; to: number; fromOffset: number; toOffset: number };
type Root = {
  node: Node;
  innerDeco: Marks;
  update(node: Node, ...args: unknown[]): boolean;
  matchesNode(...args: unknown[]): boolean;
  updateChildren(view: EditorView, pos: number): void;
  parseRange(from: number, to: number, base?: number): ParsedRange;
};

function rootOf(view: EditorView) {
  return (view as unknown as { docView: Root }).docView;
}

export type PaperViewport = {
  /** A free picture may be dragged across windows without keeping the intervening pages mounted. */
  draggedPicture?: { id: string; student: boolean; doc: Node; from: number; offscreenAt: number; mount(image: HTMLImageElement): void };
  alignPreview?: () => void;
  /** Show the selected picture as soon as its page is known after changing versions. */
  followedPicture?: { position(): number; ready: boolean };
  readonly pages: { first: number; last: number } | undefined;
  showPages(first: number, last: number): void;
  showAllPages(keepRange?: boolean): () => void;
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
  bounds(doc: Node): [number, number];
  show(from: number, to: number, spansNextPage?: boolean, mount?: { decorations?: Transaction; beforeSelection(): void }): void;
  expand(reason?: "failure"): void;
  reveal?: (position: number, queue?: boolean) => boolean;
  present?: (page?: number, ready?: () => void) => void;
  request: number;
  layout?: () => void;
};

const windows = new WeakMap<Editor | EditorView, PaperViewport>();
export function paperViewport(editor: Editor | EditorView) { return windows.get(editor); }
const failed = new WeakSet<Editor>();

// Sheet layers outlive a change between whole-flow and paged layouts.
const subscriptions = new WeakMap<Editor, Set<() => void>>();
export function subscribePaperPages(editor: Editor, listener: () => void) {
  let listeners = subscriptions.get(editor);
  if (!listeners) subscriptions.set(editor, listeners = new Set());
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function selectedPagePosition(view: EditorView) {
  const { doc, selection } = view.state;
  if (!(selection instanceof NodeSelection)) return selection.head;
  return selection.node.attrs.pictureAnchor
    ? picturePagePosition(doc, selection.from, pictureVisibility(view.dom.closest(".chalklee-paper")))
    : selection.from;
}

// Undo can restore a caret or a selected question behind a virtual boundary.
// Let locateSelection mount that page before ProseMirror needs its DOM.
export function deferPaperSelectionScroll(view: EditorView) {
  const viewport = windows.get(view);
  if (!viewport) return false;
  const selection = view.state.selection;
  if (selection instanceof NodeSelection && selection.node.attrs.pictureAnchor) {
    const target = selectedPagePosition(view);
    return target < viewport.start || target >= viewport.end;
  }
  return selection instanceof NodeSelection
    ? selection.from < viewport.start || selection.to > viewport.end
    : selection.head < viewport.start || selection.head > viewport.end;
}

/** Catch long runs inside groups, tables and chapters as well as flat papers.
 * The opening decision must not depend on first laying out the whole book. */
export function needsPaperViewport(doc: JSONContent) {
  const blocks = doc.content ?? [];
  if (blocks.length >= MIN_ISOLATED_PAPER_BLOCKS) return true;
  if (blocks.length < 2) return false;
  let images = 0, positioned = 0, formulas = 0, frames = 0;
  let text = 0, lines = 0, questions = 0, breaks = 0;
  const dense = (node: JSONContent): boolean => {
    if (node.type === "imageInline" || node.type === "image") {
      // Each floating picture also participates in measuring the neighbouring lines.
      if (blocks.length >= 64 && node.attrs?.pictureAnchor && ++positioned >= 64) return true;
      if (++images >= 96) return true;
    } else if (node.type === "mathInline" || node.type === "blockMath") {
      if (++formulas >= 2048) return true;
    } else if (node.type === "text") {
      text += node.text?.length ?? 0;
    } else {
      if (node.type === "pageBreak" && ++breaks >= 64) return true;
      if ((node.type === "box" || node.attrs?.runtimeClassFrame) && ++frames >= 128) return true;
      if (node.type === "question") questions++;
      if (node.type === "paragraph" || node.type === "hardBreak") lines++;
      if (node.content?.some(dense)) return true;
    }
    // Estimate the combined load when no one kind dominates. The units
    // correspond to 64k characters, 2048 lines or 512 questions.
    return text + 32 * (lines + formulas + 4 * questions) >= 65_536 || images >= 32 && formulas >= 512;
  };
  // A paper with a short exercise on each sheet can have very little text.
  // Subquestions stay with their group. A new sheet for a part of the
  // question, e.g. the analysis, also counts when that part is present.
  const styles: ChalkLeeStyleTable | undefined = doc.attrs?.runtimeLayout?.styles;
  const forced = new Set(Object.keys(styles?.paragraphs ?? {}).filter(key => chalkLeeParagraphLook(styles, key).pageBreakBefore));
  return blocks.some(block => {
    if (dense(block)) return true;
    if (block.type === "pageBreak") return false;
    const newPage = block.attrs?.runtimeStyle?.["--chalklee-break-before"] === "page"
      || forced.size > 0 && forced.has(chalkLeeStyleKeyFor(block) ?? "");
    if (newPage && ++breaks >= 64) return true;
    if (!forced.size || block.type !== "question" && block.type !== "questionGroup") return false;
    for (const part of block.content ?? []) {
      const region = part.type === "questionAnalysis" ? "analysis" : part.type === "questionAnswer" ? "answer"
        : part.type === "optionGroup" ? "option" : part.type === "questionStem" || part.type === "questionMaterial" ? "stem" : null;
      if (region && part.content?.length && chalkLeeQuestionStyleKeys(block.attrs?.category, region).some(key => forced.has(key))
        && ++breaks >= 64) return true;
    }
    return false;
  });
}

/** Install before mounting. Never put an abbreviated revision into a save,
 * a command, a plugin's history, or a collaboration transaction. */
export function virtualizePaper(editor: Editor, initial: Content, initialize?: (doc: Node, plugins: readonly Plugin[]) => EditorState) {
  const doc = editor.schema.nodeFromJSON(initial);
  // Mount the root before asking ProseMirror to construct any costly node
  // views. Publish its complete state synchronously in the same mount.
  editor.setOptions({ content: doc.copy(Fragment.from(doc.firstChild)) as unknown as Content });
  editor.once("mount", () => {
    const view = editor.view;
    attachPaperViewport(editor, initialPaperEnd(doc));
    const plugins = view.state.plugins;
    view.updateState(initialize ? initialize(doc, plugins) : EditorState.create({ doc, plugins }));
    editor.setOptions({ content: initial });
  });
}

/** Reuse the existing state, selection and history when a large paste or a
 * change of layout makes a mounted document eligible for paging. */
export function attachPaperViewport(editor: Editor, initialEnd?: number) {
  if (failed.has(editor) || windows.has(editor) || editor.isDestroyed) return;
  const view = editor.view, root = rootOf(view);
  if (view.composing || !root || typeof root.update !== "function" || typeof root.updateChildren !== "function"
    || typeof root.matchesNode !== "function" || typeof root.parseRange !== "function" || typeof root.innerDeco?.locals !== "function") return;
  // Restrict the adapter to this editor's root. Nested views, the measurement
  // editor and short documents run prosemirror-view without any changes.
  trackMeasurementImages(editor);
  const { update, updateChildren, matchesNode, parseRange } = root;
  // The editor root is owned by EditorView. Its own attributes are applied
  // through outer decorations, so changing document metadata can reuse it.
  root.update = function (doc, ...args) {
    if (doc.type === this.node.type && !doc.sameMarkup(this.node)) this.node = doc;
    return update.call(this, doc, ...args);
  };
  let from = 0, to = initialEnd ?? view.state.doc.childCount, start = 0, end = view.state.doc.content.size, changed = true;
  let spansNextPage = false, tail: Node | null = null;
  let overlap: [number, number] | undefined;
  let beforeSelection: (() => void) | undefined;
  const beforeTransaction = ({ transaction, nextState }: EditorEvents["beforeTransaction"]) => {
    if (!spansNextPage || nextState.doc === transaction.before) return;
    spansNextPage = false;
    // A surviving group already fills the next page. Keep that boundary
    // until reflow instead of constructing another offscreen group on delete.
    const deletion = removedPaperQuestions(transaction);
    if (!deletion || deletion.index < from || deletion.index >= to - 1 || deletion.removed.childCount !== 1
      || nextState.doc.childCount !== transaction.before.childCount - 1 || view.composing) return;
    const { $from, $to } = nextState.selection;
    if ($from.index(0) >= from && $to.index(0) < to - 1 &&
      nextState.doc.child(to - 2).content === transaction.before.child(to - 1).content) to--;
  };
  function indices(doc: Node) {
    const left = Math.min(from, Math.max(0, doc.childCount - 1));
    return [left, to === 0 ? 0 : Math.min(Math.max(to, left + 1), doc.childCount)];
  }
  root.matchesNode = function (...args) { return !changed && matchesNode.apply(this, args); };
  root.updateChildren = function (active, pos) {
    const doc = this.node, source = this.innerDeco;
    [from, to] = indices(doc);
    if (view.dom.dataset.paperFrom !== String(from)) view.dom.dataset.paperFrom = String(from);
    const render = (left: number, right: number) => {
      const visible = visiblePaperBlocks(doc, left, right, tail);
      tail = visible.node.lastChild?.type === boundaryType ? visible.node.lastChild : null;
      start = visible.start;
      end = visible.end;
      this.node = visible.node;
      this.innerDeco = {
        locals: () => source.locals(doc).filter(d => d.from >= start && d.to <= end && (d.from < end || end === doc.content.size)),
        forChild: (at, child) => child.type === boundaryType ? DecorationSet.empty : source.forChild(at, child)
      };
      updateChildren.call(this, active, pos);
    };
    try {
      // Reconcile both edges inside one view update, before synchronizing the DOM selection.
      if (overlap) render(...overlap);
      render(from, to);
    } finally { this.node = doc; this.innerDeco = source; changed = false; }
    // Selection synchronization reads layout. A drag that hits the newly
    // mounted text in this frame needs the final question wrappers already.
    const finish = beforeSelection;
    beforeSelection = undefined;
    finish?.();
  };
  // Re-parsing at an edge (paste, mobile input, or a browser-joined line)
  // must never interpret a boundary as deleted document content.
  root.parseRange = function (a, b, base) {
    const range = parseRange.call(this, a, b, base);
    if (range.node === view.dom) {
      if (range.from < start) {
        range.from = start;
        range.fromOffset = view.dom.firstElementChild?.hasAttribute("data-paper-boundary") ? 1 : 0;
      }
      if (range.to > end) {
        range.to = end;
        range.toOffset = view.dom.childNodes.length - (view.dom.lastElementChild?.hasAttribute("data-paper-boundary") ? 1 : 0);
      }
    }
    return range;
  };
  const notify = () => subscriptions.get(editor)?.forEach(listener => listener());
  let pages: PaperViewport["pages"] = { first: 0, last: initialEnd === undefined ? Infinity : 15 };
  let printSheets: PaperViewport["pages"];
  const viewport: PaperViewport = {
    request: 0,
    get pages() { return printSheets ?? pages; },
    showPages(first, last) {
      if (!pages || pages.last !== Infinity && first >= pages.first && last <= pages.last) return;
      // Update running lines in batches so a small scroll keeps the same DOM.
      pages = { first: Math.max(0, first - 8), last: last + 8 };
      notify();
    },
    showAllPages(keepRange = false) {
      const previous = pages;
      // Keep tracking scrolls while the selected sheets use all running
      // lines. Only a continuous print needs full-document body layout.
      if (keepRange) printSheets = { first: 0, last: Infinity };
      else pages = undefined;
      notify();
      return () => {
        if (paperViewport(editor) !== viewport) return;
        if (keepRange) printSheets = undefined;
        else pages = previous;
        notify();
      };
    },
    get from() { return from; }, get to() { return to; },
    get start() { return start; }, get end() { return end; },
    bounds(doc) {
      const [left, right] = indices(doc);
      return [paperBlockOffset(doc, left), paperBlockOffset(doc, right)];
    },
    show(left, right, overflow = false, mount) {
      if (view.composing || view.isDestroyed) return;
      spansNextPage = overflow;
      if (!changed && from === left && to === right && !mount?.decorations) return;
      // Move one edge at a time when scrolling. With a stable trailing boundary ProseMirror
      // can match the overlapping suffix by identity, keeping the pictures, formulas and caret
      // on the pages that are still in view even when a whole page of blocks leaves the top.
      if (from < left && left < to && to < right) overlap = [left, to];
      if (left < from && from < right && right < to) overlap = [from, right];
      from = left;
      to = right;
      changed = true;
      beforeSelection = mount?.beforeSelection;
      try {
        if (mount?.decorations) view.dispatch(mount.decorations);
        else view.updateState(view.state);
      } finally { overlap = undefined; beforeSelection = undefined; }
    },
    expand(reason) {
      if (windows.get(editor) !== viewport) return;
      if (reason === "failure") failed.add(editor);
      detach();
      changed = true;
      delete view.dom.dataset.paperFrom;
      root.update = update;
      root.updateChildren = updateChildren;
      root.parseRange = parseRange;
      if (!view.isDestroyed) view.updateState(view.state);
      root.matchesNode = matchesNode;
      pages = undefined;
      notify();
      viewport.layout?.();
    }
  };
  windows.set(editor, viewport);
  windows.set(view, viewport);
  const locateSelection = () => {
    if (!viewport.draggedPicture && deferPaperSelectionScroll(view)) viewport.reveal?.(selectedPagePosition(view));
  };
  const onTransaction = ({ transaction }: EditorEvents["transaction"]) => {
    if (view.isDestroyed) return;
    if (rootOf(view) !== root) viewport.expand("failure");
    // Replacing a node at the same offset need not emit selectionUpdate.
    else if (transaction.scrolledIntoView) locateSelection();
  };
  editor.on("beforeTransaction", beforeTransaction);
  editor.on("transaction", onTransaction);
  editor.on("selectionUpdate", locateSelection);
  const controller = new AbortController();
  for (const type of ["keydown", "beforeinput", "compositionstart", "paste"]) {
    view.dom.addEventListener(type, locateSelection, { capture: true, signal: controller.signal });
  }
  function detach() {
    editor.off("destroy", detach);
    windows.delete(editor);
    windows.delete(view);
    controller.abort();
    editor.off("selectionUpdate", locateSelection);
    editor.off("beforeTransaction", beforeTransaction);
    editor.off("transaction", onTransaction);
  }
  editor.on("destroy", detach);
}
