import { describe, expect, it } from "vitest";
import { withAnswerBoxes, withInlinePictures, withJoinedPictures, withoutCodes, withPrintedBoxes } from "./inlinePictures";
import type { OcrLayout } from "./ocrReference";
import { layoutBox, pageInkShapes, type PageSize } from "./pageInk";

const size: PageSize = { width: 400, height: 200 }, type = 16;
type Color = [number, number, number];
/** A page of slightly yellowed paper with rectangles painted on it, as [x, y, width, height, color]. */
function page(...painted: [number, number, number, number, Color][]): Buffer {
  const pixels = Buffer.alloc(size.width * size.height * 4, 255);
  const paint = (x: number, y: number, w: number, h: number, [red, green, blue]: Color) => {
    for (let row = y; row < y + h; row++) for (let column = x; column < x + w; column++) pixels.set([blue, green, red], (row * size.width + column) * 4);
  };
  paint(0, 0, size.width, size.height, [250, 246, 236]);
  for (const item of painted) paint(...item);
  return pixels;
}
const line = (text: string, y: number, more: Partial<OcrLayout> = {}): OcrLayout => ({ id: `line_${y}`, type: "text", box: layoutBox({ x: 20, y, width: 360, height: 20 }, size), text, ...more });
const black: Color = [20, 20, 20], pink: Color = [240, 120, 120], paleBlue: Color = [184, 216, 232], green: Color = [60, 180, 110];

describe("small pictures in lines of words", () => {
  it("stand in the words where OCR wrote an emoji for each", () => {
    const pixels = page([20, 32, 12, 16, black], [80, 32, 22, 16, paleBlue], [200, 32, 20, 16, pink]);
    const [read, ...more] = withInlinePictures(pixels, [], size, [line("要想使 🍎 排在最中间，移（　）只 🍎 到后面。", 30)], type);
    expect(more).toEqual([]);
    expect(read.text).toBe("要想使 \uFFFC 排在最中间，移（　）只 \uFFFC 到后面。");
    expect(read.pictures!.map(box => Math.round(box[0] * size.width / 1000))).toEqual([79, 199]);
  });

  it("come after the line where OCR wrote nothing for them", () => {
    const pixels = page([80, 32, 30, 16, pink]);
    expect(withInlinePictures(pixels, [], size, [line("用 2 个拼一拼。", 30)], type).map(layout => [layout.type, layout.text ?? ""])).toEqual([["text", "用 2 个拼一拼。"], ["image", ""]]);
  });

  it("are one drawing in a row side by side, with what is against its ends, and not with words between them", () => {
    const beads = ([80, 104, 128, 152] as const).map((x, at): [number, number, number, number, Color] => [x, 32, 22, 16, at ? pink : black]);
    const read = (text: string, ...painted: Parameters<typeof page>) => { const pixels = page(...painted); return withInlinePictures(pixels, pageInkShapes(pixels, size), size, [line(text, 30)], type).slice(1).map(layout => [0, 2].map(edge => Math.round(layout.box[edge] * size.width / 1000))); };
    expect(read("6. 按照规律排下去。", [20, 32, 9, 14, black], ...beads)).toEqual([[79, 97]]);
    expect(read("用 和 与 拼。", [80, 32, 20, 16, pink], [140, 32, 20, 16, pink], [200, 32, 20, 16, pink])).toHaveLength(3);
    const pixels = page(...beads);
    expect(withInlinePictures(pixels, pageInkShapes(pixels, size), size, [line("有 🍎🍎🍎 个", 30)], type)[0].pictures).toHaveLength(3);
  });

  it("are not a number or a label printed in color, black type, or a picture OCR has", () => {
    const number = page([20, 32, 9, 14, green]), label = page([60, 30, 90, 18, green]), type_ = page([60, 32, 16, 16, black]), picture = page([80, 32, 22, 16, pink]);
    for (const pixels of [number, label, type_]) expect(withInlinePictures(pixels, [], size, [line("1. 哪条线最长？", 30)], type)).toHaveLength(1);
    expect(withInlinePictures(picture, [], size, [line("1. 哪条线最长？", 30), { id: "p", type: "image", box: layoutBox({ x: 76, y: 28, width: 30, height: 24 }, size) }], type)).toHaveLength(2);
  });
});

