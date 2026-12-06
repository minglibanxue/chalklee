import { describe, expect, it } from "vitest";
import { chalkLeeQuestionCounter, validateChalkLeeSemantics, type ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { chalkLeeBoxStyleProblem } from "../../shared/document/boxStyleCheck";
import { assertImportDocument } from "../../shared/conversion/importDocument";
import { boxImportExamples, boxImportFramedTables, importPrintedExampleLabel, numberImportLetteredQuestions } from "./importBoxes";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };
let ids = 0;
const text = (value: string, marks?: unknown[]) => ({ type: "paragraph", attrs: { id: `p${++ids}` }, content: [{ type: "text", text: value, ...(marks ? { marks } : {}) }] });
const question = (number: unknown, ...stem: Node[]) => ({ type: "question", attrs: { id: `q${++ids}`, kind: "free-response", number },
  content: [{ type: "questionStem", attrs: { id: `s${++ids}` }, content: stem.length ? stem : [text("题干")] }] });
const fixed = (label: string) => question({ mode: "fixed", label });
const heading = (value: string) => ({ type: "heading", attrs: { id: `h${++ids}`, level: 2 }, content: [{ type: "text", text: value }] });
const table = (cells: Node[][][], attrs: Record<string, unknown> = {}) => ({ type: "table", attrs: { id: `t${++ids}`, ...attrs },
  content: cells.map(row => ({ type: "tableRow", content: row.map(cell => ({ type: "tableCell", attrs: { id: `c${++ids}`, colspan: 1, rowspan: 1 }, content: cell })) })) });
function paper(...blocks: unknown[]) {
  const document = createEmptyChalkLeeDocument("讲义");
  document.content.content = structuredClone(blocks) as never;
  return document;
}
const plain = (node: Node): string => node.text ?? (node.content ?? []).map(plain).join("");

/** What the paper prints before each block: a box's title as counted, a question's number, or what it is. */
function printed(document: ChalkLeeDocument) {
  const counter = chalkLeeQuestionCounter(document.appearance);
  return (document.content.content as Node[]).map(block => {
    if (block.type !== "box") return block.type === "question" ? `题${counter.next(block) ?? ""}` : block.type;
    const number = counter.box(block, block.content);
    const inside = (block.content ?? []).map(child => child.type === "question" ? counter.next(child) === null ? "" : "+题" : "+段").join("");
    return `${number ? number.title : `框${block.attrs?.label ?? ""}`}${inside}`;
  });
}

