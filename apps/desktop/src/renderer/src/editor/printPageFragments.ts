import { needsWholeFlow, preparePrintWindows } from "./printPageWindows";
import { chalkLeeElementScale } from "./viewport";

interface Cut {
  path: HTMLElement[];
  kind: "block" | "paragraph" | "solution";
  alignLast?: string;
}

// Slicing changes the siblings and the counter scope. Authored rules can depend
// on either, even if the page break itself is between two ordinary paragraphs.
const dependsOnSiblings = /:(?:nth-|first-|last-|only-|has\()|[+~]|\bcounter(?:s?\(|-)/i;

function pageCut(gap: HTMLElement, source: HTMLElement, live: HTMLElement, floats: readonly { top: number; bottom: number }[]): Cut | null {
  if (!gap.matches("span.chalklee-page-gap") || gap.hasChildNodes() || !gap.previousSibling || !gap.nextSibling) return null;
  const top = live.getBoundingClientRect().top;
  if (floats.some(rect => rect.top < top && rect.bottom > top)) return null;
  const parent = gap.parentElement!;
  if (parent === source) return { kind: "block", path: [gap] };
  if (parent.parentElement === source && parent.matches("p:not([data-chalklee-list])")) {
    const style = live.ownerDocument.defaultView!.getComputedStyle(live.parentElement!);
    const alignLast = style.textAlign === "justify" && style.textAlignLast === "auto" ? "justify" : style.textAlignLast;
    return { kind: "paragraph", path: [parent, gap], alignLast };
  }
  // A standalone answer or analysis can resume without the stem. Keep groups,
  // framed questions and breaks inside any region on the continuous flow.
  if (!parent.matches(".chalklee-question-object-content > [data-node-view-content-react]") ||
      !gap.nextElementSibling?.matches('[data-chalklee-region="answer"], [data-chalklee-region="analysis"]')) return null;
  const question = parent.closest<HTMLElement>(".chalklee-question-object");
  const block = question?.parentElement;
  if (!question || question.matches(".group, [data-question-frame]") || !block?.matches(".node-question") ||
      block.parentElement !== source || block.querySelectorAll(".chalklee-page-gap").length !== 1) return null;
  const path = [gap];
  for (let node = parent; node !== source; node = node.parentElement!) path.unshift(node);
  return { kind: "solution", path };
}

/** Clone a half-open slice of the sanitized print tree. Only descend into
 * ancestors of the two breaks. Both breaks can be in the same paragraph. */
function cloneSlice(parent: HTMLElement, start?: HTMLElement[], end?: HTMLElement[]): HTMLElement {
  const result = parent.cloneNode(false) as HTMLElement;
  let child: ChildNode | null = start?.[0] ?? parent.firstChild;
  for (; child; child = child.nextSibling) {
    const first = child === start?.[0], last = child === end?.[0];
    if (last && end?.length === 1) break;
    if (first && start?.length === 1) continue;
    if (first || last) {
      result.append(cloneSlice(child as HTMLElement, first ? start?.slice(1) : undefined, last ? end?.slice(1) : undefined));
    } else {
      result.append(child.cloneNode(true));
    }
    if (last) break;
  }
  return result;
}

function sheetContent(source: HTMLElement, start?: Cut, end?: Cut) {
  const content = cloneSlice(source, start?.path, end?.path);
  const first = content.firstElementChild as HTMLElement | null;
  const last = content.lastElementChild as HTMLElement | null;
  if (!first || !last) return null;
  // A measured paragraph height includes its spacers and all its lines.
  if (start?.kind === "paragraph") {
    first.style.removeProperty("height");
    first.style.textIndent = "0";
    first.style.marginTop = "0";
  }
  if (end?.kind === "paragraph") {
    last.style.removeProperty("height");
    last.style.textAlignLast = end.alignLast!;
  }
  if (start?.kind === "solution") {
    first.querySelector(".chalklee-question-object-head")?.remove();
    const region = first.querySelector<HTMLElement>("[data-node-view-content-react] > [data-chalklee-region]");
    if (!region) return null;
    region.style.setProperty("margin-top", "0", "important");
  }
  if (end?.kind === "solution") {
    // The absolutely positioned question number follows the body in DOM order.
    const head = end.path[0].querySelector(".chalklee-question-object-head");
    const question = last.querySelector(".chalklee-question-object");
    if (head && question && !question.querySelector(".chalklee-question-object-head")) question.append(head.cloneNode(true));
  }
  // Keep ordinary headings and paragraphs in the same paint order as
  // positioned questions when Chromium writes the PDF text stream.
  for (const child of content.children) (child as HTMLElement).style.isolation = "isolate";
  return content;
}

// Compare the edges adjacent to the break. A paragraph can be taller than
// a whole sheet, so measure its first/last run rather than the paragraph box.
function edge(content: HTMLElement, gap: HTMLElement | undefined, cut: Cut | undefined, first: boolean) {
  const block = first ? content.firstElementChild : content.lastElementChild;
  if (cut?.kind === "paragraph") {
    const run = gap ? (first ? gap.nextSibling : gap.previousSibling) : (first ? block?.firstChild : block?.lastChild);
    if (!run) return;
    const range = content.ownerDocument.createRange();
    range.selectNodeContents(run);
    const rects = range.getClientRects();
    return rects[first ? 0 : rects.length - 1];
  }
  if (gap) return (first ? gap.nextElementSibling : gap.previousElementSibling)?.getBoundingClientRect();
  if (cut?.kind === "solution") {
    const regions = block?.querySelector("[data-node-view-content-react]");
    return (first ? regions?.firstElementChild : regions?.lastElementChild)?.getBoundingClientRect();
  }
  return block?.getBoundingClientRect();
}

/** A first/last-child rule or a changed line wrap can move the text after a
 * cut. Lay out all candidates once, at the editor's density, and keep the
 * original flow on any sheet whose edges no longer match. */
function checkFragments(paper: HTMLElement, original: HTMLElement, sheets: readonly DOMRect[], scale: number,
  live: NodeListOf<HTMLElement>, cuts: (Cut | null)[], fragments: Map<number, HTMLElement>) {
  const doc = paper.ownerDocument;
  const host = doc.createElement("div");
  host.inert = true;
  host.style.cssText = "position:fixed;inset:0;contain:strict;opacity:0;pointer-events:none";
  for (const content of fragments.values()) {
    const probe = paper.cloneNode(false) as HTMLElement;
    // Compare at 100% while retaining the original paper's CSS layout zoom.
    probe.style.transform = `scale(${1 / (Number(paper.style.zoom) || 1)})`;
    probe.style.position = "absolute";
    probe.style.top = "0";
    probe.style.left = "0";
    const surface = original.parentElement!.cloneNode(false) as HTMLElement;
    surface.style.clipPath = "none";
    surface.append(content);
    probe.append(surface);
    host.append(probe);
  }
  doc.body.append(host);
  try {
    const origin = host.getBoundingClientRect();
    for (const [i, content] of fragments) {
      const matches = (first: boolean) => {
        const index = first ? i - 1 : i;
        const cut = cuts[index] ?? undefined;
        const before = edge(original, live[index], cut, first);
        const after = edge(content, undefined, cut, first);
        if (!before?.height || !after?.height) return false;
        const side = first ? "top" : "bottom";
        const expected = (before[side] - sheets[i].top) / scale;
        return expected >= -1 && expected <= sheets[i].height / scale + 1 &&
          Math.abs(after[side] - origin.top - expected) <= 1 &&
          Math.abs(after.left - origin.left - (before.left - sheets[i].left) / scale) <= 1 &&
          Math.abs(after.width - before.width / scale) <= 1;
      };
      if (!matches(true) || !matches(false)) fragments.delete(i);
    }
  } finally {
    host.remove();
  }
}

/** What one sheet prints. `window`: a piece of the flow at its own place in it, rather than cut to start with the sheet. */
export interface PrintSheetContent { content: HTMLElement; window?: true; top?: number }

export function preparePrintFragments(paper: HTMLElement, copy: HTMLElement, sheets: readonly DOMRect[],
  selected: Set<number> | null, styles: readonly Element[], hiddenRegionSelector: string): Map<number, PrintSheetContent> {
  const view = paper.ownerDocument.defaultView;
  const selector = ".chalklee-editor-surface > .chalklee-editor-content";
  const original = paper.querySelector<HTMLElement>(selector);
  const source = copy.querySelector<HTMLElement>(selector);
  if (!original || !source || !view?.getComputedStyle) return new Map();
  const css = styles.map(style => style.textContent ?? "");
  const numbered = paper.matches("[data-heading-numbering]") || source.querySelector('[data-chalklee-list="ordered"]') !== null;
  const keepOrder = numbered || css.some(text => dependsOnSiblings.test(text));
  const cut = keepOrder || Number(paper.dataset.columnCount || 1) !== 1 || paper.matches(".solutions-at-end") || source.querySelector(".chalklee-front-spacer") ? new Map<number, HTMLElement>()
    : cutSheets(paper, original, source, sheets, selected, hiddenRegionSelector);
  const contents = new Map<number, PrintSheetContent>([...cut].map(([index, content]) => [index, { content }]));
  const rest = sheets.flatMap((_, index) => (!selected || selected.has(index + 1)) && !cut.has(index) ? [index] : []);
  // The copy's own styles are out of the page by now, where no rules can be read off them.
  const live = Array.from(paper.querySelectorAll("style"));
  if (rest.length && !needsWholeFlow(original, live)) for (const [index, content] of preparePrintWindows(paper, original, source, sheets, rest, keepOrder, hiddenRegionSelector)) {
    contents.set(index, { content, window: true });
  }
  return contents;
}

/**
 * The copy without its text, for each sheet. A sheet shows its own header and footer: of a book's hundreds of pages, those
 * of all the others are most of what it would otherwise hold.
 */
export function preparePrintShell(paper: HTMLElement, copy: HTMLElement, sheets: readonly DOMRect[]): (index: number) => HTMLElement {
  const content = copy.querySelector<HTMLElement>(".chalklee-editor-content")!, placeholder = content.cloneNode(false) as HTMLElement;
  content.replaceWith(placeholder);
  const shell = copy.cloneNode(true) as HTMLElement;
  placeholder.replaceWith(content);
  const selector = ".chalklee-paper-running > .chalklee-running-line";
  const live = Array.from(paper.querySelectorAll(selector), line => line.getBoundingClientRect()), lines = Array.from(shell.querySelectorAll<HTMLElement>(selector));
  const layers = lines.map(line => line.parentElement!);
  const own = live.length === lines.length && live.every(line => line.height > 0)
    ? lines.map((_, item) => sheets.findIndex(sheet => live[item].top < sheet.bottom && live[item].bottom > sheet.top)) : [];
  own.forEach((page, item) => { if (page >= 0) lines[item].remove(); });
  return index => {
    const shown = own.flatMap((page, item) => page === index ? [item] : []);
    for (const item of shown) layers[item].append(lines[item]);
    const result = shell.cloneNode(true) as HTMLElement;
    for (const item of shown) lines[item].remove();
    return result;
  };
}

/** The sheets between breaks where the text can be cut, each with its own text alone. */
function cutSheets(paper: HTMLElement, original: HTMLElement, source: HTMLElement, sheets: readonly DOMRect[], selected: Set<number> | null, hiddenRegionSelector: string) {
  const fragments = new Map<number, HTMLElement>(), view = paper.ownerDocument.defaultView!;
  const gaps = Array.from(source.querySelectorAll<HTMLElement>(".chalklee-page-gap"));
  const live = original.querySelectorAll<HTMLElement>(".chalklee-page-gap");
  if (gaps.length !== sheets.length - 1 || live.length !== gaps.length ||
      gaps.some((gap, i) => Number(gap.dataset.page) !== i + 2 || live[i].dataset.page !== gap.dataset.page)) return fragments;

  const scale = chalkLeeElementScale(paper);
  const floats = Array.from(original.querySelectorAll<HTMLElement>("[data-image-layout^='wrap-']"), image => {
    const rect = image.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom + (parseFloat(view.getComputedStyle(image).marginBottom) || 0) * scale };
  });
  const cuts = gaps.map((gap, i) => pageCut(gap, source, live[i], floats));
  for (let i = 0; i < sheets.length; i++) {
    if (selected && !selected.has(i + 1)) continue;
    const start = cuts[i - 1], end = cuts[i];
    // undefined denotes an outer edge. null is a break we cannot safely split.
    if (start === null || end === null) continue;
    const content = sheetContent(source, start, end);
    if (!content) continue;
    if (hiddenRegionSelector) {
      for (const region of content.querySelectorAll(hiddenRegionSelector)) region.replaceChildren();
    }
    fragments.set(i, content);
  }
  if (fragments.size) checkFragments(paper, original, sheets, scale, live, cuts, fragments);
  return fragments;
}
