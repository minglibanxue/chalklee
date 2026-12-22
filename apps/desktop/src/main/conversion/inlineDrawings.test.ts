import { describe, expect, it } from "vitest";
import { blocksAstray, drawnInLines, MOST_ASTRAY, placeInlineDrawings } from "./inlineDrawings";
import type { OcrLayout } from "./ocrReference";

const size = { width: 1000, height: 1000 }, type = 10;
const layout = (text: string, box: number[], kind = "text") => ({ id: text || kind, type: kind, box, ...(text ? { text } : {}) }) as unknown as OcrLayout;
const shape = (x: number, y: number, width = 10, height = 10, ink = 60) => ({ x, y, width, height, ink });

describe("blocks of words that are nowhere on the page", () => {
  const line = layout("【答案】A", [100, 100, 90, 18]);

  it("are those with nothing printed in them, or of one line in a box a third of the page tall", () => {
    expect(blocksAstray([line], [shape(110, 104)], size)).toBe(0);
    expect(blocksAstray([line, layout("【答案】B", [100, 900, 90, 18]), layout("【23题答案】", [0, 0, 999, 799])], [shape(110, 104)], size)).toBe(2);
    // A long passage fills its box, and a speck is no print.
    expect(blocksAstray([layout("很长的一段话".repeat(60), [50, 50, 900, 600])], [shape(110, 104)], size)).toBe(0);
    expect(blocksAstray([line], [shape(110, 104, 3, 3, 8)], size)).toBe(1);
  });

  it("are not the letters of choices placed a letter or two beside their print", () => {
    const letters = ["A", "B", "C", "D"].map((text, index) => layout(text, [100 + index * 200, 400, 11, 14]));
    const beside = [70, 325, 474, 700].map(x => shape(x, 402));
    expect(blocksAstray(letters, beside, size)).toBe(0);
    // Not one farther off, nor one on another line, nor words as far beside their print.
    expect(blocksAstray(letters, beside.map(item => ({ ...item, x: item.x + 80 })), size)).toBe(4);
    expect(blocksAstray(letters, beside.map(item => ({ ...item, y: 440 })), size)).toBe(4);
    expect(blocksAstray([layout("【23题答案】", [100, 400, 90, 14])], [shape(70, 402)], size)).toBe(1);
  });

  it("do not include pictures and tables, and one or two do not have a page read again", () => {
    expect(blocksAstray([layout("", [100, 900, 90, 18], "image"), layout("| a |", [100, 900, 90, 18], "table")], [], size)).toBe(0);
    expect(MOST_ASTRAY).toBe(2);
  });
});

describe("pale print", () => {
  const block = layout("很淡的一行字", [100, 100, 400, 20]);
  /** Paper with some grain, shaded towards one side, and a line of strokes `darker` than it. */
  function page(darker: number) {
    const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
    for (let y = 90; y < 130; y++) for (let x = 90; x < 520; x++) {
      const stroke = y > 104 && y < 116 && x % 14 < 2 ? darker : 0, level = 225 - Math.round((x - 90) * .03) + (x * 7 + y * 13) % 17 - 8 - stroke;
      pixels.fill(level, (y * size.width + x) * 4, (y * size.width + x) * 4 + 3);
    }
    return pixels;
  }

  it("is where a block is, though too pale for shapes; the grain of blank paper is not", () => {
    expect(blocksAstray([block], [], size)).toBe(1);
    expect(blocksAstray([block], [], size, page(70))).toBe(0);
    expect(blocksAstray([block], [], size, page(0))).toBe(1);
    expect(blocksAstray([block], [], size, new Uint8Array(0))).toBe(1);
    // Nor does it put right a line as tall as a third of the page.
    expect(blocksAstray([layout("一行字", [100, 100, 400, 400])], [], size, page(70))).toBe(1);
  });
});

