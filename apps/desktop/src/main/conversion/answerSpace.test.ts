import { describe, expect, it } from "vitest";
import { CHALKLEE_SCHEMA_VERSION, type ChalkLeeDocument, type ChalkLeeSourceAnchor } from "@chalklee/format";
import { importAppearance } from "../../shared/conversion/importDocument";
import { reserveImportAnswerSpace } from "./answerSpace";

let next = 0;
const paragraph = (text: string, id = `p${next++}`) => ({ type: "paragraph", attrs: { id }, content: text ? [{ type: "text", text }] : [] });
const heading = (text: string) => ({ type: "heading", attrs: { id: `h${next++}`, level: 2 }, content: [{ type: "text", text }] });
const question = (label: string, stem: unknown[], more: unknown[] = []) => ({ type: "question", attrs: { id: `q${label}`, number: { mode: "fixed", label } },
  content: [{ type: "questionStem", attrs: { id: `stem${label}` }, content: stem }, ...more] });
const answer = (...lines: string[]) => ({ type: "questionAnswer", attrs: { id: `a${next++}` }, content: lines.map(line => paragraph(line)) });
const analysis = (...lines: string[]) => ({ type: "questionAnalysis", attrs: { id: `n${next++}` }, content: lines.map(line => paragraph(line)) });
const options = { type: "optionGroup", attrs: { id: "options" }, content: ["A", "B"].map(label => ({ type: "option", attrs: { id: `o${label}`, label }, content: [paragraph("x")] })) };
const blank = { type: "blank", attrs: { id: "blank" } };

const paper = (blocks: unknown[], anchors: ChalkLeeSourceAnchor[] = []): ChalkLeeDocument => ({
  schemaVersion: CHALKLEE_SCHEMA_VERSION, id: "doc", metadata: { title: "卷", createdAt: "", updatedAt: "" },
  content: { type: "doc", content: structuredClone(blocks) as ChalkLeeDocument["content"]["content"] }, appearance: importAppearance(),
  provenance: { sources: [{ id: "original", type: "pdf" }], anchors }
} as unknown as ChalkLeeDocument);
/** The room under a question's stem: its style and rows, or null when there is none. */
/** A question with its answer: what makes one to write out get room when the original does not say how much. */
const answered = (label: string, stem: unknown[]) => question(label, stem, [answer("答案")]);
const room = (document: ChalkLeeDocument, at: number) => {
  const block = document.content.content[at] as any;
  const last = block.content[0].content.at(-1);
  return last?.type === "answerLines" ? { style: last.attrs.style, rows: last.content.length } : null;
};
const at = (nodeId: string, page: number, top: number, height = 20, left = 60, width = 880): ChalkLeeSourceAnchor =>
  ({ nodeId, sourceId: "original", locator: { kind: "pdf", page, box: [left, top, width, height] } });

