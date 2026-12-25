import { describe, expect, it } from "vitest";
import { comparePages, describePage, faceOf, measurePage, type MeasuredRun, type MeasuredShape } from "./pageMeasure";

const run = (text: string, x: number, y: number, look: Partial<MeasuredRun> = {}): MeasuredRun =>
  ({ text, x, y, right: x + text.length * (look.size ?? 10.5), size: 10.5, font: "SimSun", bold: false, upright: true, color: "#000000", ...look });
const page = (runs: MeasuredRun[], shapes: MeasuredShape[] = []) => measurePage({ width: 595, height: 842, runs, shapes });
const orange = "#ed9043";
const lesson = (change: { heading?: Partial<MeasuredRun>; down?: number; left?: number } = {}) => [
  run("专题一元二次方程", 100, 80, { size: 22, font: "MicrosoftYaHei-Bold", color: orange, ...change.heading }),
  ...["用适当的方法解方程", "把方程化成一般形式", "写出二次项的系数", "求出方程的两个根"].map((text, index) => run(text, 72 + (change.left ?? 0), 120 + (change.down ?? 0) + index * 18))
];

describe("a page measured", () => {
  it("reads glyphs set one by one, with the parts of a formula, as one line", () => {
    const { pieces } = page([run("若", 72, 100), run("x", 82.5, 100, { font: "TimesNewRomanPS-ItalicMT", right: 87 }), run("2", 87, 95, { font: "TimesNewRomanPSMT", size: 7, right: 91 }), run("是", 92, 100), run("⼀", 102.5, 100), run("次", 113, 100)]);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]).toMatchObject({ text: "若x 是一次", x: 72, y: 100, size: 10.5, face: "宋体" });
  });

  it("keeps apart words in another colour, and columns of one line", () => {
    const { pieces } = page([run("【解析】", 72, 100, { color: "#ff0000", font: "SimHei" }), run("原方程化为", 116, 100, { font: "KaiTi" }), run("另一栏", 340, 100)]);
    expect(pieces.map(piece => [piece.text, piece.face, piece.first])).toEqual([["【解析】", "黑体", true], ["原方程化为", "楷体", false], ["另一栏", "宋体", false]]);
  });

  it("reads words over their own shadow once, in the colour on top", () => {
    const { pieces } = page([run("向量", 101.5, 81.5, { size: 20, color: "#d0d0d0" }), run("向量", 100, 80, { size: 20, color: orange })]);
    expect(pieces.map(piece => [piece.text, piece.x, piece.color])).toEqual([["向量", 100, orange]]);
  });

  it("tells ruled lines as one, and leaves out the strokes of a formula", () => {
    const line = (y: number): MeasuredShape => ({ box: [17, y, 125, y], stroke: { color: "#a5a5a5" }, lineWidth: .4 });
    const { shapes } = describePage(page([run("根号三", 200, 100)], [...[150, 170, 190, 210, 230].map(line), { box: [205, 90, 216, 101], stroke: { color: "#000000" }, lineWidth: .4 }, { box: [0, 0, 595, 842], fill: { color: "#ffffff" } }]));
    expect(shapes).toEqual(["横线 左 17 上 150 宽 108 高 0 #a5a5a5 粗 0.4 ×5，每隔 20"]);
  });

  it("names a font by its kind, whichever computer it comes from", () => {
    expect(["微软雅黑Light", "PingFangSC-Regular", "STSongti-SC-Regular", "楷体", "STFangsong", "TimesNewRoman,Italic"].map(faceOf)).toEqual(["黑体", "黑体", "宋体", "楷体", "仿宋", "TimesNewRoman"]);
  });
});

describe("a page beside its reference", () => {
  it("has nothing to tell when both are set alike", () => {
    expect(comparePages(page(lesson()), page(lesson({ down: .6, left: -.5 })))).toEqual({ sameText: "5/5", differences: [] });
  });

  it("tells a size, colour and font that differ, with what the reference has", () => {
    const { differences } = comparePages(page(lesson()), page(lesson({ heading: { size: 18, color: "#1f6feb", font: "SimSun" } })));
    expect(differences).toEqual(["字号 18，参考 22：“专题一元二次方程”", `文字颜色 #1f6feb，参考 ${orange}：“专题一元二次方程”`, "字体 宋体，参考 黑体粗：“专题一元二次方程”"]);
  });

  it("counts a gap that is off once, not for every line after it, and a shared shift as one", () => {
    const { differences } = comparePages(page(lesson()), page(lesson({ down: 6, left: 4 })));
    expect(differences).toEqual(["左边比参考靠右 4：“用适当的方法解方程”、“把方程化成一般形式”、“写出二次项的系数”、“求出方程的两个根”", "与上一行的距离比参考大 6：“专题一元二次方程”→“用适当的方法解方程”"]);
  });

  it("tells shapes that differ, are missing or are more, those among words by the words beside them", () => {
    const bar = (top: number, look: Partial<MeasuredShape> = {}): MeasuredShape => ({ box: [72, top, 372, top + 3], fill: { color: orange }, ...look });
    const reference = page(lesson(), [{ box: [0, 0, 595, 45], fill: { color: orange } }, bar(84), { box: [500, 300, 560, 360], picture: true }]);
    const own = page(lesson({ down: 6 }), [{ box: [0, 0, 595, 38], fill: { color: "#22a2c3" } }, bar(84)]);
    const { differences } = comparePages(reference, own);
    expect(differences.filter(line => /色块|图片/.test(line))).toEqual([`色块 左 0 上 0 宽 595 高 45 ${orange}：高 -7，底色 #22a2c3，参考 ${orange}`, "参考有、这里没有：图片 左 500 上 300 宽 60 高 60"]);
  });

  it("sets how each page's words are set side by side when the words are not the same", () => {
    const other = ["一次函数的图象", "平移以后的直线", "求它的表达式", "与坐标轴的交点"].map((text, index) => run(text, 80, 120 + index * 20, { font: "SimHei" }));
    const compared = comparePages(page(lesson()), page(other));
    expect(compared.note).toContain("文字不同");
    expect(compared.differences).toEqual([]);
    expect(compared.reference).toEqual([`22 磅 黑体粗 ${orange}，1 处，左 100，如 “专题一元二次方程”`, "10.5 磅 宋体 #000000，4 处，行距 18，左 72，如 “用适当的方法解方程”"]);
    expect(compared.page).toEqual(["10.5 磅 黑体 #000000，4 处，行距 20，左 80，如 “一次函数的图象”"]);
  });
});
