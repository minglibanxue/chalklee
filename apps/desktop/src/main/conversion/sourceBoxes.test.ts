import { describe, expect, it } from "vitest";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import { placeSourceBlocks, type PageRow } from "./sourceBoxes";

const paragraph = (id: string, text: string, picture?: string) => ({ type: "paragraph", attrs: { id },
  content: [...text ? [{ type: "text", text }] : [], ...picture ? [{ type: "imageInline", attrs: { id: `${id}_image`, assetId: picture, widthPt: 100 } }] : []] }) as unknown as ChalkLeeBlockNode;
const image = (id: string, pageBounds: [number, number, number, number]) => ({ id, dataUrl: "", widthPt: 100, heightPt: 100, pageBounds });

describe("where each block of a page lies on it", () => {
  it("follows the words OCR placed, in reading order, and a picture where it was cropped", () => {
    const blocks = [paragraph("s1", "1. 计算下面各题，写出过程。"), paragraph("s2", "A. 甲 B. 乙"), paragraph("s3", "C. 丙 D. 丁"), paragraph("s4", "", "f1"),
      paragraph("s5", "2. 小明从家出发，先向东走了 300 米，"), paragraph("s6", "3. 一个模型自己写下的题")];
    const placed = [{ text: "1. 计算下面各题，写出过程。", box: [100, 100, 600, 30] }, { text: "A. 甲  B. 乙  C. 丙  D. 丁", box: [100, 140, 600, 20] },
      { text: "2. 小明从家出发，", box: [100, 400, 300, 20] }, { text: "先向东走了 300 米，", box: [100, 425, 280, 20] }] as const;
    const boxes = placeSourceBlocks(blocks, [image("f1", [200, 200, 300, 150])], placed.map(item => ({ text: item.text, box: [...item.box] as [number, number, number, number] })));
    expect(boxes.s1).toEqual([100, 100, 600, 30]);
    // Choices printed on one line are each where the line is.
    expect([boxes.s2, boxes.s3]).toEqual([[100, 140, 600, 20], [100, 140, 600, 20]]);
    expect(boxes.s4).toEqual([200, 200, 300, 150]);
    // A paragraph OCR read as two blocks covers both.
    expect(boxes.s5).toEqual([100, 400, 300, 45]);
    // Words no placed reading has are found by their page alone.
    expect(boxes.s6).toBeUndefined();
  });

  it("finds a block whose words a later step put right by its opening words", () => {
    const boxes = placeSourceBlocks([paragraph("s1", "夏天的傍晚，向南望去是一片平原。")], [], [{ text: "夏天的傍晚，向南塑去是一片平原。", box: [80, 300, 700, 24] }]);
    expect(boxes.s1).toEqual([80, 300, 700, 24]);
  });

  it("takes the lines of a PDF's text layer by the block they belong to", () => {
    const boxes = placeSourceBlocks([paragraph("p1", "第一段"), paragraph("p2", "第二段")], [],
      [{ ref: "p1", text: "第一段上半", box: [100, 100, 500, 20] }, { ref: "p1", text: "第一段下半", box: [100, 122, 400, 20] }, { ref: "p2", text: "第二段", box: [100, 200, 500, 20] }]);
    expect(boxes).toEqual({ p1: [100, 100, 500, 42], p2: [100, 200, 500, 20] });
  });

  it("fits OCR's boxes to the rows of print, giving rows it left out to the block next to them and sharing a box out row by row", () => {
    // OCR boxed the figure over the first two choices, and the four choices with the next question's stem from the third.
    const blocks = [paragraph("figure", "", "f1"), paragraph("a", "A. 说明了集市贸易的兴起"), paragraph("b", "B. 反映了耕作技术的进步"), paragraph("c", "C. 体现了绘画风格的变化"),
      paragraph("d", "D. 提供了研究地方经济的材料"), paragraph("next", "4. 某地方志记载，当地百姓在河边修筑堤坝，又在堤内开挖水塘，旱时引水灌溉，涝时排水入河，此后数十年间粮食产量逐年增加。这说明当时"),
      paragraph("later", "A. 水利建设促进了生产  B. 地方官府重视教化")];
    const placed = [{ text: "说明了集市贸易的兴起\nB. 反映了耕作技术的进步\nC. 体现了绘画风格的变化\nD. 提供了研究地方经济的材料\n4. 某地方志记载，当地百姓在河边修筑堤坝", box: [109, 689, 779, 121] as [number, number, number, number] },
      // A little low, as OCR's boxes often are: the row it begins at is its own, not the stem's above.
      { text: "A. 水利建设促进了生产 B. 地方官府重视教化", box: [110, 831, 778, 20] as [number, number, number, number] }];
    const rows = () => [[460, 610], [628, 638], [656, 666], [683, 694], [711, 721], [739, 749], [766, 777], [795, 805], [822, 833]] as [number, number][];
    const boxes = placeSourceBlocks(blocks, [image("f1", [97, 456, 309, 159])], placed, undefined, rows);
    expect(["a", "b", "c", "d"].map(id => boxes[id][1])).toEqual([628, 656, 683, 711]);
    expect(boxes.next).toEqual([109, 739, 779, 66]);
    expect(boxes.later).toEqual([110, 822, 778, 11]);
    // The figure's own place is where it was cropped, and its ink is no row of words.
    expect(boxes.figure).toEqual([97, 456, 309, 159]);
  });

  it("gives choices printed two to a line their own piece of it, and the stem the lines before them", () => {
    const blocks = [paragraph("stem", "2. 古人测量田地时总结出几种估算面积的简便方法，并写进了算书。这体现了"), paragraph("a", "A. 重视占卜"), paragraph("b", "B. 探索自然规律"),
      paragraph("c", "C. 生产的实际需求"), paragraph("d", "D. 推行新的田制")];
    const placed = [{ text: "2. 古人测量田地时总结出几种估算面积的简便方法，并写进了算书。这体现了\nA. 重视占卜 B. 探索自然规律\nC. 生产的实际需求 D. 推行新的田制", box: [100, 300, 780, 100] as [number, number, number, number] }];
    // The stem's second line ends with its blank, a lone （ ）, which is no second piece.
    const rows = () => [[300, 310, 1], [328, 338, 1], [356, 366, 2, [[110, 300], [500, 690]]], [384, 394, 2, [[110, 320], [500, 650]]]] as PageRow[];
    const boxes = placeSourceBlocks(blocks, [], placed, undefined, rows);
    expect(boxes.stem).toEqual([100, 300, 780, 38]);
    expect([boxes.a, boxes.b, boxes.c, boxes.d]).toEqual([[110, 356, 190, 10], [500, 356, 190, 10], [110, 384, 210, 10], [500, 384, 150, 10]]);
  });

  it("leaves to the next block a line that says again all of a block already found", () => {
    const formula = { type: "blockMath", attrs: { id: "product", latex: "\\frac{3}{7} \\times \\frac{1}{2}" } } as unknown as ChalkLeeBlockNode;
    const blocks = [paragraph("stem", "20. 请根据算式用图表示结果。(4分)"), paragraph("left", "", "f1"), formula, paragraph("right", "", "f2"),
      paragraph("found", "我发现，$\\frac{3}{7}\\div2(\\quad)\\frac{3}{7}\\times\\frac{1}{2}$。")];
    const placed: { text: string; box: [number, number, number, number] }[] = [{ text: "20. 请根据算式用图表示结果。(4分)", box: [54, 72, 641, 17] },
      { text: "$$\\frac{3}{7} \\times \\frac{1}{2}$$", box: [515, 130, 67, 31] }, { text: "我发现， $\\frac{3}{7}\\div2(\\quad)\\frac{3}{7}\\times\\frac{1}{2}$ 。", box: [82, 164, 530, 30] }];
    const boxes = placeSourceBlocks(blocks, [image("f1", [94, 96, 187, 65]), image("f2", [640, 112, 123, 54])], placed);
    expect(boxes.product).toEqual([515, 130, 67, 31]);
    expect(boxes.found).toEqual([82, 164, 530, 30]);
  });

  it("puts the places on a half of a spread on the whole page", () => {
    const boxes = placeSourceBlocks([paragraph("s1", "", "f1")], [image("f1", [200, 100, 400, 300])], [], [.5, 0, .5, 1]);
    expect(boxes.s1).toEqual([600, 100, 200, 300]);
  });
});
