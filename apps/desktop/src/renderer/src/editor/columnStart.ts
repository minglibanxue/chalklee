import type { ChalkLeePageAppearance } from "@chalklee/format";
import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Slice, type Node as ProseMirrorNode, type ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { chalkLeeColumnLayout } from "../../../shared/document/columnLayout";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { chalkLeePageSizePt } from "./pagination";
import { chalkLeeElementScale } from "./viewport";

/**
 * 从右栏开始: a break that makes what follows start in a later column of its sheet (`pageBreak.column`), however much is
 * written before it. It is not shown: a press on an empty column puts it there with a line to type on, Backspace at the
 * start of what follows takes it out, and a question's ⋯ menu does either.
 */

type ColumnStartNode = ProseMirrorNode & { attrs: { column: number } };
export const isChalkLeeColumnStart = (node: ProseMirrorNode | null | undefined): node is ColumnStartNode =>
  node?.type.name === "pageBreak" && node.attrs.column != null;

const newId = () => `node_${crypto.randomUUID()}`;

type Columns = { count: number; column: (x: number) => number; sheet: (y: number) => number; inBody: (y: number) => boolean };

/** Where the columns of the paper are on screen; null for a paper in one. */
function columnsOnScreen(view: EditorView): Columns | null {
  const page = view.state.doc.attrs.runtimePage as ChalkLeePageAppearance | null, layout = page && chalkLeeColumnLayout(page);
  const paper = view.dom.closest<HTMLElement>(".chalklee-paper");
  if (!page || !layout || layout.count < 2 || !paper) return null;
  const { left, top } = view.dom.getBoundingClientRect(), scale = chalkLeeElementScale(paper);
  const step = (layout.widthPt + layout.gapPt) * 4 / 3, sheetHeight = chalkLeePageSizePt(page).height * 4 / 3;
  const sheetStep = sheetHeight + DOCUMENT_PAGE_GAP_PX, bodyHeight = sheetHeight - (page.marginsPt.top + page.marginsPt.bottom) * 4 / 3;
  const down = (y: number) => (y - top) / scale;
  return {
    count: layout.count,
    column: x => Math.max(0, Math.min(layout.count - 1, Math.floor(((x - left) / scale + layout.gapPt * 2 / 3) / step))),
    sheet: y => Math.floor((down(y) + .5) / sheetStep),
    inBody: y => down(y) >= 0 && down(y) % sheetStep <= bodyHeight
  };
}

/**
 * What a press on blank paper in columns points at: the place after the block above it in that column, or, in a column
 * of the sheet with nothing in it, the place for what is written there and the `column` it is. Null for a paper in one
 * column and for a point on no column.
 */
export function chalkLeeColumnPlaceAt(view: EditorView, x: number, y: number): { position: number; column: number | null } | null {
  const columns = columnsOnScreen(view);
  if (!columns?.inBody(y)) return null;
  const sheet = columns.sheet(y), column = columns.column(x);
  /** After what stands in the columns before it on the sheet; and after the block above the point. */
  let before: number | null = null, above: number | null = null;
  let written = false, on = false, done = false;
  view.state.doc.forEach((node, offset) => {
    if (done) return;
    const element = view.nodeDOM(offset);
    if (!(element instanceof HTMLElement)) return;
    const rects = Array.from(element.getClientRects()).filter(rect => columns.sheet(rect.top) === sheet);
    if (!rects.length) return;
    if (element.matches("[data-across-columns]")) {
      // Under a title across them the columns begin again; one below the point ends those it is in.
      if (rects.at(-1)!.bottom <= y) { written = false; before = above = null; } else done = true;
      return;
    }
    if (isChalkLeeColumnStart(node)) { before ??= offset; return; }
    if (node.type.name === "pageBreak" || node.type.name === "outputAppendix") { done = true; return; }
    const end = offset + node.nodeSize;
    for (const rect of rects) {
      const at = columns.column(rect.left + 1);
      if (at < column) before = end;
      if (at !== column) continue;
      written = true;
      if (rect.top > y) continue;
      if (rect.bottom >= y) on = true;
      above = end;
    }
  });
  if (!written) return before === null ? null : { position: before, column: column + 1 };
  return above === null || on ? null : { position: above, column: null };
}

/** Puts a line to type on at the top of an empty column, the caret in it. The first needs nothing to start it. */
export function chalkLeeStartColumnTransaction(state: EditorState, position: number, column: number): Transaction {
  const { pageBreak, paragraph } = state.schema.nodes, id = newId(), line = paragraph.create({ id });
  // A direct click from one empty column to another moves the placeholder.
  const transaction = state.tr, previous = emptyColumnLine(state.doc, columnStartKey.getState(state));
  if (previous?.unused) transaction.delete(previous.from, previous.to);
  const at = transaction.mapping.map(position), left = transaction.doc.nodeAt(at);
  const reuse = isChalkLeeColumnStart(left) && left.attrs.column === column;
  const start = reuse ? at + left.nodeSize : at;
  const marker = column > 1 && !reuse ? pageBreak.create({ id: newId(), column }) : null;
  const next = transaction.doc.nodeAt(start)?.attrs.id ?? null;
  transaction.insert(start, marker ? [marker, line] : line);
  return transaction.setSelection(TextSelection.create(transaction.doc, start + (marker?.nodeSize ?? 0) + 1))
    .setMeta(columnStartKey, { line: id, marker: marker?.attrs.id ?? null, next }).setMeta("addToHistory", false);
}

