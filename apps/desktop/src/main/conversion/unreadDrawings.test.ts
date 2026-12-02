import { describe, expect, it } from "vitest";
import type { OcrLayout } from "./ocrReference";
import { unreadDrawings, withDrawings } from "./unreadDrawings";

const size = { width: 1000, height: 1000 }, type = 15;
const shape = (x: number, y: number, width = 11, height = 13, ink = 70) => ({ x, y, width, height, ink });
const block = (id: string, box: [number, number, number, number], text = "一行文字"): OcrLayout => ({ id, type: "text", box, text });
const words = (x: number, y: number, count: number) => Array.from({ length: count }, (_, at) => shape(x + at * 14, y));
const read = block("line", [100, 400, 500, 20]), lines = words(105, 404, 30);
/** Two axes, three bars and a few labels, from 120, 100 to 400, 260. */
const chart = [shape(140, 100, 3, 140, 400), shape(140, 238, 260, 3, 700), shape(170, 160, 30, 78, 2000), shape(240, 130, 30, 108, 3000), shape(310, 190, 30, 48, 1400),
  ...[105, 140, 175, 210].map(y => shape(120, y)), ...words(170, 247, 2), ...words(310, 247, 3)];

describe("a drawing a reading left out", () => {
  it("is found by its print outside the blocks, with its labels and a little room", () => {
    const [box, ...others] = unreadDrawings([read], [...lines, ...chart], size, type);
    expect(others).toEqual([]);
    expect(box[0]).toBeCloseTo(115.5); expect(box[1]).toBeCloseTo(95.5);
    expect(box[0] + box[2]).toBeCloseTo(404.5); expect(box[1] + box[3]).toBeCloseTo(264.5);
  });

  it("is not what was read, a line, words, a table, specks, or print in the margins", () => {
    const none = (...shapes: ReturnType<typeof shape>[]) => expect(unreadDrawings([read], [...lines, ...shapes], size, type)).toEqual([]);
    expect(unreadDrawings([read, { id: "chart", type: "image", box: [110, 90, 300, 180] }], [...lines, ...chart], size, type)).toEqual([]);
    none(shape(120, 100, 400, 3, 900));
    none(...[100, 122, 144, 166, 188].flatMap(y => words(120, y, 25)));
    // Words under a chart that were left out too: they are more than the chart.
    none(...chart, ...[275, 297, 319].flatMap(y => words(120, y, 20)));
    const rules = [100, 140, 180, 220].map(y => shape(120, y, 400, 2, 800));
    none(...rules, ...[112, 152, 192].flatMap(y => words(140, y, 6)));
    none(shape(120, 100, 400, 160, 3000), ...[112, 152, 192, 222].flatMap(y => words(140, y, 10)));
    none(...Array.from({ length: 60 }, (_, at) => shape(120 + at % 10 * 12, 100 + Math.floor(at / 10) * 12, 2, 2, 4)));
    none(...chart.map(item => ({ ...item, x: item.x - 119 })));
  });

  it("is not looked for where much is left out, which would take long", () => {
    const much = Array.from({ length: 4000 }, (_, at) => shape(40 + at % 80 * 11, 440 + Math.floor(at / 80) * 11, 6, 9)), started = performance.now();
    expect(unreadDrawings([read], [...lines, ...chart, ...much], size, type)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("goes before the nearest block under it or after the one over it, in its own column", () => {
    const order = (layouts: OcrLayout[], box: [number, number, number, number]) => withDrawings(layouts, [box]).map(layout => layout.id).join(" ");
    const one = block("a", [100, 200, 800, 20]), two = block("b", [100, 600, 800, 20]);
    expect(order([one, two], [100, 60, 300, 120])).toBe("unread_1 a b");
    expect(order([one, two], [100, 230, 300, 120])).toBe("a unread_1 b");
    expect(order([one, two], [100, 640, 300, 120])).toBe("a b unread_1");
    const columns = [block("title", [100, 40, 800, 30]), block("left", [60, 100, 400, 700]), block("right1", [520, 400, 400, 100]), block("right2", [520, 520, 400, 100])];
    expect(order(columns, [520, 120, 300, 270])).toBe("title left unread_1 right1 right2");
    expect(order(columns, [520, 640, 300, 200])).toBe("title left right1 right2 unread_1");
    expect(order([], [100, 100, 300, 200])).toBe("unread_1");
  });
});
