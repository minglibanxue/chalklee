import { describe, expect, it, vi } from "vitest";
import type { OcrLayout } from "./ocrReference";
import { PRINT_SPACING, textWidth } from "./pageInk";

vi.mock("electron", () => ({ nativeImage: {} }));
const { closeDecimals, drawnInside, gluedNumbers, maybeEntered, orderParts, readThere, keepPageEdges, uncoverCaptions, restoreMissed, lostNumbers, marksOutOfFormulas, numbersOutOfFormulas, orderPictureRows, placeBesideWords, placedText, printedRows, putBackNumber, ruleOwners, separateNumber, splitPicture, untangleFormulas } = await import("./ocrPageCheck");

const size = { width: 1000, height: 1000 }, type = 20;
const block = (id: string, kind: string, box: OcrLayout["box"], text?: string): OcrLayout => ({ id, type: kind, box, ...(text ? { text } : {}) });
const ids = (layouts: readonly OcrLayout[]) => layouts.map(layout => layout.id);

describe("numbers read together with what is beside them", () => {
  it("takes a number out of the formula it opens, and leaves the formulas around it alone", () => {
    expect(numbersOutOfFormulas("共 $1+2$ 5. (3) $x$ 和 $10. (40 \\times 2)$ 千克")).toBe("共 $1+2$ 5. (3) $x$ 和 10. $(40 \\times 2)$ 千克");
    expect(numbersOutOfFormulas("$2.5 \\times 4$")).toBe("$2.5 \\times 4$");
  });

  it("takes the numbers between formulas out of them, where each is whole without them", () => {
    expect(marksOutOfFormulas("得 $A=2, B=5 \\quad (2) A=3, B=1 \\quad 3.$因为相等")).toBe("得 $A=2, B=5$ (2) $A=3, B=1$ 3. 因为相等");
    expect(marksOutOfFormulas("$\\frac{1 \\quad (2)}{3}$")).toBe("$\\frac{1 \\quad (2)}{3}$");
    expect(marksOutOfFormulas("$x \\quad 3.5$ 和 $$x \\quad (2)$$")).toBe("$x \\quad 3.5$ 和 $$x \\quad (2)$$");
    expect(marksOutOfFormulas("$$= 3, D=7 \\quad (3) A=2$$")).toBe("$= 3, D=7$ (3) $A=2$");
  });

  it("asks about a number read into a formula with a space after it, as without one", () => {
    const text = closeDecimals("6. $<, = 7. 2 \\times (8+4) = 60$ (cm) 8. 黑色");
    expect(text).toBe("6. $<, = 7.2 \\times (8+4) = 60$ (cm) 8. 黑色");
    expect(gluedNumbers([text]).map(({ number, previous, next }) => [number, previous, next])).toEqual([["7", 6, 8]]);
    expect(closeDecimals("7. 2 个 $x = 3$ 8. 5 个")).toBe("7. 2 个 $x = 3$ 8. 5 个");
  });

  it("asks only about a decimal that could be the next number", () => {
    expect(gluedNumbers(["3. 红色 4.6千克 5. 黑色"]).map(({ number, previous, next }) => [number, previous, next])).toEqual([["4", 3, 5]]);
    expect(gluedNumbers(["1. 长 7.5 米 2. 黑色"])).toEqual([]);
    expect(separateNumber("得 $<, = 7.2 \\times 3$", 8, "7")).toBe("得 $<, =$ 7. $2 \\times 3$");
    expect(separateNumber("红色 4.6千克", 3, "4")).toBe("红色 4. 6千克");
  });

  it("finds a number lost between two others, in one block or across two", () => {
    expect(lostNumbers(["1. 红 2. 黄", "和是 12. 绿 4. 黑"])).toEqual([{ block: 1, number: 3 }]);
    expect(lostNumbers(["1. 红 2. 黄 3. 蓝"])).toEqual([]);
    // Two were read into the numbers before them; the ones after go on from there.
    expect(lostNumbers(["1. 红 2. 余数为13. 黄 4. 绿", "5. 蓝"])).toEqual([{ block: 0, number: 3 }]);
    expect(lostNumbers(["1. 红 2. 黄", "绿 5. 黑 6. 白"])).toEqual([{ block: 1, number: 3 }, { block: 1, number: 4 }]);
    expect(lostNumbers(["1. 红 2. 黄", "绿 5. 黑"])).toEqual([]);
  });

  it("puts it back where the other reading has it, also out of the number before it", () => {
    expect(putBackNumber("和是 81. 黄色不与绿色相邻", 8, "和是 81 8. 黄色不与绿色相邻")).toBe("和是 81 8. 黄色不与绿色相邻");
    expect(putBackNumber("最大是 $3\\times11=339$ .这本书有很多页", 9, "最大是 3×11=33\n9. 这本书有很多页")).toBe("最大是 $3\\times11=33$ 9. 这本书有很多页");
    expect(putBackNumber("和是 81. 黄色不与绿色相邻", 8, "和是 81 黄色不与绿色相邻")).toBeUndefined();
  });
});

