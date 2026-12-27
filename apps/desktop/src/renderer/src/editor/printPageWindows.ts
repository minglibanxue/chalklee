import { layoutUnits } from "./pagination";
import { chalkLeeElementScale } from "./viewport";

/** Besides the paper's own body, what holds blocks one after another over many pages: the solutions collected at its end. */
const LONG_FLOW = ".chalklee-output-appendix, .chalklee-output-appendix > .chalklee-output-appendix-contents";
/** Of these, one without a box of its own (display: contents): its blocks stand among those around it. */
const BOXLESS = ".chalklee-output-appendix-contents";
/** A block's own rules on its neighbours look past two page breaks at most. */
const NEIGHBOURS = 4;
/** Rules on the whole text, or on what is inside a neighbour. */
const WHOLE_FLOW_RULES = /(?::root|\bbody|\.chalklee-paper|\.chalklee-editor-content)[^\s,{>+~]*:has\(|:has\([^{}]*\)\s*[+~]/i;
/** Counters the author's rules count with. ChalkLee's own, of question numbers, start from a value each question holds. */
const COUNTED = /\bcounter-(?:increment|set|reset)\s*:\s*(?!\s*(?:none|list-item 0|chalklee-))/i;

/**
 * Whether a page needs the text itself above it, not the outlines of what is left out: for WHOLE_FLOW_RULES, and to count
 * what is inside a block. Blocks that are counted themselves, as headings are, still are as outlines.
 */
export function needsWholeFlow(original: HTMLElement, styles: readonly HTMLStyleElement[]): boolean {
  const inside = (rules: CSSRuleList): boolean => Array.from(rules).some(rule => {
    const { selectorText, style, cssRules } = rule as CSSStyleRule;
    if (cssRules?.length && inside(cssRules)) return true;
    if (!style || !["counter-increment", "counter-set", "counter-reset"].some(name => style.getPropertyValue(name) && COUNTED.test(`${name}: ${style.getPropertyValue(name)}`))) return false;
    try { return Array.from(original.querySelectorAll(selectorText.replace(/::?(?:before|after|marker)\b/g, ""))).some(node => node.parentElement !== original); }
    catch { return true; }
  });
  return styles.some(style => {
    const css = style.textContent ?? "";
    return WHOLE_FLOW_RULES.test(css) || COUNTED.test(css) && (!style.sheet || inside(style.sheet.cssRules));
  });
}

interface Row {
  live: HTMLElement; copy: HTMLElement;
  /** Where it starts, and how far what it holds goes on, a floated picture for one, along the flow (flowOf). */
  at: number; end: number;
  /** What it covers of the sheets, from top to bottom. */
  from: number; until: number;
}
interface Pair { live: HTMLElement; copy: HTMLElement }
/** What stands for the blocks left out above, with the blocks after it as the paper shows them. */
interface Spacer { element: HTMLElement; rows: Pair[] }
interface Window { content: HTMLElement; spacers: Spacer[]; rows: Pair[] }

/** The block without its contents: it still counts in numbers and for the rules on its neighbours, but takes no room. */
function outline(block: HTMLElement, room: Record<string, string> = { position: "absolute", width: "0", height: "0", overflow: "hidden" }): HTMLElement {
  const result = block.cloneNode(false) as HTMLElement;
  result.removeAttribute("data-chalklee-print-item");
  for (const [name, value] of Object.entries({ ...room, visibility: "hidden" })) result.style.setProperty(name, value, "important");
  return result;
}
/** An outline as tall as all the text above, going on from column to column. */
const spacer = (block: HTMLElement, height: number) => outline(block, {
  display: "block", position: "static", float: "none", clear: "none", width: "auto", height: `${height}px`, "min-height": "0", "max-height": "none",
  margin: "0", padding: "0", border: "0", "box-sizing": "border-box", overflow: "clip", transform: "none", zoom: "1", "column-span": "none",
  "break-before": "auto", "break-after": "auto", "break-inside": "auto"
});

/** How far along the text a place on the paper is: down the page, or in columns down one after another, page after page. */
type Flow = (rect: DOMRect, edge?: "top" | "bottom") => number;

function flowOf(content: HTMLElement, origin: DOMRect, scale: number, columns: number, style: CSSStyleDeclaration): Flow | undefined {
  if (columns === 1) return (rect, edge = "top") => (rect[edge] - origin.top) / scale;
  const height = parseFloat((style as CSSStyleDeclaration & { columnHeight?: string }).columnHeight ?? ""), between = parseFloat(style.rowGap), gap = parseFloat(style.columnGap);
  const across = (origin.width / scale + gap) / columns;
  if (!(height > 0) || !(between >= 0) || !(across > gap)) return undefined;
  return (rect, edge = "top") => {
    const row = Math.max(0, Math.floor(((rect.top - origin.top) / scale + .5) / (height + between)));
    const column = Math.min(columns - 1, Math.max(0, Math.floor(((rect.left - origin.left) / scale + .5) / across)));
    return (row * columns + column) * height + (rect[edge] - origin.top) / scale - row * (height + between);
  };
}

/**
 * Sheets that break inside a question, its solution or a box, where the text cannot be cut, and any set in columns: each
 * keeps the blocks that show on it whole and leaves out the rest, one block as long as the text above standing for it. The
 * page is then a window on a short piece of the text, not on all of it. Which blocks a page has is read off the paper on the
 * screen, so that in columns, where a question a little shorter in print would fit on the page before, no page has it twice
 * or not at all. Each is laid out once and compared with the paper, block by block; one that differs is not returned.
 */
export function preparePrintWindows(paper: HTMLElement, original: HTMLElement, source: HTMLElement, sheets: readonly DOMRect[],
  wanted: readonly number[], keepOrder: boolean, hiddenRegionSelector: string): Map<number, HTMLElement> {
  const view = paper.ownerDocument.defaultView!, scale = chalkLeeElementScale(paper), columns = Number(paper.dataset.columnCount) || 1;
  const place = flowOf(original, original.getBoundingClientRect(), scale, columns, view.getComputedStyle(original));
  const body = paper.closest("body");
  if (!place || !body) return new Map();
  const first = (block: HTMLElement) => columns > 1 ? block.getClientRects()[0] ?? block.getBoundingClientRect() : block.getBoundingClientRect();
  const last = (block: HTMLElement) => columns > 1 ? Array.from(block.getClientRects()).at(-1) ?? block.getBoundingClientRect() : block.getBoundingClientRect();
  const length = (value: string) => parseFloat(value) || 0, above = (block: HTMLElement) => length(view.getComputedStyle(block).marginTop);
  const flows = new Map<HTMLElement, Row[] | undefined>();
  const rowsOf = (live: HTMLElement, copy: HTMLElement): Row[] | undefined => {
    if (!flows.has(live)) flows.set(live, live.childElementCount !== copy.childNodes.length ? undefined : Array.from(live.children as HTMLCollectionOf<HTMLElement>, (block, index) => {
      const rect = block.getBoundingClientRect(), inside = block.matches(BOXLESS) && copy.childNodes[index] ? rowsOf(block, copy.childNodes[index] as HTMLElement) : undefined;
      if (inside?.length) return { live: block, copy: copy.childNodes[index] as HTMLElement, at: inside[0].at - above(inside[0].live), end: Math.max(...inside.map(row => row.end)),
        from: Math.min(...inside.map(row => row.from)), until: Math.max(...inside.map(row => row.until)) };
      const row: Row = { live: block, copy: copy.childNodes[index] as HTMLElement, at: place(first(block)), end: place(last(block), "bottom"), from: rect.top, until: rect.bottom };
      for (const placed of block.querySelectorAll<HTMLElement>("[data-image-layout], [data-image-free], [data-box-layout]")) {
        const reach = placed.getBoundingClientRect();
        if (!reach.height) continue;
        row.from = Math.min(row.from, reach.top); row.until = Math.max(row.until, reach.bottom); row.end = Math.max(row.end, place(last(placed), "bottom"));
      }
      return row;
    }));
    return flows.get(live);
  };
  const reached = new Map<HTMLElement, { until: number; end: number }[]>();
  /** How far anything up to each block reaches. */
  const reachOf = (live: HTMLElement, rows: Row[]) => {
    if (!reached.has(live)) { let until = -Infinity, end = -Infinity; reached.set(live, rows.map(row => ({ until: until = Math.max(until, row.until), end: end = Math.max(end, row.end) }))); }
    return reached.get(live)!;
  };
  /** Puts what a sheet shows of a flow starting at `from` into its copy, returning the blocks kept, or undefined where none show. */
  const fill = (live: HTMLElement, copy: HTMLElement, into: HTMLElement, from: number, sheet: DOMRect, window: Window): Pair[] | undefined => {
    const rows = rowsOf(live, copy);
    if (!rows?.length) return undefined;
    const reach = reachOf(live, rows);
    let start = reach.findIndex(({ until }) => until > sheet.top + .5);
    const stop = rows.findLastIndex(row => row.from < sheet.bottom - .5) + 1;
    if (start < 0 || stop <= start) return undefined;
    // A picture floated beside the first block stays with it.
    while (start && reach[start - 1].end > rows[start].at + .5) start--;
    const kept: Pair[] = [];
    if (start) {
      const room = rows[start].at - from - (rows[start].live.matches(BOXLESS) ? 0 : above(rows[start].live));
      if (!(room > 0)) return undefined;
      // The first block left out is the spacer itself, so that no block is counted for one more than it is.
      const [top, ...others] = rows.slice(keepOrder ? 0 : Math.max(0, start - NEIGHBOURS), start), element = spacer(top.copy, layoutUnits(room));
      into.append(element, ...others.map(row => outline(row.copy)));
      window.spacers.push({ element, rows: kept });
    }
    for (const row of rows.slice(start, stop)) {
      const long = row.live.matches(LONG_FLOW), boxless = row.live.matches(BOXLESS), block = row.copy.cloneNode(!long) as HTMLElement, style = view.getComputedStyle(row.live);
      into.append(block);
      const pair = { live: row.live, copy: block };
      if (!boxless) window.rows.push(pair);
      const inside = long ? fill(row.live, row.copy, block, boxless ? row.at : row.at + length(style.paddingTop) + length(style.borderTopWidth), sheet, window) : undefined;
      if (long && !inside) return undefined;
      kept.push(...boxless ? inside! : [pair]);
    }
    into.append(...rows.slice(stop, keepOrder ? undefined : stop + NEIGHBOURS).map(row => outline(row.copy)));
    return kept;
  };
  const windows = new Map<number, Window>(), body0 = view.getComputedStyle(original), top = place(first(original)) + length(body0.paddingTop) + length(body0.borderTopWidth);
  for (const index of wanted) {
    const window: Window = { content: source.cloneNode(false) as HTMLElement, spacers: [], rows: [] };
    if (!fill(original, source, window.content, top, sheets[index], window)) continue;
    if (hiddenRegionSelector) for (const region of window.content.querySelectorAll(hiddenRegionSelector)) region.replaceChildren();
    windows.set(index, window);
  }
  if (windows.size) settleWindows(paper, original, body, sheets[0], scale, windows);
  return new Map([...windows].map(([index, { content }]) => [index, content]));
}

/** Lays the windows out as the paper is, moves one whose spacer is a little off, and leaves out any that still differs. */
function settleWindows(paper: HTMLElement, original: HTMLElement, body: HTMLElement, sheet: DOMRect, scale: number, windows: Map<number, Window>) {
  const host = body.ownerDocument.createElement("div");
  host.inert = true;
  host.style.cssText = "position:fixed;inset:0;contain:strict;opacity:0;pointer-events:none";
  for (const { content } of windows.values()) {
    const probe = paper.cloneNode(false) as HTMLElement;
    probe.style.transform = `scale(${1 / (Number(paper.style.zoom) || 1)})`;
    Object.assign(probe.style, { position: "absolute", top: "0", left: "0" });
    const surface = original.parentElement!.cloneNode(false) as HTMLElement;
    surface.style.clipPath = "none";
    surface.append(content);
    probe.append(surface);
    host.append(probe);
  }
  body.append(host);
  try {
    const origin = host.getBoundingClientRect();
    /** How far below its place on the paper a block came out; undefined where its size or side differs. */
    const off = ({ live, copy }: Pair, long = live.matches(LONG_FLOW)) => {
      const before = live.getBoundingClientRect(), after = copy.getBoundingClientRect();
      if (!before.height && !after.height) return 0;
      if (Math.abs(after.left - origin.left - (before.left - sheet.left) / scale) > 1 || Math.abs(after.width - before.width / scale) > 1
        || !long && Math.abs(after.height - before.height / scale) > 1) return undefined;
      return after.top - origin.top - (before.top - sheet.top) / scale;
    };
    const moves: [HTMLElement, number][] = [];
    for (const { spacers } of windows.values()) {
      let moved = 0;
      for (const { element, rows } of spacers) {
        const by = rows.length ? off(rows[0]) : undefined;
        if (by === undefined || Math.abs(by - moved) < .01) continue;
        moves.push([element, parseFloat(element.style.height) - (by - moved)]);
        moved = by;
      }
    }
    for (const [element, height] of moves) element.style.setProperty("height", `${Math.max(0, height)}px`, "important");
    for (const [index, { rows }] of windows) if (rows.some(row => { const by = off(row); return by === undefined || Math.abs(by) > .5; })) windows.delete(index);
  } finally { host.remove(); }
}
