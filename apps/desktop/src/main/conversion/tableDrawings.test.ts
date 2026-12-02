import { describe, expect, it, vi } from "vitest";
import type { OcrReference } from "./ocrReference";
import { placeTableDrawings, readFramedTables, tablesOfEither } from "./tableDrawings";

const size = { width: 1000, height: 1000 }, type = 14;
const xs = [100, 250, 400, 550], ys = [200, 320, 380];
/** A frame of rules at `xs` and `ys`, each sloping a little, with more where it says. */
function framed(slope = 3, columns = xs, rows = ys) {
  const pixels = new Uint8Array(size.width * size.height * 4).fill(255);
  const dot = (x: number, y: number) => { const at = (Math.round(y) * size.width + Math.round(x)) * 4; pixels[at] = pixels[at + 1] = pixels[at + 2] = 60; };
  for (const y of rows) for (let x = columns[0]; x <= columns.at(-1)!; x++) dot(x, y + slope * (x - columns[0]) / 450);
  for (const x of columns) for (let y = rows[0]; y <= rows.at(-1)!; y++) dot(x - slope * (y - rows[0]) / 180, y);
  return pixels;
}
const shape = (x: number, y: number, width: number, height: number, ink = width * height / 3) => ({ x, y, width, height, ink });
/** A flask with a label beside it. */
const flask = (x: number) => [shape(x, 220, 40, 80), shape(x + 50, 250, 12, 13)];
const recognition = (markdown: string, inText = false) => ({ unitId: "page", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]",
  layouts: [{ id: "t", type: "table", box: [104, 204, 440, 170], ...(inText ? { text: markdown } : {}) }], tables: inText ? [] : [{ id: "t", markdown }], imageCandidates: [] }) as unknown as OcrReference;
const empty = "|  |  |  |\n| --- | --- | --- |\n| A. 甲 | B. 乙 | C. 丙 |";
const place = (shapes: ReturnType<typeof shape>[], markdown = empty, pixels = framed(), inText = false) => placeTableDrawings(recognition(markdown, inText), pixels, shapes, size, type);
const all = [...flask(130), ...flask(280), ...flask(430)];

describe("pictures in a ruled table's empty cells", () => {
  it("go into their cells, with their labels and a little room, whichever way the table was read", () => {
    const found = place(all);
    expect(found.recognition.tables[0]).toEqual({ id: "t", markdown: "| \uFFFC | \uFFFC | \uFFFC |\n| --- | --- | --- |\n| A. 甲 | B. 乙 | C. 丙 |" });
    expect(found.pictures).toHaveLength(3);
    expect(found.recognition.layouts[0].pictures).toEqual(found.pictures);
    const [x, y, width, height] = found.pictures[0];
    expect([x, y, width, height].map(Math.round)).toEqual([126, 216, 70, 88]);
    expect(place(all, empty, framed(), true).recognition.layouts[0].text).toContain("| \uFFFC | \uFFFC | \uFFFC |");
  });

  it("stay inside the rules, though those slope and the picture is against them", () => {
    // With the usual room, it would be over them.
    const [box] = place([shape(104, 207, 138, 109, 6000)]).pictures;
    expect(box[0]).toBeGreaterThan(100); expect(box[1]).toBeGreaterThan(203);
    expect(box[0] + box[2]).toBeLessThan(248); expect(box[1] + box[3]).toBeLessThan(320);
  });

  it("are nothing in cells that have words, are blank, or hold only words or specks", () => {
    const none = (shapes: ReturnType<typeof shape>[], markdown = empty, pixels = framed()) => {
      const found = place(shapes, markdown, pixels);
      expect(found.pictures).toEqual([]);
      expect(found.recognition.tables).toEqual([{ id: "t", markdown }]);
    };
    none([]);
    none(all, empty.replace("|  |  |  |", "| 甲 | 乙 | 丙 |"));
    none([shape(130, 250, 12, 13), shape(144, 250, 12, 13), shape(160, 280, 2, 2, 4)]);
    // Only the cell with a picture is given one.
    expect(place(flask(280)).recognition.tables[0]).toMatchObject({ markdown: expect.stringContaining("|  | \uFFFC |  |") });
  });

  it("are not looked for where the rules do not make the table's cells", () => {
    const none = (markdown: string, pixels = framed()) => expect(place(all, markdown, pixels).pictures).toEqual([]);
    none(empty, new Uint8Array(size.width * size.height * 4).fill(255));
    // A row more, a column fewer, and cells that were put together.
    none(`${empty}\n| 甲 | 乙 | 丙 |`);
    none("|  |  |\n| --- | --- |\n| A. 甲 | B. 乙 |");
    none("|  |  |  |\n| --- | --- | --- |\n| A. 甲 | B. 乙 |");
    none(empty, framed(3, [100, 250, 550]));
    none(empty, new Uint8Array(0));
  });
});