it("counts the boxes in a row by the print, one with a broken outline too", () => {
  const outline = (x: number, broken = false): [number, number, number, number, Color][] => [[x, 30, 20, 1, black], [x, 49, broken ? 5 : 20, 1, black], [x, 30, 1, 20, black], ...(broken ? [] : [[x + 19, 30, 1, 20, black] as [number, number, number, number, Color]])];
  const pixels = page(...[60, 90, 120, 150, 180].flatMap(x => outline(x, x === 120))), shapes = pageInkShapes(pixels, size);
  const read = (text: string) => withPrintedBoxes(shapes, size, [line(text, 28)], type)[0].text;
  expect(read("密码是 3□□□□□□。")).toBe("密码是 3□□□□□。");
  expect(read("密码是 3□□□□□。")).toBe("密码是 3□□□□□。");
  // Two such rows cannot be told apart, and a count far from what was read is of something else.
  expect(read("□□□ 和 □□□")).toBe("□□□ 和 □□□");
  expect(read("□□□□□□□□□□")).toBe("□□□□□□□□□□");
});

const picture = (id: string, x: number, y: number, width: number, height: number): OcrLayout => ({ id, type: "image", box: layoutBox({ x, y, width, height }, size) });
const places = (layouts: OcrLayout[]) => layouts.map(layout => [layout.id, ...[0, 1, 2, 3].map(edge => Math.round(layout.box[edge] * (edge % 2 ? size.height : size.width) / 1000))]);

it("puts an empty box to answer in into the picture over it, and no other figure", () => {
  const square = (x: number, y: number, side: number): [number, number, number, number, Color][] => [[x, y, side, 1, black], [x, y + side - 1, side, 1, black], [x, y, 1, side, black], [x + side - 1, y, 1, side, black]];
  const pixels = page([30, 20, 60, 30, pink], ...square(48, 60, 24), [200, 20, 60, 30, pink], ...square(218, 60, 24), [222, 64, 8, 8, black], [300, 20, 60, 30, pink], ...square(318, 90, 24)), shapes = pageInkShapes(pixels, size);
  const layouts = [picture("a", 28, 18, 64, 34), picture("a_box", 46, 58, 28, 28), picture("b", 198, 18, 64, 34), picture("b_drawn", 216, 58, 28, 28), picture("c", 298, 18, 64, 34), line("5. 图中一共有几个正方形？", 58, { box: layoutBox({ x: 290, y: 58, width: 90, height: 20 }, size) }), picture("c_next", 316, 88, 28, 28)];
  expect(places(withAnswerBoxes(pixels, shapes, size, layouts, type)).map(([id, , , width, height]) => [id, width, height])).toEqual([["a", 64, 66], ["b", 64, 34], ["b_drawn", 28, 28], ["c", 64, 34], [expect.stringContaining("line"), 90, 20], ["c_next", 28, 28]]);
});

it("finds the box to answer in by its outline where its frame is beside it", () => {
  const pixels = page([30, 20, 40, 30, pink], [38, 60, 24, 1, black], [38, 83, 24, 1, black], [38, 60, 1, 24, black], [61, 60, 1, 24, black]), shapes = pageInkShapes(pixels, size);
  expect(places(withAnswerBoxes(pixels, shapes, size, [picture("a", 28, 18, 44, 34), picture("box", 50, 58, 28, 30)], type))).toEqual([["a", 28, 18, 44, 66]]);
});

it("puts a picture framed in two parts in one frame, and leaves pictures with paper between them", () => {
  const row = [picture("cats", 30, 20, 60, 40), picture("cat", 91, 18, 40, 44), picture("apart", 140, 20, 40, 40), picture("under", 30, 62, 60, 40)];
  expect(places(withJoinedPictures(size, row, type))).toEqual([["cats", 30, 18, 101, 44], ["apart", 140, 20, 40, 40], ["under", 30, 62, 60, 40]]);
});

it("leaves out the codes to scan, and keeps figures with a grid", () => {
  const modules = Array.from({ length: 24 * 24 }, (_, at) => at).filter(at => Math.abs(Math.sin(at * 12.9898) * 43758.5453) % 1 < .5).map((at): [number, number, number, number, Color] => [40 + at % 24 * 3, 40 + Math.floor(at / 24) * 3, 3, 3, black]);
  const grid = Array.from({ length: 13 }, (_, at) => at * 6).flatMap((at): [number, number, number, number, Color][] => [[200 + at, 40, 1, 73, black], [200, 40 + at, 73, 1, black]]);
  const pixels = page(...modules, ...grid);
  expect(withoutCodes(pixels, size, [picture("code", 38, 38, 76, 76), picture("grid", 198, 38, 77, 77)], type).map(layout => layout.id)).toEqual(["grid"]);
});
