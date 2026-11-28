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
});