describe("a table in either reading", () => {
  const box = [100, 200, 400, 150], words = "| 操作 | 现象 |\n| --- | --- |\n| 加热 | 变红 |";
  const reading = (type: string, text: string, at = box, inTables = false) => ({ ...recognition(""), layouts: [{ id: "line", type: "text", box: [100, 150, 400, 20], text: "1. 题目" },
    { id: "t", type, box: at, ...(inTables ? {} : { text }) }], tables: inTables ? [{ id: "t", markdown: text }] : [] }) as unknown as OcrReference;

  it("is used where the other has a picture, or a table that is of no use, in its place", () => {
    const garbage = '| <img src="f9b9b0b4b9b3b9b9"> |';
    for (const first of [reading("image", ""), reading("chart", ""), reading("table", garbage), reading("table", garbage, box, true), reading("table", "| 操作 |")]) {
      for (const second of [reading("table", words, [104, 196, 398, 156]), reading("table", words, [104, 196, 398, 156], true)]) {
        const found = tablesOfEither(first, second);
        expect(found.layouts.map(layout => [layout.type, layout.text])).toEqual([["text", "1. 题目"], ["table", words]]);
        expect(found.layouts[1].box).toEqual([104, 196, 398, 156]);
      }
    }
  });

  it("is left where it is of use, is elsewhere, or the other is no better", () => {
    const same = (first: OcrReference, second?: OcrReference) => expect(tablesOfEither(first, second)).toBe(first);
    const picture = reading("image", "");
    same(picture);
    same(picture, reading("image", ""));
    same(picture, reading("table", words, [100, 600, 400, 150]));
    // A picture with a small table in it, as a chart with its data.
    same(picture, reading("table", words, [100, 300, 400, 50]));
    for (const text of ["", "|  |  |\n| --- | --- |\n|  |  |", "| 一行 | 两格 |", "| 甲 | 乙 |\n| --- | --- |\n| 丙 |"]) same(picture, reading("table", text));
    same(reading("table", words.replace("变红", "变蓝")), reading("table", words));
  });
});

describe("a ruled table read as a picture", () => {
  const picture = (type = "image") => ({ ...recognition(""), layouts: [{ id: "t", type, box: [104, 204, 440, 170] }], tables: [] }) as unknown as OcrReference;
  /** A line of words in each cell of the lower row. */
  const words = (xs: number[]) => xs.flatMap(x => Array.from({ length: 5 }, (_, at) => shape(x + at * 14, 345, 12, 13)));
  const names = words([115, 265, 415]);
  const texts = ["A. 甲试管", "B. 乙\n试管", "C. 丙|丁"];
  const reader = (replies: (string | undefined)[] = texts) => vi.fn(async (box: number[]) => replies[[100, 250, 400].findIndex(x => box[0] >= x && box[0] < x + 60)]);
  const read = (shapes: ReturnType<typeof shape>[], readCell = reader(), pixels = framed(), layouts = picture()) => readFramedTables(layouts, pixels, shapes, size, type, readCell);

  it("has the pictures in their cells, and the words of each other cell, read on its own", async () => {
    const readCell = reader(), found = await read([...all, ...names], readCell);
    expect(found.recognition.layouts).toEqual([{ id: "t_table", type: "table", box: [104, 204, 440, 170], pictures: found.pictures,
      text: "| \uFFFC | \uFFFC | \uFFFC |\n| --- | --- | --- |\n| A. 甲试管 | B. 乙试管 | C. 丙\\|丁 |" }]);
    expect(found.pictures).toHaveLength(3);
    // Inside the rules, and only the cells with words.
    expect(readCell).toHaveBeenCalledTimes(3);
    for (const [[x, y, width, height]] of readCell.mock.calls) expect([x > 100, y > 320, x + width < 550, y + height < 380]).toEqual([true, true, true, true]);
    // An empty cell is one, and is not read.
    const some = reader();
    expect((await read([...flask(130), ...names], some)).recognition.layouts[0].text).toContain("| \uFFFC |  |  |");
    expect(some).toHaveBeenCalledTimes(3);
  });

  it("stays a picture where a cell cannot be read, or it is a grid, has no drawing, or its cells are not plain", async () => {
    const same = async (shapes: ReturnType<typeof shape>[], readCell = reader(), pixels = framed(), layouts = picture()) => {
      const found = await read(shapes, readCell, pixels, layouts);
      expect(found).toEqual({ recognition: layouts, pictures: [] });
      return readCell;
    };
    await same([...all, ...names], reader(["A. 甲试管", undefined, "C. 丙"]));
    // Numbers in squares.
    await same([...all, ...names], reader(["1", "2", "3"]));
    for (const shapes of [names, all, [...all, ...words([115])]]) expect(await same(shapes)).not.toHaveBeenCalled();
    // No frame, a single row, too many cells, and a rule across part of it.
    const none = [new Uint8Array(size.width * size.height * 4).fill(255), framed(3, xs, [200, 380]), framed(1, Array.from({ length: 8 }, (_, at) => 100 + at * 64), [200, 240, 280, 320, 380]), new Uint8Array(0)];
    for (const pixels of none) expect(await same([...all, ...names], reader(), pixels)).not.toHaveBeenCalled();
    const parted = framed();
    for (let y = 322; y < 380; y++) { const at = (y * size.width + 325) * 4; parted[at] = parted[at + 1] = parted[at + 2] = 60; }
    expect(await same([...all, ...names], reader(), parted)).not.toHaveBeenCalled();
    await same([...all, ...names], reader(), framed(), picture("text"));
  });

  it("has a picture's long strokes in its cell, which do not part it", async () => {
    const pixels = framed();
    for (let y = 222; y < 300; y++) for (const x of [140, 160]) { const at = (y * size.width + x) * 4; pixels[at] = pixels[at + 1] = pixels[at + 2] = 60; }
    expect((await read([...all, ...names], reader(), pixels)).pictures).toHaveLength(3);
  });
});
