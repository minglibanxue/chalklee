import { Extension, type Editor } from "@tiptap/core";
import type { ChalkLeeTabStop } from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { lineTabStops } from "../../../shared/document/tabStops";
import { selectedTextBlocks } from "./textFormatting";
import { chalkLeeElementScale } from "./viewport";

/** 制表位: where the text after a tab character is lined up, set on the ruler paragraph by paragraph. */

const PX_PER_PT = 96 / 72;
/** Two stops this near each other are one. */
const SAME_PT = 1;
export const CHALKLEE_MAX_TAB_STOPS = 32;
const MAX_POSITION_PT = 2000;

/** The stops as they are kept: in order, no two alike, nothing that is not one. */
export function chalkLeeTabStops(value: unknown): ChalkLeeTabStop[] {
  if (!Array.isArray(value)) return [];
  const stops: ChalkLeeTabStop[] = [];
  for (const item of [...value].sort((a, b) => Number(a?.positionPt) - Number(b?.positionPt))) {
    const positionPt = Math.round(Number(item?.positionPt) * 100) / 100;
    if (!(positionPt > 0 && positionPt <= MAX_POSITION_PT) || stops.length >= CHALKLEE_MAX_TAB_STOPS) continue;
    if (stops.length && positionPt - stops[stops.length - 1].positionPt < SAME_PT) continue;
    stops.push(item.align === "center" || item.align === "right" ? { positionPt, align: item.align } : { positionPt });
  }
  return stops;
}

const written = (stops: readonly ChalkLeeTabStop[]) => stops.map(stop => stop.align ? `${stop.positionPt}:${stop.align}` : String(stop.positionPt)).join(" ") || null;
const read = (value: string | null | undefined) => chalkLeeTabStops((value ?? "").split(" ").map(item => {
  const [positionPt, align] = item.split(":");
  return { positionPt: Number(positionPt), align };
}));

/** As the paper and a question's card write them on the paragraph, where its tabs are measured from. */
export const chalkLeeTabStopsAttribute = (value: unknown) => written(chalkLeeTabStops(value));

/** The paragraph and heading attribute; a new line split off keeps its stops, as it keeps its indents. */
export const tabStopsAttribute = {
  default: null,
  parseHTML: (element: HTMLElement) => { const stops = read(element.getAttribute("data-tab-stops")); return stops.length ? stops : null; },
  renderHTML: (attrs: Record<string, unknown>) => { const stops = chalkLeeTabStopsAttribute(attrs.tabStops); return stops ? { "data-tab-stops": stops } : {}; }
};

/** What is done to a stop: `at` names one there is, moved or given another alignment by `to` and taken off without; `to` alone adds one. */
export type ChalkLeeTabStopChange = { at?: number; to?: ChalkLeeTabStop };

export function chalkLeeChangedTabStops(value: unknown, { at, to }: ChalkLeeTabStopChange): ChalkLeeTabStop[] {
  const stops = chalkLeeTabStops(value);
  const kept = at === undefined ? stops : stops.filter(stop => Math.abs(stop.positionPt - at) >= SAME_PT);
  // Selected along with the one changed, but without that stop.
  if (at !== undefined && kept.length === stops.length) return stops;
  // A different paragraph in the selection may already be full, including stops in a wider column.
  if (at === undefined && stops.length >= CHALKLEE_MAX_TAB_STOPS) return stops;
  return to ? chalkLeeTabStops([...kept.filter(stop => Math.abs(stop.positionPt - to.positionPt) >= SAME_PT), to]) : kept;
}

/** The change in every selected paragraph and heading, in one undoable step. Options line up in their own grid. */
export function chalkLeeTabStopsTransaction(state: EditorState, change: ChalkLeeTabStopChange): Transaction {
  const transaction = state.tr;
  for (const { node, position } of selectedTextBlocks(state)) {
    if (state.doc.resolve(position).parent.type.name === "option") continue;
    const stops = chalkLeeChangedTabStops(node.attrs.tabStops, change);
    if (written(stops) === chalkLeeTabStopsAttribute(node.attrs.tabStops)) continue;
    transaction.setNodeMarkup(position, undefined, { ...node.attrs, tabStops: stops.length ? stops : null }, node.marks);
  }
  return transaction;
}

/** The widths tabs need so that the text after each lands on its stop. `x` counts in pixels from where the stops are measured. */
export type ChalkLeeTabRun = {
  /** Where the tab starts, if that is known by itself: the first tab of a line. */
  x?: number;
  /** The words between the tab before and this one. */
  before: number;
  /** The words after it, up to the next tab or the end of the line. */
  after: number;
};

