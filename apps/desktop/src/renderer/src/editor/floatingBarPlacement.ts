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
        if (!child.textContent?.trim()) continue;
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