describe("the order of a page's blocks", () => {
  it("puts parts read column by column in the order they are numbered, across their rows", () => {
    const part = (number: number, text = `(${number}) 8 + ${number};`) => block(`part${number}`, number % 2 ? "display_formula" : "text", [number % 2 ? 100 : 500, 100 + Math.ceil(number / 2) * 30, 200, 20], text);
    expect(ids(orderParts([part(1), part(3), part(5), part(2), part(4), part(6)], size, type))).toEqual(["part1", "part2", "part3", "part4", "part5", "part6"]);
    expect(ids(orderParts([part(1, "$(1) 8 + 1;$"), part(3), part(2), part(4)], size, type))).toEqual(["part1", "part2", "part3", "part4"]);
    // Columns numbered downwards, a missing number, and words between the parts are left as read.
    const down = (number: number) => block(`part${number}`, "text", [number <= 2 ? 100 : 500, 100 + (number - 1) % 2 * 30, 200, 20], `(${number}) x`);
    expect(ids(orderParts([down(1), down(3), down(2), down(4)], size, type))).toEqual(["part1", "part3", "part2", "part4"]);
    expect(ids(orderParts([part(1), part(5), part(2), part(6)], size, type))).toEqual(["part1", "part5", "part2", "part6"]);
    expect(ids(orderParts([part(1), part(3), block("w", "text", [100, 400, 300, 20], "2. 计算："), part(2), part(4)], size, type))).toEqual(["part1", "part3", "w", "part2", "part4"]);
  });

  it("keeps what one reading takes for a header and the other reads as words", () => {
    const header = block("h", "header", [100, 20, 300, 20], "198、201、195");
    expect(keepPageEdges([header], { layouts: [block("w", "text", [100, 20, 300, 20], "198、201、195.")] } as never)[0].type).toBe("text");
    expect(keepPageEdges([header], undefined)[0].type).toBe("header");
  });

  it("puts words before the formula boxed over them, and keeps a formula they hold only once", () => {
    const words = block("w", "text", [100, 100, 500, 20], "原式 $= (8 - 6) + 2$");
    expect(ids(untangleFormulas([block("f", "display_formula", [100, 100, 520, 80], "$$= 8 - 6 + 2 = 4$$"), words]))).toEqual(["w", "f"]);
    expect(ids(untangleFormulas([block("f", "display_formula", [100, 100, 500, 40], "$$= (8 - 6) + 2$$"), words]))).toEqual(["w"]);
  });

  it("gives a picture or table beside the words to the question level with it", () => {
    const first = block("q1", "text", [50, 100, 500, 60], "1. 这里有几个正方形，又有几个三角形？"), second = block("q2", "text", [50, 170, 500, 90], "2. 如图，求大正方形的面积。"), third = block("q3", "text", [50, 270, 500, 60], "3. 数一数。");
    const picture = block("p", "image", [650, 150, 200, 130]);
    expect(ids(placeBesideWords([first, picture, second, third], size, type).layouts)).toEqual(["q1", "q2", "p", "q3"]);
    const example = block("e", "text", [50, 100, 500, 60], "例 5 下面方格中各是什么数？"), solution = block("s", "text", [50, 170, 300, 60], "分析与解 因为"), table = block("t", "table", [650, 110, 200, 110], "| 1 |");
    const placed = placeBesideWords([example, solution, table], size, type);
    expect(ids(placed.layouts)).toEqual(["e", "t", "s"]);
    expect(ids(orderPictureRows(placed.layouts, size, type, placed.placed))).toEqual(["e", "t", "s"]);
  });

  it("reads pictures set into a line of answers from left to right", () => {
    const row = [block("p1", "image", [150, 100, 100, 100]), block("p2", "image", [400, 100, 100, 100]), block("n5", "figure_title", [330, 140, 30, 20], "5."), block("n4", "text", [100, 140, 30, 20], "4.")];
    expect(ids(orderPictureRows(row, size, type))).toEqual(["n4", "p1", "n5", "p2"]);
  });
});

