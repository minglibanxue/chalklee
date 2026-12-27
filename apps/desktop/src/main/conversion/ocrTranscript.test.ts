import { numberedFormulaLine } from "./ocrTranscript";
import { describe, expect, it } from "vitest";
import type { OcrLayout, OcrReference } from "./ocrReference";
import { ocrPageTranscript, questionCaptionNumber } from "./ocrTranscript";

const layout = (type: string, box: [number, number, number, number], text = "", id = `${type}-${box.join("-")}`): OcrLayout => ({ id, type, box, ...(text ? { text } : {}) });
const page = (layouts: OcrLayout[], tables: unknown[] = []): OcrReference => ({
  unitId: "page_1", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]", layouts, tables, imageCandidates: []
});

describe("OCR page transcript", () => {
  it("drops page furniture and keeps titles, formulas and tables as their own blocks", () => {
    const result = ocrPageTranscript(page([
      layout("header", [100, 20, 300, 12], "期中练习"),
      layout("doc_title", [100, 40, 300, 14], "2025年普通高等学校招生全国统一考试\n## 语文"),
      layout("paragraph_title", [100, 60, 300, 14], "一、选择题"),
      layout("text", [100, 90, 600, 40], "1. 计算 $ \\frac{1}{2}+1 $ 的值\nA. 1 B. 2"),
      layout("display_formula", [100, 140, 300, 20], " $$ x^2=4 $$ "),
      layout("table", [100, 170, 500, 80], "<table></table>", "table-1"),
      layout("number", [450, 950, 80, 12], "第1页 共2页"),
      layout("footer_image", [800, 950, 60, 30])
    ], [{ id: "table-1", markdown: "| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n" }]));
    expect(result.markdown).toBe("## 2025年普通高等学校招生全国统一考试 语文\n\n## 一、选择题\n\n1. 计算 $ \\frac{1}{2}+1 $ 的值\nA. 1 B. 2\n\n$$ x^2=4 $$\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |");
    expect(result.figures).toEqual([]);
  });
  it("puts each figure option on its own line with its question, option and exact crop", () => {
    const result = ocrPageTranscript(page([
      layout("text", [100, 100, 500, 14], "2. 下列图形中是轴对称图形的是（）"),
      layout("text", [110, 130, 20, 12], "A."),
      layout("image", [135, 122, 80, 30]),
      layout("text", [300, 130, 20, 12], "B."),
      layout("image", [325, 122, 80, 30])
    ]));
    expect(result.markdown).toBe("2. 下列图形中是轴对称图形的是（）\n\nA.  [[figure_1]]\n\nB.  [[figure_2]]");
    expect(result.figures.map(({ crop, questionNumber, optionLabel }) => ({ crop, questionNumber, optionLabel }))).toEqual([
      { crop: [135, 122, 80, 30], questionNumber: "2", optionLabel: "A" }, { crop: [325, 122, 80, 30], questionNumber: "2", optionLabel: "B" }
    ]);
  });
  it("masks an option letter OCR boxed inside its figure, and leaves a letter beside the figure alone", () => {
    const result = ocrPageTranscript(page([
      layout("text", [100, 100, 500, 14], "3. 下列电路图正确的是（）"),
      layout("text", [112, 140, 16, 12], "A."), layout("image", [105, 122, 150, 60]),
      layout("text", [300, 140, 16, 12], "B."), layout("image", [325, 122, 150, 60])
    ]));
    expect(result.markdown).toBe("3. 下列电路图正确的是（）\n\nA.  [[figure_1]]\n\nB.  [[figure_2]]");
    expect(result.figures.map(figure => [figure.optionLabel, figure.questionNumber, figure.prefixMask])).toEqual([["A", "3", [110, 138, 20, 16]], ["B", "3", undefined]]);
    // A letter too big for its small figure would cover the drawing: no mask, the figure check asks for a better crop.
    const small = ocrPageTranscript(page([layout("text", [100, 100, 500, 14], "4. 选图（）"), layout("text", [112, 140, 16, 12], "A."), layout("image", [105, 122, 60, 32]),
      layout("text", [300, 140, 16, 12], "B."), layout("image", [325, 122, 150, 60])]));
    expect(small.figures.map(figure => [figure.optionLabel, figure.prefixMask])).toEqual([["A", undefined], ["B", undefined]]);
  });
  it("takes a figure number printed under each figure into that figure's crop", () => {
    const result = ocrPageTranscript(page([
      layout("text", [100, 100, 600, 30], "读图，完成 5～6 题。"),
      layout("image", [100, 140, 350, 200]), layout("image", [520, 140, 300, 200]),
      layout("figure_title", [250, 350, 50, 14], "图 1"), layout("text", [620, 352, 120, 14], "图B 某地等高线"),
      layout("text", [100, 380, 600, 14], "5. 图 1 中甲地的地形是（）")
    ]));
    expect(result.markdown).toBe("读图，完成 5～6 题。\n\n[[figure_1]]  [[figure_2]]\n\n5. 图 1 中甲地的地形是（）");
    expect(result.figures.map(figure => figure.crop)).toEqual([[100, 140, 350, 224], [520, 140, 300, 226]]);
  });
  it("takes the names printed under a paper's figures into their crops, and leaves a book's in its text", () => {
    const layouts = () => page([
      layout("image", [100, 140, 200, 100]), layout("figure_title", [190, 243, 20, 16], "甲"), layout("image", [500, 140, 200, 100]), layout("text", [590, 244, 20, 16], "乙"),
      layout("image", [100, 300, 200, 100]), layout("figure_title", [130, 402, 140, 11], "某朝形势图(1330年)"), layout("figure_title", [180, 420, 40, 18], "图2"),
      layout("text", [100, 450, 400, 16], "下列说法正确的是")
    ]);
    const named = ocrPageTranscript(layouts(), { figureNames: true });
    expect(named.markdown.replace(/\s+/g, " ")).toBe("[[figure_1]] [[figure_2]] [[figure_3]] 下列说法正确的是");
    expect(named.figures.map(figure => figure.crop)).toEqual([[100, 140, 200, 119], [500, 140, 200, 120], [100, 300, 200, 138]]);
    const book = ocrPageTranscript(layouts());
    expect(book.markdown).toContain("甲");
    expect(book.figures.map(figure => figure.crop!.slice(0, 3))).toEqual([[100, 140, 200], [500, 140, 200], [100, 300, 200]]);
  });
  it("says where a paper's words are outside its figures, without the names that went into them", () => {
    const layouts = page([layout("text", [100, 100, 600, 16], "读图，回答问题。"), layout("image", [100, 140, 200, 100]), layout("figure_title", [190, 243, 20, 16], "甲"), layout("text", [100, 280, 400, 16], "A. 甲是细胞核")]);
    expect(ocrPageTranscript(layouts, { figureNames: true }).wordBoxes).toEqual([[100, 100, 600, 16], [100, 280, 400, 16]]);
    expect(ocrPageTranscript(layouts)).not.toHaveProperty("wordBoxes");
    // One that names the question is in neither the text nor the crop, and is no part of the figure left out beside it.
    const captioned = page([layout("text", [100, 100, 600, 16], "1. 如图。"), layout("image", [100, 140, 200, 100]), layout("figure_title", [160, 243, 80, 16], "第1题图")]);
    expect(ocrPageTranscript(captioned, { figureNames: true }).wordBoxes).toEqual([[100, 100, 600, 16], [160, 243, 80, 16]]);
  });
  it.each(["下列说法正确的是（ ）。", "A", "A.", "(B)", "3. 看图", "（2）", "表1 产量", "第7页/共10页", "这是一句很长很长很长很长很长的图注文字"])("leaves %j under a figure in the text", text => {
    const result = ocrPageTranscript(page([layout("image", [100, 140, 200, 100]), layout("figure_title", [120, 244, 160, 16], text)]), { figureNames: true });
    expect(result.figures[0].crop).toEqual([100, 140, 200, 100]);
  });
  it("keeps the whole figure when OCR also returns a part of it, but not when it holds several figures", () => {
    const repeated = ocrPageTranscript(page([layout("text", [100, 100, 600, 14], "3. 读图，回答问题。"), layout("image", [100, 130, 500, 300]), layout("chart", [150, 160, 300, 200])]));
    expect(repeated.markdown).toBe("3. 读图，回答问题。\n\n[[figure_1]]");
    expect(repeated.figures.map(figure => figure.crop)).toEqual([[100, 130, 500, 300]]);
    const options = ocrPageTranscript(page([layout("image", [100, 130, 600, 100]), layout("text", [102, 140, 6, 10], "A."), layout("image", [110, 140, 100, 80]),
      layout("text", [392, 140, 6, 10], "B."), layout("image", [400, 140, 100, 80])]));
    expect(options.figures).toHaveLength(3);
    // Without option letters, a box holding several smaller ones is one figure.
    const whole = ocrPageTranscript(page([layout("image", [100, 130, 600, 300]), layout("image", [110, 140, 200, 120]), layout("image", [400, 140, 200, 120])]));
    expect(whole.figures.map(figure => figure.crop)).toEqual([[100, 130, 600, 300]]);
  });
  it("takes every label on the row under one drawing into its crop", () => {
    const result = ocrPageTranscript(page([layout("image", [100, 100, 800, 200]),
      ...["A", "B", "C", "D"].map((letter, i) => layout("text", [180 + i * 200, 305, 40, 14], `图${letter}`))]));
    expect(result.markdown).toBe("[[figure_1]]");
    expect(result.figures[0].crop).toEqual([100, 100, 800, 219]);
  });
  it("keeps a question-only caption such as 第14—Ⅱ题图2 out of the figure it was boxed into", () => {
    const result = ocrPageTranscript(page([layout("text", [100, 80, 600, 14], "14. 如图所示，求电流。"), layout("image", [200, 100, 300, 200]),
      layout("figure_title", [300, 285, 100, 12], "第14—Ⅱ题图2")]));
    expect(result.figures[0]).toMatchObject({ crop: [200, 100, 300, 184], questionNumber: "14" });
    expect(result.markdown).not.toContain("题图2");
  });
  it("moves a figure into the question its caption names and drops that caption", () => {
    const result = ocrPageTranscript(page([
      layout("text", [100, 100, 500, 14], "6. 如图，求线段的长。"),
      layout("text", [100, 130, 500, 14], "7. 计算面积。"),
      layout("image", [600, 300, 120, 100]),
      layout("figure_title", [620, 405, 60, 12], "第6题图"),
      layout("figure_title", [100, 420, 30, 12], "图1")
    ]));
    expect(result.markdown).toBe("6. 如图，求线段的长。\n\n[[figure_1]]\n\n7. 计算面积。\n\n图1");
    expect(result.figures[0]).toMatchObject({ questionNumber: "6", alt: "第6题图" });
  });
  it("gives pictures with letters under them to the choices that say only those letters", () => {
    const row = (text: string[], top: number, type = "text") => text.map((item, at) => layout(type, [100 + at * 180, top, 20, 16], item));
    const pictures = [100, 280, 460, 640].map(x => layout("image", [x - 20, 60, 80, 76], ""));
    const read = (layouts: OcrLayout[]) => ocrPageTranscript(page(layouts), { figureNames: true });
    const letters = row(["A", "B", "C", "D"], 140), next = layout("text", [90, 230, 500, 18], "5. 下一题（ ）");
    const stem = layout("text", [90, 20, 400, 18], "4. 该图的指向标为（ ）");
    const whole = "4. 该图的指向标为（ ）\n\nA. [[figure_1]] A\n\nB. [[figure_2]] B\n\nC. [[figure_3]] C\n\nD. [[figure_4]] D\n\n5. 下一题（ ）";
    // Each choice is a block of its own, or they are in one.
    for (const choices of [row(["A. A", "B. B", "C. C", "D. D"], 190), [layout("text", [90, 190, 700, 18], "A. A  B. B  C. C  D. D")]]) {
      const found = read([stem, ...pictures, ...letters, ...choices, next]);
      expect(found.markdown).toBe(whole);
      expect(found.figures.map(figure => [figure.id, figure.questionNumber, figure.optionLabel])).toEqual([["figure_1", "4", "A"], ["figure_2", "4", "B"], ["figure_3", "4", "C"], ["figure_4", "4", "D"]]);
    }
    // Choices that say something else, a letter twice, or not from A on: they are only the pictures' letters.
    for (const [marks, choices] of [[letters, row(["A. 甲", "B. 乙", "C. 丙", "D. 丁"], 190)], [row(["A", "B", "B", "D"], 140), row(["A. A", "B. B", "C. C", "D. D"], 190)], [row(["B", "C", "D", "E"], 140), row(["B. B", "C. C", "D. D", "E. E"], 190)]]) {
      expect(read([stem, ...pictures, ...marks, ...choices]).figures.every(figure => !figure.optionLabel)).toBe(true);
    }
  });

  it("takes the letters under a row of pictures for their choices when no choices are printed after them", () => {
    const row = (text: string[], top: number) => text.map((item, at) => layout("text", [100 + at * 180, top, 20, 16], item));
    const pictures = (top: number) => [100, 280, 460, 640].map(x => layout("image", [x - 20, top, 80, 76], ""));
    const read = (layouts: OcrLayout[]) => ocrPageTranscript(page(layouts), { figureNames: true });
    // Two questions on the page, each with its pictures for choices; a letter between picture and letter, as OCR reads them.
    const choices = (top: number) => pictures(top).flatMap((picture, at) => [picture, row(["A", "B", "C", "D"], top + 80)[at]]);
    const found = read([layout("text", [90, 20, 400, 18], "10. 这个容器的形状可能是（ ）"), ...choices(50), layout("text", [90, 160, 400, 18], "11. 下列图形中是轴对称图形的是（ ）"), ...choices(190)]);
    expect(found.markdown).toBe("10. 这个容器的形状可能是（ ）\n\nA. [[figure_1]]\n\nB. [[figure_2]]\n\nC. [[figure_3]]\n\nD. [[figure_4]]\n\n11. 下列图形中是轴对称图形的是（ ）\n\nA. [[figure_5]]\n\nB. [[figure_6]]\n\nC. [[figure_7]]\n\nD. [[figure_8]]");
    expect(found.figures.map(figure => [figure.questionNumber, figure.optionLabel])).toEqual([["10", "A"], ["10", "B"], ["10", "C"], ["10", "D"], ["11", "A"], ["11", "B"], ["11", "C"], ["11", "D"]]);
    // Choices in words after the pictures: the letters only name them.
    const named = read([layout("text", [90, 20, 400, 18], "10. 其中是轴对称图形的有（ ）"), ...choices(50), layout("text", [90, 160, 400, 18], "A. 1个  B. 2个  C. 3个  D. 4个")]);
    expect(named.figures.every(figure => !figure.optionLabel)).toBe(true);
  });

  it("puts short words before the figures to their right, though OCR gives the figures first", () => {
    const pictures = [layout("image", [200, 250, 150, 120], ""), layout("image", [420, 250, 150, 120], "")];
    const read = (words: OcrLayout, figureNames = true) => ocrPageTranscript(page([...pictures, words]), { figureNames }).markdown;
    const part = layout("text", [80, 300, 60, 18], "( 4 )");
    expect(read(part)).toBe("( 4 )  [[figure_1]]  [[figure_2]]");
    // Between them, to their right, under them, or a sentence: where OCR gives them. So it is in a book.
    expect(read(layout("text", [362, 300, 40, 18], "或"))).toBe("[[figure_1]]  或  [[figure_2]]");
    for (const words of [layout("text", [620, 300, 60, 18], "(5)"), layout("text", [80, 400, 60, 18], "(5)"), layout("text", [20, 300, 170, 18], "下面两幅图中有一幅是正确的。")]) expect(read(words).indexOf("[[figure_1]]")).toBeLessThan(read(words).indexOf(words.text!));
    expect(read(part, false)).toBe("[[figure_1]]  [[figure_2]]\n\n( 4 )");
    // Words further along the row, put in where they were left out, are not in its way; without a figure nothing moves.
    const row = [layout("image", [200, 250, 150, 120]), layout("text", [370, 300, 20, 18], "或"), layout("image", [420, 250, 150, 120]), layout("text", [800, 302, 90, 18], "(5)"), part];
    expect(ocrPageTranscript(page(row), { figureNames: true }).markdown).toBe("( 4 )  [[figure_1]]  或  [[figure_2]]  (5)");
    expect(ocrPageTranscript(page([layout("text", [370, 300, 60, 18], "(5)"), part]), { figureNames: true }).markdown).toMatch(/^\(5\)\s+\( 4 \)$/);
  });

  it("puts a part to the right of a figure after it, though OCR gives it after what is under both", () => {
    const one = layout("text", [96, 588, 121, 19], "【答案】(1) 甲"), two = layout("text", [91, 693, 33, 16], "(2)"), graph = layout("image", [130, 623, 320, 155], "");
    const four = layout("text", [96, 790, 339, 42], "(4) ①. 小于"), next = layout("text", [89, 844, 101, 16], "【10题答案】"), answer = layout("text", [89, 872, 153, 16], "【答案】(1) 450K");
    const three = (text = "(3) ①. 2.90 ②. 2.18", box: [number, number, number, number] = [491, 693, 245, 16]) => layout("text", box, text);
    const order = (layouts: OcrLayout[], figureNames = true) => {
      const words = ocrPageTranscript(page(layouts), { figureNames }).markdown;
      return ["(2)", "[[figure_1]]", "2.90", "小于", "10题", "450K"].map(item => [words.indexOf(item), item] as const).filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
    };
    const right = ["(2)", "[[figure_1]]", "2.90", "小于", "10题", "450K"];
    expect(order([one, two, graph, four, next, answer, three()])).toEqual(right);
    // The figure's own number was not read: the one after it says as much.
    expect(order([one, graph, four, next, answer, three()])).toEqual(right.slice(1));
    // The last part has none after it.
    expect(order([one, two, graph, next, answer, three()])).toEqual(["(2)", "[[figure_1]]", "2.90", "10题", "450K"]);
    const stays = (layouts: OcrLayout[], figureNames = true) => expect(order(layouts, figureNames).at(-1)).toBe("2.90");
    // Another number, no number, not beside the figure, left of it, or something before it that is not under it. So it is in a book.
    stays([one, two, graph, next, answer, three("(6) ①. 2.90")]);
    stays([one, two, graph, four, next, answer, three("①. 2.90 ②. 2.18")]);
    stays([one, two, graph, four, next, answer, three("(3) ①. 2.90", [491, 900, 245, 16])]);
    stays([one, two, { ...graph, box: [300, 623, 300, 155] }, four, next, answer, three("(3) ①. 2.90", [96, 693, 150, 16])]);
    stays([one, two, graph, four, layout("text", [491, 640, 245, 16], "第二栏的一段文字"), next, answer, three()]);
    stays([one, two, graph, four, next, answer, three()], false);
    // A row of parts, each with figures of its own: what is under the first's is still the first's.
    const row = [layout("text", [148, 522, 57, 27], "(1)"), layout("image", [227, 522, 186, 42], ""), layout("image", [227, 567, 186, 30], ""),
      layout("text", [482, 522, 52, 27], "(2)"), layout("image", [540, 522, 283, 37], ""), layout("image", [548, 565, 267, 32], "")];
    expect(ocrPageTranscript(page(row), { figureNames: true }).markdown.split("\n\n")).toEqual(["(1)  [[figure_1]]", "[[figure_2]]", "(2)  [[figure_3]]", "[[figure_4]]"]);
  });

  it("gives a drawing in a choice's words to that choice", () => {
    const words = { ...layout("text", [90, 100, 500, 60], "D. 原子结构示意图为 \uFFFC"), pictures: [[400, 100, 60, 60]] } as OcrLayout;
    const read = (layouts: OcrLayout[], figureNames = true) => ocrPageTranscript(page(layouts), { figureNames }).figures[0];
    expect(read([layout("text", [90, 40, 400, 18], "2. 下列说法正确的是"), words])).toMatchObject({ questionNumber: "2", optionLabel: "D", placed: true });
    const inline = { ...words, text: "2. 在溶有冠醚(\uFFFC)的溶剂中" } as OcrLayout;
    expect(read([inline])).not.toHaveProperty("optionLabel");
    // A book's pages are read by rules of their own.
    expect(read([words], false)).not.toHaveProperty("optionLabel");
  });

  it("keeps a passage's source OCR takes for a header at the top of the next page, right over its words", () => {
    const lines = (header: string, top: number) => ocrPageTranscript(page([layout("header", [670, top, 224, 16], header), layout("text", [99, 108, 531, 16], "10. 下列断句正确的一项是（ ）")]), { figureNames: true }).markdown;
    expect(lines("（节选自《山中记》）", 89)).toBe("（节选自《山中记》）\n\n10. 下列断句正确的一项是（ ）");
    expect(lines("他笑了。", 89)).toContain("他笑了。");
    // Set apart from the words, without brackets or a full stop, or a page number, it is a running header.
    for (const [header, top] of [["（节选自《山中记》）", 60], ["期中语文试卷", 89], ["（语文）试卷", 89], ["（第 2 页）", 89]] as const) expect(lines(header, top)).toBe("10. 下列断句正确的一项是（ ）");
    expect(ocrPageTranscript(page([layout("header", [670, 89, 224, 16], "（节选自《山中记》）"), layout("text", [99, 108, 531, 16], "10. 题目")]), { figureNames: true, printedOnce: () => false }).markdown).toBe("10. 题目");
    // A book's pages are read by rules of their own.
    expect(ocrPageTranscript(page([layout("header", [670, 89, 224, 16], "（节选自《山中记》）"), layout("text", [99, 108, 531, 16], "10. 题目")])).markdown).toBe("10. 题目");
  });

  it("keeps the title OCR takes for a header on the first page, without the badge's words or a page number", () => {
    const layouts = [
      layout("header", [49, 60, 81, 55], "哈尔滨市第六十九中学校"),
      layout("header", [40, 55, 90, 60], "中国银行股份有限公司"),
      layout("header", [160, 80, 675, 25], "哈尔滨市第六十九中学校2025--2026学年度（下）学期"),
      layout("header", [800, 30, 100, 15], "第1页 共6页"),
      layout("doc_title", [317, 119, 361, 23], "七年级期中测试数学学科试题"),
      layout("text", [76, 271, 227, 17], "1. 36 的平方根是（）.")
    ];
    expect(ocrPageTranscript(page(layouts), { firstPage: true }).markdown).toBe("## 哈尔滨市第六十九中学校2025--2026学年度（下）学期\n\n## 七年级期中测试数学学科试题\n\n1. 36 的平方根是（）.");
    expect(ocrPageTranscript(page(layouts)).markdown).toBe("## 七年级期中测试数学学科试题\n\n1. 36 的平方根是（）.");
    // With a text layer, a header printed on this page only is the page's content, on any page; one repeated is not.
    const printedOnce = (text: string) => text.startsWith("哈尔滨市第六十九中学校2025");
    expect(ocrPageTranscript(page(layouts), { printedOnce }).markdown).toBe("## 哈尔滨市第六十九中学校2025--2026学年度（下）学期\n\n## 七年级期中测试数学学科试题\n\n1. 36 的平方根是（）.");
    expect(ocrPageTranscript(page(layouts), { firstPage: true, printedOnce: () => false }).markdown).toBe("## 七年级期中测试数学学科试题\n\n1. 36 的平方根是（）.");
  });
  it("reads the steps of a proof to complete as lines of text with formulas and blanks, not as display formulas", () => {
    const result = ocrPageTranscript(page([
      layout("text", [78, 265, 246, 22], "证明：∵ $AB // CD$ (已知)"),
      layout("display_formula", [78, 297, 449, 23], " $$ \\therefore \\angle B = \\angle C \\text{ (____________________)} $$ "),
      layout("display_formula", [78, 362, 354, 22], "$$ \\therefore \\angle C = \\text{________} \\text{ (等式的基本事实)} $$"),
      layout("display_formula", [78, 395, 180, 21], "$$ \\because BC // DE \\text{ (已知)} $$"),
      layout("display_formula", [78, 430, 300, 30], "$$ x^{2} = 4 \\text{ m} $$")
    ]));
    expect(result.markdown).toBe("证明：∵ $AB // CD$ (已知)\n\n$\\therefore \\angle B = \\angle C$ (____________________)\n\n$\\therefore \\angle C =$________ (等式的基本事实)\n\n$\\because BC // DE$ (已知)\n\n$$ x^{2} = 4 \\text{ m} $$");
  });
  it("splits a formula with words in it only where each part is whole", () => {
    const read = (formula: string) => ocrPageTranscript(page([layout("display_formula", [78, 297, 449, 23], formula)])).markdown;
    expect(read("$$ \\begin{aligned} \\text{原式} &= 4 + 6 \\\\ &= 10 \\end{aligned} $$")).toBe("原式$= 4 + 6$\n$$= 10$$");
    expect(read("$$\\begin{align*} \\text{原式} &= 9 + 1 + \\\\ &\\quad (5 + 5) \\\\ &= 20 \\end{align*}$$")).toBe("原式$= 9 + 1 + (5 + 5)$\n$$= 20$$");
    expect(read("$$\\begin{array}{l} = 5 \\times 2 \\\\ \\text{总数} = 7 \\end{array}$$")).toBe("$$= 5 \\times 2$$\n总数$= 7$");
    expect(read("$$ \\text{解} \\quad (1) \\text{原式} = 9 + 1 = 10 $$")).toBe("解 (1) 原式$= 9 + 1 = 10$");
    expect(read("$$(2) \\text{原式} = 8 - 3 = 5$$")).toBe("(2) 原式$= 8 - 3 = 5$");
    for (const formula of ["$$= \\frac{\\text{路程}}{5}$$", "$$\\begin{array}{cc} & \\text{巧} \\\\ + & \\text{解} \\\\ \\hline & 8 \\end{array}$$"]) expect(read(formula)).toBe(formula);
  });
  it("keeps each figure of a captioned row on its own line, owned by its caption's question, when the questions are on an earlier page", () => {
    // The top of a page: the end of question 8, then the figures of questions 5, 6 and 8 in one row, captioned below.
    const result = ocrPageTranscript(page([
      layout("text", [79, 92, 353, 21], "则剩余部分的面积为( )"),
      layout("image", [64, 156, 199, 107]), layout("figure_title", [131, 288, 85, 18], "第5题图"),
      layout("image", [265, 156, 183, 110]), layout("figure_title", [322, 287, 83, 19], "第6题图"),
      layout("image", [466, 158, 160, 108]), layout("figure_title", [514, 287, 83, 19], "第8题图"),
      layout("text", [79, 319, 839, 53], "9. 求点C的坐标( )")
    ]));
    expect(result.markdown).toBe("则剩余部分的面积为( )\n\n[[figure_1]]\n\n[[figure_2]]\n\n[[figure_3]]\n\n9. 求点C的坐标( )");
    expect(result.figures.map(figure => figure.questionNumber)).toEqual(["5", "6", "8"]);
  });
  it("splits side-by-side primary-school checkbox options and drops degenerate symbol runs", () => {
    const result = ocrPageTranscript(page([
      layout("text", [80, 140, 500, 30], "1. 估一估，大盒最多能装多少个球？"),
      layout("text", [80, 190, 110, 28], "5个□"),
      layout("text", [260, 190, 110, 28], "7个□"),
      layout("text", [440, 190, 120, 28], "10个□"),
      layout("text", [80, 260, 500, 30], "2. 下面哪种摆法正确？"),
      layout("image", [80, 310, 140, 80]),
      layout("text", [225, 345, 25, 25], "□"),
      layout("image", [300, 310, 140, 80]),
      layout("text", [445, 345, 25, 25], "□"),
      layout("text", [80, 440, 500, 28], "① ② ③ ④ ㉟ ㉟ ㉟ ㉟ ㉟ ㉟ ㉟ ㉟ ㉟")
    ]));
    expect(result.markdown).toBe([
      "1. 估一估，大盒最多能装多少个球？",
      "5个□",
      "7个□",
      "10个□",
      "2. 下面哪种摆法正确？",
      "[[figure_1]]  □",
      "[[figure_2]]  □"
    ].join("\n\n"));
  });
  it("leaves out margin text, running footer lines and the drawing beside the footer", () => {
    const result = ocrPageTranscript(page([
      layout("aside_text", [60, 40, 40, 300], "勤学善思 天天向上"),
      layout("text", [930, 100, 45, 720], "某某编辑部 单元练习"),
      layout("text", [220, 240, 500, 30], "1. 数一数，填一填。"),
      layout("image", [260, 290, 300, 120]),
      layout("text", [220, 780, 560, 50], "2. 一共有( )只小鸟。"),
      layout("image", [140, 830, 100, 80]),
      layout("text", [340, 863, 410, 18], "一年级（上）第三单元使用 第2页 共4页"),
      layout("text", [400, 884, 270, 16], "多读多练 快乐成长"),
      layout("number", [460, 950, 20, 14], "18")
    ]));
    expect(result.markdown).toBe(["1. 数一数，填一填。", "[[figure_1]]", "2. 一共有( )只小鸟。"].join("\n\n"));
    expect(result.figures).toHaveLength(1);
  });
  it("keeps the last words of a page that its number was read on to, and those over them", () => {
    const words = (...layouts: OcrLayout[]) => ocrPageTranscript(page(layouts)).markdown.split("\n\n");
    const over = layout("text", [89, 866, 308, 16], "结论 2：这一步的推理不符合规则。"), last = (text: string) => layout("text", [89, 891, 815, 34], text);
    for (const number of ["第10页/共11页", " 第 10 页 共 11 页"]) expect(words(over, last(`材料二指出，只有打破这些障碍，才能把优势转化为技${number}`))).toEqual([over.text, "材料二指出，只有打破这些障碍，才能把优势转化为技"]);
    // So it is with a number printed under them, and one read before a page's first words.
    expect(words(over, last("才能把它转化为技术，再用它来解决问题。"), layout("text", [420, 932, 140, 14], "第10页/共11页"))).toEqual([over.text, "才能把它转化为技术，再用它来解决问题。"]);
    expect(words(layout("text", [89, 50, 815, 34], "第2页/共11页术优势。这是必要条件，正确的推理有两种。"), over)).toEqual(["术优势。这是必要条件，正确的推理有两种。", over.text]);
    // A sentence can end with a page of a textbook.
    expect(words(last("完成这些题目以后，再读一读数学课本第10页"))).toEqual(["完成这些题目以后，再读一读数学课本第10页"]);
    // A running line of a paper's name, and its second line, are none.
    for (const running of ["高三化学试卷，第3页 共6页", "2025年普通高中学业水平选择性考试（江苏卷）思想政治试题 第10页/共11页"])
      expect(words(layout("text", [89, 800, 300, 16], "最后一题。"), layout("text", [300, 925, 400, 16], running), layout("text", [300, 945, 300, 14], "多读多练 快乐成长"))).toEqual(["最后一题。"]);
  });
  it("keeps a question's last line near the foot and its figure when no running line is printed", () => {
    const result = ocrPageTranscript(page([
      layout("text", [220, 820, 500, 30], "3. 看图写数。"),
      layout("image", [240, 860, 120, 70]),
      layout("text", [400, 900, 300, 20], "共有( )个苹果")
    ]));
    expect(result.markdown).toContain("3. 看图写数。");
    expect(result.markdown).toContain("共有( )个苹果");
    expect(result.figures).toHaveLength(1);
  });
  it("reads the question a caption names in both its printed forms", () => {
    expect(["第6题图", "（第12题）", "题1图", "题 2 图", "图1", "题目"].map(questionCaptionNumber)).toEqual(["6", "12", "1", "2", undefined, undefined]);
  });

  it("does not indent a figure beside a picture that was not cut out", () => {
    const gone = { ...layout("text", [300, 100, 60, 60], "\uFFFC    \uFFFC"), pictures: [null, null] } as unknown as OcrLayout;
    const { markdown } = ocrPageTranscript(page([layout("text", [90, 40, 500, 30], "8. 如图，求 OE 的长."), gone, layout("image", [400, 100, 60, 60])]));
    expect(markdown).toBe("8. 如图，求 OE 的长.\n\n[[figure_1]]");
  });
});

describe("a number read into a display formula", () => {
  it("stands before the formula, whether the question's or its part's", () => {
    expect(numberedFormulaLine("$$10. (1) 4+21+12 \\times 7 = 117$$")).toBe("10. (1) $4+21+12 \\times 7 = 117$");
    expect(numberedFormulaLine("$$2. \\quad 447 \\times 2 = 894$$")).toBe("2. $447 \\times 2 = 894$");
    expect(numberedFormulaLine("$$(1) \\quad 3 + 3 = 6$$")).toBe("(1) $3 + 3 = 6$");
  });

  it("is left alone where it belongs to the formula", () => {
    for (const formula of ["$$2.5 \\times 4 = 10$$", "$$(1) + 2 = 3$$", "$$(3) x = 6$$", "$$12 + 5 = 17$$", "12. 共有"]) expect(numberedFormulaLine(formula)).toBeUndefined();
  });
});
