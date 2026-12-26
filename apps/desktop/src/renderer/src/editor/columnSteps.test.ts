import { describe, expect, it } from "vitest";
import { chalkLeeColumnPieces, chalkLeeColumnSteps, chalkLeeEvenColumnHeight, type ChalkLeeColumnPiece } from "./columnSteps";
import { paginateChalkLeeFlow } from "./pagination";

const whole = (height: number, margin = 8): ChalkLeeColumnPiece => ({ height, margin, whole: true });
const lines = (height: number, margin = 8): ChalkLeeColumnPiece => ({ height, margin, whole: false });

describe("blocks set in columns", () => {
  it("are as tall as the fullest even column, a whole question unbroken", () => {
    expect(chalkLeeEvenColumnHeight([whole(300), whole(300)], 0, 1, 2, 20)).toBe(300);
    expect(chalkLeeEvenColumnHeight([whole(300), whole(300), whole(300)], 0, 2, 2, 20)).toBeCloseTo(608, 0);
    expect(chalkLeeEvenColumnHeight([lines(400)], 0, 0, 2, 20)).toBe(200);
    expect(chalkLeeEvenColumnHeight([whole(170), whole(242), whole(252), lines(541)], 0, 3, 2, 27.5)).toBeLessThanOrEqual(681);
  });

  it("keep a figure and a short subquestion in one piece", () => {
    const pieces = chalkLeeColumnPieces(100, 700, 8, [{ top: 420, bottom: 560 }, { top: 150, bottom: 390 }, { top: 430, bottom: 500 }]);
    expect(pieces).toEqual([{ height: 50, margin: 8, whole: false }, { height: 240, margin: 0, whole: true }, { height: 30, margin: 0, whole: false }, { height: 140, margin: 0, whole: true }, { height: 140, margin: 0, whole: false }]);
    // 600 px of plain lines come to 300 a column; the two parts kept whole do not divide so evenly.
    expect(chalkLeeEvenColumnHeight(pieces, 0, 4, 2, 20)).toBeGreaterThan(300);
    expect(chalkLeeColumnPieces(0, 200, 0, [])).toEqual([{ height: 200, margin: 0, whole: false }]);
  });

  it("stay on the page they are drawn to fit", () => {
    // The last question starts the second column: the box ends where it is drawn to, not a line lower.
    const steps = chalkLeeColumnSteps([[whole(170)], [whole(242)], [whole(252)], [lines(541)]], 2, 27.5, 680, 997);
    expect(steps.at(-1)!.bottom).toBe(680);
    const items = steps.map((step, index) => ({ pos: index + 1, top: 310 + step.top, bottom: 310 + step.bottom }));
    expect(paginateChalkLeeFlow(items, 995)).toEqual([]);
  });

  it("break where the rest has room on the next page", () => {
    for (const [page, heights] of [[500, [300, 300, 300, 300, 300, 300]], [500, [120, 300, 80, 220, 460, 60, 300, 40]], [410, [400, 400, 20, 390, 200]], [600, [90, 90, 90, 500, 500, 90, 90, 200, 310, 40]],
      // A question longer than a page, by its paragraphs, figures and formulas.
      [960, [40, 180, 23, 70, 66, 23, 23, 23, 23, 136, 20, 24, 32, 31, 93, 20, 20, 24, 40, 24, 24, 24, 24, 24, 23, 24, 32, 31, 200, 180, 40, 180, 23, 70, 66, 23, 23, 23, 23, 136, 20, 24, 32, 31, 93, 20, 20, 24, 40, 24]]] as const) {
      const blocks = heights.map(height => whole(height)), last = blocks.length - 1;
      const steps = chalkLeeColumnSteps(blocks.map(block => [block]), 2, 20, chalkLeeEvenColumnHeight(blocks, 0, last, 2, 20), page);
      const breaks = paginateChalkLeeFlow(steps.map((step, pos) => ({ pos, ...step })), page).map(item => item.pos);
      const starts = [0, ...breaks];
      starts.forEach((from, index) => {
        const height = chalkLeeEvenColumnHeight(blocks, from, (starts[index + 1] ?? blocks.length) - 1, 2, 20);
        expect(height, `${heights} on ${page}, page ${index + 1}`).toBeLessThanOrEqual(page + 1.5);
        // No page ends while the next block still has room on it.
        if (index < breaks.length) expect(chalkLeeEvenColumnHeight(blocks, from, starts[index + 1], 2, 20), `${heights} on ${page}, after page ${index + 1}`).toBeGreaterThan(page - blocks.length);
      });
      expect(breaks.length).toBeGreaterThan(0);
    }
  });
});
