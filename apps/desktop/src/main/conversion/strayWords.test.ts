import { describe, expect, it, vi } from "vitest";
import type { OcrLayout, OcrReference } from "./ocrReference";
import { numbersOutOfFigures, strayWordPlaces, withStrayWords, wordsOutOfFigures } from "./strayWords";

const size = { width: 1000, height: 1000 }, type = 15;
const shape = (x: number, y: number, width = 11, height = 13, ink = 70) => ({ x, y, width, height, ink });
const layout = (id: string, kind: string, box: [number, number, number, number], text = ""): OcrLayout => ({ id, type: kind, box, ...(text ? { text } : {}) });
const number = layout("number", "text", [80, 300, 60, 18], "(4)"), one = layout("one", "image", [200, 250, 150, 120]), two = layout("two", "image", [420, 250, 150, 120]);
const row = [number, one, two];
/** "或" between the figures, and "( 5 )" at the end of their row. */
const or = shape(378, 303), part = [shape(800, 303, 5, 15, 30), shape(825, 304, 8, 13), shape(850, 303, 5, 15, 30)];

describe("words alone beside figures", () => {
  it("are found between two of them and at the end of their row", () => {
    expect(strayWordPlaces(row, [or, ...part], size, type).map(box => box.map(Math.round))).toEqual([[363, 294, 41, 31], [785, 294, 85, 33]]);
  });

  it("are not a label over or under one, print in or near a block, a larger drawing, or specks", () => {
    const none = (...shapes: ReturnType<typeof shape>[]) => expect(strayWordPlaces(row, shapes, size, type)).toEqual([]);
    none(shape(270, 385), shape(480, 225));
    none(shape(260, 300), shape(100, 303), shape(152, 303));
    none(shape(380, 280, 30, 60));
    none(shape(380, 300, 3, 3, 8));
    none(shape(10, 300), shape(985, 300));
    // So much print that was not read is more than a word.
    none(...Array.from({ length: 700 }, (_, at) => shape(600 + at % 20 * 15, 400 + Math.floor(at / 20) * 14)));
    expect(strayWordPlaces([number], [or], size, type)).toEqual([]);
  });

  it("go in their places when they join figures or begin a part, and nothing else does", async () => {
    const read = (first: string | undefined, second: string | undefined) => vi.fn(async (box: number[]) => box[0] < 500 ? first : second);
    const words = async (reader: ReturnType<typeof read>) => (await withStrayWords(row, [or, ...part], size, type, reader)).map(item => item.text ?? item.id);
    expect(await words(read("或", "( 5 )"))).toEqual(["(4)", "one", "或", "two", "(5)"]);
    expect(await words(read("$或$", "（5）"))).toEqual(["(4)", "one", "或", "two", "（5）"]);
    expect(await words(read("或", "5 )"))).toEqual(["(4)", "one", "或", "two", "(5)"]);
    expect(await words(read("甲", undefined))).toEqual(["(4)", "one", "two"]);
    expect(await words(read("或者说这里还有一句话", "5"))).toEqual(["(4)", "one", "two"]);
    const unused = read("或", "(5)");
    expect(await withStrayWords(row, [], size, type, unused)).toEqual(row);
    expect(unused).not.toHaveBeenCalled();
  });
});

describe("a choice left out beside the others", () => {
  const choices = ["A. ①③", "B. ①④", "C. ②③"].map((text, at) => layout(text[0], "text", [90 + at * 200, 360, 70, 20], text)), next = layout("next", "text", [90, 388, 800, 60], "5. 下一题");
  /** "D. ②④" at the end of their row. */
  const last = [0, 14, 30, 44].map(x => shape(700 + x, 364));

  it("is put after the one to its left where its letter is the next", async () => {
    const all = [...choices, next], words = async (text: string, layouts = all) => (await withStrayWords(layouts, last, size, type, async () => text)).map(item => item.text);
    expect(await words("D. ②④")).toEqual(["A. ①③", "B. ①④", "C. ②③", "D. ②④", "5. 下一题"]);
    for (const text of ["C. ②④", "E. ②④", "②④", "D"]) expect(await words(text)).toEqual(all.map(item => item.text));
    // Not where no choice is on its row, or a line of words that only begins with a letter's name is.
    expect(strayWordPlaces([next], last, size, type)).toEqual([]);
    expect(strayWordPlaces([layout("words", "text", [90, 360, 300, 20], "ABC 三点")], last, size, type)).toEqual([]);
  });
});

