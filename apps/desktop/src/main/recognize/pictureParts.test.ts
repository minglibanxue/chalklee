import { describe, expect, it, vi } from "vitest";
import { joinParts } from "./joinParts";
import { pictureParts } from "./pictureParts";

vi.mock("electron", () => ({ nativeImage: {} }));

/** A white picture with lines of 18 px type every 42 px in each column, but for a wider blank after `breaks`. */
const page = (width: number, height: number, columns: [number, number][], breaks: number[] = []) => {
  const pixels = new Uint8Array(width * height * 4).fill(255), tops: number[] = [];
  for (let y = 40, line = 0; y + 18 < height - 20; y += breaks.includes(line++) ? 84 : 42) tops.push(y);
  for (const top of tops) for (const [left, right] of columns) for (let y = top; y < top + 18; y++) for (let x = left; x < right; x += 3) pixels.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
  return { pixels, size: { width, height }, tops };
};
const cutsThrough = (parts: { y: number }[], tops: number[]) => parts.slice(1).some(({ y }) => tops.some(top => y > top && y < top + 18));

describe("the parts a picture is read in", () => {
  it("is the whole of a page, whatever its resolution", () => {
    const { pixels, size } = page(1075, 1521, [[100, 975]]);
    expect(pictureParts(pixels, size)).toEqual([{ x: 0, y: 0, width: 1075, height: 1521 }]);
  });
  it("cuts a long one between lines, at the wider blank near", () => {
    const { pixels, size, tops } = page(1075, 6084, [[100, 975]], [40, 84, 110]);
    const parts = pictureParts(pixels, size);
    expect(parts.length).toBe(4);
    expect(parts.every(({ height }) => height < 2300)).toBe(true);
    expect(cutsThrough(parts, tops)).toBe(false);
    expect(parts.reduce((sum, part) => sum + part.height, 0)).toBe(6084);
    const gaps = parts.slice(1).map(({ y }) => Math.min(...tops.filter(top => top > y)) - Math.max(...tops.filter(top => top < y)));
    expect(gaps.every(gap => gap === 84)).toBe(true);
  });
  it("reads two columns one after the other", () => {
    const { pixels, size } = page(2400, 1700, [[100, 1120], [1280, 2300]]);
    const parts = pictureParts(pixels, size);
    expect(parts).toHaveLength(2);
    expect([parts[0].x, parts[1].x > 1120 && parts[1].x < 1280]).toEqual([0, true]);
    expect(parts.every(({ height }) => height === 1700)).toBe(true);
  });
  it("does not take a page of short lines for two columns", () => {
    const { pixels, size } = page(1075, 1521, [[100, 480]]);
    expect(pictureParts(pixels, size)).toHaveLength(1);
  });
  it("leaves one with nowhere to cut whole", () => {
    expect(pictureParts(new Uint8Array(600 * 5000 * 4).fill(20), { width: 600, height: 5000 })).toEqual([{ x: 0, y: 0, width: 600, height: 5000 }]);
  });
});

describe("joining the parts of one picture", () => {
  const question = (number: string, more: object = {}) => ({ type: "question", number, stem: [`第 ${number} 题`], ...more });
  it("makes a question cut in two whole", () => {
    expect(joinParts([[question("7")], [{ type: "rest", options: [{ label: "A", content: ["1"] }], answer: ["A"] }, question("8")]]))
      .toEqual([question("7", { options: [{ label: "A", content: ["1"] }], answer: ["A"] }), question("8")]);
    expect(joinParts([[question("7", { answer: ["C"], analysis: ["解："] })], [{ type: "rest", stem: ["所以 $x=1$．", "故选 C．"] }]]))
      .toEqual([question("7", { answer: ["C"], analysis: ["解：", "所以 $x=1$．", "故选 C．"] })]);
    expect(joinParts([[question("7")], [{ type: "rest", stem: ["求 $a$．"] }]])).toEqual([question("7", { stem: ["第 7 题", "求 $a$．"] })]);
  });
  it("puts questions under the material that ended the part before", () => {
    const group = (material: string, ...questions: object[]) => ({ type: "questionGroup", material: [material], questions });
    expect(joinParts([[group("Passage", question("21"))], [{ type: "rest", stem: ["B. six"] }, question("22"), { type: "heading", text: "B" }, question("23")]]))
      .toEqual([group("Passage", { ...question("21"), stem: ["第 21 题", "B. six"] }, question("22")), { type: "heading", text: "B" }, question("23")]);
    expect(joinParts([[group("阅读材料，完成 4～5 题。", question("4"))], [question("5"), question("6")]]))
      .toEqual([group("阅读材料，完成 4～5 题。", question("4"), question("5")), question("6")]);
  });
  it("keeps the words when there is no question to go on with", () => {
    expect(joinParts([[{ type: "rest", stem: ["说明"] }]])).toEqual([{ type: "paragraph", text: "说明" }]);
    expect(joinParts([[{ type: "heading", text: "一" }], [{ type: "rest", answer: ["C"] }]])).toEqual([{ type: "heading", text: "一" }, { type: "question", answer: ["C"], given: true }]);
  });
});