describe("words cut into a picture's crop", () => {
  const shape = (x: number, y: number, width: number, height: number, ink = 60) => ({ x, y, width, height, ink });
  /** A drawing of a frame with numbers in it, left and right of a question's number that stands clear of both. */
  const drawing = (x: number) => [shape(x, 100, 120, 120, 400), shape(x + 20, 150, 12, 20), shape(x + 88, 150, 12, 20)];
  const shapes = [...drawing(100), shape(246, 152, 12, 20), shape(260, 168, 4, 4, 14), ...drawing(290)];
  const picture = block("p", "image", [90, 90, 330, 140]), rect = { x: 90, y: 90, width: 330, height: 140 };

  it("takes the number outside the drawing, even where the model points at one inside it", () => {
    const parts = splitPicture(picture, rect, [{ text: "8.", rect: { x: 212, y: 150, width: 16, height: 20 } }], shapes, size, type);
    expect(parts?.map(part => part.text ?? part.type)).toEqual(["image", "8.", "image"]);
    expect(parts![1].box[0]).toBeCloseTo(246, 0);
  });

  it("takes the only number printed with its full stop, however far off the model says it is", () => {
    const parts = splitPicture(picture, rect, [{ text: "8.", rect: { x: 100, y: 100, width: 16, height: 20 } }], shapes, size, type);
    expect(parts?.map(part => part.text ?? part.type)).toEqual(["image", "8.", "image"]);
    expect(parts![1].box[0]).toBeCloseTo(246, 0);
  });

  it("leaves the picture whole where no such number is printed", () => {
    expect(splitPicture(picture, rect, [{ text: "例 12", rect: { x: 130, y: 400, width: 60, height: 20 } }], shapes, size, type)).toBeUndefined();
  });
});

it("gives a rule to the block whose line it stands in, past the block's end or between two", () => {
  const rule = (x: number, y: number) => ({ x, y, width: 80, height: 3 });
  const first = block("a", "text", [100, 100, 400, 50], "1. 一加一等于____"), next = block("b", "text", [100, 151, 400, 24], "2. 二加二等于几？"), heading = block("h", "image", [500, 90, 200, 80]);
  expect(ruleOwners([rule(300, 124), rule(510, 148), rule(300, 152), rule(300, 173)], [first, next, heading], size, type)).toEqual([0, 0, 0, 1]);
  expect(ruleOwners([rule(100, 400), rule(800, 120)], [first, next], size, type)).toEqual([undefined, undefined]);
});

it("does not read words twice that are already read at the same place", () => {
  const read = block("t", "figure_title", [100, 100, 200, 20], "练习题 1. (a)");
  expect(readThere(block("p", "text", [105, 102, 120, 16], "练习题 1."), [read], size)).toBe(true);
  expect(readThere(block("p", "text", [105, 102, 120, 16], "练习题 2."), [read], size)).toBe(false);
  expect(readThere(block("p", "text", [105, 300, 120, 16], "练习题 1."), [read], size)).toBe(false);
});

it("tells a box with a drawing in it from one to fill in, empty or with a number", () => {
  const box = { x: 100, y: 100, width: 80, height: 80 }, shape = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, ink: width * height });
  const border = shape(100, 100, 80, 80);
  expect(drawnInside(box, [border, shape(120, 120, 40, 40)], type)).toBe(true);
  expect(drawnInside(box, [border], type)).toBe(false);
  expect(drawnInside(box, [border, shape(130, 128, 12, 20)], type)).toBe(false);
  expect(drawnInside(box, [border, shape(160, 120, 60, 40)], type)).toBe(false);
});

