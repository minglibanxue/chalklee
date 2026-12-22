/** A floating bar over the paper hides the text under it. Lines it cuts through leave half-letters at its edges, which
 *  reads as broken text; lines it covers whole or leaves alone do not. These helpers find where the bar cuts none. */

type Area = { left: number; right: number; top: number; bottom: number };

/** The paper's text lines within `area`, as merged [top, bottom] spans in screen pixels. Floating controls are skipped. */
export function chalkLeeTextLinesWithin(root: Element, area: Area): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  const range = document.createRange();
  const meets = (rect: DOMRect | Area) => rect.bottom > area.top && rect.top < area.bottom && rect.right > area.left && rect.left < area.right;
  const visit = (element: Element) => {
    for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        // A hidden score can still have a line box between questions.
        if (!child.textContent?.trim() || element.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) continue;
        range.selectNodeContents(child);
        for (const rect of range.getClientRects()) if (rect.width > 0 && meets(rect)) spans.push([rect.top, rect.bottom]);
      } else if (child instanceof Element && !child.matches(FLOATING_CONTROLS) && meets(child.getBoundingClientRect())) visit(child);
    }
  };
  visit(root);
  spans.sort((a, b) => a[0] - b[0]);
  const lines: Array<[number, number]> = [];
  for (const [top, bottom] of spans) {
    const last = lines[lines.length - 1];
    if (last && top < last[1]) last[1] = Math.max(last[1], bottom);
    else lines.push([top, bottom]);
  }
  return lines;
}

// Formulas are groups too, so the question's add bar is named on its own.
const FLOATING_CONTROLS = "[role='toolbar'], [role='menu'], [role='dialog'], .chalklee-question-add";

/** How far to move a bar spanning [top, bottom], within [min, max], so it cuts through the fewest lines;
 *  among equal choices, the smallest move. A line is cut when the bar covers some of it but not all. */
export function chalkLeeClearOfLinesShift(top: number, bottom: number, lines: Array<[number, number]>, min: number, max: number): number {
  // One pixel apart from a line's edge, so its letters are fully in or fully out.
  const candidates = [0];
  for (const [lineTop, lineBottom] of lines) {
    candidates.push(lineTop - 1 - bottom, lineBottom + 1 - bottom, lineTop - 1 - top, lineBottom + 1 - top);
  }
  let best = 0;
  let bestScore = Infinity;
  for (const shift of candidates) {
    if (shift < min || shift > max) continue;
    const cuts = lines.filter(([lineTop, lineBottom]) => {
      const covered = Math.min(bottom + shift, lineBottom) - Math.max(top + shift, lineTop);
      return covered > 0 && covered < lineBottom - lineTop;
    }).length;
    const score = cuts * 1000 + Math.abs(shift);
    if (score < bestScore) { best = shift; bestScore = score; }
  }
  return best;
}

type VerticalBounds = Pick<Area, "top" | "bottom">;

/** A zoomed paper can have less than one toolbar's height between the picture and the cut at a page break.
 *  If a large picture fills the view, keep its controls reachable just inside its visible edge. */
export function chalkLeePictureBarPosition(picture: VerticalBounds, height: number, view: VerticalBounds, preferBelow: boolean) {
  const above = picture.top - height - 10;
  const below = picture.bottom + 10;
  if (below + height <= view.bottom && (preferBelow || above < view.top)) return { below: true, shift: 0 };
  if (above >= view.top || picture.bottom <= view.top || picture.top >= view.bottom) return { below: false, shift: 0 };
  const inside = Math.max(view.top, Math.min(view.bottom - height, picture.top + 10));
  return { below: false, shift: inside - above };
}

const runningHoles = new WeakMap<HTMLElement, Map<HTMLElement, string>>();

/** Keep page numbers and editable headers above the page gaps, except precisely where a floating bar needs clicks.
 *  A question and its picture can both have controls in the margins, even on different pages. */
export function chalkLeeRunningHole(paper: HTMLElement, bar: HTMLElement) {
  let layer: HTMLElement | null = null;
  const draw = (running: HTMLElement, holes: Map<HTMLElement, string>) => {
    // An overlapping question toolbar steps aside for the picture. Two intersecting even-odd holes would cancel out.
    const paths = [...holes].filter(([item]) => !item.dataset.underImageTools).map(([, path]) => path);
    if (paths.length) running.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${paths.join(", ")})`;
    else running.style.removeProperty("clip-path");
  };
  const clear = () => {
    const holes = layer && runningHoles.get(layer);
    if (layer && holes?.delete(bar)) draw(layer, holes);
    layer = null;
  };
  const sync = (zoom: number) => {
    const running = [...paper.children].find((child): child is HTMLElement =>
      child instanceof HTMLElement && child.classList.contains("chalklee-paper-running"));
    const rect = bar.getBoundingClientRect();
    if (running !== layer) clear();
    if (!running || !rect.height || getComputedStyle(bar).pointerEvents === "none" || ![...running.children].some(child => {
      const line = child.getBoundingClientRect();
      return line.bottom > rect.top && line.top < rect.bottom && line.right > rect.left && line.left < rect.right;
    })) { clear(); return; }
    const box = running.getBoundingClientRect();
    const at = (value: number, origin: number) => `${Math.round(((value - origin) / zoom) * 2) / 2}px`;
    const edge = 2;
    const left = at(rect.left - edge, box.left), right = at(rect.right + edge, box.left);
    const top = at(rect.top - edge, box.top), bottom = at(rect.bottom + edge, box.top);
    const path = `${left} ${top}, ${right} ${top}, ${right} ${bottom}, ${left} ${bottom}, ${left} ${top}, 0 0`;
    const holes = runningHoles.get(running) ?? new Map<HTMLElement, string>();
    if (holes.get(bar) === path && holes.size === 1) return;
    layer = running;
    holes.set(bar, path);
    runningHoles.set(running, holes);
    draw(running, holes);
  };
  return { sync, clear };
}