describe("room to write a worked answer in", () => {
  it("is left under questions answered by writing, not under choices, blanks, brackets or essays", () => {
    const document = paper([
      heading("一、选择题"), question("1", [paragraph("下列说法正确的是")], [options, answer("A")]), question("2", [paragraph("下列说法正确的是（　　）")], [answer("A")]),
      heading("二、填空题"), question("3", [{ type: "paragraph", attrs: { id: "p3" }, content: [{ type: "text", text: "计算 " }, blank] }], [answer("4")]),
      heading("三、解答题"), question("4", [paragraph("已知函数 f(x)=x²，求 f(2) 的值。")], [answer("f(2)=4")]), question("5", [paragraph("判断下列说法是否正确（ ）")], [answer("对")]),
      heading("四、书面表达"), question("6", [paragraph("以 My Hometown 为题写一篇短文。")], [answer("My hometown is a small town.")])
    ]);
    expect(reserveImportAnswerSpace(document)).toBe(1);
    expect([1, 2, 4, 6, 7, 9].map(index => room(document, index))).toEqual([null, null, null, { style: "blank", rows: 6 }, null, null]);
  });

  it("is not left without an answer, nor room the original gave, to say how much is written", () => {
    // A workbook's questions are answered on the page, in ways not all written in its words: circling, crossing out.
    const document = paper([question("1", [paragraph("照样子，划去多余的三角形。")]), question("2", [paragraph("已知函数 f(x)=x²，求 f(2) 的值。")])]);
    expect(reserveImportAnswerSpace(document)).toBe(0);
  });

  it("takes as many rows as the answer takes to write out, or the parts the stem asks for", () => {
    const worked = "解：由题意得 2x+3=7，移项得 2x=4，所以 x=2，经检验 x=2 是原方程的解，答：x 的值为 2。";
    const document = paper([
      question("1", [paragraph("解方程 2x+3=7。")], [answer(worked, worked, worked)]),
      // Only the result in the answer: the analysis says how long the working is.
      question("2", [paragraph("求 x。")], [answer("x=2"), analysis(...Array(10).fill(worked))]),
      question("3", [paragraph("已知抛物线 y=x²+bx+c。"), paragraph("(1) 求 b、c 的值；"), paragraph("(2) 求顶点坐标；"), paragraph("(3) 求面积。")], [answer("b=2，c=1")]),
      question("4", [paragraph("化简。")], [answer("1")])
    ]);
    reserveImportAnswerSpace(document);
    expect(room(document, 0)?.rows).toBe(7);
    expect(room(document, 1)?.rows).toBe(14);
    expect(room(document, 2)?.rows).toBe(14);
    expect(room(document, 3)?.rows).toBe(6);
  });

  it("keeps the room an original written on leaves below its questions, down to the foot of a page too", () => {
    const document = paper([
      question("17", [paragraph("如图，求证：AB=CD。", "s17")]), question("18", [paragraph("计算：(-2)²+|−3|。", "s18")]),
      question("19", [paragraph("先化简，再求值。", "s19")]), question("20", [paragraph("解不等式组。", "s20")]), question("21", [paragraph("解方程。", "s21")])
    ], [at("s17", 1, 100), at("s18", 1, 400), at("s19", 1, 700), at("s20", 2, 80), at("s21", 2, 940)]);
    expect(reserveImportAnswerSpace(document)).toBe(4);
    // 280 thousandths of an A4 page below questions 17 and 18: 235pt, nine rows. Question 19 is the last on its page:
    // the room down to where the paper's text ends, at 960. The last question has none left below it.
    expect([0, 1, 2, 3, 4].map(index => room(document, index)?.rows ?? 0)).toEqual([9, 9, 7, 28, 0]);
  });

  it("leaves none where the original prints its questions one after another, at the foot of a page neither, but for answers", () => {
    const worked = "解：由题意得 2x+3=7，移项得 2x=4，所以 x=2，经检验 x=2 是原方程的解，答：x 的值为 2。";
    const document = paper([
      question("17", [paragraph("如图，求证：AB=CD。", "s17")]), question("18", [paragraph("计算：(-2)²+|−3|。", "s18")]),
      question("19", [paragraph("解方程 2x+3=7。", "s19")], [{ type: "questionAnswer", attrs: { id: "a19" }, content: [paragraph(worked, "a19p"), paragraph(worked, "a19q")] }]),
      // Nothing under it on its page: it did not fit there, or the next part of the paper starts on a new page.
      question("20", [paragraph("解不等式组。", "s20")]), question("21", [paragraph("解方程。", "s21")]),
      // A gap the layout leaves, as beside a figure, is not the paper's room.
      question("22", [paragraph("求面积。", "s22")]), question("23", [paragraph("求周长。", "s23")])
    ], [at("s17", 1, 100), at("s18", 1, 130), at("s19", 1, 160), at("a19p", 4, 100), at("a19q", 4, 130), at("s20", 1, 190),
      at("s21", 2, 80), at("s22", 2, 110), at("s23", 2, 500)]);
    expect(reserveImportAnswerSpace(document)).toBe(1);
    expect([0, 1, 2, 3, 4, 5, 6].map(index => room(document, index)?.rows ?? 0)).toEqual([0, 0, 5, 0, 0, 0, 0]);
  });

  it("does not measure past the next block when the original does not say where on its page that is", () => {
    const document = paper([
      question("1", [paragraph("求证：∠A=∠B。", "s1")]), question("2", [paragraph("求面积。", "s2")]),
      question("3", [paragraph("求周长。", "s3")]), question("4", [paragraph("求体积。", "s4")])
    ], [at("s1", 1, 100), { nodeId: "s2", sourceId: "original", locator: { kind: "pdf", page: 1 } }, at("s3", 1, 600), at("s4", 1, 900)]);
    expect(reserveImportAnswerSpace(document)).toBe(1);
    expect([0, 1, 2, 3].map(index => room(document, index)?.rows ?? 0)).toEqual([0, 0, 9, 0]);
  });

  it("measures past the question's answer printed on the answer pages, but not past one printed under it", () => {
    const document = paper([
      question("1", [paragraph("求证：∠A=∠B。", "s1")], [{ type: "questionAnswer", attrs: { id: "a1" }, content: [paragraph("证明：略", "a1p")] }]),
      question("2", [paragraph("求面积。", "s2")], [{ type: "questionAnswer", attrs: { id: "a2" }, content: [paragraph("S=6", "a2p")] }]),
      question("3", [paragraph("求周长。", "s3")])
    ], [at("s1", 1, 100), at("a1p", 4, 100), at("s2", 1, 500), at("a2p", 1, 530), at("s3", 1, 900)]);
    reserveImportAnswerSpace(document);
    expect(room(document, 0)?.rows).toBe(12);
    expect(room(document, 1)?.rows).toBe(6);
  });

  it("gives a group's written subquestions room of their own, and none to a passage's blanks", () => {
    const sub = (label: string, stem: unknown[], extra: Record<string, unknown> = {}) => ({ ...answered(label, stem), attrs: { id: `q${label}`, number: { mode: "fixed", label }, ...extra } });
    const document = paper([
      heading("二、现代文阅读"),
      { type: "questionGroup", attrs: { id: "g1", number: { mode: "fixed", label: "21" } }, content: [
        { type: "questionMaterial", attrs: { id: "m1" }, content: [paragraph("阅读下面的材料，回答问题。")] },
        { type: "subQuestionList", attrs: { id: "l1" }, content: [sub("(1)", [paragraph("概括材料的主要内容。")]), sub("(2)", [paragraph("作者的观点是")], { sourceBlankId: "b1" }),
          { ...sub("(3)", [paragraph("选出正确的一项")]), content: [{ type: "questionStem", attrs: { id: "s3" }, content: [paragraph("选出正确的一项")] }, options, answer("A")] }] }
      ] },
      { type: "questionGroup", attrs: { id: "g2", number: { mode: "none" }, typeName: "完形填空" }, content: [
        { type: "questionMaterial", attrs: { id: "m2" }, content: [paragraph("He was ...")] },
        { type: "subQuestionList", attrs: { id: "l2" }, content: [sub("1", [paragraph("")])] }] },
      // A worked problem's parts each need working; one marked on its figure is answered there.
      heading("三、解答题"),
      { type: "questionGroup", attrs: { id: "g3", number: { mode: "fixed", label: "22" } }, content: [
        { type: "questionMaterial", attrs: { id: "m3" }, content: [paragraph("如图，在网格中，△ABC 的顶点都在格点上。"), { type: "image", attrs: { id: "i3", assetId: "figure" } }] },
        { type: "subQuestionList", attrs: { id: "l3" }, content: [sub("(1)", [paragraph("画出 △ABC 关于直线 l 的对称图形；")]), sub("(2)", [paragraph("求 △ABC 的面积。")])] }] }
    ]);
    expect(reserveImportAnswerSpace(document)).toBe(2);
    const rows = (group: number, child: number) => {
      const last = (document.content.content[group] as any).content[1].content[child].content[0].content.at(-1);
      return last.type === "answerLines" && last.attrs.style === "blank" ? last.content.length : 0;
    };
    expect([rows(1, 0), rows(1, 1), rows(1, 2), rows(4, 0), rows(4, 1)]).toEqual([3, 0, 0, 0, 5]);
  });

  it("leaves questions answered in brackets or lines written in the words, and on their figure, alone", () => {
    const figure = { type: "paragraph", attrs: { id: "fig" }, content: [{ type: "imageInline", attrs: { id: "img", assetId: "figure" } }] };
    const document = paper([
      answered("1", [paragraph("介绍我自己。我叫（　　），我今年（　　）岁。")]), answered("2", [paragraph("写出 3 个比 5 大的数：＿＿＿＿＿＿")]),
      answered("3", [paragraph("把能在水里游的小动物圈出来。"), figure]), answered("4", [paragraph("如图，求阴影部分的面积。"), figure]),
      answered("5", [paragraph("直接写出得数。1+4=5−2=5−5=")]), answered("6", [paragraph("已知 a=1，b=2，c=3，求 a+b+c 的值。")]),
      answered("7", [paragraph("在□里填上合适的数。")]), answered("8", [figure]),
      heading("二、快乐大转盘（在正确答案下面画“√”）"), answered("9", [paragraph("哪个物体的形状近似正方体？"), figure]),
      // Its answer is a choice's letter: its options were not kept.
      heading("三、其他"), question("10", [paragraph("第一题")], [answer("B")]), question("11", [paragraph("说法正确吗")], [answer("×")])
    ]);
    expect(reserveImportAnswerSpace(document)).toBe(2);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 9, 11, 12].map(index => room(document, index)?.rows ?? 0)).toEqual([0, 0, 0, 6, 0, 6, 0, 0, 0, 0, 0]);
  });

  it("leaves questions whose words say to write in the passage's lines or brackets, or show boxes as formulas, alone", () => {
    const math = (latex: string) => ({ type: "paragraph", attrs: { id: `m${next++}` }, content: [{ type: "mathInline", attrs: { latex } }] });
    const document = paper([
      question("1", [paragraph("根据原文内容，在下面文段的横线处补写出恰当的语句，每处不超过10个字。"), paragraph("其种植地最好选择在干燥向阳、 ① 的地方。")],
        [answer("①地势比平地稍高")]),
      answered("2", [paragraph("请你帮小朋友们找到他们的家，并在括号里写上名字。")]),
      answered("3", [paragraph("材料中画波浪线的部分有三处需要断句，请将答题卡上相应位置的答案标号涂黑。")]),
      answered("4", [paragraph("想一想，接下来摆什么？"), math("\\square \\bigcirc \\square")]),
      // The passage's underlined sentence is what the question is about; translating it is written out.
      answered("5", [paragraph("把材料中画横线的句子翻译成现代汉语。")]),
      answered("6", [paragraph("文中画横线处的句子有什么作用？请简要分析。")])
    ]);
    expect(reserveImportAnswerSpace(document)).toBe(2);
    expect([0, 1, 2, 3, 4, 5].map(index => room(document, index)?.rows ?? 0)).toEqual([0, 0, 0, 0, 6, 6]);
  });

  it("leaves questions that already have lines or room alone, so finishing a conversion again adds nothing", () => {
    const lines = { type: "answerLines", attrs: { id: "lines" }, content: [{ type: "answerLine" }, { type: "answerLine" }] };
    const document = paper([answered("1", [paragraph("写出理由。"), lines]), answered("2", [paragraph("求解。")])]);
    expect(reserveImportAnswerSpace(document)).toBe(1);
    const once = JSON.stringify(document);
    expect(reserveImportAnswerSpace(document)).toBe(0);
    expect(JSON.stringify(document)).toBe(once);
  });
});