/** Starts a column on a press at (x, y), if nothing is written in it yet, ready to be typed in. */
export function pressChalkLeeEmptyColumn(view: EditorView, x: number, y: number): boolean {
  if (!view.editable || view.dom.closest(".chalklee-paper")?.matches("[data-typesetting], [data-layout-sample]")) return false;
  const place = chalkLeeColumnPlaceAt(view, x, y);
  if (!place?.column) return false;
  view.focus();
  view.dispatch(chalkLeeStartColumnTransaction(view.state, place.position, place.column));
  // What is typed there is a step of its own.
  view.dispatch(closeHistory(view.state.tr));
  return true;
}

/** The column after the one a top-level block starts or ends in, or null in the last and on a paper in one. */
function chalkLeeNextColumnOf(view: EditorView, position: number, side: "start" | "end" = "start"): number | null {
  const columns = columnsOnScreen(view), element = columns && view.nodeDOM(position);
  const rect = element instanceof HTMLElement ? Array.from(element.getClientRects()).at(side === "start" ? 0 : -1) : null;
  if (!columns || !rect || element instanceof HTMLElement && element.matches("[data-across-columns]")) return null;
  const column = columns.column(rect.left + 1);
  return column + 1 < columns.count ? column + 2 : null;
}

/** The column after the one the caret's top-level block ends in, or null in the last and on a paper in one. */
export function chalkLeeCaretNextColumn(view: EditorView): number | null {
  const { $to } = view.state.selection;
  return $to.depth ? chalkLeeNextColumnOf(view, $to.before(1), "end") : null;
}

/** 分栏符: what follows a place, or an empty line it takes the place of, starts in the next column, the caret with it. */
export function insertChalkLeeColumnStart(view: EditorView, from: number, to = from): boolean {
  const { state } = view, { pageBreak, paragraph } = state.schema.nodes, column = chalkLeeCaretNextColumn(view);
  if (column === null) return false;
  const after = state.doc.resolve(to).nodeAfter, written = after && after.type.name !== "outputAppendix" && after.attrs.runtimeAuto == null;
  const transaction = closeHistory(state.tr).replaceWith(from, to, [pageBreak.create({ id: newId(), column }), ...written ? [] : [paragraph.create({ id: newId() })]]);
  view.dispatch(transaction.setSelection(Selection.near(transaction.doc.resolve(from + 1), 1)));
  view.dispatch(closeHistory(view.state.tr));
  view.focus();
  return true;
}

/** What a top-level question can do here: start in the next column, or, where it is made to, go on after what is before it. */
export function chalkLeeColumnStartOffer(view: EditorView, position: number): { start: number | null; label: string; title: string } | null {
  const $position = view.state.doc.resolve(position), page = view.state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  const count = page ? chalkLeeColumnLayout(page).count : 1;
  if ($position.depth || count < 2) return null;
  if (isChalkLeeColumnStart($position.nodeBefore)) return { start: null, label: count === 2 ? "接着左栏排" : "接着上一栏排", title: "不再固定从这一栏开始" };
  const start = chalkLeeNextColumnOf(view, position);
  return start === null ? null : { start, label: count === 2 ? "从右栏开始" : "从下一栏开始", title: "前面增减内容时，仍从这一栏开始" };
}

/** Makes a top-level block start in a column, or go on after what is before it, as one step to undo. */
export function setChalkLeeColumnStart(view: EditorView, position: number, column: number | null): boolean {
  const { state } = view, before = state.doc.resolve(position).nodeBefore, has = isChalkLeeColumnStart(before);
  if (column === null && !has) return false;
  const from = has ? position - before.nodeSize : position;
  const transaction = closeHistory(state.tr);
  view.dispatch(column === null ? transaction.delete(from, position) : transaction.replaceWith(from, position, state.schema.nodes.pageBreak.create({ id: newId(), column })));
  view.dispatch(closeHistory(view.state.tr));
  return true;
}

/** Whether a caret is at the very start (-1) or end (1) of its top-level block. */
function atEdge($pos: ResolvedPos, side: -1 | 1) {
  if (!$pos.depth || !$pos.parent.isTextblock || $pos.parentOffset !== (side < 0 ? 0 : $pos.parent.content.size)) return false;
  for (let depth = $pos.depth - 1; depth > 0; depth -= 1) if ($pos.index(depth) !== (side < 0 ? 0 : $pos.node(depth).childCount - 1)) return false;
  return true;
}

