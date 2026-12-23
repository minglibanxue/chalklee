import { describe, expect, it } from "vitest";
import { pinyin, pinyinBox } from "./pinyin";

describe("phonetic text and writing practice", () => {
  it("sizes the three reading levels and only adds unused clearance between syllables", () => {
    const scale = (mode: number) =>
      Number(/data-ee-pinyin="\d+ ([\d.]+)/.exec(pinyin(mode, "书", "shū", 1, false).ml)![1]);
    expect([3, 2, 0].map(scale)).toEqual([.5, .65, .8]);
    const wide = pinyinBox(3, .5, 1.5);
    const narrow = pinyinBox(3, .5, .4, wide.bearing);
    expect(wide.width).toBe(1.5);
    expect(narrow.width).toBe(1);
    expect(narrow.gap).toBe(0);
    expect(pinyinBox(0, .8, 1.1, wide.bearing).gap).toBeCloseTo(.2);
    expect(pinyinBox(2, .65, .8, wide.bearing).gap).toBeCloseTo(.1);
    expect(pinyinBox(3, .5, 1.6, narrow.bearing).gap).toBe(0);
  });

  it("keeps the original answer in the editable formula when either side is hidden on paper", () => {
    for (const mode of [1, 4, 5, 6, 8]) {
      const answer = pinyin(mode, "书", "shū", 1, true), writesHan = mode === 1 || mode === 6;
      expect(answer.ml).toContain(writesHan ? "shū" : "书");
      expect(answer.ml).not.toContain(writesHan ? "书" : "shū");
      expect(answer.latex).toContain("书");
      expect(answer.latex).toContain("shū");
      expect(pinyin(mode, "书", "shū", 1, false).ml).toMatch(/书.*shū/);
    }
    expect(pinyin(7, "书", "shū", 1, true).latex).toBe("\\text{shū}");
    expect(pinyin(9, "书", "shū", 1, true).ml).not.toContain("书");
    expect(pinyin(10, "书", "shū", 1, true).ml).toMatch(/书.*shū/);
  });

  it("reserves the writing area separately from a long reading or larger annotation", () => {
    const ruled = pinyinBox(4, 1, 3.5);
    expect(ruled.width).toBe(3.5);
    expect(ruled.above).toBeCloseTo(1.75);
    const grid = pinyinBox(8, 1, 1.1);
    expect(grid.width).toBeCloseTo(3.3);
    expect(grid.above).toBeCloseTo(1.875);
    expect(grid.side).toBeCloseTo(3.3);
    expect(pinyinBox(5, 1, 1.2).width).toBeCloseTo(5.6);
    expect(pinyinBox(6, 1, 1.2).width).toBeCloseTo(4.3);
    const side = pinyinBox(7, 1.2, 1.2);
    expect(side.width).toBeCloseTo(1.6);
    expect(side.side + side.above + side.below).toBeCloseTo(1.2);
  });
});