describe("examples and practice in boxes", () => {
  it("reads the labels examples and practice are printed with, not plain exercise numbers", () => {
    expect(importPrintedExampleLabel("【例1】")).toEqual({ name: "例", number: 1, brackets: true });
    expect(importPrintedExampleLabel("例 2．")).toEqual({ name: "例", number: 2, brackets: false });
    expect(importPrintedExampleLabel("变式１-２")).toEqual({ name: "变式", number: 1, sub: 2, brackets: false });
    expect(importPrintedExampleLabel("跟踪训练3")).toEqual({ name: "跟踪训练", number: 3, brackets: false });
    expect(importPrintedExampleLabel("辨1")).toEqual({ name: "辨", number: 1, brackets: false });
    expect(importPrintedExampleLabel("【拓展2】")).toEqual({ name: "拓展", number: 2, brackets: true });
    for (const label of ["1", "练习4", "习题5", "第6题", "例", "【例1", "例1的方法"]) expect(importPrintedExampleLabel(label)).toBeUndefined();
  });

  it("boxes examples that count themselves, the question named by the box and taking no paper number", () => {
    const document = paper(heading("一、例题精讲"), fixed("例1"), fixed("例2"), fixed("1"), fixed("例3"), fixed("2"));
    boxImportExamples(document);
    expect(printed(document)).toEqual(["heading", "例1", "例2", "题1", "例3", "题2"]);
    // Counted, not written: an example added later renumbers the rest.
    const boxes = (document.content.content as Node[]).filter(block => block.type === "box");
    expect(boxes.map(box => box.attrs?.label)).toEqual([undefined, undefined, undefined]);
    expect(document.appearance.boxStyles?.[boxes[0].attrs!.styleRef]?.frame).toMatchObject({ label: "例", numbered: true });
    expect(chalkLeeBoxStyleProblem(document.appearance.boxStyles?.[boxes[0].attrs!.styleRef])).toBeNull();
    expect(() => assertImportDocument(document)).not.toThrow();
    expect(validateChalkLeeSemantics(document)).toEqual([]);
  });

  it("keeps numbers counting cannot give as printed, as examples numbered again in each lesson", () => {
    const document = paper(heading("第1讲"), fixed("例1"), fixed("例2"), heading("第2讲"), fixed("例1"), fixed("例2"));
    boxImportExamples(document);
    expect(printed(document)).toEqual(["heading", "例1", "例2", "heading", "例1", "例2"]);
    expect((document.content.content as Node[]).filter(block => block.type === "box").map(box => box.attrs?.label)).toEqual(["例1", "例2", "例1", "例2"]);
  });

  it("counts 变式1-1 after the example before it, and keeps 【】 when every label has them", () => {
    const document = paper(fixed("【例1】"), fixed("【变式1-1】"), fixed("【变式1-2】"), fixed("【例2】"), fixed("【变式2-1】"));
    boxImportExamples(document);
    expect(printed(document)).toEqual(["【例1】", "【变式1-1】", "【变式1-2】", "【例2】", "【变式2-1】"]);
    const practice = (document.content.content as Node[])[1];
    expect(document.appearance.boxStyles?.[practice.attrs!.styleRef]?.frame).toMatchObject({ label: "变式", numberStyle: "sub", numberBrackets: true });
    // A 变式 printed under the wrong example keeps what it says.
    const odd = paper(fixed("例1"), fixed("变式1-1"), fixed("例2"), fixed("变式1-2"));
    boxImportExamples(odd);
    expect(printed(odd)).toEqual(["例1", "变式1-1", "例2", "变式1-2"]);
  });

  it("moves a label printed at the start of the words to the box's title", () => {
    const formula = { type: "mathInline", attrs: { latex: "x" } };
    const document = paper(
      question({ mode: "none" }, { type: "paragraph", attrs: { id: "p_a" }, content: [{ type: "text", text: "例1 用不等式表示：" }, formula, { type: "text", text: " 大于 3。" }] }),
      question({ mode: "none" }, text("例2．"), text("计算 3+5。")),
      question({ mode: "none" }, text("例1的方法也行。"))
    );
    boxImportExamples(document);
    expect(printed(document)).toEqual(["例1", "例2", "题1"]);
    const [first, second] = (document.content.content as Node[]).map(box => box.content?.[0]);
    expect(first!.content![0].content![0].content).toEqual([{ type: "text", text: "用不等式表示：" }, { type: "mathInline", attrs: { latex: "x" } }, { type: "text", text: " 大于 3。" }]);
    expect(plain(second!.content![0])).toBe("计算 3+5。");
  });

  it("boxes a handout's 辨 and 拓 with its practice, each name counted on its own", () => {
    const document = paper(
      heading("考点1"), question({ mode: "none" }, text("辨1 判断：……")), question({ mode: "none" }, text("例1 计算 1+1。")), question({ mode: "none" }, text("练1 计算 2+2。")),
      question({ mode: "none" }, text("拓1 比较大小。")),
      heading("考点2"), question({ mode: "none" }, text("辨1 判断：……")), question({ mode: "none" }, text("例1 计算 3+3。")), question({ mode: "none" }, text("练1 计算 4+4。")),
      question({ mode: "none" }, text("拓2 求取值范围。"))
    );
    boxImportExamples(document);
    expect(printed(document)).toEqual(["heading", "辨1", "例1", "练1", "拓1", "heading", "辨1", "例1", "练1", "拓2"]);
    expect((document.content.content as Node[]).filter(block => block.type === "box").map(box => plain(box.content![0]))).toEqual(["判断：……", "计算 1+1。", "计算 2+2。", "比较大小。", "判断：……", "计算 3+3。", "计算 4+4。", "求取值范围。"]);
    expect(validateChalkLeeSemantics(document)).toEqual([]);
  });

  it("leaves examples already in a box, in a group or without a number as they are", () => {
    const group = { type: "questionGroup", attrs: { id: "g", kind: "composite", number: { mode: "none" } },
      content: [{ type: "questionMaterial", attrs: { id: "m" }, content: [text("材料")] }, { type: "subQuestionList", attrs: { id: "l" }, content: [fixed("例1")] }] };
    const document = paper({ type: "box", attrs: { id: "b" }, content: [fixed("例1")] }, group, fixed("例"));
    const before = JSON.stringify(document);
    boxImportExamples(document);
    expect(JSON.stringify(document)).toBe(before);
  });
});