/**
 * Where the text after each tab of a paragraph starts, or null past the last stop, where a tab is only a gap. A tab
 * goes to the next stop there is, at least `least` further on; words too long to end at or centre on theirs follow at once.
 */
export function chalkLeeTabTargets(stops: ReadonlyArray<{ x: number; align?: "center" | "right" }>, tabs: readonly ChalkLeeTabRun[], least: number, gap: number): Array<number | null> {
  let end = 0;
  return tabs.map(({ x, before, after }) => {
    const start = x ?? end + before;
    const stop = stops.find(item => item.x >= start + least);
    if (!stop) { end = start + gap; return null; }
    const target = stop.align === "right" ? stop.x - after : stop.align === "center" ? stop.x - after / 2 : stop.x;
    end = Math.max(start + least, target);
    return end;
  });
}

type Box = { left: number; right: number; top: number; bottom: number };
/** The words of a range as they are wide on one line, however many it is on now. */
function naturalWidth(range: Range) {
  const lines: Box[] = [];
  for (const rect of range.getClientRects()) {
    if (!rect.width) continue;
    const middle = (rect.top + rect.bottom) / 2;
    const line = lines.find(item => middle > item.top && middle < item.bottom || (item.top + item.bottom) / 2 > rect.top && (item.top + item.bottom) / 2 < rect.bottom);
    if (!line) lines.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
    else { line.left = Math.min(line.left, rect.left); line.right = Math.max(line.right, rect.right); }
  }
  return lines.reduce((sum, line) => sum + line.right - line.left, 0);
}

/** The part of a paragraph, whole or continued in the next column, that a place on the screen is in. */
export function chalkLeeParagraphPart(paragraph: HTMLElement, x: number, y: number): DOMRect | undefined {
  const parts = [...paragraph.getClientRects()];
  return parts.find(part => x >= part.left - 1 && x <= part.right + 1 && y >= part.top - 1 && y <= part.bottom + 1) ?? parts[0];
}

type TabSize = { tab: HTMLElement; size: string; display: string };

/** Width from the same origin as the ruler, in unscaled pixels. Left padding is the indent, not the origin. */
function tabRoom(part: DOMRect, scale: number, style: CSSStyleDeclaration) {
  return part.width / scale - (parseFloat(style.borderLeftWidth) || 0) - (parseFloat(style.borderRightWidth) || 0) - (parseFloat(style.paddingRight) || 0);
}

const minimumAdvance = (em: number) => em * .3;

/** Stops are stored to hundredths of a point, while the width of a sheet is laid out in fractional pixels. */
export function chalkLeeFittedTab(target: number | null, room: number, after: number, start: number, line: number) {
  if (target === null || target > room + .02) return null;
  // Leave half a pixel for rounding when the words end right at the edge, even before any words are typed.
  const latest = room - after - .5;
  const at = latest < target && latest > target - 1 ? latest : target;
  // Before a hanging indent a native tab lands on the line origin itself, regardless of tab-size.
  // Give that tab its own origin at the caret, retaining the actual tab character for editing and copying.
  const isolated = start < line - .02;
  const width = at - (isolated ? start : line);
  return width > 0 ? { width, isolated } : null;
}

