import type { EditorView } from "@tiptap/pm/view";

/** A frame around blocks of the paper, in the paper's own unscaled pixels. */
export type ChalkLeePaperFrame = { top: number; left: number; width: number; height: number };

/** Room between the paper's text and the frame, as a question's editing frame has it. */
const FRAME_X = 10, FRAME_Y = 4;

/**
 * Frames around runs of top-level blocks, each from the start of its first to the end of its last: one per page and
 * column a run goes over, split where a page ends.
 */
export function chalkLeePaperFrames(view: EditorView, ranges: readonly { from: number; to: number }[], paper: HTMLElement, scale: number): ChalkLeePaperFrame[] {
  const origin = paper.getBoundingClientRect(), gapElements = Array.from(view.dom.querySelectorAll<HTMLElement>(".chalklee-page-gap"));
  return ranges.flatMap(range => {
    const parts: Array<{ top: number; bottom: number; left: number; right: number; parent: Node | null }> = [];
    // A selection can begin inside a run of columns and end in the next one.
    view.state.doc.nodesBetween(range.from, range.to, (node, position) => {
      if (position < range.from || position + node.nodeSize > range.to) return true;
      const dom = view.nodeDOM(position);
      if (!(dom instanceof HTMLElement)) return false;
      for (const rect of Array.from(dom.getClientRects())) if (rect.height > 0 && rect.width > 0) {
        parts.push({ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, parent: dom.parentNode });
      }
      return false;
    });
    if (!parts.length) return [];
    const first = parts[0].top, last = Math.max(...parts.map(part => part.bottom));
    const gaps = gapElements.map(gap => gap.getBoundingClientRect()).filter(gap => gap.height > 0 && gap.bottom > first && gap.top < last);
    const across = (a: { left: number; right: number }, b: { left: number; right: number }) => a.left < b.right && b.left < a.right;
    // A block running on to the next page is cut where the page ends.
    const pieces = parts.flatMap(part => {
      let cut = [part];
      for (const gap of gaps) {
        cut = cut.flatMap(piece => !across(piece, gap) || gap.top >= piece.bottom || gap.bottom <= piece.top ? [piece]
          : [{ ...piece, bottom: gap.top }, { ...piece, top: gap.bottom }].filter(half => half.bottom - half.top > 2));
      }
      return cut;
    });
    const merged: typeof pieces = [];
    for (const piece of pieces) {
      const previous = merged[merged.length - 1];
      const pageBetween = previous && gaps.some(gap => across(gap, piece) && gap.top >= previous.bottom - 1 && gap.bottom <= piece.top + 1);
      // The next full-width block must not extend a partial column's frame over its unselected neighbours.
      if (previous && previous.parent === piece.parent && across(previous, piece) && piece.top >= previous.top && !pageBetween) {
        Object.assign(previous, { bottom: Math.max(previous.bottom, piece.bottom), left: Math.min(previous.left, piece.left), right: Math.max(previous.right, piece.right) });
      } else merged.push({ ...piece });
    }
    return merged.map(piece => ({
      top: (piece.top - origin.top) / scale - FRAME_Y,
      left: (piece.left - origin.left) / scale - FRAME_X,
      width: (piece.right - piece.left) / scale + FRAME_X * 2,
      height: (piece.bottom - piece.top) / scale + FRAME_Y * 2
    }));
  });
}
