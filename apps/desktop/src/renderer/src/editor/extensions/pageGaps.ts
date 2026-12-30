import { Extension, type Editor } from "@tiptap/core";
import { GapCursor } from "@tiptap/pm/gapcursor";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { blockDecorationSet, blockDecorationView } from "../blockDecorations";
import type { ChalkLeeRepeatedTableHeader } from "../pagination";
import type { ChalkLeeRoomOverflow } from "../questionRoomStyle";

type ChalkLeePaginationGapsState = {
  decorations: DecorationSet;
  signature: string | null;
};
export const chalkLeePaginationGapsKey = new PluginKey<ChalkLeePaginationGapsState>("chalkLeePaginationGaps");

export type ChalkLeePageGapSpec = {
  pos: number;
  page: number;
  kind?: "table";
  tableColumns?: number;
  tableHeader?: ChalkLeeRepeatedTableHeader;
  startPx: number;
  fillPx: number;
  /** Room under the question before the gap (留白) that runs past the page's foot. */
  roomOverflow?: ChalkLeeRoomOverflow;
  marginTopPx: number;
  marginBottomPx: number;
  marginLeftPx: number;
  marginRightPx: number;
  bandPx: number;
  /** How far the content the gap sits in is indented from the page's text area, as in a box or a question's analysis. */
  insetLeftPx?: number;
  insetRightPx?: number;
  /** Framed boxes the gap cuts through, outermost first: each closes at the foot of this page and opens again on the next. */
  frames?: ChalkLeePageGapFrame[];
};

/** A framed box as it prints on both sides of a page break, measured from the page's left edge. */
export type ChalkLeePageGapFrame = {
  leftPx: number;
  widthPx: number;
  /** Room for its bottom edge and those of boxes inside it, at the foot of the page. */
  closingPx: number;
  /** Room for its top edge and those of boxes inside it, at the head of the next page. */
  openingPx: number;
  /** Room for the bottom edges of the boxes around it, below its own. */
  outsidePx: number;
  border: { top: string; right: string; bottom: string; left: string };
  radius: { topLeft: string; topRight: string; bottomRight: string; bottomLeft: string };
  background: string;
  /** A finer frame drawn inside it (双线), this far in from its edges: it closes and opens with it. */
  inner?: { insetPx: { top: number; right: number; bottom: number; left: number }; border: ChalkLeePageGapFrame["border"]; radius: ChalkLeePageGapFrame["radius"] };
};

/** Visual page gaps map through edits but never become part of the ChalkLee document. */
export const ChalkLeePaginationGapsExtension = Extension.create({
  name: "chalkLeePaginationGaps",
  addProseMirrorPlugins() {
    return [new Plugin<ChalkLeePaginationGapsState>({
      key: chalkLeePaginationGapsKey,
      appendTransaction(transactions, previous, state) {
        if (!transactions.some(tr => tr.docChanged && tr.getMeta("addToHistory") !== false) || transactions.some(isHistoryTransaction)) return null;
        return keepWritingBeforeQuestion(previous, state);
      },
      state: {
        init: () => ({ decorations: DecorationSet.empty, signature: "" }),
        apply(transaction, value) {
          const replacement = transaction.getMeta(chalkLeePaginationGapsKey) as ChalkLeePaginationGapsState | undefined;
          if (replacement) return replacement;
          if (!transaction.docChanged) return value;
          return {
            decorations: value.decorations.map(transaction.mapping, transaction.doc),
            signature: null
          };
        }
      },
      props: {
        decorations(state) {
          const set = chalkLeePaginationGapsKey.getState(state)?.decorations ?? DecorationSet.empty;
          return blockDecorationView(state.doc, set);
        },
        handleKeyDown: moveAcrossPageGap
      }
    })];
  }
});

/** Typing in room already available above a page break is ordinary body text. Remember that
 * choice with the edit, so printing and reopening don't infer a new question introduction. */
