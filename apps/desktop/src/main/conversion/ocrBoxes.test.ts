import { describe, expect, it } from "vitest";
import { clearOfLabels, clearOfWords, fitBoxes, separatePictures, untitleLines } from "./ocrBoxes";
import type { OcrLayout, OcrReference } from "./ocrReference";
import { pageInkShapes, type InkShape } from "./pageInk";

const size = { width: 1000, height: 1000 }, type = 20;
const block = (id: string, kind: string, box: OcrLayout["box"], text?: string): OcrLayout => ({ id, type: kind, box, ...(text ? { text } : {}) });
const reading = (...layouts: OcrLayout[]) => ({ layouts } as unknown as OcrReference);
/** A printed line: characters as wide as high, with the gaps print has. */
const line = (x: number, y: number, count: number, height = type): InkShape[] =>
  Array.from({ length: count }, (_, index) => ({ x: x + index * height * 1.16, y, width: height, height, ink: 120 }));
const words = (count: number) => "天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏闰余成岁律吕调阳".repeat(4).slice(0, count);

describe("boxes that do not go with what was read in them", () => {
  it("drops a picture boxed over the text of a page, unless the other reading has it too", () => {
    const picture = block("p", "image", [0, 0, 999, 800]);
    const layouts = [picture, ...[100, 200, 300].map((y, index) => block(`t${index}`, "text", [100, y, 300, 20], words(12)))];
    expect(fitBoxes(layouts, reading(), [], size, type).some(layout => layout.id === "p")).toBe(false);
    expect(fitBoxes(layouts, reading(picture), [], size, type).some(layout => layout.id === "p")).toBe(true);
  });

  it("takes the smaller box of the same words where they have room in it", () => {
    const text = words(10), wide = block("a", "text", [100, 100, 800, 60], text), tight = block("b", "text", [100, 130, 240, 22], text);
    expect(fitBoxes([wide], reading(tight), line(100, 130, 10), size, type)[0].box).toEqual(tight.box);
    expect(fitBoxes([wide], reading(tight), line(100, 130, 4), size, type)[0].box).toEqual(wide.box);
  });

  it("reaches down to the paragraph's last line, and no further", () => {
    const rows = [100, 130, 160, 190, 220].flatMap(y => line(100, y, 30));
    const paragraph = block("a", "text", [98, 98, 700, 54], words(120));
    const [fitted] = fitBoxes([paragraph], undefined, rows, size, type);
    expect(fitted.box[1] + fitted.box[3]).toBeGreaterThan(205);
    expect(fitted.box[1] + fitted.box[3]).toBeLessThan(220);
    // What another block has is not taken.
    const next = block("b", "text", [98, 158, 700, 54], words(60));
    expect(fitBoxes([paragraph, next], undefined, rows, size, type)[0].box).toEqual(paragraph.box);
  });
});

describe("lines taken for titles", () => {
  const shapes = (height: number) => line(100, 100, 8, height);

  it("makes text of a line that goes on from a sentence or stops at a number", () => {
    const title = (text: string) => untitleLines([block("t", "paragraph_title", [90, 95, 400, 40], text)], shapes(type), size, type)[0].type;
    expect(title("所以共有 6 条.因此，一共")).toBe("text");
    expect(title("练习题 1.")).toBe("text");
    expect(title("3. 下面的图形中有几个角？")).toBe("text");
    expect(title("一、选择题")).toBe("paragraph_title");
    expect(title("第七讲 数.角")).toBe("paragraph_title");
  });

  it("leaves a title in larger type alone, as a speck can look like a full stop", () => {
    expect(untitleLines([block("t", "doc_title", [90, 95, 400, 60], "图形.面积")], shapes(type * 1.6), size, type)[0].type).toBe("doc_title");
  });
});

