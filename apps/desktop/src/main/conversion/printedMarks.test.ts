import { describe, expect, it } from "vitest";
import type { InkShape } from "./pageInk";
import { dottedRows, printedStops } from "./printedMarks";

const TYPE = 30, PITCH = TYPE * 1.19, LINE = 22;
const ROOM: Record<string, number> = { ".": .88, "。": .88, ",": .58, "，": .58 };
const SIZES = { stop: [6, 6], comma: [8, 11] } as const;

/**
 * A block set in lines of 22 characters, and its shapes. `print` is what is printed: "." and "," for the small marks at
 * the foot of the line, "'" for a comma whose tail is gone, "~" for a mark that is not there any more, "点" for a
 * character with a dot under its strokes and "边" for one with a dot among them.
 */
function block(print: string, y: number, sizes: Record<"stop" | "comma", readonly [number, number]> = SIZES) {
  const shapes: InkShape[] = [];
  const add = (x: number, top: number, width: number, height: number) => shapes.push({ x: Math.round(x), y: top, width, height, ink: Math.round(width * height * .7) });
  let x = 100, row = 0, count = 0;
  for (const char of print) {
    const foot = y + row * 50 + 27;
    if (char === "~") { x += TYPE * ROOM[","]; continue; }
    if (char === "." || char === "," || char === "'") {
      const [width, height] = char === "'" ? [8, 8] : sizes[char === "." ? "stop" : "comma"];
      add(x, char === "." ? foot - 3 - height : foot + 1 - height, width, height);
      x += TYPE * ROOM[char === "." ? "." : ","];
      continue;
    }
    if (count && count % LINE === 0) { row++; x = 100; }
    const at = y + row * 50;
    if (char === "点") { add(x, at, 27, 18); add(x + 8, at + 21, 6, 6); }
    else if (char === "边") { add(x, at, 12, 12); add(x, at + 14, 27, 15); add(x + 19, at + 20, 6, 6); }
    else add(x, at, 27, 27);
    x += PITCH; count++;
  }
  return { shapes, rect: { x: 96, y: y - 4, width: 900, height: (row + 1) * 50 } };
}

/** What becomes of a page with these blocks, each as read and as printed. */
function page(blocks: [text: string, print: string][], sizes?: Record<"stop" | "comma", readonly [number, number]>) {
  const set = blocks.map(([, print], index) => block(print, 100 + index * 260, sizes));
  return printedStops(blocks.map(([text], index) => ({ text, rect: set[index].rect })), set.flatMap(item => item.shapes), TYPE);
}

/** A block whose marks are read as they are printed: how the page's full stops and commas look. */
const plain: [string, string] = ["先看第一行的几个数,再看第二行的数.它们都是双数,所以相加也是双数.", "先看第一行的几个数,再看第二行的数.它们都是双数,所以相加也是双数."];

describe("full stops read as commas", () => {
  it("are put right by what is printed, in the marks of their block", () => {
    expect(page([plain, ["这样就得到了一条线段,两头的点叫做它的端点,数一数有几条.", "这样就得到了一条线段.两头的点叫做它的端点,数一数有几条."]])[1])
      .toBe("这样就得到了一条线段.两头的点叫做它的端点,数一数有几条.");
    expect(page([plain, ["这样就得到了一条线段，两头的点叫做它的端点，数一数有几条。", "这样就得到了一条线段.两头的点叫做它的端点,数一数有几条."]])[1])
      .toBe("这样就得到了一条线段。两头的点叫做它的端点，数一数有几条。");
  });

  it("stay where a comma is printed, where a sentence goes on, and beside a formula or a number", () => {
    const as = (text: string, print: string) => expect(page([plain, [text, print]])[1]).toBe(text);
    as("这样就得到了一条线段,两头的点叫做它的端点,数一数有几条.", "这样就得到了一条线段,两头的点叫做它的端点,数一数有几条.");
    as("两个数都是双数.所以,只要看看它们的和,就知道答案了.", "两个数都是双数.所以.只要看看它们的和,就知道答案了.");
    as("这样一共得到了线段 6,两头的点叫做它的端点,数一数有几条.", "这样一共得到了线段六.两头的点叫做它的端点,数一数有几条.");
  });

  it("are told from the dot of a character, and beside a mark that is not printed any more", () => {
    expect(page([plain, ["线段两头的点叫端点,它们在这条线上,一共有两个这样的点,数一数.", "线段两头的点叫端点.它们在这条线上,一共有两个这样的点,数一数."]])[1])
      .toBe("线段两头的点叫端点.它们在这条线上,一共有两个这样的点,数一数.");
    expect(page([plain, ["先数一数图里的线段,再数一数三角形,最后把它们加起来就行了,很快就能算出来.", "先数一数图里的线段~再数一数三角形.最后把它们加起来就行了,很快就能算出来."]])[1])
      .toBe("先数一数图里的线段,再数一数三角形.最后把它们加起来就行了,很快就能算出来.");
    // The dot among the strokes of the character before it is not the comma that is gone.
    const beside = "先数一数图的左边,再数一数三角形,最后把它们加起来就行了,很快就能算出来.";
    expect(page([plain, [beside, "先数一数图的左边~再数一数三角形,最后把它们加起来就行了,很快就能算出来."]])[1]).toBe(beside);
    // A comma that has lost its tail is neither.
    const blurred = "这样就得到了一条线段,两头的点叫做它的端点,数一数有几条.";
    expect(page([plain, [blurred, "这样就得到了一条线段'两头的点叫做它的端点,数一数有几条."]])[1]).toBe(blurred);
  });

  it("are left alone on a page where the two kinds are not printed clearly apart, or one of them is not there", () => {
    const text = "这样就得到了一条线段,两头的点叫做它的端点,数一数有几条.", print = "这样就得到了一条线段.两头的点叫做它的端点,数一数有几条.";
    expect(page([plain, [text, print]], { stop: [7, 7], comma: [7, 9] })[1]).toBe(text);
    const alone = "这样就得到了一条线段,两头的点叫做它的端点.数一数图里有几条线段.";
    expect(page([[alone, "这样就得到了一条线段.两头的点叫做它的端点.数一数图里有几条线段."]])[0]).toBe(alone);
    expect(printedStops([], [], TYPE)).toEqual([]);
  });
});

describe("rows of dots no reading has", () => {
  const dot = (x: number, y = 500): InkShape => ({ x, y, width: 6, height: 6, ink: 30 });
  const row = (count: number, step = 11) => Array.from({ length: count }, (_, index) => dot(200 + index * step));

  it("stand for what they are printed for, with the comma after them", () => {
    expect(dottedRows(row(30), [], TYPE)).toEqual([{ rect: { x: 200, y: 500, width: 325, height: 6 }, text: "…".repeat(10) }]);
    expect(dottedRows([...row(60), { x: 200 + 60 * 11, y: 503, width: 8, height: 11, ink: 60 }], [], TYPE)[0].text).toBe(`${"…".repeat(12)}，`);
  });

  it("are none where a block or a picture has them, and no ellipsis within a line, specks or a pattern", () => {
    expect(dottedRows(row(30), [{ x: 100, y: 480, width: 600, height: 40 }], TYPE)).toEqual([]);
    expect(dottedRows(row(6), [], TYPE)).toEqual([]);
    expect(dottedRows([3, 14, 22, 40, 47, 60, 78, 84, 97, 103, 120, 127, 145].map(x => dot(200 + x)), [], TYPE)).toEqual([]);
    expect(dottedRows(row(30).map((shape, index) => ({ ...shape, y: shape.y + index * 8 })), [], TYPE)).toEqual([]);
  });
});