describe("what is drawn in a line", () => {
  /** A line of words 80 tall, its words on the row at 140, around the place from 300 to 360. */
  const line = layout("4. 苄氯( )与氟化钠反应", [50, 100, 600, 80]);
  const words = [...Array.from({ length: 18 }, (_, at) => shape(60 + at * 12, 135)), shape(290, 134, 4, 13), ...Array.from({ length: 15 }, (_, at) => shape(385 + at * 12, 135))];
  const ring = shape(300, 125, 40, 45, 300), bond = shape(338, 112, 14, 18, 60);
  const find = (shapes: ReturnType<typeof shape>[], layouts = [line]) => drawnInLines(layouts, shapes, size, type);

  it("has the labels at the ends of its bonds, and not the brackets and words on the line's row", () => {
    // "C" and "l" over the row, and the bracket right after the ring on it.
    const chloride = [shape(350, 103, 8, 10), shape(360, 102, 3, 11, 24)];
    expect(find([...words, ring, bond, ...chloride, shape(370, 134, 4, 13)])).toEqual([{ x: 300, y: 102, width: 63, height: 68 }]);
  });

  it("has the number between its strokes on the line's row, and a subscript a little under it", () => {
    // An atom's last arc is in two pieces, with its number between them, a little farther out.
    const arcs = [shape(345, 105, 12, 25, 60), shape(345, 150, 12, 25, 60)], number = shape(353, 135, 10, 12);
    expect(find([...words, ring, ...arcs, number])).toEqual([{ x: 300, y: 105, width: 63, height: 70 }]);
    const subscript = shape(363, 144, 3, 7, 9);
    expect(find([...words, ring, ...arcs, number, subscript])).toEqual([{ x: 300, y: 105, width: 66, height: 70 }]);
    expect(find([...words, ring, ...arcs, number, { ...subscript, width: 3, height: 2 }])).toEqual([{ x: 300, y: 105, width: 63, height: 70 }]);
  });

  it("is one where letters part its strokes, and two where nothing joins them", () => {
    // Three strokes of a ring with letters between them, each too far from the next.
    const strokes = [shape(300, 102, 30, 18, 90), shape(345, 112, 16, 22, 90), shape(300, 150, 30, 18, 90)], letters = [shape(333, 103, 9, 10), shape(305, 123, 9, 10), shape(305, 136, 9, 11), shape(333, 148, 9, 10)];
    expect(find([...words, ...strokes, ...letters])).toHaveLength(1);
    const far = [shape(60, 135), shape(72, 135), { ...ring, x: 120 }, { ...ring, x: 420 }, ...Array.from({ length: 8 }, (_, at) => shape(200 + at * 12, 135))];
    expect(find(far)).toHaveLength(2);
  });

  it("is nothing in a line of words alone, in a box with no room for it, or outside the words", () => {
    expect(find(words)).toEqual([]);
    expect(find([...words, shape(300, 125, 4, 20)])).toEqual([]);
    expect(find([...words, ring], [layout(line.text!, [50, 120, 600, 30])])).toEqual([]);
    expect(find([...words, ring], [layout("", [50, 100, 600, 80], "image")])).toEqual([]);
    expect(find([...words, { ...ring, y: 400 }])).toEqual([]);
  });

  it("is found quickly on a page full of words", () => {
    const full = layout("很长的一段话".repeat(300), [50, 50, 900, 900]);
    const shapes = Array.from({ length: 6000 }, (_, at) => shape(55 + at % 80 * 11, 55 + Math.floor(at / 80) * 12)), started = performance.now();
    expect(find(shapes, [full])).toEqual([]);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe("drawings in a line of words", () => {
  const line = layout("4. 在溶有 15-冠-5( )的有机溶剂中，苄氯( )与 NaF 发生反应：", [50, 100, 650, 80]);
  const ether = { x: 250, y: 105, width: 105, height: 70 }, chloride = { x: 530, y: 110, width: 46, height: 68 };
  const put = (layouts: OcrLayout[], places: typeof ether[], shapes: ReturnType<typeof shape>[] = []) => placeInlineDrawings(layouts, places, shapes, size, type);

  it("go into its empty brackets from left to right, each with its own place", () => {
    const { layouts, unsure } = put([line], [chloride, ether]);
    expect(layouts[0].text).toBe("4. 在溶有 15-冠-5(￼)的有机溶剂中，苄氯(￼)与 NaF 发生反应：");
    expect(layouts[0].pictures).toEqual([[248.5, 103.5, 108, 73], [528.5, 108.5, 49, 71]]);
    expect(unsure).toEqual([]);
  });

  it("are pointed out where there are more or fewer brackets, only an answer's, or they are on several lines", () => {
    const stays = (read: OcrLayout, ...places: typeof ether[]) => expect(put([read], places)).toEqual({ layouts: [read], unsure: [read] });
    stays(line, ether);
    stays(layout("(5) 写出以 $\\begin{array}{l}a\\end{array}$ 为原料的路线", [50, 100, 650, 80]), ether, chloride);
    stays(layout("5. 下图所示的装置是（ ）", [50, 100, 650, 80]), ether);
    stays(line, ether, { ...chloride, y: 180, height: 70 });
  });

  it("are put at the end of their line as well where there is one alone, after what was read of it", () => {
    const option = layout("D. He 的原子结构示意图为 $(+2)$ 2 2", [50, 100, 330, 80]), atom = { x: 300, y: 105, width: 60, height: 60 };
    const { layouts, unsure } = put([option], [atom]);
    expect(layouts).toEqual([{ ...option, text: "D. He 的原子结构示意图为 $(+2)$ 2 2 \uFFFC", pictures: [[298.5, 103.5, 63, 63]] }]);
    expect(unsure).toEqual(layouts);
    // Words go on after it.
    expect(put([option], [{ ...atom, x: 200 }], [shape(340, 130)])).toEqual({ layouts: [option], unsure: [option] });
  });

  it("have no more room around them than half of the way to what is printed beside them", () => {
    const line = layout("4. 苄氯( )与氟化钠反应", [50, 100, 600, 80]), ring = { x: 300, y: 120, width: 60, height: 50 };
    const room = (...beside: ReturnType<typeof shape>[]) => put([line], [ring], beside).layouts[0].pictures![0];
    expect(room()).toEqual([298.5, 118.5, 63, 53]);
    // A character ends a pixel to its left, and one begins two to its right; what is over it, and a speck, do not matter there.
    expect(room(shape(285, 140, 14, 14), shape(362, 140, 12, 14))).toEqual([299.5, 118.5, 61.5, 53]);
    expect(room(shape(320, 108, 12, 11))).toEqual([298.5, 119.5, 63, 52]);
    expect(room({ ...shape(297, 140, 2, 2), ink: 3 }, shape(285, 300, 14, 14))).toEqual([298.5, 118.5, 63, 53]);
  });

  it("take the place of the columns of letters read in them, where there are as many, with what was read after the last", () => {
    const column = (...rows: string[]) => `$\\left\\{ \\begin{array}{l} ${rows.map(row => `\\text{${row}}`).join(" \\\\ ")} \\end{array} \\right.$`;
    const low = { x: 180, y: 120, width: 70, height: 35 }, tall = { x: 300, y: 100, width: 60, height: 75 };
    // A low one, and one with more letters than a drawing between two brackets can have.
    const letters = Array.from({ length: 16 }, (_, at) => shape(303 + at % 4 * 13, 102 + Math.floor(at / 4) * 18));
    const whole = layout(`(5) 以 ${column("COOH", "COOH")} 和 ${column("OH")} 为原料`, [50, 90, 600, 90]);
    const after = shape(420, 130);
    expect(put([whole], [tall, low], [...letters, after])).toEqual({ unsure: [], layouts: [{ ...whole, text: "(5) 以 \uFFFC 和 \uFFFC 为原料", pictures: [[178.5, 118.5, 73, 38], [298.5, 98.5, 63, 78]] }] });
    // What is in an atom's shells is read after it; with words printed there, it stays.
    const atom = layout("D. 原子结构示意图为 $\\begin{array}{c} +2 \\\\ 2 \\end{array}$  2", [50, 90, 330, 90]);
    expect(put([atom], [tall]).layouts[0].text).toBe("D. 原子结构示意图为 \uFFFC");
    expect(put([atom], [tall], [shape(370, 130)]).layouts[0].text).toBe("D. 原子结构示意图为 \uFFFC  2");
    // More or fewer columns than drawings, and equations set one under another, are left as they were read.
    const unchanged = (text: string, places: typeof low[]) => expect(put([layout(text, [50, 90, 600, 90])], places, [after]).layouts[0].text).toContain("\\begin{array}");
    unchanged(whole.text!, [tall]);
    unchanged(`解方程组 ${column("x+y=1", "x-y=3")}，如图`, [tall]);
    expect(put([layout(`矩阵 ${column("a", "b")}`, [50, 90, 600, 90])], []).layouts[0].text).toContain("array");
  });

  it("are no brackets, frames around words or pictures that were read, and nothing is done without one", () => {
    const same = (layouts: OcrLayout[], places: typeof ether[], shapes: ReturnType<typeof shape>[] = []) => expect(put(layouts, places, shapes)).toEqual({ layouts, unsure: [] });
    same([line], []);
    same([line], [{ x: 250, y: 105, width: 6, height: 60 }, { x: 300, y: 120, width: 90, height: 20 }]);
    same([line], [ether], Array.from({ length: 13 }, (_, at) => shape(255 + at * 7, 120)));
    same([line, layout("", [245, 100, 120, 80], "image")], [ether]);
    const pictured = { ...line, pictures: [[1, 2, 3, 4]] } as unknown as OcrLayout;
    same([pictured], [ether, chloride]);
  });
});