function keepWritingBeforeQuestion(previous: EditorState, state: EditorState) {
  const before = previous.selection.$from, after = state.selection.$from;
  if (!previous.selection.empty || after.depth !== 1 || after.parent.type.name !== "paragraph"
    || after.parent.attrs.separateFromQuestion || !after.parent.content.size) return null;
  const gapCursor = previous.selection instanceof GapCursor && before.depth === 0;
  if (!gapCursor && (before.depth !== 1 || before.parent.type.name !== "paragraph" || before.parent.content.size
    || before.parent.attrs.id !== after.parent.attrs.id)) return null;
  if (after.before() !== (gapCursor ? before.pos : before.before())) return null;

  const start = gapCursor ? before.pos : before.after();
  let end = start;
  for (let index = before.index(0) + (gapCursor ? 0 : 1); index < previous.doc.childCount; index++) {
    const block = previous.doc.child(index);
    if (block.type.name === "question" || block.type.name === "questionGroup") {
      const gaps = chalkLeePaginationGapsKey.getState(previous)?.decorations;
      if (!gaps?.find(start, end, spec => !!spec.geometry).length) return null;
      return state.tr.setNodeAttribute(after.before(), "separateFromQuestion", true);
    }
    if (block.type.name !== "paragraph" || block.attrs.separateFromQuestion) break;
    end += block.nodeSize;
  }
  return null;
}

/** A page spacer inside a paragraph is a box of its own above or below the caret's line. The editor takes it for more
 * of the paragraph and leaves ↑ and ↓ to the browser, which cannot place the caret in it: the caret stayed on the
 * line, or went to the top of the paper. Next to a spacer, the caret goes to the line on its other side. */
