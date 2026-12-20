import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors, type ChalkLeeBlockNode, type ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../document/newDocument";
import { knowledgeItemsByHeadings, knowledgeKindForTitle, withKnowledgeBlocks, withKnowledgeBlocksOf } from "./knowledgeBlocks";
import { extractKnowledgeEntries } from "./knowledge";

const p = (id: string, text = "") => ({ type: "paragraph", attrs: { id }, ...(text ? { content: [{ type: "text", text }] } : {}) });
const h = (id: string, level: number, text: string) => ({ type: "heading", attrs: { id, level }, content: [{ type: "text", text }] });
const q = (id: string) => ({ type: "question", attrs: { id, kind: "solution", number: { mode: "auto" } }, content: [{ type: "questionStem", attrs: { id: `${id}_region` }, content: [p(`${id}_stem`, "求值")] }] });
const box = (id: string, words: string, label?: string) => ({ type: "box", attrs: { id, ...(label === undefined ? {} : { label }) }, content: [p(`${id}_p`, words)] });
function paper(...blocks: unknown[]): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument("三角形");
  delete document.metadata.knowledgeMarked;
  document.content.content = blocks as ChalkLeeBlockNode[];
  return document;
}
const shape = (document: ChalkLeeDocument) => (document.content.content as any[]).map(node => node.type === "box"
  ? `${node.attrs.id}=${node.attrs.kind ?? "-"}/${node.attrs.label ?? "-"}(${node.content.map((child: any) => child.attrs?.id)})` : node.attrs.id);

describe("explanations set as blocks of knowledge", () => {
  it("puts the words between headings and questions in blocks, headings, questions and empty lines staying outside", () => {
    const made = withKnowledgeBlocks(paper(h("h1", 1, "三角形的性质"), p("e1"), p("a", "内角和为 180°"), p("b", "外角等于不相邻两内角的和"), p("e2"), h("h2", 2, "方法提炼"), p("c", "见中点想中线"), q("q1"), p("d", "课堂小结")),
      [{ id: "h1", lastBlockId: "c", title: "三角形的内角和", tags: ["内角和"] }]);
    expect(shape(made)).toEqual(["h1", "e1", "a_knowledge=知识要点/(a,b)", "e2", "h2", "c_knowledge=知识要点/(c)", "q1", "d"]);
    const [first, second] = (made.content.content as any[]).filter(node => node.type === "box");
    // The piece's name is its first block's; one under a heading of its own goes by that.
    expect(first.attrs.knowledge).toEqual({ title: "三角形的内角和", tags: ["内角和"] });
    expect(second.attrs.knowledge).toEqual({ tags: ["内角和"] });
    expect(made.metadata.knowledgeMarked).toBe(true);
    expect(chalkLeeSchemaErrors(made)).toEqual([]);
    expect(extractKnowledgeEntries(made, { path: "", relativePath: "", documentTitle: "三角形" }).map(entry => [entry.knowledgeId, entry.title])).toEqual([["a_knowledge", "三角形的内角和"], ["c_knowledge", "方法提炼"]]);
  });

  it("leaves a picture standing alone where it is, as a section's title drawn as one", () => {
    const bar = { type: "paragraph", attrs: { id: "bar" }, content: [{ type: "imageInline", attrs: { id: "bar_image", assetId: "a", widthPt: 340 } }] };
    const made = withKnowledgeBlocks(paper(h("h1", 1, "性质"), bar, box("b1", "内角和为 180°"), { ...bar, attrs: { id: "bar2" } }, q("q1")), [{ id: "h1", lastBlockId: "bar2" }]);
    expect(shape(made)).toEqual(["h1", "bar", "b1=知识要点/(b1_p)", "bar2", "q1"]);
  });

  it("prints the name of a block whose style draws nothing to see it by", () => {
    const document = paper(h("h1", 1, "性质"), p("a", "内角和为 180°"));
    document.appearance.boxStyles = { "box.plain": { frame: { label: "要点" } } };
    expect(shape(withKnowledgeBlocks(document, [{ id: "h1", lastBlockId: "a" }]))).toEqual(["h1", "a_knowledge=知识要点/知识要点(a)"]);
    document.appearance.boxStyles["box.plain"].backgroundColor = "#eeeeee";
    expect(shape(withKnowledgeBlocks(document, [{ id: "h1", lastBlockId: "a" }]))).toEqual(["h1", "a_knowledge=知识要点/(a)"]);
  });

  it("keeps a frame of the original as the block, its kind by the title it prints", () => {
    const made = withKnowledgeBlocks(paper(h("h1", 1, "要点"), box("b1", "内角和为 180°"), box("b2", "大角对大边", "考点一 边角关系"), box("b3", "别漏解", "易错警示"),
      box("b4", "山上路窄", "记忆口诀"), q("q1"), box("b5", "左脚先迈", "记忆口诀"), box("b6", "会用性质", "学习目标"), box("b7", "阅读后回答")),
    [{ id: "h1", lastBlockId: "b4" }]);
    expect(shape(made)).toEqual(["h1", "b1=知识要点/(b1_p)", "b2=知识要点/考点一 边角关系(b2_p)", "b3=易错警示/易错警示(b3_p)", "b4=记忆口诀/记忆口诀(b4_p)", "q1",
      // Named no piece: one whose title is a kind of knowledge is knowledge still, 学习目标 and a framed passage are 正文.
      "b5=记忆口诀/记忆口诀(b5_p)", "b6=-/学习目标(b6_p)", "b7=说明/(b7_p)"]);
    expect(made.appearance.boxStyles ?? {}).not.toHaveProperty("box.preset-shade");
    expect(["方法总结", "知识要点和基本方法", "温馨提示", "三角形的性质"].map(title => knowledgeKindForTitle(title))).toEqual(["方法总结", "知识要点", "温馨提示", "知识要点"]);
  });

  it("takes a frame no heading leads into for an explanation by its words, not how to answer a paper or a word list", () => {
    const document = paper(box("b1", "1. 基本图形是指结论化的图形，或称图形化的公式，常有如下几种"), box("b2", "答题前先写好姓名，选择题用铅笔填涂，考试时间 90 分钟"), box("b3", "ask, take, look, listen"), box("b4", "动能的定义：物体由于运动而具有的能叫做动能，速度越大动能越大", "学习目标"), q("q1"));
    expect(knowledgeItemsByHeadings(document, "")).toEqual([{ id: "b1", lastBlockId: "b1" }]);
  });

  it("sets a copy read again with the blocks its first version has, whatever ids its words came back with", () => {
    const first = withKnowledgeBlocks(paper(h("h1", 1, "性质"), p("a", "三角形内角和为 180 度"), p("b", "外角等于不相邻两个内角的和"), q("q1"), p("c", "课后想一想，为什么")), [{ id: "h1", lastBlockId: "b" }], { marks: false });
    expect(shape(withKnowledgeBlocksOf(paper(h("x1", 1, "性质"), p("x2", "三角形内角和为 180 度"), p("x3", "外角等于不相邻的两个内角的和"), q("x4"), p("x5", "课后想一想，为什么")), first)))
      .toEqual(["x1", "a_knowledge=知识要点/(x2)", "x3", "x4", "x5"]);
    expect(shape(withKnowledgeBlocksOf(paper(h("h1", 1, "性质"), p("a", "改过的字"), p("b", "外角"), q("q1")), first))).toEqual(["h1", "a_knowledge=知识要点/(a,b)", "q1"]);
    const plain = paper(p("z", "没有讲解"));
    expect(withKnowledgeBlocksOf(plain, first)).toBe(plain);
  });
});
