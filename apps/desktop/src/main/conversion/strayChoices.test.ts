import { describe, expect, it } from "vitest";
import { assertImportDocument, importAppearance, importText } from "../../shared/conversion/importDocument";
import { makeDocument } from "./replyBlocks";
import { takeBackChoices } from "./strayChoices";

let next = 0;
const id = () => `node_${++next}`;
const text = (value: string) => ({ type: "text", text: value });
const math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
const line = (...content: object[]) => ({ type: "paragraph", attrs: { id: id() }, content });
const question = (number: string, letters: string, kind = "single-choice") => ({ type: "question", attrs: { id: id(), kind, number: { mode: "fixed", label: number } }, content: [
  { type: "questionStem", attrs: { id: id() }, content: [line(text("正确的是"))] },
  ...letters ? [{ type: "optionGroup", attrs: { id: id(), layout: "auto" }, content: [...letters].map(letter => ({ type: "option", attrs: { id: id(), label: letter }, content: [line(text(`选项${letter}`))] })) }] : []] });
const group = (number: string, ...questions: object[]) => ({ type: "questionGroup", attrs: { id: id(), kind: "composite", number: { mode: "fixed", label: number } }, content: [
  { type: "questionMaterial", attrs: { id: id() }, content: [line(text("材料"))] }, { type: "subQuestionList", attrs: { id: id() }, content: questions }] });

/** Each block: a question as the choices of its last part, and anything else as its words. */
function taken(...blocks: any[]) {
  const page = new Map<string, number>(), note = (node: any, at: number): void => { if (node.attrs?.id) page.set(node.attrs.id, at); node.content?.forEach((child: any) => note(child, at)); };
  blocks.forEach((block, index) => note(block, index + 1));
  const document = makeDocument("试卷", { sourcePath: "/w/paper.pdf", sourceHash: "a".repeat(64), warnings: [], page: importAppearance().page, units: [] } as never, "/w/paper.pdf");
  document.content.content = blocks;
  document.provenance = { ...document.provenance!, anchors: [...page].map(([nodeId, at]) => ({ nodeId, sourceId: "original", locator: { kind: "pdf", page: at } })) };
  takeBackChoices(document);
  const lastOf = (block: any): any => block.type === "questionGroup" ? lastOf(block.content[1].content.at(-1)) : block;
  return { document, blocks: document.content.content.map((block: any) => block.type === "paragraph" || block.type === "heading" ? importText(block)
    : (lastOf(block).content.find((region: any) => region.type === "optionGroup")?.content ?? []).map((choice: any) => `${choice.attrs.label}:${importText(choice)}`)) };
}

describe("choices left after their question", () => {
  it("makes trailing choices in a stem editable while retaining the printed answer, formulas and source locations", () => {
    const item = question("5", "");
    const lines = [line(text("正确的是（"), math("B"), text("）")), line(text("A. 甲")), line(text("B．"), math("x^2")), line(text("C、丙")), line(text("D. 丁"))];
    const { document, blocks } = taken({ ...item, content: [{ ...item.content[0], content: [...lines] }, { type: "questionAnalysis", attrs: { id: id() }, content: [line(text("解析内容"))] }] });
    expect(blocks).toEqual([["A:甲", "B:x^2", "C:丙", "D:丁"]]);
    const regions = (document.content.content[0] as any).content;
    expect(regions.map((region: any) => region.type)).toEqual(["questionStem", "optionGroup", "questionAnalysis"]);
    expect(regions[0].content).toEqual([lines[0]]);
    expect(importText(regions[2])).toBe("解析内容");
    for (const [i, option] of regions[1].content.entries()) {
      expect(option.content[0].attrs.id).toBe(lines[i + 1].attrs.id);
      expect(document.provenance!.anchors!.find(anchor => anchor.nodeId === option.attrs.id)?.locator).toEqual({ kind: "pdf", page: 1 });
    }
    const before = structuredClone(document);
    takeBackChoices(document);
    expect(document).toEqual(before);
    assertImportDocument(document);
  });

  it("leaves incomplete options, prose lists and existing options alone", () => {
    const read = (start: string, labels: string, own = "") => {
      const item = question("1", own);
      const lines = [line(text(start)), ...[...labels].map(label => line(text(label + ". 内容")))];
      const { document } = taken({ ...item, content: [{ ...item.content[0], content: lines }, ...item.content.slice(1)] });
      return (document.content.content[0] as any).content[0].content.length;
    };
    expect(read("请分别说明以下各项", "ABCD")).toBe(5);
    expect(read("正确的是（ ）", "ABC")).toBe(4);
    expect(read("正确的是（ ）", "ABDC")).toBe(5);
    expect(read("正确的是（ ）", "ABCD", "ABCD")).toBe(5);
    expect(read("正确的是（ ）", "ABCD")).toBe(1);
  });

  it("go back to it where the letters go straight on, formulas and all, with the pages they were printed on", () => {
    const { document, blocks } = taken(question("13", "AB"), line(text("C. 在 "), math("400"), text(" 范围内")), line(text("D．"), math("x^2")), line(text("二、非选择题")), question("14", ""));
    expect(blocks).toEqual([["A:选项A", "B:选项B", "C:在  400  范围内", "D:x^2"], "二、非选择题", []]);
    const choices = (document.content.content[0] as any).content[1].content;
    for (const [at, choice] of choices.slice(2).entries())
      for (const nodeId of [choice.attrs.id, choice.content[0].attrs.id])
        expect(document.provenance!.anchors!.filter(anchor => anchor.nodeId === nodeId).map(anchor => (anchor.locator as any).page)).toEqual([at + 2]);
    expect(taken(question("2", "ABC"), line(text("D、丁"))).blocks).toEqual([["A:选项A", "B:选项B", "C:选项C", "D:丁"]]);
  });

  it("go to the last part of a group", () => {
    expect(taken(group("", question("5", "ABCD"), question("6", "AB")), line(text("C. 丙")), line(text("D. 丁"))).blocks).toEqual([["A:选项A", "B:选项B", "C:丙", "D:丁"]]);
  });

  it("stay where the letters do not go straight on, or it has none or four", () => {
    const stay = (...blocks: any[]) => {
      const before = JSON.stringify(blocks), { document } = taken(...blocks);
      expect(JSON.stringify(document.content.content)).toBe(before);
    };
    stay(question("1", "AB"), line(text("D. 丁")));
    stay(question("1", "AB"), line(text("C 点在圆上")));
    stay(question("1", "AB"), line(text("注：见下")), line(text("C. 丙")));
    stay(question("1", "AB"), line(text("C.")));
    stay(question("1", "AC"), line(text("D. 丁")));
    stay(question("1", "ABCD"), line(text("E. coli 是一种细菌")));
    stay(question("1", ""), line(text("A. 甲")), line(text("B. 乙")), line(text("C. 丙")));
    stay(line(text("B. 乙")), line(text("C. 丙")));
  });

  it("leave a document that can be saved", () => {
    const { document } = taken(question("13", "AB"), line(text("C. 丙")), line(text("D. 丁")));
    expect((document.content.content[0] as any).content[1].content.map((choice: any) => choice.attrs.label).join("")).toBe("ABCD");
    expect(() => assertImportDocument(document)).not.toThrow();
  });
});