/** Backspace where a column was made to start, or Delete before it: what follows goes on after what is before. */
export function chalkLeeJoinColumnTransaction(state: EditorState, side: -1 | 1): Transaction | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty || !atEdge(selection.$from, side)) return null;
  const edge = side < 0 ? selection.$from.before(1) : selection.$from.after(1), $edge = state.doc.resolve(edge);
  const node = side < 0 ? $edge.nodeBefore : $edge.nodeAfter;
  if (!isChalkLeeColumnStart(node)) return null;
  return closeHistory(state.tr).delete(side < 0 ? edge - node.nodeSize : edge, side < 0 ? edge : edge + node.nodeSize).scrollIntoView();
}

/** Only the line and marker made for this caret can be discarded. */
type ColumnStartState = { line: string; marker: string | null; next: string | null } | null;
const columnStartKey = new PluginKey<ColumnStartState>("chalkLeeColumnStart");

function emptyColumnLine(doc: ProseMirrorNode, start: ColumnStartState | undefined) {
  if (!start) return null;
  for (let index = 0, offset = 0; index < doc.childCount; index += 1) {
    const node = doc.child(index);
    if (node.attrs.id === start.line) {
      if (node.type.name !== "paragraph" || node.content.size) return null;
      const before = index ? doc.child(index - 1) : null, after = doc.maybeChild(index + 1);
      const unused = !after || after.type.name === "outputAppendix" || after.attrs.runtimeAuto != null || after.attrs.id === start.next;
      // Enter leaves the first line blank on purpose. A question inserted below it takes its place.
      if (!unused && after.isTextblock) return null;
      const removeMarker = unused && start.marker && isChalkLeeColumnStart(before) && before.attrs.id === start.marker;
      return { from: removeMarker ? offset - before.nodeSize : offset, to: offset + node.nodeSize, unused };
    }
    offset += node.nodeSize;
  }
  return null;
}

/** An earlier edit can be saved while the caret is still waiting in this column. Leave the live selection alone. */
export function chalkLeeColumnSnapshot(state: EditorState, doc = state.doc): ProseMirrorNode {
  const line = emptyColumnLine(doc, columnStartKey.getState(state));
  return line?.unused ? doc.replace(line.from, line.to, Slice.empty) : doc;
}

/** Leaving an unused line can be appended to a selection change or to an actual edit. */
export function chalkLeeOnlyMovedColumnCaret(transaction: Transaction, appended: readonly Transaction[]): boolean {
  const movesCaret = (tr: Transaction) => tr.getMeta(columnStartKey) !== undefined;
  return (movesCaret(transaction) || appended.some(movesCaret))
    && (!transaction.docChanged || movesCaret(transaction)) && appended.every(tr => !tr.docChanged || movesCaret(tr));
}

export function chalkLeeLeftColumnLineTransaction(state: EditorState): Transaction | null {
  const start = columnStartKey.getState(state), { $head } = state.selection;
  if (!start || $head.depth && $head.node(1).attrs.id === start.line) return null;
  const line = emptyColumnLine(state.doc, start);
  if (!line) return null;
  const transaction = state.tr.delete(line.from, line.to);
  // Removing the line above an inserted block is undone with the insertion.
  return line.unused ? transaction.setMeta(columnStartKey, null).setMeta("addToHistory", false) : transaction;
}

export const chalkLeeColumnStartPlugin = () => new Plugin<ColumnStartState>({
  key: columnStartKey,
  state: {
    init: () => null,
    apply: (transaction, current) => transaction.getMeta(columnStartKey) !== undefined ? transaction.getMeta(columnStartKey) as ColumnStartState : current
  },
  appendTransaction(transactions, before, state) {
    if (!transactions.some(transaction => transaction.selectionSet || transaction.docChanged)) return null;
    const { selection } = state;
    // Nothing is shown to select: the caret goes on past it.
    if (selection instanceof NodeSelection && isChalkLeeColumnStart(selection.node)) {
      const onward = before.selection.from <= selection.from;
      return state.tr.setSelection(Selection.near(state.doc.resolve(onward ? selection.to : selection.from), onward ? 1 : -1));
    }
    return chalkLeeLeftColumnLineTransaction(state);
  },
  props: {
    handleKeyDown(view, event) {
      const side = event.key === "Backspace" ? -1 : event.key === "Delete" ? 1 : null;
      if (!side || !view.editable || view.composing || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return false;
      const transaction = chalkLeeJoinColumnTransaction(view.state, side);
      if (!transaction) return false;
      view.dispatch(transaction);
      view.dispatch(closeHistory(view.state.tr));
      return true;
    }
  }
});

export const ChalkLeeColumnStartExtension = Extension.create({
  name: "chalkLeeColumnStart",
  // Ahead of the keys that join blocks.
  priority: 1_400,
  addProseMirrorPlugins: () => [chalkLeeColumnStartPlugin()]
});