function moveAcrossPageGap(view: EditorView, event: KeyboardEvent) {
  const up = event.key === "ArrowUp";
  if ((!up && event.key !== "ArrowDown") || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return false;
  const { selection } = view.state;
  if (!(selection instanceof TextSelection) || (!event.shiftKey && !selection.empty)) return false;
  const $head = selection.$head;
  if (!$head.parent.isTextblock || $head.depth === 0) return false;
  const block = view.nodeDOM($head.before());
  if (!(block instanceof HTMLElement)) return false;
  const gaps = block.querySelectorAll<HTMLElement>(":scope > .chalklee-page-gap");
  if (!gaps.length) return false;
  let caret: { left: number; top: number; bottom: number };
  try {
    caret = view.coordsAtPos($head.pos, up ? 1 : -1);
  } catch {
    return false;
  }
  const line = Math.max(4, caret.bottom - caret.top);
  for (const gap of gaps) {
    const rect = gap.getBoundingClientRect();
    if (rect.height <= 0) continue;
    const beside = up ? Math.abs(rect.bottom - caret.top) <= line : Math.abs(rect.top - caret.bottom) <= line;
    if (!beside) continue;
    const found = view.posAtCoords({ left: caret.left, top: up ? rect.top - Math.min(4, line / 2) : rect.bottom + Math.min(4, line / 2) });
    if (!found) return false;
    const $target = view.state.doc.resolve(found.pos);
    const target = $target.parent.inlineContent
      ? TextSelection.create(view.state.doc, event.shiftKey ? selection.anchor : found.pos, found.pos)
      : Selection.near($target, up ? -1 : 1);
    view.dispatch(view.state.tr.setSelection(target).scrollIntoView());
    return true;
  }
  return false;
}

/** Identifies a layout of page spacers; equal signatures render identically. */
export function chalkLeePageGapSignature(specs: ChalkLeePageGapSpec[]) {
  return specs.map(spec => `${spec.pos}:${spec.page}:${roundedMetric(spec.startPx)}:${pageGapGeometry(spec)}`).join("|");
}

function pageGapGeometry(spec: ChalkLeePageGapSpec) {
  return [
    spec.kind ?? "inline",
    spec.tableColumns ?? 0,
    spec.tableHeader?.signature ?? "no-header",
    roundedMetric(spec.fillPx),
    ...(spec.roomOverflow ? [`${spec.roomOverflow.from}-${roundedMetric(spec.roomOverflow.px)}`] : []),
    roundedMetric(spec.marginTopPx),
    roundedMetric(spec.marginBottomPx),
    roundedMetric(spec.marginLeftPx),
    roundedMetric(spec.marginRightPx),
    roundedMetric(spec.bandPx),
    roundedMetric(spec.insetLeftPx ?? 0),
    roundedMetric(spec.insetRightPx ?? 0),
    JSON.stringify(spec.frames ?? [])
  ].join(":");
}

export function setChalkLeePageGaps(editor: Editor, specs: ChalkLeePageGapSpec[]) {
  const tr = chalkLeePageGapTransaction(editor, specs);
  if (tr) editor.view.dispatch(tr);
}

/** A new visible range can install its gaps and picture decorations together. */
export function chalkLeePageGapTransaction(editor: Editor, specs: ChalkLeePageGapSpec[], tr?: Transaction) {
  const signature = chalkLeePageGapSignature(specs);
  const current = chalkLeePaginationGapsKey.getState(editor.state);
  if (current?.signature === signature) return tr;
  const mapped = new Map(current?.decorations.find().filter(mark => mark.spec.geometry).map(mark => [mark.from, mark]));
  const renumbered = new Map<number, ChalkLeePageGapSpec>();
  const widgets = specs.flatMap(spec => {
    const geometry = pageGapGeometry(spec);
    const previous = mapped.get(spec.pos)?.spec;
    mapped.delete(spec.pos);
    const reuse = previous?.geometry === geometry;
    if (reuse && (previous.page !== spec.page || previous.startPx !== spec.startPx)) {
      renumbered.set(previous.page, spec);
    }
    const spacer = Decoration.widget(spec.pos, () => createChalkLeePageGap(spec), {
      side: -1, geometry, page: spec.page, startPx: spec.startPx,
      key: reuse ? previous.key : `chalklee-page-gap-${spec.page}:${spec.pos}:${spec.startPx}:${geometry}`
    });
    const headers = spec.kind === "table" && spec.tableHeader ? spec.tableHeader.rows.map((row, index) =>
      Decoration.widget(spec.pos, () => row.cloneNode(true) as HTMLTableRowElement, {
        side: 0, key: `chalklee-page-repeat-header-${spec.page}-${index}-${spec.tableHeader?.signature}`
      })) : [];
    const { roomOverflow: room } = spec;
    return [spacer, ...headers, ...(room ? [Decoration.node(room.from, room.to,
      { "data-room-overflow": "", style: `--chalklee-room-overflow: ${room.px}px` }, { key: `chalklee-room-overflow-${roundedMetric(room.px)}` })] : [])];
  });
  const decorations = blockDecorationSet(editor.state.doc, widgets);
  // Earlier pages can change the number and flow offset of a break without moving its
  // anchor. Keep its calibrated DOM height and update the labels used by print and layout.
  if (renumbered.size) {
    for (const gap of editor.view.dom.querySelectorAll<HTMLElement>(".chalklee-page-gap:not(.chalklee-front-spacer *)")) {
      const spec = renumbered.get(Number(gap.dataset.page));
      if (!spec) continue;
      if (gap.dataset.page !== String(spec.page)) {
        gap.dataset.page = String(spec.page);
        gap.dataset.chalkleePageGap = String(spec.page);
      }
      gap.dataset.pageStart = String(spec.startPx);
    }
  }
  if (samePageDecorations(current?.decorations, decorations)) return tr;
  return (tr ?? editor.state.tr)
    .setMeta(chalkLeePaginationGapsKey, { decorations, signature } satisfies ChalkLeePaginationGapsState)
    .setMeta("addToHistory", false);
}

/**
 * What a new sheet skips in the columns: `emptyColumns` breaks. Before a block across the columns, where no break holds,
 * the last column is filled for `restPx` instead; `rest` says that is the column the manual break itself is in, and
 * `place` marks where the text before it ends.
 */
export type ChalkLeeColumnSkip = { pos: number; emptyColumns: number; restPx?: number; rest?: boolean; place?: boolean };

/** A manual page break skips the remaining columns, without adding saved nodes. */
export function setChalkLeeColumnPageBreaks(editor: Editor, specs: ChalkLeeColumnSkip[]) {
  const tr = chalkLeeColumnBreakTransaction(editor, specs);
  if (!tr) return false;
  editor.view.dispatch(tr);
  return true;
}

export function chalkLeeColumnBreakTransaction(editor: Editor, specs: ChalkLeeColumnSkip[]) {
  const current = chalkLeePaginationGapsKey.getState(editor.state);
  if (!specs.length && current?.decorations === DecorationSet.empty) return;
  const keyOf = (spec: ChalkLeeColumnSkip) => `${spec.emptyColumns}${spec.restPx === undefined ? "" : `-${spec.rest ? "rest" : "fill"}-${spec.restPx}`}${spec.place ? "-place" : ""}`;
  const signature = `columns:${specs.map(spec => `${spec.pos}:${keyOf(spec)}`).join("|")}`;
  if (current?.signature === signature) return;
  const decorations = blockDecorationSet(editor.state.doc, specs.filter(spec => spec.emptyColumns > 0 || spec.restPx !== undefined).map(spec =>
    Decoration.widget(spec.pos, () => {
      const skip = document.createElement("span");
      skip.className = "chalklee-column-page-skip";
      skip.contentEditable = "false";
      skip.setAttribute("aria-hidden", "true");
      if (spec.place) skip.append(Object.assign(document.createElement("span"), { className: "chalklee-column-page-place" }));
      for (let index = 0; index < spec.emptyColumns; index += 1) skip.append(document.createElement("span"));
      if (spec.restPx !== undefined) {
        const rest = document.createElement("span");
        rest.className = "chalklee-column-page-rest";
        rest.style.height = `${spec.restPx}px`;
        skip.append(rest);
        if (spec.rest) skip.dataset.rest = "";
      }
      return skip;
    }, { side: -1, key: `chalklee-column-page-skip-${keyOf(spec)}` })
  ));
  // A text edit can move a break without changing which column it ends in.
  // Its existing skip widget has already moved with the document transaction.
  if (samePageDecorations(current?.decorations, decorations)) return;
  return editor.state.tr
    .setMeta(chalkLeePaginationGapsKey, { decorations, signature } satisfies ChalkLeePaginationGapsState)
    .setMeta("addToHistory", false);
}

function samePageDecorations(current: DecorationSet | undefined, next: DecorationSet) {
  const mapped = current?.find() ?? [];
  const measured = next.find();
  return mapped.length === measured.length && mapped.every((widget, index) =>
    widget.from === measured[index].from && widget.spec.key === measured[index].spec.key
    && widget.spec.page === measured[index].spec.page && widget.spec.startPx === measured[index].spec.startPx);
}

export function createChalkLeePageGap(spec: ChalkLeePageGapSpec) {
  if (spec.kind === "table") return createChalkLeeTablePageGap(spec);
  const gap = document.createElement("span");
  gap.className = "chalklee-page-gap";
  gap.contentEditable = "false";
  gap.setAttribute("aria-hidden", "true");
  gap.dataset.chalkleePageGap = String(spec.page);
  gap.dataset.page = String(spec.page);
  gap.dataset.pageStart = String(spec.startPx);
  // The gap reaches from page edge to page edge, however deep in boxes and questions it sits, so no frame
  // edge or tint shows through the margins; the boxes it cuts get the edges they print with on each page.
  const left = spec.marginLeftPx + (spec.insetLeftPx ?? 0), right = spec.marginRightPx + (spec.insetRightPx ?? 0);
  const opening = Math.max(0, ...(spec.frames ?? []).map(frame => frame.openingPx));
  gap.style.height = `${spec.fillPx + spec.marginBottomPx + spec.bandPx + spec.marginTopPx + opening}px`;
  gap.style.marginLeft = `-${left}px`;
  gap.style.marginRight = `-${right}px`;
  gap.style.width = `calc(100% + ${left + right}px)`;
  gap.style.setProperty("--chalklee-gap-ml", `${left}px`);
  gap.style.setProperty("--chalklee-gap-mr", `${right}px`);
  gap.style.setProperty("--chalklee-gap-body-ml", `${spec.marginLeftPx}px`);
  gap.style.setProperty("--chalklee-gap-body-mr", `${spec.marginRightPx}px`);
  gap.style.setProperty("--chalklee-gap-fill", `${spec.fillPx}px`);
  gap.style.setProperty("--chalklee-gap-mb", `${spec.marginBottomPx}px`);
  gap.style.setProperty("--chalklee-gap-mt", `${spec.marginTopPx}px`);
  gap.style.setProperty("--chalklee-gap-band", `${spec.bandPx}px`);
  gap.style.setProperty("--chalklee-gap-open", `${opening}px`);
  for (const frame of spec.frames ?? []) gap.append(gapFrameEdge(frame, "closing"), gapFrameEdge(frame, "opening"));
  return gap;
}

/**
 * Printing ends a broken box at the foot of the text area, where the gap's fill ends (the fill is corrected to the
 * sheet edge after layout), and starts it again at the next page's head: the box's sides run down the fill.
 */
function gapFrameEdge(frame: ChalkLeePageGapFrame, side: "closing" | "opening") {
  const edge = document.createElement("span");
  edge.className = `chalklee-page-gap-frame ${side}`;
  const closing = side === "closing";
  const top = `min(0px, calc(var(--chalklee-gap-fill) - ${frame.closingPx}px))`;
  Object.assign(edge.style, {
    left: `${frame.leftPx}px`,
    width: `${frame.widthPx}px`,
    ...(closing
      ? { top, height: `calc(var(--chalklee-gap-fill) - ${frame.outsidePx}px - ${top})` }
      : { bottom: "0", height: `${frame.openingPx}px` }),
    background: frame.background,
    borderLeft: frame.border.left,
    borderRight: frame.border.right,
    [closing ? "borderBottom" : "borderTop"]: closing ? frame.border.bottom : frame.border.top,
    borderRadius: closing ? `0 0 ${frame.radius.bottomRight} ${frame.radius.bottomLeft}` : `${frame.radius.topLeft} ${frame.radius.topRight} 0 0`
  });
  if (frame.inner) {
    const line = document.createElement("span"), { insetPx, border, radius } = frame.inner;
    line.className = "chalklee-page-gap-frame-line";
    Object.assign(line.style, {
      left: `${insetPx.left}px`,
      right: `${insetPx.right}px`,
      top: closing ? "0" : `${insetPx.top}px`,
      bottom: closing ? `${insetPx.bottom}px` : "0",
      borderLeft: border.left,
      borderRight: border.right,
      [closing ? "borderBottom" : "borderTop"]: closing ? border.bottom : border.top,
      borderRadius: closing ? `0 0 ${radius.bottomRight} ${radius.bottomLeft}` : `${radius.topLeft} ${radius.topRight} 0 0`
    });
    edge.append(line);
  }
  return edge;
}

function createChalkLeeTablePageGap(spec: ChalkLeePageGapSpec) {
  const gap = document.createElement("tr");
  gap.className = "chalklee-page-gap chalklee-page-gap-table";
  gap.contentEditable = "false";
  gap.setAttribute("aria-hidden", "true");
  gap.dataset.chalkleePageGap = String(spec.page);
  gap.dataset.page = String(spec.page);
  gap.dataset.pageStart = String(spec.startPx);
  setChalkLeePageGapMetrics(gap, spec);

  const cell = document.createElement("td");
  cell.colSpan = Math.max(1, spec.tableColumns ?? 1);
  cell.contentEditable = "false";
  const fill = document.createElement("span");
  fill.className = "chalklee-page-gap-table-fill";
  cell.append(fill);
  gap.append(cell);
  return gap;
}

function setChalkLeePageGapMetrics(gap: HTMLElement, spec: ChalkLeePageGapSpec) {
  const total = spec.fillPx + spec.marginBottomPx + spec.bandPx + spec.marginTopPx;
  gap.style.height = `${total}px`;
  gap.style.setProperty("--chalklee-gap-total", `${total}px`);
  gap.style.setProperty("--chalklee-gap-fill", `${spec.fillPx}px`);
  gap.style.setProperty("--chalklee-gap-mb", `${spec.marginBottomPx}px`);
  gap.style.setProperty("--chalklee-gap-mt", `${spec.marginTopPx}px`);
  gap.style.setProperty("--chalklee-gap-band", `${spec.bandPx}px`);
  gap.style.setProperty("--chalklee-gap-ml", `${spec.marginLeftPx}px`);
  gap.style.setProperty("--chalklee-gap-mr", `${spec.marginRightPx}px`);
  gap.style.setProperty("--chalklee-gap-body-ml", `${spec.marginLeftPx}px`);
  gap.style.setProperty("--chalklee-gap-body-mr", `${spec.marginRightPx}px`);
}

function roundedMetric(value: number) {
  return Math.round(value * 10) / 10;
}
