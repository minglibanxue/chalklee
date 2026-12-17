import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, Selection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeBlockTypeName, chalkLeeBlockTypeOf, chalkLeeTypeCoverage } from "./typeCoverage";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words));
const bold = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words, [schema.marks.bold.create()]));
const heading = (id: string, level: number, words: string) => schema.nodes.heading.create({ id, level }, schema.text(words));
const list = (id: string, kind: "ordered" | "bullet", words: string) => schema.nodes.paragraph.create({ id, listType: kind }, schema.text(words));
const question = (id: string, category?: number) => schema.nodes.question.create(
  { id, number: { mode: "auto" }, ...(category ? { category } : {}) },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, text(`${id}_body`, `第 ${id} 题`))
);
const doc = (content: Parameters<typeof schema.nodes.doc.create>[1]) => schema.nodes.doc.create(null, content);
/** A state with the caret where a teacher would have it — at the start of the paper. */
const stateOf = (document: ReturnType<typeof doc>) => EditorState.create({ doc: document, selection: Selection.atStart(document) });

const words = (document: ReturnType<typeof doc>) => {
  const found: string[] = [];
  document.descendants(node => { if (node.isTextblock) found.push(node.textContent); });
  return found;
};
const types = (document: ReturnType<typeof doc>) => {
  const found: string[] = [];
  document.forEach(node => { const type = chalkLeeBlockTypeOf(node); if (type) found.push(type); });
  return found;
};

describe("段落类型 coverage", () => {
  it("counts every paragraph type, the lists beside them", () => {
    const document = doc([
      heading("h1", 1, "一、二次根式"), heading("h2", 2, "（一）最简二次根式"),
      text("p", "正文一段。"), list("o", "ordered", "第一条"), list("b", "bullet", "一个点")
    ]);
    expect(chalkLeeTypeCoverage(document).counts).toEqual({
      "heading-1": 1, "heading-2": 1, "heading-3": 0, "heading-4": 0, "heading-5": 0, "heading-6": 0,
      paragraph: 1, ordered: 1, bullet: 1
    });
    expect(types(document)).toEqual(["heading-1", "heading-2", "paragraph", "ordered", "bullet"]);
  });

  it("reads the numbering a body paragraph carries as the level it would be", () => {
    const document = doc([
      text("a", "一、二次根式的加减"), text("b", "（一）最简二次根式"),
      text("c", "1. 同类二次根式"), text("c1", "被开方数相同的几个最简二次根式。"), text("c2", "2. 合并的依据"), text("c3", "乘法分配律。"),
      // （1） and ① number a paragraph's points, a contents line ends in its page: none of them is a head.
      text("d", "（1）合并的方法"), text("e", "①先化简"), text("f", "第1讲 三角形的性质 1")
    ]);
    expect(chalkLeeTypeCoverage(document).suggestions.map(({ words, value, reason }) => ({ words, value, reason }))).toEqual([
      // 标题 1 是全篇的名字，「一、」从标题 2 起，往下一级一级排。
      { words: "一、二次根式的加减", value: "heading-2", reason: "「一、」开头的编号" },
      { words: "（一）最简二次根式", value: "heading-3", reason: "「（一）」开头的编号" },
      { words: "1. 同类二次根式", value: "heading-4", reason: "「1.」开头的编号" },
      { words: "2. 合并的依据", value: "heading-4", reason: "「1.」开头的编号" }
    ]);
  });

  it("gives a head the level the document's own heads written alike have", () => {
    const levels = (content: Parameters<typeof doc>[0]) => chalkLeeTypeCoverage(doc(content)).suggestions.map(({ words, value }) => [words, value]);
    expect(levels([
      heading("t", 1, "八年级数学期中试卷"), text("a", "一、选择题"), question("q"), heading("b", 3, "二、填空题"), heading("c", 3, "三、解答题"), text("d", "（一）计算")
    ])).toEqual([["一、选择题", "heading-3"], ["（一）计算", "heading-4"]]);
  });

  it("takes the first line of the paper, centred or in bold, for its name, and only when it has none", () => {
    const centered = schema.nodes.paragraph.create({ id: "t", textAlign: "center" }, schema.text("分式方程及应用"));
    const named = (content: Parameters<typeof doc>[0]) => chalkLeeTypeCoverage(doc(content)).suggestions.map(({ words, value }) => [words, value]);
    expect(named([centered, text("a", "一、知识梳理")])).toEqual([["分式方程及应用", "heading-1"], ["一、知识梳理", "heading-2"]]);
    expect(named([centered, heading("h", 1, "第三讲"), text("p", "正文一段。")])).toEqual([]);
    expect(named([schema.nodes.paragraph.create({ id: "t", textAlign: "center" }, schema.text("姓名：____ 班级：____"))])).toEqual([]);
  });

  it("never takes a numbered list, a line leading into what follows or the start of an answer for a head", () => {
    const document = doc([
      // 一行接一行的 1. 2. 3. 是列表；只有一个 1. 的也不成组；「1.步骤：」引出下面的话。
      text("a", "1. 去分母"), text("b", "2. 去括号"), text("c", "3. 移项"),
      text("d", "下面看一道题。"), text("e", "1.步骤："), text("f", "先去分母。"), text("g", "2.注意："), text("h", "检验。"),
      bold("i", "解析"), bold("j", "【答案】"), bold("k", "方法如下：")
    ]);
    expect(chalkLeeTypeCoverage(document).suggestions).toEqual([]);
  });

  it("takes a short unnumbered line in bold for a head of the section it is in, and leaves sentences alone", () => {
    const document = doc([
      heading("h1", 1, "一、二次根式"), bold("a", "学习目标"), text("a2", "解析"),
      text("b", "这就是一段完整的正文，用来告诉学生这一节要做什么。"),
      text("c", "例题3 计算下列各式的值"), text("d", "（二）课后作业")
    ]);
    expect(chalkLeeTypeCoverage(document).suggestions.map(({ words, value, reason }) => ({ words, value, reason }))).toEqual([
      // 上一节是标题 1，没有编号的小标题在它下面。
      { words: "学习目标", value: "heading-2", reason: "加粗的短行，没有句末标点" },
      // 「例题3」开头的一行是题，不是标题；有句号的一行是句子。
      { words: "（二）课后作业", value: "heading-2", reason: "「（一）」开头的编号" }
    ]);
  });

  it("counts the questions and which kind each one says it is", () => {
    const document = doc([
      question("a", 1), question("b", 2), question("c"),
      schema.nodes.box.create({ id: "box", label: "随堂练习" }, [question("d", 3), question("e")])
    ]);
    const coverage = chalkLeeTypeCoverage(document);
    expect(coverage.questions).toEqual({ total: 5, byCategory: { 1: 1, 2: 1, 3: 1 }, unset: 2 });
    expect(coverage.objects).toEqual({ box: 1, table: 0, image: 0, other: 0 });
  });

  it("names the types as the menu does", () => {
    expect(["heading-1", "heading-6", "paragraph", "ordered", "bullet"].map(type => chalkLeeBlockTypeName(type as never)))
      .toEqual(["标题 1", "标题 6", "正文", "有序列表", "无序列表"]);
  });
});