describe("pictures set into a paragraph", () => {
  const place = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });

  it("numbers a row from left to right though its pictures do not stand level, and then the next row", () => {
    const first = place(429, 434), middle = place(647, 432), last = place(771, 431), below = place(87, 552), tall = place(411, 487, 200, 165);
    expect(printedRows([last, middle, first])).toEqual({ places: [first, middle, last], rows: [0, 0, 0] });
    expect(printedRows([tall, below]).places).toEqual([below, tall]);
    expect(printedRows([place(300, 200), place(100, 260), place(100, 200)])).toEqual({ places: [place(100, 200), place(300, 200), place(100, 260)], rows: [0, 0, 1] });
  });

  it("does not take a reading that turns a row's pictures round", () => {
    const words = "9. 得到 10.", printed = textWidth(words) * PRINT_SPACING;
    expect(placedText("9. 得到 [[1]] 10. [[2]]", [0, 0], words, printed)?.order).toEqual([0, 1]);
    expect(placedText("9. 得到 [[2]] 10. [[1]]", [0, 0], words, printed)).toBeUndefined();
    // Two columns are read one after the other.
    expect(placedText("9. 得到 [[1]] [[3]] 10. [[2]]", [0, 0, 1], words, printed)?.order).toEqual([0, 2, 1]);
  });
});

it("asks whether 人 is 入 where 入 would fit, by the words before or after it", () => {
  expect(maybeEntered("篮球比赛的人场券各一张")).toEqual([5]);
  expect(maybeEntered("在括号内填人适当的数，出、人口各一个")).toHaveLength(2);
  expect(maybeEntered("小明和家人一起去公园，三人轮流打水，人口普查")).toEqual([]);
});

describe("a picture boxed with its caption", () => {
  const size = { width: 1000, height: 1000 };
  const shape = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, ink: 200 });
  const picture: OcrLayout = { id: "p", type: "image", box: [100, 100, 200, 180] };
  const caption = (type = "figure_title") => ({ layouts: [{ id: "c", type, box: [160, 250, 80, 20], text: "图6-13" }] }) as never;
  const drawing = [shape(110, 110, 180, 110), shape(180, 150, 20, 24)], words = [shape(164, 252, 18, 16), shape(190, 252, 10, 16), shape(206, 252, 10, 16)];

  it("ends above the caption the other reading has, which comes after it and not after the caption beside it", () => {
    const [found] = uncoverCaptions([picture], caption(), [...drawing, ...words], size);
    expect(found.box.map(Math.round)).toEqual([100, 100, 200, 122]);
    expect(uncoverCaptions([picture], undefined, [...drawing, ...words], size)).toEqual([picture]);
    const row: OcrLayout[] = [block("a", "image", [100, 100, 200, 120]), block("ac", "figure_title", [160, 250, 80, 20], "图6-12"), block("b", "image", [500, 100, 200, 120]), block("w", "text", [100, 300, 800, 30], "分析与解")];
    const second = { layouts: [block("c", "figure_title", [560, 250, 80, 20], "图6-13")] } as never;
    const printed = [shape(564, 252, 18, 16), shape(590, 252, 10, 16)] as never;
    expect(ids(restoreMissed(row, second, printed, size))).toEqual(["a", "ac", "b", "restored_c", "w"]);
    // So is the next question's number, read as a caption too. Without a picture right over it, a caption goes by its row.
    expect(ids(restoreMissed(row, { layouts: [block("c", "figure_title", [560, 250, 80, 20], "6. 两圈公共")] } as never, printed, size))).toEqual(["a", "ac", "restored_c", "b", "w"]);
    expect(ids(restoreMissed([row[1], row[3]], second, printed, size))).toEqual(["ac", "restored_c", "w"]);
    expect(ids(restoreMissed([block("far", "image", [500, 20, 200, 120]), ...row.slice(1, 2), row[3]], second, printed, size))).toEqual(["far", "ac", "restored_c", "w"]);
  });

  it("is left as it is where something drawn is beside or under the words, or they are no caption or not printed there", () => {
    const same = (second: never, shapes: ReturnType<typeof shape>[], layout = picture) => expect(uncoverCaptions([layout], second, shapes as never, size)).toEqual([layout]);
    same(caption(), [...drawing, ...words, shape(110, 256, 30, 8)]);
    same(caption(), [...drawing, ...words, shape(120, 274, 100, 3)]);
    same(caption("text"), [...drawing, ...words]);
    same({ layouts: [{ id: "c", type: "figure_title", box: [160, 250, 80, 20], text: "4." }] } as never, [...drawing, ...words]);
    same(caption(), drawing);
    same(caption(), [shape(110, 110, 180, 20), ...words]);
    same(caption(), [...drawing, ...words], { ...picture, type: "table" });
    same(caption(), [...drawing, ...words], { ...picture, box: [100, 100, 200, 130] });
  });
});
