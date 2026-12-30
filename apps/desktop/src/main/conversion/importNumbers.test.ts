import { describe, expect, it } from "vitest";
import { chalkLeeCategoryNumbering, validateChalkLeeSemantics } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { assertImportDocument } from "../../shared/conversion/importDocument";
import { importPrintedExampleLabel } from "../../shared/conversion/questionAnchors";
import { numberImportPrintedLabels } from "./importNumbers";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string; marks?: { type: string }[] };
let ids = 0;
const text = (value: string) => ({ type: "paragraph", attrs: { id: `p${++ids}` }, content: [{ type: "text", text: value }] });
const question = (number: unknown, ...stem: Node[]) => ({ type: "question", attrs: { id: `q${++ids}`, kind: "free-response", number },
  content: [{ type: "questionStem", attrs: { id: `s${++ids}` }, content: stem.length ? stem : [text("题干")] }] });
const unnumbered = (...stem: Node[]) => question({ mode: "none" }, ...stem);
const heading = (value: string) => ({ type: "heading", attrs: { id: `h${++ids}`, level: 2 }, content: [{ type: "text", text: value }] });
function paper(...blocks: unknown[]) {
  const document = createEmptyChalkLeeDocument("讲义");
  document.content.content = structuredClone(blocks) as never;
  return document;
}
const plain = (node: Node): string => node.text ?? (node.content ?? []).map(plain).join("");
/** Each question's 题类 by what the document calls it, its number as printed or how it is numbered, and its words. */
const numbered = (document: ReturnType<typeof paper>) => (document.content.content as Node[]).filter(node => node.type === "question")
  .map(node => [node.attrs!.category ? chalkLeeCategoryNumbering(document.appearance.styles, node.attrs!.category)?.label ?? "?" : "",
    node.attrs!.number.mode === "fixed" ? node.attrs!.number.label : node.attrs!.number.mode, plain(node.content![0])]);

