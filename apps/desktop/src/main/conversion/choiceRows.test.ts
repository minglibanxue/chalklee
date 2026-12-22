import { describe, expect, it, vi } from "vitest";
import { choiceRow, placeChoiceRows, withChoiceRows } from "./choiceRows";
import type { OcrBox, OcrLayout } from "./ocrReference";

const size = { width: 1000, height: 1000 }, type = 14;
const layout = (kind: string, box: number[], text?: string) => ({ id: text ?? kind, type: kind, box, ...(text ? { text } : {}) }) as unknown as OcrLayout;
const shape = (x: number, y: number, width: number, height: number, ink = 80) => ({ x, y, width, height, ink });

describe("a question's row of pictures boxed as one figure", () => {
  const question = layout("text", [40, 160, 420, 30], "3.下列图案中,是中心对称图形的是( )"), next = layout("text", [40, 300, 420, 30], "4.下列图形中,是轴对称图形的是( )");
  const figure = layout("image", [50, 200, 400, 92]);
  /** Four pictures, the third in two pieces side by side, and a letter under each. */
  const pictures = [shape(60, 205, 70, 60), shape(170, 210, 70, 55), shape(280, 208, 30, 58), shape(316, 208, 30, 58), shape(390, 204, 60, 62)];
  const letters = [shape(90, 278, 10, 11), shape(200, 277, 9, 11), shape(309, 278, 10, 11), shape(416, 279, 10, 11)];
  const page = [question, figure, next], shapes = [...pictures, ...letters, shape(60, 308, 13, 13), shape(80, 308, 13, 13)];
  const read = (answer: string | undefined) => vi.fn(async (_box: OcrBox) => answer);

  it("is each picture and its letter, as OCR boxes other rows", async () => {
    const reader = read("A  B\nC  D"), result = await withChoiceRows(page, shapes, size, type, reader);
    expect(reader).toHaveBeenCalledOnce();
    // Only the letters are read, not what is drawn over them.
    expect(reader.mock.calls[0][0][1]).toBeGreaterThan(266);
    expect(result.map(item => item.text ?? item.type)).toEqual([question.text, "image", "A", "image", "B", "image", "C", "image", "D", next.text]);
    const boxes = result.filter(item => item.type === "image").map(item => item.box);
    // The two pieces are one picture, and no crop reaches its letter or the next picture.
    expect(boxes[2][0]).toBeLessThanOrEqual(280);
    expect(boxes[2][0] + boxes[2][2]).toBeGreaterThanOrEqual(346);
    boxes.forEach((box, index) => {
      expect(box[1] + box[3]).toBeLessThan(277);
      if (index) expect(box[0]).toBeGreaterThan(boxes[index - 1][0] + boxes[index - 1][2]);
    });
  });

  it("stays as it is where the marks read as anything else, or as nothing", async () => {
    for (const answer of ["甲 乙 丙 丁", "A B D C", "A B C", "", undefined]) expect(await withChoiceRows(page, shapes, size, type, read(answer))).toEqual(page);
  });

  it("is not a figure whose points are named under it, nor pictures named for choices in words", async () => {
    // A line over the four points joins what is over them.
    expect(choiceRow(figure, page, [...shapes, shape(60, 270, 390, 2)], size, type)).toBeUndefined();
    // Something else on the letters' row, or a letter with no picture over it.
    expect(choiceRow(figure, page, [...shapes, shape(130, 278, 40, 11)], size, type)).toBeUndefined();
    expect(choiceRow(figure, page, shapes.filter(item => item !== pictures[1]), size, type)).toBeUndefined();
    const reader = read("A B C D"), named = [question, figure, layout("text", [40, 296, 200, 14], "A.甲图是烧杯"), next];
    expect(await withChoiceRows(named, shapes, size, type, reader)).toEqual(named);
    expect(reader).not.toHaveBeenCalled();
  });

  it("does not take in a line of words its box reaches into", () => {
    const deep = layout("image", [50, 200, 400, 112]);
    expect(choiceRow(deep, [question, deep, next], shapes, size, type)?.letters).toHaveLength(4);
  });
});

describe("a row of pictures read with a letter under each", () => {
  // Boxed a little to the right: the first is cut at its left, and the letters are in the pictures' boxes, beside their print.
  const figures = [[75, 200, 70, 92], [190, 200, 70, 92]].map(box => layout("image", box)), marks = [["A", 104], ["B", 214]].map(([text, x]) => layout("figure_title", [x as number, 277, 10, 14], text as string));
  const pictures = [shape(60, 205, 70, 60), shape(170, 210, 70, 55)], letters = [shape(90, 278, 10, 11), shape(200, 277, 9, 11)];
  const page = [layout("text", [40, 160, 420, 30], "3.下列图案中,是轴对称图形的是( )"), figures[0], marks[0], figures[1], marks[1], layout("text", [40, 300, 420, 30], "4.如图")];
  const placed = (shapes: ReturnType<typeof shape>[]) => placeChoiceRows(page, shapes, size, type).filter(item => item.type === "image").map(({ box }) => ({ left: box[0], top: box[1], right: box[0] + box[2], bottom: box[1] + box[3] }));

  it("has each picture whole and without its letter, and each letter where it is printed", () => {
    const [first, second] = placed([...pictures, ...letters]);
    expect(first.left).toBeLessThan(60);
    expect(first.right).toBeGreaterThan(130);
    expect(second.left).toBeGreaterThan(first.right);
    expect(Math.max(first.bottom, second.bottom)).toBeLessThan(277);
    const result = placeChoiceRows(page, [...pictures, ...letters], size, type);
    expect(result.map(item => item.text ?? item.type)).toEqual(page.map(item => item.text ?? item.type));
    expect(result.filter(item => item.type === "figure_title").map(item => item.box[0])).toEqual([90, 200]);
  });

  it("has a letter printed in two pieces, and an axis's thin name beside its picture", () => {
    const broken = [letters[0], shape(200, 277, 4, 11), shape(205, 277, 5, 11)], thin = shape(138, 255, 7, 7, 9);
    const [first] = placed([...pictures, ...broken, thin]);
    expect(first.right).toBeGreaterThan(145);
    // A speck far from it is none.
    expect(placed([...pictures, ...broken, shape(70, 170, 3, 3, 9)])[0].top).toBeGreaterThan(195);
  });

  it("does not have the last line of the question over it", () => {
    const words = Array.from({ length: 20 }, (_, at) => shape(45 + at * 15, 201, 13, 13)), low = pictures.map(item => ({ ...item, y: item.y + 20, height: item.height - 20 }));
    const boxes = placed([...words, shape(180, 214, 3, 4, 9), ...low, ...letters]);
    expect(boxes.every(box => box.top > 215)).toBe(true);
    expect(boxes[0].left).toBeLessThan(60);
  });

  it("stays as it was read where a drawing goes on over both letters", () => {
    expect(placeChoiceRows(page, [...pictures, ...letters, shape(60, 266, 180, 2)], size, type)).toEqual(page);
  });
});
