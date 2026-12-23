import { describe, expect, it } from "vitest";
import type { OcrLayout } from "./ocrReference";
import { withWholeFigures } from "./wholeFigures";

const size = { width: 1000, height: 1000 }, type = 14;
let made = 0;
const layout = (kind: string, box: number[], text?: string) => ({ id: `block_${made++}`, type: kind, box, ...(text ? { text } : {}) }) as unknown as OcrLayout;
const shape = (x: number, y: number, width: number, height: number, ink = 80) => ({ x, y, width, height, ink });
/** A line of type, each character a shape. */
const line = (x: number, y: number, characters: number) => Array.from({ length: characters }, (_, index) => shape(x + index * 15, y, 13, 13));
const words = layout("text", [40, 100, 420, 20], "1. 某同学画出的图象如图所示，下列说法正确的是（ ）");
const print = line(44, 103, 27);
const boxes = (found: OcrLayout[]) => found.filter(item => item.type === "image").map(item => item.box.map(Math.round));

describe("OCR's figure boxes put right by the print", () => {
  // Two charts, each a frame with its curve, numbers at the side and a name under it.
  const chart = (x: number) => [shape(x, 200, 150, 120, 600), shape(x - 16, 210, 10, 10), shape(x - 16, 300, 10, 10), shape(x + 60, 330, 12, 12), shape(x + 74, 330, 12, 12)];
  const shapes = [...print, ...chart(100), ...chart(320)];

  it("grows a box to the whole drawing, with the numbers and the name printed at it", () => {
    const [box] = boxes(withWholeFigures([words, layout("image", [95, 215, 140, 90])], [...print, ...chart(100)], size, type));
    expect(box[0]).toBeLessThanOrEqual(84);
    expect(box[1]).toBeLessThanOrEqual(200);
    expect(box[1]).toBeGreaterThan(120);
    expect(box[0] + box[2]).toBeGreaterThanOrEqual(250);
    expect(box[1] + box[3]).toBeGreaterThanOrEqual(342);
  });

  it("gives each of two drawings cut between them its own", () => {
    const found = boxes(withWholeFigures([words, layout("image", [80, 195, 140, 150]), layout("image", [220, 195, 255, 150])], shapes, size, type));
    expect(found).toHaveLength(2);
    expect(found[0][0] + found[0][2]).toBeGreaterThanOrEqual(250);
    expect(found[0][0] + found[0][2]).toBeLessThan(304);
    expect(found[1][0]).toBeGreaterThan(250);
    expect(found[1][0]).toBeLessThanOrEqual(304);
  });

  it("takes a row boxed whole and again in parts as the whole, unless the parts are options", () => {
    const row = layout("image", [80, 205, 385, 130]), parts = [layout("image", [80, 205, 192, 130]), layout("image", [272, 205, 193, 130])];
    expect(boxes(withWholeFigures([words, row, ...parts], shapes, size, type))).toHaveLength(1);
    const letters = [layout("text", [165, 350, 12, 14], "A"), layout("text", [385, 350, 12, 14], "B")];
    expect(boxes(withWholeFigures([words, row, ...parts, ...letters], shapes, size, type)).length).toBeGreaterThan(1);
  });

  it("cuts a box back from the lines of text it runs on over", () => {
    const below = [layout("text", [40, 360, 160, 18], "回答下列问题。"), layout("text", [40, 385, 500, 18], "(1) 基因型为 RrDDHH 的植株自交，子代的表型是")], under = [...line(44, 362, 9), ...line(44, 387, 30)];
    const [box] = boxes(withWholeFigures([words, layout("image", [80, 195, 180, 200]), ...below], [...print, ...chart(100), ...under], size, type));
    expect(box[1] + box[3]).toBeLessThanOrEqual(361);
    expect(box[1] + box[3]).toBeGreaterThanOrEqual(342);
  });

  it("leaves a drawing's own names where the line beside them was boxed over them", () => {
    // The last words of a line, and past them the names at the top of the drawing.
    const beside = layout("text", [40, 186, 300, 22], "如图，点 E 在 AD 上，连接 BE"), names = [shape(104, 188, 12, 12), shape(230, 188, 12, 12)];
    const [box] = boxes(withWholeFigures([words, layout("image", [84, 185, 176, 160]), beside], [...print, ...chart(100), ...line(44, 188, 3), ...names], size, type));
    expect(box[1]).toBeLessThanOrEqual(188);
  });

  it("takes the parts of one frame, boxed one by one, as one picture, unless they are options", () => {
    const frame = [shape(80, 200, 390, 150, 2000), ...chart(100).slice(1), ...chart(320).slice(1)], parts = [layout("image", [78, 198, 200, 150]), layout("image", [270, 198, 204, 150])];
    const [box, ...more] = boxes(withWholeFigures([words, ...parts], [...print, ...frame], size, type));
    expect(more).toEqual([]);
    expect([box[0] <= 80, box[1] <= 200, box[0] + box[2] >= 470, box[1] + box[3] >= 350]).toEqual([true, true, true, true]);
    const letters = [layout("text", [165, 330, 12, 14], "A"), layout("text", [385, 330, 12, 14], "B")];
    expect(boxes(withWholeFigures([words, ...parts, ...letters], [...print, ...frame], size, type))).toHaveLength(2);
    // A passage in a box, with drawings in it.
    const passage = shape(60, 90, 430, 270, 2400);
    expect(boxes(withWholeFigures([words, ...parts], [...print, passage, ...chart(100), ...chart(320)], size, type))).toHaveLength(2);
  });

  it("leaves a box that cuts nothing, one that would take in words, and one whose drawing is too pale to go by", () => {
    const whole = [words, layout("image", [80, 195, 180, 150])];
    expect(withWholeFigures(whole, [...print, ...chart(100)], size, type)).toEqual(whole);
    // The drawing's frame goes round the words read beside it.
    const framed = [words, layout("text", [270, 230, 100, 20], "注意事项"), layout("image", [95, 215, 140, 90])];
    expect(withWholeFigures(framed, [...print, shape(90, 200, 300, 120, 600), ...line(272, 233, 6)], size, type)).toEqual(framed);
    const pale = [words, layout("image", [95, 215, 140, 90])];
    expect(withWholeFigures(pale, [...print, shape(90, 212, 14, 12)], size, type)).toEqual(pale);
  });
});