describe("a picture's side that cuts through a label", () => {
  const page = { width: 600, height: 200 }, height = 24;
  function draw(marks: [string, number][]) {
    const pixels = new Uint8Array(page.width * page.height * 4).fill(255);
    const paint = (x: number, y: number, width: number, tall: number) => { for (let row = y; row < y + tall; row++) for (let column = x; column < x + width; column++) pixels.fill(0, (row * page.width + column) * 4, (row * page.width + column) * 4 + 3); };
    for (const [mark, x] of marks) {
      if (mark === "(" || mark === ")") for (let row = 0; row < 24; row++) paint(x + Math.round((mark === "(" ? 1 : -1) * 5 * ((row - 11.5) / 11.5) ** 2) + (mark === "(" ? 0 : 5), 80 + row, 3, 1);
      if (mark === "|") paint(x, 78, 4, 28);
      if (mark === "b") paint(x, 82, 12, 20);
      if (mark === "[]") { paint(x, 40, 200, 4); paint(x, 150, 200, 4); paint(x, 40, 4, 114); paint(x + 196, 40, 4, 114); }
    }
    return { pixels, shapes: pageInkShapes(pixels, page) };
  }
  const clear = (marks: [string, number][], crop: { x: number; width: number }) => {
    const { pixels, shapes } = draw(marks), rect = { ...crop, y: 36, height: 124 }, found = clearOfLabels(rect, shapes, height, pixels, page);
    return found === rect ? "as it was" : [found.x, found.x + found.width];
  };

  it("leaves the label on either side out", () => {
    const label: [string, number][] = [["(", 60], ["b", 72], [")", 90]], next: [string, number][] = [["(", 350], ["b", 362], [")", 380]];
    expect(clear([...label, ["[]", 120], ...next], { x: 86, width: 284 })).toEqual([100, 348]);
  });

  it("keeps a whole label, and strokes that are straight, as they are", () => {
    expect(clear([["(", 60], ["b", 72], [")", 90], ["[]", 120]], { x: 50, width: 280 })).toBe("as it was");
    expect(clear([["(", 60], ["b", 72], ["|", 90], ["[]", 120]], { x: 86, width: 240 })).toBe("as it was");
    expect(clear([["|", 60], ["b", 72], [")", 90], ["[]", 120]], { x: 86, width: 240 })).toBe("as it was");
  });
});

describe("pictures whose boxes run into each other", () => {
  const shape = (x: number, y: number, width: number, height: number): InkShape => ({ x, y, width, height, ink: 100 });
  const boxes = (shapes: InkShape[], ...found: OcrLayout["box"][]) => separatePictures(found.map((box, index) => block(`p${index}`, "image", box)), shapes, size).map(layout => layout.box.map(Math.round));

  it("gives each its own strokes, and a label among the other's strokes with them", () => {
    const upper = [shape(120, 110, 200, 120), shape(150, 150, 10, 10)], lower = [shape(100, 260, 240, 100), shape(200, 270, 10, 10)];
    expect(boxes([...upper, ...lower], [100, 100, 260, 190], [90, 250, 260, 120])).toEqual([[117, 107, 206, 126], [97, 257, 246, 106]]);
  });

  it("leaves boxes alone that only touch, lie in one another, or hold drawings that reach into each other", () => {
    const apart = [shape(120, 110, 100, 100), shape(120, 220, 100, 100)];
    expect(boxes(apart, [110, 100, 120, 114], [110, 212, 120, 114])).toEqual([[110, 100, 120, 114], [110, 212, 120, 114]]);
    expect(boxes(apart, [110, 100, 120, 230], [112, 215, 116, 110])).toEqual([[110, 100, 120, 230], [112, 215, 116, 110]]);
    const crossed = [shape(120, 110, 100, 150), shape(200, 200, 100, 150)];
    expect(boxes(crossed, [110, 100, 120, 170], [190, 190, 120, 170])).toEqual([[110, 100, 120, 170], [190, 190, 120, 170]]);
  });
});

it("takes words read as text out of a picture's side, where nothing of the drawing stands with them", () => {
  const shape = (x: number, y: number, width: number, height: number): InkShape => ({ x, y, width, height, ink: 100 });
  const crop = { x: 280, y: 100, width: 400, height: 200 }, label = { x: 150, y: 180, width: 160, height: 24 }, drawing = shape(340, 110, 320, 180);
  expect(clearOfWords(crop, [label], [shape(285, 182, 8, 20), shape(296, 186, 10, 12), drawing])).toEqual({ x: 311, y: 100, width: 369, height: 200 });
  expect(clearOfWords(crop, [label], [shape(285, 182, 8, 20), shape(290, 110, 370, 180)])).toBe(crop);
  expect(clearOfWords(crop, [{ ...label, y: 20 }], [shape(285, 182, 8, 20), drawing])).toBe(crop);
  expect(clearOfWords(crop, [{ x: 660, y: 180, width: 80, height: 24 }], [drawing, shape(664, 182, 12, 20)])).toEqual({ x: 280, y: 100, width: 379, height: 200 });
});