describe("a part's number boxed into the figure beside it, which no reading has", () => {
  // "(2)" left of a graph, whose axis has numbers of its own closer to it.
  const number = [shape(100, 300, 4, 15, 30), shape(107, 301), shape(121, 300, 4, 15, 30)], graph = [shape(142, 240), shape(142, 330), shape(160, 220, 2, 160, 320), shape(160, 380, 200, 2, 400)];
  const figure = layout("graph", "image", [95, 215, 280, 175]);
  const move = async (shapes = [...number, ...graph], words: string | undefined = "( 2 )", layouts = [figure]) => {
    const read = vi.fn(async () => words);
    return { layouts: (await numbersOutOfFigures(layouts, shapes, size, type, read)).map(item => item.text ?? Math.round(item.box[0])), reads: read.mock.calls.length };
  };

  it("goes before it, and the figure begins between them", async () => {
    expect(await move()).toEqual({ layouts: ["(2)", 134], reads: 1 });
    expect((await move(undefined, "【答案】")).layouts).toEqual(["【答案】", 134]);
  });

  it("stays where it is anything else, or is not apart from the figure", async () => {
    for (const words of ["U/V", "3.00", "A", "2", "【答】", "【注意】", ""]) expect((await move(undefined, words)).layouts).toEqual([95]);
    // An axis's own numbers, all the way up; one closer to it; one that is read already; one larger than type.
    expect(await move([...graph, shape(100, 240), shape(100, 300), shape(100, 370)])).toEqual({ layouts: [95], reads: 0 });
    expect(await move([...number.map(item => ({ ...item, x: item.x + 12 })), ...graph])).toEqual({ layouts: [95], reads: 0 });
    expect((await move(undefined, "(2)", [layout("read", "text", [96, 296, 34, 24], "(2)"), figure])).reads).toBe(0);
    expect(await move([shape(100, 290, 20, 40, 300), ...graph])).toEqual({ layouts: [95], reads: 0 });
    expect(await move(number)).toEqual({ layouts: [95], reads: 0 });
  });
});

describe("a label boxed into a figure", () => {
  const reading = (...layouts: OcrLayout[]) => ({ layouts, tables: [] }) as unknown as OcrReference;
  const whole = layout("map", "image", [90, 350, 350, 160]), map = layout("other", "image", [160, 355, 270, 150]), label = layout("answer", "text", [92, 420, 56, 16], "【答案】");
  const heading = layout("heading", "text", [92, 320, 100, 18], "【17题答案】");
  /** The label's characters, and the map from 165 on. */
  const printed = [...Array.from({ length: 4 }, (_, at) => shape(93 + at * 13, 421)), shape(165, 360, 255, 135, 9000)];
  const apart = (first: OcrLayout[], second: OcrReference | undefined, shapes = printed) => wordsOutOfFigures(first, second, shapes, size, type);

  it("goes before the figure, which begins between them, where the other reading has them apart", () => {
    const [before, words, figure] = apart([heading, whole], reading(heading, label, map));
    expect([before, words]).toEqual([heading, { ...label, id: "label_2" }]);
    expect(figure).toMatchObject({ id: "map", type: "image" });
    expect(figure.box.map(Math.round)).toEqual([154, 350, 286, 160]);
    // Printed over it.
    const over = layout("over", "text", [200, 354, 40, 16], "(2)"), low = layout("low", "image", [95, 385, 340, 120]);
    const found = apart([whole], reading(over, low), [shape(202, 356), shape(216, 356), shape(100, 390, 330, 110, 9000)]);
    expect(found.map(item => item.text ?? item.id)).toEqual(["(2)", "map"]);
    expect(Math.round(found[1].box[1])).toBe(380);
  });

  it("stays where it is a name in the figure, was read already, or the other reading or the print does not part them", () => {
    const same = (first: OcrLayout[], second: OcrReference | undefined, shapes = printed) => expect(apart(first, second, shapes)).toEqual(first);
    same([whole], undefined);
    for (const text of ["腐殖质", "草酸溶液", "图1", "A", "【答案】见下图所示的内容"]) same([whole], reading({ ...label, text }, map));
    same([whole, label], reading(label, map));
    same([whole], reading(label, whole));
    same([whole], reading(label));
    same([whole], reading({ ...label, box: [20, 420, 56, 16] }, map));
    same([whole], reading(label, map), [...printed, shape(120, 400, 60, 60, 900)]);
    same([whole], reading(label, map), []);
  });
});
