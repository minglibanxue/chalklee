import { chalkLeeElementScale } from "./viewport";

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

/** The same ground as `areas` in pieces that nowhere overlap: with even-odd, a place in two holes would be filled again. */
export function chalkLeeSeparateAreas(areas: Area[]): Area[] {
  const separate: Area[] = [];
  for (const area of areas) {
    let pieces = [area];
    for (const taken of [...separate]) {
      pieces = pieces.flatMap(piece => {
        const top = Math.max(piece.top, taken.top), bottom = Math.min(piece.bottom, taken.bottom);
        const left = Math.max(piece.left, taken.left), right = Math.min(piece.right, taken.right);
        if (top >= bottom || left >= right) return [piece];
        return [
          { ...piece, bottom: top }, { ...piece, top: bottom },
          { left: piece.left, right: left, top, bottom }, { left: right, right: piece.right, top, bottom }
        ].filter(rest => rest.top < rest.bottom && rest.left < rest.right);
      });
    }
    separate.push(...pieces);
  }
  return separate;
}

const toolbarHoles = new WeakMap<HTMLElement, Map<HTMLElement, Area>>();

/** The editor is clipped at page breaks, so even its highest toolbar can be under
 * a watermark or header. Leave room for each visible toolbar on the layers it meets. */
export function chalkLeeRunningHole(paper: HTMLElement, bar: HTMLElement) {
  const layers = new Set<HTMLElement>();
  const draw = (layer: HTMLElement, hole?: Area) => {
    const holes = toolbarHoles.get(layer) ?? new Map<HTMLElement, Area>();
    if (hole) {
      const drawn = holes.get(bar);
      if (drawn && holes.size === 1 && drawn.left === hole.left && drawn.right === hole.right && drawn.top === hole.top && drawn.bottom === hole.bottom) return;
      holes.set(bar, hole);
      toolbarHoles.set(layer, holes);
      layers.add(layer);
    } else {
      holes.delete(bar);
      layers.delete(layer);
      if (!holes.size) toolbarHoles.delete(layer);
    }
    // A question's toolbar steps aside for a picture's, and may overlap a formula's.
    const paths = chalkLeeSeparateAreas([...holes].filter(([item]) => !item.dataset.underImageTools).map(([, area]) => area))
      .map(({ left, right, top, bottom }) => `${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px, 0 0`);
    layer.style.setProperty("--chalklee-toolbar-clip", paths.length ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${paths.join(", ")})` : "");
  };
  const clear = () => {
    for (const layer of layers) draw(layer);
  };
  const sync = (zoom: number) => {
    const rect = bar.getBoundingClientRect();
    if (!rect.height || getComputedStyle(bar).pointerEvents === "none") { clear(); return; }
    const overlaps = (box: DOMRect) => box.bottom > rect.top && box.top < rect.bottom && box.right > rect.left && box.left < rect.right;
    // Measure before writing clips. Margin drawings already sit behind the editor.
    const covered = new Map<HTMLElement, DOMRect>();
    for (const layer of paper.children) {
      if (!(layer instanceof HTMLElement)) continue;
      if (layer.classList.contains("chalklee-page-decoration")) {
        const box = layer.getBoundingClientRect();
        if (overlaps(box)) covered.set(layer, box);
      } else if (layer.classList.contains("chalklee-paper-running") && [...layer.children].some(line => overlaps(line.getBoundingClientRect()))) {
        covered.set(layer, layer.getBoundingClientRect());
      }
    }
    for (const layer of layers) if (!covered.has(layer)) draw(layer);
    const at = (value: number, origin: number) => Math.round(((value - origin) / zoom) * 2) / 2;
    const edge = 2;
    for (const [layer, box] of covered) {
      draw(layer, {
        left: at(rect.left - edge, box.left), right: at(rect.right + edge, box.left),
        top: at(rect.top - edge, box.top), bottom: at(rect.bottom + edge, box.top)
      });
    }
  };
  return { sync, clear };
}

/** Keeps a small bar at an object in the text clear of the page's drawings and running lines, whenever it shows. */
export function bindPaperToolHole(paper: HTMLElement, bar: HTMLElement) {
  const hole = chalkLeeRunningHole(paper, bar);
  const sync = () => hole.sync(chalkLeeElementScale(paper));
  // It comes and goes with its display, and moves on the paper only as the pages or the zoom change.
  const shown = new ResizeObserver(sync);
  shown.observe(bar);
  for (const event of ["chalklee:viewport-change", "chalklee:pagination-change"]) paper.addEventListener(event, sync);
  return () => {
    shown.disconnect();
    for (const event of ["chalklee:viewport-change", "chalklee:pagination-change"]) paper.removeEventListener(event, sync);
    hole.clear();
  };
}
