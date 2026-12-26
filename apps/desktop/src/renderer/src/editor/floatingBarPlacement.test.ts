import { describe, expect, it } from "vitest";
import { chalkLeeClearOfLinesShift, chalkLeePictureBarPosition, chalkLeeSeparateAreas } from "./floatingBarPlacement";

describe("picture controls at page breaks", () => {
  const view = { top: 220, bottom: 750 };
  it("moves two rows below the picture if the first row would fall in a page gap", () => {
    const picture = { top: 272, bottom: 366 };
    expect(chalkLeePictureBarPosition(picture, 61, view, false)).toEqual({ below: true, shift: 0 });
    expect(chalkLeePictureBarPosition(picture, 33, view, false)).toEqual({ below: false, shift: 0 });
  });

  it("keeps option controls clear of the footer and large picture controls in view", () => {
    expect(chalkLeePictureBarPosition({ top: 600, bottom: 697 }, 61, view, true)).toEqual({ below: false, shift: 0 });
    const picture = { top: 80, bottom: 840 };
    const { below, shift } = chalkLeePictureBarPosition(picture, 61, view, false);
    expect(below).toBe(false);
    expect(picture.top - 10 - 61 + shift).toBe(view.top);
  });
});

describe("chalkLeeSeparateAreas", () => {
  it("covers the ground of two overlapping toolbars once", () => {
    const areas = [{ left: 10, right: 50, top: 0, bottom: 20 }, { left: 0, right: 100, top: 8, bottom: 30 }];
    const pieces = chalkLeeSeparateAreas(areas);
    const over = (list: typeof areas, x: number, y: number) => list.filter(area => x > area.left && x < area.right && y > area.top && y < area.bottom).length;
    for (let x = .5; x < 100; x += 3) for (let y = .5; y < 30; y++) expect(over(pieces, x, y)).toBe(over(areas, x, y) ? 1 : 0);
    expect(chalkLeeSeparateAreas([areas[0], { left: 60, right: 80, top: 0, bottom: 20 }])).toHaveLength(2);
  });
});

describe("chalkLeeClearOfLinesShift", () => {
  it("stays put when the bar cuts no line", () => {
    expect(chalkLeeClearOfLinesShift(100, 131, [[60, 75], [140, 155]], -32, 0)).toBe(0);
    expect(chalkLeeClearOfLinesShift(100, 131, [[102, 117]], -32, 0)).toBe(0);
  });

  it("moves up to cover a line whole instead of cutting two", () => {
    // A bar above a picture, over the stem's last line and the bottom of the line before it.
    const lines: Array<[number, number]> = [[222, 236], [239, 253], [274, 289]];
    const shift = chalkLeeClearOfLinesShift(251, 282, lines, -32, 0);
    expect(shift).toBe(-13);
    const [top, bottom] = [251 + shift, 282 + shift];
    for (const [lineTop, lineBottom] of lines) {
      const covered = Math.min(bottom, lineBottom) - Math.max(top, lineTop);
      expect(covered <= 0 || covered === lineBottom - lineTop).toBe(true);
    }
  });

  it("keeps within its range and cuts as few lines as it can there", () => {
    expect(chalkLeeClearOfLinesShift(100, 131, [[120, 135]], -3, 0)).toBe(0);
    expect(chalkLeeClearOfLinesShift(100, 131, [[120, 135]], -20, 0)).toBe(-12);
    expect(chalkLeeClearOfLinesShift(100, 131, [[95, 110]], 0, 20)).toBe(11);
  });
});
