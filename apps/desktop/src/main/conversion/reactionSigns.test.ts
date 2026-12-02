import { describe, expect, it, vi } from "vitest";
import type { OcrBox, OcrLayout } from "./ocrReference";
import { printedSigns, settleReactionSigns } from "./reactionSigns";

const size = { width: 400, height: 200 }, type = 16;
/** A page to draw on, in pixels: light paper, and print as dark as it is given. */
function sheet() {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(245);
  for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255;
  const fill = (x: number, y: number, width: number, height: number, light = 60) => {
    for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) pixels.fill(light, (row * size.width + column) * 4, (row * size.width + column) * 4 + 3);
  };
  const page = {
    pixels, fill,
    /** Strokes as tall as small type. */
    words: (x: number, y: number, count = 3, height = 10) => { for (let at = 0; at < count; at++) fill(x + at * 9, y, 3, height); return page; },
    /** Two lines four rows apart; what is between them is as dark as print can be. */
    equals: (x: number, y: number, width = 50) => { fill(x, y, width, 5, 180); fill(x, y, width, 1, 70); fill(x, y + 4, width, 1, 140); return page; },
    line: (x: number, y: number, width = 60) => { fill(x, y, width, 2); return page; },
    /** A line and its head. */
    arrow: (x: number, y: number, width = 60) => { page.line(x, y, width); for (let at = 1; at < 6; at++) { fill(x + width - 1 - at, y - at, 2, 1); fill(x + width - 1 - at, y + 1 + at, 2, 1); } return page; },
    /** "⇌": a barb over the right end of the upper line, and one under the left end of the lower. */
    both: (x: number, y: number, width = 50) => { fill(x, y, width, 1); fill(x, y + 5, width, 1); for (let at = 1; at < 6; at++) { fill(x + width - 1 - at, y - at, 2, 1); fill(x + at, y + 5 + at, 2, 1); } return page; }
  };
  return page;
}
const whole = { x: 0, y: 0, ...size };
const found = (page: ReturnType<typeof sheet>, arrows = true) => printedSigns(page.pixels, size, type, whole, arrows).map(sign => [sign.kind, Boolean(sign.over), Boolean(sign.under)]);

describe("the signs printed with conditions", () => {
  it("are a long equals sign, though its lines run into each other, and an arrow where one was read", () => {
    expect(found(sheet().equals(100, 100).words(110, 84))).toEqual([["equals", true, false]]);
    expect(found(sheet().equals(100, 100).words(110, 84).words(110, 111))).toEqual([["equals", true, true]]);
    const arrow = sheet().arrow(100, 100).words(105, 84).words(105, 106);
    expect(found(arrow)).toEqual([["arrow", true, true]]);
    expect(found(arrow, false)).toEqual([]);
    // Where its words are, without the arrow's head.
    const over = printedSigns(arrow.pixels, size, type, whole, true)[0].over!.map((value, at) => value * (at % 2 ? size.height : size.width) / 1000);
    expect(over[0]).toBeLessThan(105);
    expect(over[0] + over[2]).toBeGreaterThan(126);
    expect(over[0] + over[2]).toBeLessThan(156);
    expect(over[1]).toBeLessThan(84);
    expect(over[1] + over[3]).toBeGreaterThan(93);
    expect(over[1] + over[3]).toBeLessThan(100);
  });

  it("are not one without any, “⇌”, a fraction's bar, a line under words, a blank, or words further away", () => {
    expect(found(sheet().equals(100, 100))).toEqual([]);
    expect(found(sheet().arrow(100, 100))).toEqual([]);
    expect(found(sheet().both(100, 100).words(110, 82))).toEqual([]);
    expect(found(sheet().line(100, 100).words(110, 84).words(110, 106))).toEqual([]);
    expect(found(sheet().line(100, 100).words(110, 86))).toEqual([]);
    expect(found(sheet().equals(100, 100).words(110, 70).words(110, 124))).toEqual([]);
    expect(found(sheet().equals(100, 100, 18).words(100, 84, 2))).toEqual([]);
    expect(printedSigns(new Uint8Array(4), size, type, whole, true)).toEqual([]);
  });
});

