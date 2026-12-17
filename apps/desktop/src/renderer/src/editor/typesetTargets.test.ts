import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeParagraphKindAt } from "./kindLook";
import { CHALKLEE_TYPESET_NUMBERS, chalkLeeTypesetCount } from "./typesetTargets";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words));
const heading = (id: string, level: number, words: string) => schema.nodes.heading.create({ id, level }, schema.text(words));
const question = (id: string, words: string, category: number | null = null) => schema.nodes.question.create({ id, number: { mode: "auto" }, category },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, text(`${id}_body`, words)));

const doc = schema.nodes.doc.create(null, [
  heading("t", 1, "第三章 函数"), heading("s1", 2, "一、知识梳理"), text("p1", "函数的概念。"),
  heading("s2", 2, "二、例题精讲"), question("a", "计算"), question("b", "化简"), text("p2", "小结。"),
  question("c", "求值", 2), question("d", "证明", 2), question("e", "填空", 3)
]);

describe("排版时点中的一类有几处", () => {
  it("counts a heading level, body paragraphs outside questions, and the numbers of 一类题", () => {
    expect(chalkLeeTypesetCount(doc, "h2")).toBe(2);
    expect(chalkLeeTypesetCount(doc, "h1")).toBe(1);
    expect(chalkLeeTypesetCount(doc, "body")).toBe(2);
    // Every question's stems, which each class starts from.
    expect(chalkLeeTypesetCount(doc, "q.stem")).toBe(5);
    expect(chalkLeeTypesetCount(doc, CHALKLEE_TYPESET_NUMBERS)).toBe(2);
  });

  it("counts the questions of a class picked whole, and one part of them", () => {
    expect(chalkLeeTypesetCount(doc, "class.1")).toBe(2);
    expect(chalkLeeTypesetCount(doc, "class.2")).toBe(2);
    expect(chalkLeeTypesetCount(doc, "class.3")).toBe(1);
    expect(chalkLeeTypesetCount(doc, "class.4")).toBe(0);
    expect(chalkLeeTypesetCount(doc, "q.2.stem")).toBe(2);
  });

  it("takes the words of a question in parts for a stem, and the passage of questions numbered one by one for 正文", () => {
    const group = (id: string, mode: string, category: number | null = null) => schema.nodes.questionGroup.create({ id, number: { mode }, category }, [
      schema.nodes.questionMaterial.create({ id: `${id}_m` }, text(`${id}_mp`, "阅读下面的材料")),
      schema.nodes.subQuestionList.create({ id: `${id}_l` }, [question(`${id}_1`, "第一问"), question(`${id}_2`, "第二问")])
    ]);
    const paper = schema.nodes.doc.create(null, [text("p", "说明文字。"), group("g", "auto"), group("r", "continue"), group("h", "auto", 2)]);
    expect(chalkLeeTypesetCount(paper, "q.stem")).toBe(8);
    expect(chalkLeeTypesetCount(paper, "q.2.stem")).toBe(3);
    expect(chalkLeeTypesetCount(paper, "body")).toBe(2);
    const keys: Array<string | null> = [];
    paper.descendants((node, position) => { if (node.type.name === "paragraph") keys.push(chalkLeeParagraphKindAt(paper, position)); });
    expect(keys).toEqual(["body", "q.stem", "q.stem", "q.stem", "body", "q.stem", "q.stem", "q.2.stem", "q.2.stem", "q.2.stem"]);
  });

  it("does not count a part left empty", () => {
    const empty = schema.nodes.question.create({ id: "e", number: { mode: "auto" } }, [
      schema.nodes.questionStem.create({ id: "e_s" }, text("e_p", "计算")), schema.nodes.questionAnswer.create({ id: "e_a" }, schema.nodes.paragraph.create({ id: "e_ap" }))
    ]);
    expect(chalkLeeTypesetCount(schema.nodes.doc.create(null, [empty]), "q.answer")).toBe(0);
  });
});
