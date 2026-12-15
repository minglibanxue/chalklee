import { MIN_ISOLATED_PAPER_BLOCKS } from "./questionStripes";
import type { Content, Editor, EditorEvents, JSONContent } from "@tiptap/core";
import { Fragment, Schema, type Node } from "@tiptap/pm/model";
import { EditorState, NodeSelection } from "@tiptap/pm/state";
import { DecorationSet, type Decoration, type EditorView } from "@tiptap/pm/view";
import { removedPaperQuestions } from "./questionNumberStep";
import { paperBlockOffset } from "./paperRange";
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

export function visiblePaperBlocks(doc: Node, from: number, to: number) {
  const blocks = doc.content.content.slice(from, to);
  const start = paperBlockOffset(doc, from);
  const end = start + blocks.reduce((sum, block) => sum + block.nodeSize, 0);
  if (start) blocks.unshift(boundary(start));
  if (end < doc.content.size) blocks.push(boundary(doc.content.size - end));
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
  readonly pages: { first: number; last: number } | undefined;
  subscribePages(listener: () => void): () => void;
  showPages(first: number, last: number): void;
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly end: number;
  bounds(doc: Node): [number, number];
  show(from: number, to: number, spansNextPage?: boolean): void;
  expand(): void;
  reveal?: (position: number, queue?: boolean) => boolean;
  request: number;
  layout?: () => void;
};

const windows = new WeakMap<Editor | EditorView, PaperViewport>();
export function paperViewport(editor: Editor) { return windows.get(editor); }

// ProseMirror normally scrolls a node selection by looking up its DOM. After
// scrolling away from a replace target, both replacement and undo can select
// a node behind a boundary. Let locateSelection reveal it after pagination.
export function deferPaperNodeScroll(view: EditorView) {
  const viewport = windows.get(view);
  const selection = view.state.selection;
  return Boolean(viewport && selection instanceof NodeSelection
    && (selection.from < viewport.start || selection.to > viewport.end));
}

/** A hundred image questions or several thousand formulas can cost more
 * to mount than a book of short paragraphs. Count the actual paper nodes,
 * including inline pictures, without decoding any assets. */
export function needsPaperViewport(doc: JSONContent) {
  const blocks = doc.content ?? [];
  if (blocks.length >= MIN_ISOLATED_PAPER_BLOCKS) return true;
  if (blocks.length < 96) return false;
  let images = 0, formulas = 0;
  const dense = (node: JSONContent): boolean => {
    if (node.type === "imageInline" || node.type === "image") return ++images >= 96;
    if (node.type === "mathInline" || node.type === "blockMath") return ++formulas >= 2048;
    return node.content?.some(dense) ?? false;
  };
  return blocks.some(dense);
}

/** Install before mounting. Never put an abbreviated revision into a save,
 * a command, a plugin's history, or a collaboration transaction. */
export function virtualizePaper(editor: Editor, initial: Content) {
  const doc = editor.schema.nodeFromJSON(initial);
  // Mount the root before asking ProseMirror to construct any costly node
  // views. Publish its complete state synchronously in the same mount.
  editor.setOptions({ content: doc.copy(Fragment.from(doc.firstChild)) as unknown as Content });
  editor.once("mount", () => {
    const view = editor.view;
    const root = rootOf(view);
    if (root && typeof root.update === "function" && typeof root.updateChildren === "function" && typeof root.matchesNode === "function"
      && typeof root.parseRange === "function" && typeof root.innerDeco?.locals === "function") {
      installViewport(editor, view, root);
    }
    view.updateState(EditorState.create({ doc, plugins: view.state.plugins }));
    editor.setOptions({ content: initial });
  });
}

function installViewport(editor: Editor, view: EditorView, root: Root) {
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
  let from = 0, to = 32, start = 0, end = 0, changed = true;
  let spansNextPage = false;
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
    const visible = visiblePaperBlocks(doc, from, to);
    if (view.dom.dataset.paperFrom !== String(from)) view.dom.dataset.paperFrom = String(from);
    start = visible.start;
    end = visible.end;
    this.node = visible.node;
    this.innerDeco = {
      locals: () => source.locals(doc).filter(d => d.from >= start && d.to <= end && (d.from < end || end === doc.content.size)),
      forChild: (at, child) => child.type === boundaryType ? DecorationSet.empty : source.forChild(at, child)
    };
    try { updateChildren.call(this, active, pos); }
    finally { this.node = doc; this.innerDeco = source; changed = false; }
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
  const pageListeners = new Set<() => void>();
  let pages: PaperViewport["pages"] = { first: 0, last: 15 };
  const viewport: PaperViewport = {
    request: 0,
    get pages() { return pages; },
    subscribePages(listener) {
      pageListeners.add(listener);
      return () => { pageListeners.delete(listener); };
    },
    showPages(first, last) {
      if (!pages || first >= pages.first && last <= pages.last) return;
      // Update running lines in batches so a small scroll keeps the same DOM.
      pages = { first: Math.max(0, first - 8), last: last + 8 };
      pageListeners.forEach(listener => listener());
    },
    get from() { return from; }, get to() { return to; },
    get start() { return start; }, get end() { return end; },
    bounds(doc) {
      const [left, right] = indices(doc);
      return [paperBlockOffset(doc, left), paperBlockOffset(doc, right)];
    },
    show(left, right, overflow = false) {
      if (view.composing || view.isDestroyed) return;
      spansNextPage = overflow;
      if (from === left && to === right) return;
      from = left;
      to = right;
      changed = true;
      view.updateState(view.state);
    },
    expand() {
      if (!windows.delete(editor)) return;
      windows.delete(view);
      editor.off("beforeTransaction", beforeTransaction);
      changed = true;
      delete view.dom.dataset.paperFrom;
      root.update = update;
      root.updateChildren = updateChildren;
      root.parseRange = parseRange;
      if (!view.isDestroyed) view.updateState(view.state);
      root.matchesNode = matchesNode;
      pages = undefined;
      pageListeners.forEach(listener => listener());
      viewport.layout?.();
    }
  };
  windows.set(editor, viewport);
  windows.set(view, viewport);
  const locateSelection = () => {
    const selection = view.state.selection;
    const position = selection instanceof NodeSelection ? selection.from : selection.head;
    if ((position < start || position > end || deferPaperNodeScroll(view)) && windows.has(editor)) viewport.reveal?.(position);
  };
  const onTransaction = ({ transaction }: EditorEvents["transaction"]) => {
    if (view.isDestroyed) return;
    if (rootOf(view) !== root) viewport.expand();
    // Replacing a node at the same offset need not emit selectionUpdate.
    else if (transaction.scrolledIntoView && deferPaperNodeScroll(view)) locateSelection();
  };
  editor.on("beforeTransaction", beforeTransaction);
  editor.on("transaction", onTransaction);
  editor.on("selectionUpdate", locateSelection);
  const controller = new AbortController();
  for (const type of ["keydown", "beforeinput", "compositionstart", "paste"]) {
    view.dom.addEventListener(type, locateSelection, { capture: true, signal: controller.signal });
  }
  editor.once("destroy", () => {
    windows.delete(editor);
    windows.delete(view);
    controller.abort();
    editor.off("selectionUpdate", locateSelection);
    editor.off("beforeTransaction", beforeTransaction);
    editor.off("transaction", onTransaction);
  });
}