describe("printed labels as question numbers", () => {
  it("takes a repeated bold number off consecutive PDF stems and group materials only when the words start a question", () => {
    const fixed = (label: string, words: string, shown = label) => question({ mode: "fixed", label }, {
      ...text(""), content: [{ type: "text", text: shown, marks: [{ type: "bold" }] }, { type: "text", text: " " + words }]
    });
    const group = fixed("12", "（多选）如图");
    const document = paper(fixed("11", "已知集合"), { ...group, type: "questionGroup", content: [{ ...group.content[0], type: "questionMaterial" }] },
      fixed("13", "个点"), fixed("14", "千米"), fixed("15", "已知集合"), fixed("16", "设直线", "17"), fixed("18", "函数的图像"));
    const words = () => (document.content.content as Node[]).map(plain);
    const original = words();
    numberImportPrintedLabels(document);
    expect(words()).toEqual(original);
    document.provenance = { method: "import", sources: [{ id: "original", type: "pdf", fileName: "题.pdf" }], anchors: [] };
    numberImportPrintedLabels(document);
    numberImportPrintedLabels(document);
    expect(words()).toEqual(["已知集合", "（多选）如图", "13 个点", "14 千米", "15 已知集合", "17 设直线", "18 函数的图像"]);
    expect((document.content.content as Node[]).slice(0, 2).map(n => n.attrs?.number)).toEqual([{ mode: "fixed", label: "11" }, { mode: "fixed", label: "12" }]);
  });

  it("reads the labels examples and practice are printed with, not plain exercise numbers", () => {
    expect(importPrintedExampleLabel("【例1】")).toEqual({ name: "例", number: 1, brackets: true });
    expect(importPrintedExampleLabel("例 2．")).toEqual({ name: "例", number: 2, brackets: false });
    expect(importPrintedExampleLabel("变式１-２")).toEqual({ name: "变式", number: 1, sub: 2, brackets: false });
    expect(importPrintedExampleLabel("跟踪训练3")).toEqual({ name: "跟踪训练", number: 3, brackets: false });
    expect(importPrintedExampleLabel("辨1")).toEqual({ name: "辨", number: 1, brackets: false });
    expect(importPrintedExampleLabel("【拓展2】")).toEqual({ name: "拓展", number: 2, brackets: true });
    expect(importPrintedExampleLabel("【变式▪17】")).toEqual({ name: "变式", joiner: "▪", number: 17, brackets: true });
    expect(importPrintedExampleLabel("【变式 - 3】")).toEqual({ name: "变式", joiner: "-", number: 3, brackets: true });
    expect(importPrintedExampleLabel("例·2-1")).toEqual({ name: "例", joiner: "·", number: 2, sub: 1, brackets: false });
    for (const label of ["例-3", "1", "练习4", "习题5", "第6题", "例", "【例1", "例1的方法"]) expect(importPrintedExampleLabel(label)).toBeUndefined();
  });

  it("keeps the dot a handout prints between a label's name and its number", () => {
    const document = paper(...[1, 2, 5].map(value => unnumbered(text(`【变式▪${value}】求证 ${value}。`))));
    numberImportPrintedLabels(document);
    expect(numbered(document)).toEqual([["变式▪", "auto", "求证 1。"], ["变式▪", "auto", "求证 2。"], ["变式▪", "【变式▪5】", "求证 5。"]]);
    expect(document.appearance.styles?.categories).toEqual({ 4: { label: "变式▪", kind: "变式", brackets: true } });
    expect(() => assertImportDocument(document)).not.toThrow();
  });

  it("makes a handout's 例, 练, 辨 and 拓 at the start of the words 题类 that number their questions as printed", () => {
    const formula = { type: "mathInline", attrs: { latex: "x" } };
    const document = paper(
      heading("考点1"), unnumbered(text("辨1 判断：……")),
      unnumbered({ type: "paragraph", attrs: { id: "p_a" }, content: [{ type: "text", text: "例1 用不等式表示：" }, formula, { type: "text", text: " 大于 3。" }] }),
      unnumbered(text("例２．"), text("计算 3+5。")), unnumbered(text("练1 计算 2+2。")), unnumbered(text("拓1 比较大小。")),
      unnumbered(text("【变式1-1】计算 4+4。")), unnumbered(text("例1的方法也行。")), unnumbered(text("练习4 计算 5+5。"))
    );
    numberImportPrintedLabels(document);
    expect(numbered(document)).toEqual([
      ["辨", "auto", "判断：……"], ["例", "auto", "用不等式表示： 大于 3。"], ["例", "auto", "计算 3+5。"], ["练", "auto", "计算 2+2。"],
      ["拓", "auto", "比较大小。"], ["变式", "auto", "计算 4+4。"],
      // A mention of an example, and the paper's own exercise numbers, stay words.
      ["", "none", "例1的方法也行。"], ["", "none", "练习4 计算 5+5。"]
    ]);
    // Each class prints as the original does: 辨1, 练1, 【变式1-1】 after the example it follows. 例 is 二类 and
    // 练 is of 练习, as every document has it; a word of no class yet takes the next free one, in the order it is met.
    expect(document.appearance.styles?.categories).toEqual({
      3: { label: "练", kind: "练习" }, 4: { label: "辨", kind: "辨析" }, 5: { label: "拓", kind: "拓展" }, 6: { label: "变式", brackets: true, numberStyle: "sub" }
    });
    // The formula after the label is kept as it was.
    const first = (document.content.content as Node[]).filter(node => node.type === "question")[1];
    expect(first.content![0].content![0].content).toEqual([{ type: "text", text: "用不等式表示：" }, formula, { type: "text", text: " 大于 3。" }]);
    expect(() => assertImportDocument(document)).not.toThrow();
    expect(validateChalkLeeSemantics(document)).toEqual([]);
  });

  it("takes A1, A2 and B1, B2 as numbers once a letter numbers a run, and a lone H2 as words", () => {
    const document = paper(
      heading("作业A"), unnumbered(text("A1 解不等式 2x>4。")), unnumbered(text("A2．解不等式 3x<9。")),
      heading("作业B"), unnumbered(text("B1 解不等式 x-1>0。")), question({ mode: "fixed", label: "B2" }),
      unnumbered(text("H2 在空气中燃烧，生成什么？")), unnumbered(text("C1 只有一道。"))
    );
    numberImportPrintedLabels(document);
    expect(numbered(document)).toEqual([
      ["", "A1", "解不等式 2x>4。"], ["", "A2", "解不等式 3x<9。"], ["", "B1", "解不等式 x-1>0。"], ["", "B2", "题干"],
      ["", "none", "H2 在空气中燃烧，生成什么？"], ["", "none", "C1 只有一道。"]
    ]);
    expect(document.appearance.styles).toBe(undefined);
  });

  it("takes a label given as the number off the words where it is printed again, and leaves numbers and groups' questions as they are", () => {
    const group = { type: "questionGroup", attrs: { id: "g", kind: "composite", number: { mode: "none" } },
      content: [{ type: "questionMaterial", attrs: { id: "m" }, content: [text("例3 阅读材料。")] }, { type: "subQuestionList", attrs: { id: "l" }, content: [question({ mode: "none" }, text("例4 小题"))] }] };
    const document = paper(question({ mode: "fixed", label: "例1" }, text("例 1．计算 1+1。")), question({ mode: "fixed", label: "2" }, text("2. 计算 2+2。")), question({ mode: "auto" }, text("例2 计算。")), group);
    numberImportPrintedLabels(document);
    const blocks = document.content.content as Node[];
    // The plain question after the example keeps the number it showed (3), now that 例1 is counted apart.
    expect(numbered(document)).toEqual([["例", "auto", "计算 1+1。"], ["", "2", "2. 计算 2+2。"], ["", "3", "例2 计算。"]]);
    // A group printed with a label is of its class; printed 例3 where its class would count 例2, it keeps the label it prints.
    expect(blocks[3].attrs!.category).toBe(2);
    expect(blocks[3].attrs!.number).toEqual({ mode: "fixed", label: "例3" });
    expect(plain(blocks[3])).toBe("阅读材料。例4 小题");
  });

  it("reads a label after the line break a paragraph begins with", () => {
    const opening = { type: "paragraph", attrs: { id: "p_b" }, content: [{ type: "hardBreak" }, { type: "text", text: "【典例4】如图，直线相交。" }] };
    const document = paper(question({ mode: "fixed", label: "4" }, opening as any));
    numberImportPrintedLabels(document);
    // 【典例4】 is the first of its 题类 here, which would count 【典例1】: it keeps its own label.
    expect(numbered(document)).toEqual([["典例", "【典例4】", "如图，直线相交。"]]);
    expect(document.appearance.styles?.categories).toEqual({ 2: { label: "典例", kind: "例题", brackets: true } });
  });

  it("numbers by the printed label a question given a counted number", () => {
    const document = paper(question({ mode: "fixed", label: "1" }, text("【典例1】下列图形中，哪一个是邻补角？")), question({ mode: "fixed", label: "2" }, text("【变式1-1】计算 4+4。")), question({ mode: "fixed", label: "3" }, text("3. 计算 2+2。")),
      question({ mode: "fixed", label: "1-2" }, text("【变式1-2】（期中）如图，求角。")), question({ mode: "fixed", label: "2-1" }, text("【变式1-3】计算 5+5。")));
    numberImportPrintedLabels(document);
    expect(numbered(document)).toEqual([["典例", "auto", "下列图形中，哪一个是邻补角？"], ["变式", "auto", "计算 4+4。"], ["", "3", "3. 计算 2+2。"],
      ["变式", "auto", "（期中）如图，求角。"], ["", "2-1", "【变式1-3】计算 5+5。"]]);
  });
});