/** A native tab counts from the paragraph's padding, or the start of a line beside a picture. */
function tabSizes(paragraph: HTMLElement, tabs: readonly HTMLElement[], scale: number): TabSize[] {
  const style = getComputedStyle(paragraph);
  const padding = parseFloat(style.paddingLeft) || 0, border = parseFloat(style.borderLeftWidth) || 0, em = parseFloat(style.fontSize) || 14;
  const least = minimumAdvance(em), gap = em * 2;
  const breaks = [...paragraph.querySelectorAll("br:not(.ProseMirror-trailingBreak)")];
  const shown = tabs.flatMap(tab => { const rect = tab.getClientRects()[0]; return rect ? [{ tab, rect }] : []; });
  let room = Infinity;
  const runs = shown.map(({ tab, rect }, index): ChalkLeeTabRun & { line: number; start: number } => {
    const previous = shown[index - 1];
    const part = chalkLeeParagraphPart(paragraph, (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
    const zero = (part?.left ?? rect.left) + border * scale;
    if (part) room = Math.min(room, tabRoom(part, scale, style));
    const after = paragraph.ownerDocument.createRange();
    after.setStartAfter(tab);
    const next = shown[index + 1]?.tab;
    const broken = breaks.find(item => tab.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING && (!next || next.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_PRECEDING));
    if (broken ?? next) after.setEndBefore((broken ?? next)!); else after.setEnd(paragraph, paragraph.childNodes.length);
    const sameLine = previous && Math.abs(previous.rect.top - rect.top) < rect.height / 2 && rect.left >= previous.rect.right - 1;
    const size = parseFloat(tab.style.tabSize), landed = (rect.right - zero) / scale;
    // How far the start of the line is from the paragraph's own edge, where the tab, wide already, says so.
    const start = (rect.left - zero) / scale;
    const offset = size > 0 && rect.width && !tab.style.display ? landed - Math.max(1, Math.round((landed - padding) / size)) * size : padding;
    return {
      ...sameLine ? {} : { x: start }, before: sameLine ? (rect.left - previous.rect.right) / scale : 0,
      after: naturalWidth(after) / scale, start, line: offset > padding + 1 && offset <= start ? offset : padding
    };
  });
  const stops = lineTabStops(read(paragraph.dataset.tabStops), style.textAlign, room / PX_PER_PT);
  const targets = chalkLeeTabTargets(stops.map(stop => ({ x: stop.positionPt * PX_PER_PT, align: stop.align })), runs, least, gap);
  return shown.flatMap(({ tab }, index): TabSize[] => {
    const { after, start, line } = runs[index];
    const fit = chalkLeeFittedTab(targets[index], room, after, start, line);
    const size = fit ? `${Math.round(fit.width * 100) / 100}px` : "";
    // A plain tab needs a fresh origin too. Otherwise 2em advances only to the next multiple of 2em.
    const display = !fit || fit.isolated ? "inline-block" : "";
    const current = tab.style.tabSize;
    if (tab.style.display === display && (current === size || current && size && Math.abs(parseFloat(current) - parseFloat(size)) < .25)) return [];
    return [{ tab, size, display }];
  });
}

/** Tabs that have been given their width; one drawn anew has lost it. */
const fitted = new WeakSet<HTMLElement>();

/** The editor would take a tab's new width for something typed, and draw its paragraph again without it. */
function writeSizes(content: HTMLElement, sizes: readonly TabSize[]) {
  const view = content.closest<HTMLElement & { editor?: Editor }>(".ProseMirror")?.editor?.view;
  const observer = (view as unknown as { domObserver?: { stop(): void; start(): void } } | undefined)?.domObserver;
  observer?.stop();
  try {
    for (const { tab, size, display } of sizes) {
      tab.style.display = display;
      tab.style.tabSize = size;
    }
  }
  finally { observer?.start(); }
}

/** Lines the text after the tabs under `content` up with their stops; whether any of them changed. */
export function fitChalkLeeTabStops(content: HTMLElement, scale: number): boolean {
  const paragraphs = new Map<HTMLElement, HTMLElement[]>();
  for (const tab of content.querySelectorAll<HTMLElement>(".chalklee-tab")) {
    const paragraph = tab.closest<HTMLElement>("[data-tab-stops]");
    if (paragraph) paragraphs.set(paragraph, [...paragraphs.get(paragraph) ?? [], tab]);
    fitted.add(tab);
  }
  if (!paragraphs.size) return false;
  let changed = false;
  // Text that comes back onto a line, or a tab that says where its line starts, settles in the pass after.
  for (let pass = 0; pass < 4; pass++) {
    const sizes = [...paragraphs].flatMap(([paragraph, tabs]) => tabSizes(paragraph, tabs, scale));
    if (!sizes.length) break;
    writeSizes(content, sizes);
    changed = true;
  }
  return changed;
}

/** Each block's tabs in paragraphs with stops, counted from the block; most edits leave all but one block as it was. */
const blockTabs = new WeakMap<ProseMirrorNode, readonly number[]>();
function tabsIn(block: ProseMirrorNode): readonly number[] {
  const known = blockTabs.get(block);
  if (known) return known;
  const tabs: number[] = [];
  const visit = (node: ProseMirrorNode, position: number) => {
    if (!node.isTextblock) return true;
    if (Array.isArray(node.attrs.tabStops) && node.attrs.tabStops.length) node.forEach((child, offset) => {
      const text = child.text ?? "";
      for (let index = text.indexOf("\t"); index >= 0; index = text.indexOf("\t", index + 1)) tabs.push(position + 1 + offset + index);
    });
    return false;
  };
  if (visit(block, 0)) block.descendants((node, position) => visit(node, position + 1));
  blockTabs.set(block, tabs);
  return tabs;
}

function tabDecorations(doc: ProseMirrorNode) {
  const marks: Decoration[] = [];
  doc.forEach((block, offset) => {
    for (const tab of tabsIn(block)) marks.push(Decoration.inline(offset + tab, offset + tab + 1, { class: "chalklee-tab" }));
  });
  return marks.length ? DecorationSet.create(doc, marks) : DecorationSet.empty;
}

/** Parts Tab goes on from: a question's parts and a table's cells. Elsewhere it is for the text itself. */
const STEPPED = new Set(["questionStem", "questionAnswer", "questionAnalysis", "option", "tableCell", "tableHeader"]);
type TabLine = { rightPt: number; align: string; leastPt: number };

/**
 * Tab in a paragraph with stops: a tab character, to the next stop after the caret (`x`, in points from where the
 * stops are measured). Past the last one Tab goes on to the next part or cell as ever; in running text it is a gap.
 */
export function chalkLeeTabKeyTransaction(state: EditorState, x: number | null, line?: TabLine): Transaction | null {
  const { selection } = state, { $from } = selection;
  if (!selection.empty || !$from.parent.isTextblock) return null;
  const stops = lineTabStops(chalkLeeTabStops($from.parent.attrs.tabStops), line?.align ?? $from.parent.attrs.textAlign, line?.rightPt ?? Infinity);
  if (!stops.length) return null;
  let stepped = false;
  for (let depth = $from.depth - 1; depth > 0; depth--) stepped ||= STEPPED.has($from.node(depth).type.name);
  if (stepped && (x === null || !stops.some(stop => stop.positionPt >= x + (line?.leastPt ?? 3)))) return null;
  return state.tr.insertText("\t").scrollIntoView();
}

function caretPlace(view: EditorView) {
  const { $head } = view.state.selection;
  const paragraph = view.nodeDOM($head.before());
  if (!(paragraph instanceof HTMLElement)) return null;
  const caret = view.coordsAtPos($head.pos);
  const part = chalkLeeParagraphPart(paragraph, caret.left, (caret.top + caret.bottom) / 2);
  if (!part) return null;
  const scale = chalkLeeElementScale(view.dom), style = getComputedStyle(paragraph);
  const x = ((caret.left - part.left) / scale - (parseFloat(style.borderLeftWidth) || 0)) / PX_PER_PT;
  return { x, rightPt: tabRoom(part, scale, style) / PX_PER_PT, align: style.textAlign, leastPt: minimumAdvance(parseFloat(style.fontSize) || 14) / PX_PER_PT };
}

/** How much larger than laid out the text is on the screen: the paper says, a card is measured. */
function shownScale(dom: HTMLElement) {
  if (dom.closest<HTMLElement>(".chalklee-paper")?.dataset.zoom) return chalkLeeElementScale(dom);
  return dom.offsetWidth && dom.getBoundingClientRect().width / dom.offsetWidth || 1;
}

const tabsKey = new PluginKey<DecorationSet>("chalkLeeTabStops");
/** Marks the tabs that line text up, and lines it up: on the paper, on a question's card and on the whiteboard. */
export const chalkLeeTabStopsPlugin = () => new Plugin<DecorationSet>({
  key: tabsKey,
  state: {
    init: (_, state) => tabDecorations(state.doc),
    apply: (transaction, before) => transaction.docChanged ? tabDecorations(transaction.doc) : before
  },
  props: { decorations: state => tabsKey.getState(state) },
  view: mounted => {
    const fit = (view: EditorView) => { if (tabsKey.getState(view.state) !== DecorationSet.empty) fitChalkLeeTabStops(view.dom, shownScale(view.dom)); };
    // Where nothing breaks pages, as on a card, this is what lines the text up once it is in place.
    const first = tabsKey.getState(mounted.state) === DecorationSet.empty ? 0 : requestAnimationFrame(() => fit(mounted));
    return {
      // In the frame of the keystroke; the page's own layout goes over all of them again before it breaks pages.
      update(view, previous) {
        if (tabsKey.getState(view.state) === DecorationSet.empty) return;
        if (view.state.doc !== previous.doc || [...view.dom.querySelectorAll<HTMLElement>(".chalklee-tab")].some(tab => !fitted.has(tab))) fit(view);
      },
      destroy() { if (first) cancelAnimationFrame(first); }
    };
  }
});

export const ChalkLeeTabStopsExtension = Extension.create({
  name: "chalkLeeTabStops",
  // Ahead of table cells and question parts, which otherwise take Tab.
  priority: 110,
  addKeyboardShortcuts() {
    return {
      Tab: () => {
        const { view } = this.editor, { $from } = view.state.selection;
        if (!view.state.selection.empty || !$from.parent.attrs.tabStops) return false;
        const place = caretPlace(view);
        if (!place) return false;
        const transaction = chalkLeeTabKeyTransaction(view.state, place.x, place);
        if (transaction) view.dispatch(transaction);
        return Boolean(transaction);
      }
    };
  },
  addProseMirrorPlugins: () => [chalkLeeTabStopsPlugin()]
});