describe("the signs of reactions as they were read", () => {
  const block = (text: string, kind = "text"): OcrLayout => ({ id: "one", type: kind, box: [0, 0, 1000, 1000], text });
  /** The block's words afterwards, and whether the teacher is to look at it; `over` and `under` are what is read there. */
  const settle = async (page: ReturnType<typeof sheet>, text: string, over?: string, under?: string) => {
    const read = vi.fn(async (box: OcrBox) => box[1] < 500 ? over : under);
    const { layouts, unsure } = await settleReactionSigns([block(text)], page.pixels, size, type, read);
    return { text: layouts[0].text, unsure: unsure.length, reads: read.mock.calls.length };
  };
  const one = () => sheet().equals(100, 100).words(110, 84), two = () => one().words(110, 111);

  it("become a long equals sign where that is printed, and keep their conditions", async () => {
    expect(await settle(one(), "$A \\xrightarrow{通电} B$")).toEqual({ text: "$A \\xlongequal{通电} B$", unsure: 0, reads: 0 });
    expect((await settle(two(), "$$A \\xrightarrow [ \\text {催化剂} ]{\\text {通电}} B$$", "通电", "催化剂")).text).toBe("$$A \\xlongequal[\\text {催化剂}]{\\text {通电}} B$$");
    expect((await settle(sheet().arrow(100, 100).words(105, 84), "$A \\xlongequal{光} B$")).text).toBe("$A \\xrightarrow{光} B$");
  });

  it("get the conditions that were left out, over or under, and those read the wrong way round are changed over", async () => {
    expect(await settle(two(), "$2H_2O \\xrightarrow{光} 2H_2$", "光", "催化剂")).toEqual({ text: "$2H_2O \\xlongequal[\\text{催化剂}]{光} 2H_2$", unsure: 0, reads: 2 });
    expect((await settle(two(), "$A \\xrightarrow{催化剂} B$", "光", "催化剂")).text).toBe("$A \\xlongequal[催化剂]{\\text{光}} B$");
    expect((await settle(one(), "4Fe + 4H₂O ⇌ FeS", "细菌")).text).toBe("4Fe + 4H₂O $\\xlongequal{\\text{细菌}}$ FeS");
    expect((await settle(one(), "A ⇌ B", " 细菌. ")).text).toBe("A $\\xlongequal{\\text{细菌}}$ B");
    expect((await settle(one(), "$A \\rightleftharpoons B$", "细菌")).text).toBe("$A \\xlongequal{\\text{细菌}} B$");
    const arrow = sheet().arrow(100, 100).words(105, 84).words(105, 106);
    expect((await settle(arrow, "$A \\xrightarrow[\\text{载氧体供氧}]{\\text{850℃}} B$", "载氧体供氧", "$850^{\\circ}C$")).text).toBe("$A \\xrightarrow[\\text{850℃}]{\\text{载氧体供氧}} B$");
    expect((await settle(arrow, "$A \\xrightarrow{高温} B$", "高温", "850°C")).text).toBe("$A \\xrightarrow[\\text{850℃}]{高温} B$");
  });

  it("stay as they are, for the teacher to look at, where what is read does not settle them", async () => {
    for (const [text, over, under] of [["$A \\xrightarrow{光} B$", "光", undefined], ["$A \\xrightarrow{光} B$", "加热", "催化剂"], ["$A \\xrightarrow{光} B$", "光", "\\frac{1}{2}"], ["$A ⇌ B$", undefined, undefined], ["$2H_2O = 2H_2 + O_2$", "光", "催化剂"]] as const) {
      expect(await settle(two(), text, over, under)).toMatchObject({ text, unsure: 1 });
    }
    // One with conditions and barbs too small to see.
    expect(await settle(two(), "$A \\xrightleftharpoons[催化剂]{高温} B$", "高温", "催化剂")).toMatchObject({ text: "$A \\xrightleftharpoons[催化剂]{高温} B$", unsure: 1 });
  });

  it("are asked for again once where nothing came back", async () => {
    const read = vi.fn().mockResolvedValueOnce("").mockResolvedValue("细菌");
    const { layouts, unsure } = await settleReactionSigns([block("A ⇌ B")], one().pixels, size, type, read);
    expect([layouts[0].text, unsure.length, read.mock.calls.length]).toEqual(["A $\\xlongequal{\\text{细菌}}$ B", 0, 2]);
  });

  it("are not looked for in lines of mathematics, though a fraction's bars are printed with words over and under them", async () => {
    const statistics = "附：相关系数 $r = \\frac{\\sum_{i=1}^{n} (x_i - \\bar{x})(y_i - \\bar{y})}{\\sqrt{\\sum_{i=1}^{n} (x_i - \\bar{x})^2}}$，$\\sqrt{1.896} \\approx 1.377$";
    for (const text of [statistics, "$AB = CD$，$\\frac{AE}{EC} = \\frac{1}{2}$", "$x = 1$"]) expect(await settle(two(), text, "光", "催化剂")).toEqual({ text, unsure: 0, reads: 0 });
  });

  it("are left alone in words without any, where more were read than are printed, and in other blocks", async () => {
    expect(await settle(one(), "通电时灯泡发光", "通电")).toEqual({ text: "通电时灯泡发光", unsure: 0, reads: 0 });
    expect(await settle(one(), "$A \\xrightarrow{光} B \\xrightarrow{热} C$", "光")).toEqual({ text: "$A \\xrightarrow{光} B \\xrightarrow{热} C$", unsure: 0, reads: 0 });
    expect(await settle(one(), "$A \\xrightarrow{光 B$", "光")).toMatchObject({ text: "$A \\xrightarrow{光 B$" });
    const picture = { ...block("$A \\xrightarrow{光} B$", "image") };
    expect((await settleReactionSigns([picture], one().pixels, size, type, async () => "光")).layouts[0]).toBe(picture);
  });
});