describe("homework numbered by level", () => {
  it("takes A1, A2 and B1, B2 at the start of the words as the questions' numbers", () => {
    const document = paper(
      heading("作业A"), question({ mode: "none" }, text("A1 解不等式 2x>4。")), question({ mode: "none" }, text("A2．解不等式 3x<9。")),
      heading("作业B"), question({ mode: "none" }, text("B1 解不等式 x-1>0。")), fixed("B2"),
      question({ mode: "none" }, text("H2 在空气中燃烧，生成什么？")), question({ mode: "none" }, text("C1 只有一道。"))
    );
    numberImportLetteredQuestions(document);
    const questions = (document.content.content as Node[]).filter(block => block.type === "question");
    expect(questions.map(node => [node.attrs!.number.label ?? node.attrs!.number.mode, plain(node.content![0])])).toEqual([
      ["A1", "解不等式 2x>4。"], ["A2", "解不等式 3x<9。"], ["B1", "解不等式 x-1>0。"], ["B2", "题干"],
      // Not a run: a letter that opens one line only is words.
      ["none", "H2 在空气中燃烧，生成什么？"], ["none", "C1 只有一道。"]
    ]);
    expect(validateChalkLeeSemantics(document)).toEqual([]);
  });
});

describe("frames round words in boxes", () => {
  it("makes a table of one cell in the body a box, its title printed at the top the box's", () => {
    const document = paper(
      table([[[text("【方法总结】"), text("先找等量关系，再列方程。")]]]),
      table([[[text("注意：", [{ type: "bold" }]), text("不可数名词没有复数形式。")]]]),
      table([[[text("【易错点】a 和 an 看读音，不看字母。")]]]),
      table([[[text("▼分类：定冠词 the、不定冠词 a 或 an"), text("▼位置：名词前面")]]])
    );
    const ids = (document.content.content as Node[]).map(block => block.attrs!.id);
    boxImportFramedTables(document);
    const boxes = document.content.content as Node[];
    expect(boxes.map(box => [box.type, box.attrs?.label, box.content!.map(plain).join("/")])).toEqual([
      ["box", "方法总结", "先找等量关系，再列方程。"],
      ["box", "注意", "不可数名词没有复数形式。"],
      ["box", "易错点", "a 和 an 看读音，不看字母。"],
      ["box", undefined, "▼分类：定冠词 the、不定冠词 a 或 an/▼位置：名词前面"]
    ]);
    // The box stands where the table stood: what pointed at the table (its place on the original) points at the box.
    expect(boxes.map(box => box.attrs!.id)).toEqual(ids);
    expect(() => assertImportDocument(document)).not.toThrow();
  });

  it("keeps tables of several cells, without lines, without words, narrow or in a question", () => {
    const blocks = [
      table([[[text("左")], [text("右")]]]),
      table([[[text("口算")]]], { borderless: true }),
      table([[[{ type: "paragraph", attrs: { id: "empty" }, content: [] }]]]),
      table([[[text("apple banana")]]], { columnWidthsPt: [120] }),
      question({ mode: "fixed", label: "1" }, text("读下面的表。"), table([[[text("框里的话")]]]))
    ];
    const document = paper(...blocks);
    boxImportFramedTables(document);
    expect((document.content.content as Node[]).map(block => block.type)).toEqual(["table", "table", "table", "table", "question"]);
  });

  it("keeps a frame round what a question works on a table, so 合成一道题 can still take it in", () => {
    const document = paper(
      text("Ⅲ、短文填空。请阅读全文，并从下面方框里的六个句子中选择五个还原到原文中。"),
      table([[[text("Talk with them.")]]]),
      table([[[text("A.Let them know you're listening.          B.Tell them what you think.")]]]),
      table([[[text("ask, take, look after, help, carry")]]]),
      table([[[text("ask take look help")]]]),
      heading("四、语法"),
      table([[[text("分类：定冠词、不定冠词、零冠词")]]])
    );
    boxImportFramedTables(document);
    expect((document.content.content as Node[]).map(block => block.type)).toEqual(["paragraph", "table", "table", "table", "table", "heading", "box"]);
  });
});
