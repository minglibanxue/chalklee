import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeBoxNode, chalkLeeFrameAsTypeTransaction } from "./extensions/boxNodes";
import { withKnowledgeDetails, withoutKnowledge } from "../../../shared/questionBank/knowledgeMarks";
import { chalkLeeKnowledgeAt, chalkLeeKnowledgeBounds, chalkLeeFrameKnowledgeTransaction, chalkLeeInsertKnowledgeTransaction, chalkLeeKnowledgeAfter, chalkLeeKnowledgeReplacePlan, chalkLeeKnowledgeDocument, chalkLeeKnowledgeInsertPlan, chalkLeeKnowledgeMarksTransaction, chalkLeeKnowledgePairTransaction, chalkLeeKnowledgePieces, chalkLeeKnowledgeSpans, chalkLeeSelectKnowledgeTransaction, chalkLeeUnframedKnowledge } from "./knowledgePieces";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions
]);
const LONG = "串联电路中电阻大的分得电压大，滑片移动时先看接入电阻的变化，再看总电流和各部分电压。";
const heading = (id: string, level: number, text: string) => schema.nodes.heading.create({ id, level }, schema.text(text));
const paragraph = (id: string, text: string) => schema.nodes.paragraph.create({ id }, schema.text(text));
const question = (id: string, stem: string, tags: string[]) => schema.nodeFromJSON({
  type: "question", attrs: { id, tags },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [{ type: "paragraph", attrs: { id: `${id}_p` }, content: [{ type: "text", text: stem }] }] }]
});

function handout() {
  const doc = schema.nodes.doc.create({}, [
    heading("title", 1, "第03讲 动态电路"),
    heading("k1", 2, "【考点一】滑动变阻器"),
    paragraph("k1p", LONG),
    question("q1", "滑片向右移动……", ["动态电路"]),
    heading("k2", 2, "【考点二】开关通断"),
    paragraph("k2p", LONG),
    paragraph("k2q", "小结：开关闭合后被短路的部分不工作。"),
    question("q2", "开关 S 闭合……", ["开关"])
  ]);
  return EditorState.create({ doc, plugins: [history()] });
}
const pieces = (state: EditorState) => chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee")
  .map(piece => [piece.id, piece.title, piece.to - piece.from + 1, piece.marked]);
const apply = (state: EditorState, change: (document: ReturnType<typeof chalkLeeKnowledgeDocument>) => ReturnType<typeof withoutKnowledge>) => {
  const next = change(chalkLeeKnowledgeDocument(state.doc, "第03讲 动态电路"));
  return state.apply(chalkLeeKnowledgeMarksTransaction(state, next!)!);
};

describe("knowledge on the paper", () => {
  it("keeps an explanation selectable across a column boundary without taking its example", () => {
    const source = handout().doc;
    const example = source.child(3);
    const run = schema.nodes.box.create({ id: "run", kind: "分栏", columns: { count: 2 } }, [source.child(2), example]);
    const doc = schema.nodes.doc.create({}, [source.child(0), source.child(1), run]);
    let state = EditorState.create({ doc, plugins: [history()] });
    const [piece] = chalkLeeKnowledgePieces(doc, "第03讲 动态电路", "");
    const [moved] = chalkLeeKnowledgeSpans(doc, chalkLeeKnowledgePieces(source, "第03讲 动态电路", ""));
    expect(moved).toEqual(piece);
    const { from, to } = chalkLeeKnowledgeBounds(doc, piece)!;
    expect(chalkLeeKnowledgeAt([piece], doc.resolve(to - 1))).toEqual(piece);
    expect(chalkLeeKnowledgeAt([piece], doc.resolve(to + 3))).toBeNull();
    const { selection } = chalkLeeSelectKnowledgeTransaction(state, piece)!;
    expect(doc.textBetween(selection.from, selection.to, "\n")).toBe(`【考点一】滑动变阻器\n${LONG}`);
    state = state.apply(state.tr.delete(from, to));
    expect(state.doc.lastChild?.lastChild?.eq(example)).toBe(true);
    expect(state.doc.lastChild?.attrs.columns).toEqual({ count: 2 });
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(doc)).toBe(true);
  });

  it("keeps a columned lesson and its example when framing other explanations", () => {
    const source = handout().doc;
    const run = schema.nodes.box.create({ id: "run", kind: "分栏", columns: { count: 2 } }, [source.child(2), source.child(3)]);
    const doc = schema.nodes.doc.create({}, [source.child(0), source.child(1), run, ...source.content.content.slice(4)]);
    const state = EditorState.create({ doc });
    const changed = state.apply(chalkLeeFrameKnowledgeTransaction(state, "第03讲", "物理/第03讲.chalklee")!);
    expect(changed.doc.child(2).eq(run)).toBe(true);
    expect(chalkLeeKnowledgePieces(changed.doc, "第03讲", "物理/第03讲.chalklee")).toMatchObject([
      { id: "k1", lastId: "k1p" }, { kind: "知识要点" }
    ]);
  });

  it("reads and changes marks on a paragraph between other material in a column", () => {
    const marked = schema.nodes.paragraph.create({ id: "p", knowledge: { title: "变化", lastBlockId: "p" } }, schema.text(LONG));
    const run = schema.nodes.box.create({ id: "run", kind: "分栏", columns: { count: 2 } }, [paragraph("before", "导入"), marked, paragraph("after", "练习")]);
    const doc = schema.nodes.doc.create({ runtimeMetadata: { knowledgeMarked: true } }, [run]);
    let state = EditorState.create({ doc, plugins: [history()] });
    state = apply(state, paper => withKnowledgeDetails(paper, "", "p", { title: "电路变化", tags: ["电阻"] }));
    const [piece] = chalkLeeKnowledgePieces(state.doc, "讲义", "");
    expect(piece).toMatchObject({ id: "p", ownTitle: "电路变化", tags: ["电阻"], fromInner: 1, toInner: 1 });
    const { selection } = chalkLeeSelectKnowledgeTransaction(state, piece)!;
    expect(state.doc.textBetween(selection.from, selection.to)).toBe(LONG);
    expect(chalkLeeKnowledgeAt([piece], state.doc.resolve(2))).toBeNull();
    const removed = apply(state, paper => withoutKnowledge(paper, "", "p"));
    expect(removed.doc.firstChild?.child(1).attrs.knowledge).toBeNull();
    expect(removed.doc.textContent).toBe(doc.textContent);
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(doc)).toBe(true);
  });

  it("finds the knowledge as the question bank does, and selects all of a piece's text", () => {
    const state = handout();
    expect(pieces(state)).toEqual([["k1", "【考点一】滑动变阻器", 2, false], ["k2", "【考点二】开关通断", 3, false]]);
    const [first] = chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee");
    const selected = state.apply(chalkLeeSelectKnowledgeTransaction(state, first)!);
    expect(selected.doc.textBetween(selected.selection.from, selected.selection.to, "\n")).toBe(`【考点一】滑动变阻器\n${LONG}`);
  });

  it("renames and takes off knowledge by hand in steps the teacher undoes, keeping the words", () => {
    let state = handout();
    state = apply(state, document => withKnowledgeDetails(document, "物理/第03讲.chalklee", "k2", { title: "短路", tags: ["短路"] }));
    expect(chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "").find(piece => piece.id === "k2")).toMatchObject({ title: "短路", ownTitle: "短路", tags: ["短路"], ownTags: true });
    state = apply(state, document => withoutKnowledge(document, "物理/第03讲.chalklee", "k1"));
    expect(pieces(state).map(([id]) => id)).toEqual(["k2"]);
    expect(state.doc.textContent).toBe(handout().doc.textContent);

    // Each change one step back, down to the paper found by its headings again.
    const back = () => undo(state, transaction => { state = state.apply(transaction); });
    back();
    expect(pieces(state).map(([id]) => id)).toEqual(["k1", "k2"]);
    back();
    expect(pieces(state)).toEqual([["k1", "【考点一】滑动变阻器", 2, false], ["k2", "【考点二】开关通断", 3, false]]);
    expect((state.doc.attrs.runtimeMetadata as { knowledgeMarked?: boolean } | null)?.knowledgeMarked ?? false).toBe(false);
  });

  it("is a block of a kind of knowledge too, empty or taken out of the question bank as well, but not 学习目标", () => {
    const block = (id: string, kind: string, words: string, attrs: Record<string, unknown> = {}) =>
      schema.nodes.box.create({ id, kind, ...attrs }, words ? paragraph(`${id}p`, words) : schema.nodes.paragraph.create({ id: `${id}p` }));
    const doc = schema.nodes.doc.create({ runtimeMetadata: { knowledgeMarked: true } }, [
      heading("h", 2, "要点梳理"), block("a", "方法", "遇中点，倍长中线。"), block("out", "注意", "别漏掉负根。", { knowledge: { removed: true } }),
      block("new", "记忆口诀", ""), block("goal", "学习目标", "掌握内角和定理。")
    ]);
    const spans = chalkLeeKnowledgeSpans(doc, chalkLeeKnowledgePieces(doc, "讲义", "讲义.chalklee"));
    expect(spans.map(span => [span.id, span.kind, span.unlisted ?? null])).toEqual([["a", "方法", null], ["out", "注意", "removed"], ["new", "记忆口诀", "empty"]]);
  });

  it("follows its blocks as the paper changes, until they are gone", () => {
    let state = handout();
    const found = chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "");
    state = state.apply(state.tr.insert(0, paragraph("new", "新加的一段")));
    expect(chalkLeeKnowledgeSpans(state.doc, found).map(span => [span.id, span.from, span.to])).toEqual([["k1", 2, 3], ["k2", 5, 7]]);
    let start = 0;
    state.doc.forEach((node, offset) => { if (node.attrs.id === "k1") start = offset; });
    state = state.apply(state.tr.delete(start, start + state.doc.nodeAt(start)!.nodeSize));
    expect(chalkLeeKnowledgeSpans(state.doc, found).map(span => span.id)).toEqual(["k2"]);
  });

  it("puts knowledge into a document found by its headings as one piece, keeping the others as they were, in one step", () => {
    let state = handout();
    const before = state.doc;
    let position = 0;
    state.doc.forEach((node, offset) => { if (node.attrs.id === "k2") position = offset; });
    const plan = chalkLeeKnowledgeInsertPlan(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee", position);
    // Beside 考点一, a piece of knowledge, at its level.
    expect(plan.level).toBe(2);
    const inserted = [
      schema.nodes.heading.create({ id: "n1", level: 2, knowledge: { title: "串联分压", tags: ["串联电路"], lastBlockId: "n2" } }, schema.text("串联分压")),
      paragraph("n2", LONG)
    ];
    state = state.apply(chalkLeeInsertKnowledgeTransaction(state, position, position, inserted, plan.marks));
    // It ends where it was put in, named and tagged as in the library; the found pieces keep their ranges as marks.
    expect(pieces(state)).toEqual([["k1", "【考点一】滑动变阻器", 2, true], ["n1", "串联分压", 2, true], ["k2", "【考点二】开关通断", 3, true]]);
    expect(chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee").find(piece => piece.id === "n1")!.tags).toEqual(["串联电路"]);
    expect(state.doc.attrs.runtimeMetadata?.knowledgeMarked).toBe(true);
    // One undo takes it out and leaves the paper unmarked as before.
    let undone = state;
    undo(undone, tr => { undone = undone.apply(tr); });
    expect(undone.doc.eq(before)).toBe(true);
  });

  it("puts the basket's pieces and questions in together, each piece kept by its own mark, in one step", () => {
    let state = handout();
    const before = state.doc;
    let position = 0;
    state.doc.forEach((node, offset) => { if (node.attrs.id === "k2") position = offset; });
    const plan = chalkLeeKnowledgeInsertPlan(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee", position);
    const inserted = [
      schema.nodes.heading.create({ id: "n1", level: 2, knowledge: { title: "串联分压", lastBlockId: "n1p" } }, schema.text("串联分压")),
      paragraph("n1p", LONG),
      question("nq", "两电阻串联……", ["串联电路"]),
      schema.nodes.heading.create({ id: "n2", level: 2, knowledge: { lastBlockId: "n2p" } }, schema.text("并联分流")),
      paragraph("n2p", LONG)
    ];
    state = state.apply(chalkLeeInsertKnowledgeTransaction(state, position, position, inserted, plan.marks));
    expect(pieces(state).map(([id]) => id)).toEqual(["k1", "n1", "n2", "k2"]);
    expect(chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee").find(piece => piece.id === "n1")!.lastId).toBe("n1p");
    let undone = state;
    undo(undone, tr => { undone = undone.apply(tr); });
    expect(undone.doc.eq(before)).toBe(true);
  });

  it("puts the caret for 配题 in the last question after a piece, or at its end when none follows", () => {
    const state = handout();
    const [first] = chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee");
    const paired = chalkLeeKnowledgePairTransaction(state, first);
    expect(paired.after).toBe("q1");
    expect(paired.transaction.selection.$from.node(1).attrs.id).toBe("q1");
    const bare = EditorState.create({ doc: schema.nodes.doc.create({}, [heading("title", 1, "讲义"), heading("k", 2, "考点"), paragraph("kp", LONG), heading("next", 2, "下一节")]) });
    const [piece] = chalkLeeKnowledgePieces(bare.doc, "讲义", "讲义.chalklee");
    const alone = chalkLeeKnowledgePairTransaction(bare, piece);
    expect(alone.after).toBeNull();
    expect(alone.transaction.selection.$from.parent.attrs.id).toBe("kp");
  });

  it("puts another piece in place of one as one step, its examples after it and the other pieces kept", () => {
    let state = handout();
    const before = state.doc;
    const [first] = chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee");
    const plan = chalkLeeKnowledgeReplacePlan(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee", first)!;
    // At the level of the heading it takes the place of.
    expect(plan.level).toBe(2);
    expect(Object.keys(plan.marks)).toEqual(["k2"]);
    const inserted = [
      schema.nodes.heading.create({ id: "n1", level: 2, knowledge: { title: "串联分压", tags: ["串联电路"], lastBlockId: "n2" } }, schema.text("串联分压")),
      paragraph("n2", LONG)
    ];
    state = state.apply(chalkLeeInsertKnowledgeTransaction(state, plan.from, plan.to, inserted, plan.marks));
    expect(pieces(state)).toEqual([["n1", "串联分压", 2, true], ["k2", "【考点二】开关通断", 3, true]]);
    const ids: string[] = [];
    state.doc.forEach(node => ids.push(String(node.attrs.id)));
    expect(ids).toEqual(["title", "n1", "n2", "q1", "k2", "k2p", "k2q", "q2"]);
    let undone = state;
    undo(undone, tr => { undone = undone.apply(tr); });
    expect(undone.doc.eq(before)).toBe(true);
  });

  it("puts knowledge past a piece and its examples rather than into it", () => {
    const state = handout();
    const [first, second] = chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee");
    expect(chalkLeeKnowledgeAfter(state.doc, first)).toBe("q1");
    expect(chalkLeeKnowledgeAfter(state.doc, second)).toBe("q2");
    const bare = EditorState.create({ doc: schema.nodes.doc.create({}, [heading("title", 1, "讲义"), heading("k", 2, "考点"), paragraph("kp", LONG), heading("next", 2, "下一节")]) });
    const [piece] = chalkLeeKnowledgePieces(bare.doc, "讲义", "讲义.chalklee");
    expect(chalkLeeKnowledgeAfter(bare.doc, piece)).toBe("kp");
  });

  const marked = (id: string, level: number, text: string, knowledge: Record<string, unknown>) => schema.nodes.heading.create({ id, level, knowledge }, schema.text(text));
  const blank = (id: string) => schema.nodes.paragraph.create({ id });
  const picture = (id: string, layout = "block") => schema.nodes.image.create({ id, assetId: "a", layout });
  /** As version 0.6 marked a handout: each piece from its heading to a last block. */
  function older(attrs: Record<string, unknown> = {}) {
    const doc = schema.nodes.doc.create({ runtimeMetadata: { year: null, grade: 9, note: null, citation: null, subject: "数学", knowledgeMarked: true }, ...attrs }, [
      heading("title", 1, "第16讲 相似模型"),
      marked("a", 2, "知识点1 斜射影", { lastBlockId: "a3", title: "斜射影相似", tags: ["相似三角形", "九年级"] }), paragraph("a1", "条件：公共角与一组等角"), paragraph("a2", "结论：两个三角形相似"), blank("a3"),
      question("q1", "求证……", []),
      marked("b", 2, "专题二 一线三等角", { lastBlockId: "b" }),
      marked("c", 3, "考点1 三个等角", { lastBlockId: "c1" }), picture("c1"),
      marked("d", 3, "归纳", { lastBlockId: "d2" }), paragraph("d1", "先找等角"), schema.nodes.box.create({ id: "d2", label: "易错提醒" }, [paragraph("d2p", "别漏掉对应关系")]),
      marked("e", 3, "考点2 旋转", { lastBlockId: "e1" }), picture("e1", "wrap-left"),
      marked("f", 4, "知识点2 条件", { lastBlockId: "f2" }), picture("f1", "wrap-left"), paragraph("f2", "条件：两组边成比例"),
      question("q2", "求长……", [])
    ]);
    return EditorState.create({ doc, plugins: [history()] });
  }
  const listed = (state: EditorState) => chalkLeeKnowledgePieces(state.doc, "第16讲", "数学/第16讲.chalklee");
  const tops = (state: EditorState) => { const out: string[] = []; state.doc.forEach(node => out.push(node.type.name === "box" ? `${node.attrs.kind}(${Array.from({ length: node.childCount }, (_, at) => node.child(at).attrs.id)})` : node.attrs.id)); return out; };

  it("frames older knowledge where it stands, headings outside, names and knowledge points kept, in one step", () => {
    const before = older();
    // A heading with nothing under it has nothing to frame, nor one over a picture the next words run round.
    expect(chalkLeeUnframedKnowledge(before.doc, chalkLeeKnowledgeSpans(before.doc, listed(before))).map(piece => piece.id)).toEqual(["a", "c", "d", "f"]);
    const caret = before.apply(before.tr.setSelection(TextSelection.create(before.doc, 25)));
    const after = caret.apply(chalkLeeFrameKnowledgeTransaction(caret, "第16讲", "数学/第16讲.chalklee")!);
    after.doc.check();
    expect(tops(after)).toEqual(["title", "a", "知识要点(a1,a2)", "a3", "q1", "b", "c", "知识要点(c1)", "d", "知识要点(d1)", "易错提醒(d2p)", "e", "e1", "f", "知识要点(f1,f2)", "q2"]);
    expect(after.selection.$from.parent.attrs.id).toBe(caret.selection.$from.parent.attrs.id);
    expect(after.selection.$from.parentOffset).toBe(caret.selection.$from.parentOffset);
    expect(listed(after).map(piece => [piece.title, piece.kind, piece.ownTags, piece.grades])).toEqual([
      ["斜射影相似", "知识要点", true, [9]], ["考点1 三个等角", "知识要点", false, []], ["归纳", "知识要点", false, []], ["归纳", "易错提醒", false, []], ["知识点2 条件", "知识要点", false, []]]);
    after.doc.forEach(node => { if (node.type.name !== "box") expect(node.attrs.knowledge ?? null).toBeNull(); });
    // Seen on the paper: a light fill is added where the document has no style of its own for it.
    expect(after.doc.child(2).attrs).toMatchObject({ styleRef: "box.preset-shade", label: "" });
    expect(after.doc.attrs.runtimeLayout.boxStyles["box.preset-shade"].backgroundColor).toBeTruthy();
    expect(chalkLeeUnframedKnowledge(after.doc, chalkLeeKnowledgeSpans(after.doc, listed(after)))).toEqual([]);
    expect(chalkLeeFrameKnowledgeTransaction(after, "第16讲", "数学/第16讲.chalklee")).toBeNull();
    let back = after;
    undo(back, tr => { back = back.apply(tr); });
    expect(back.doc.eq(before.doc)).toBe(true);
  });

  it("frames knowledge found by its headings too, and reads only the blocks from then on", () => {
    const before = handout();
    const after = before.apply(chalkLeeFrameKnowledgeTransaction(before, "第03讲 动态电路", "物理/第03讲.chalklee")!);
    expect(tops(after)).toEqual(["title", "k1", "知识要点(k1p)", "q1", "k2", "知识要点(k2p,k2q)", "q2"]);
    expect(after.doc.attrs.runtimeMetadata.knowledgeMarked).toBe(true);
    expect(pieces(after).map(piece => piece[1])).toEqual(["【考点一】滑动变阻器", "【考点二】开关通断"]);
  });

  const framed = (state: EditorState, from: string, to: string, kind: string) => {
    let start = 0, end = 0;
    state.doc.forEach((node, position) => { if (node.attrs.id === from) start = position + 1; if (node.attrs.id === to) end = position + node.nodeSize - 1; });
    const chosen = state.apply(state.tr.setSelection(TextSelection.create(state.doc, start, end)));
    return chosen.apply(chalkLeeFrameAsTypeTransaction(chosen, kind)!);
  };

  it("keeps the name and knowledge points of older knowledge whose words are framed by hand, and does not list it twice", () => {
    for (const from of ["a", "a1"]) {
      const after = framed(older(), from, "a2", "知识要点");
      expect(tops(after).slice(0, 5)).toEqual(["title", "a", "知识要点(a1,a2)", "a3", "q1"]);
      expect(after.doc.child(1).attrs.knowledge).toBeNull();
      expect(after.doc.child(2).attrs.knowledge).toEqual({ title: "斜射影相似", tags: ["相似三角形", "九年级"] });
      expect(listed(after).map(piece => piece.title)).toEqual(["斜射影相似", "专题二 一线三等角", "考点1 三个等角", "归纳", "考点2 旋转", "知识点2 条件"]);
    }
    // A picture the words framed run round, left outside, is no piece by itself.
    const beside = framed(older(), "f2", "f2", "知识要点");
    expect([beside.doc.child(14).attrs.id, beside.doc.child(14).attrs.knowledge]).toEqual(["f", null]);
    // With words left outside, they stay the piece under its name, and the block has its knowledge points.
    const part = framed(older(), "a2", "a2", "方法");
    expect(part.doc.child(1).attrs.knowledge).toEqual({ lastBlockId: "a3", title: "斜射影相似", tags: ["相似三角形", "九年级"] });
    expect(part.doc.child(3).attrs.knowledge).toEqual({ tags: ["相似三角形", "九年级"] });
    // 学习目标 is no knowledge, so neither is what was one and is it now.
    const goal = framed(older(), "a1", "a3", "学习目标");
    expect([goal.doc.child(1).attrs.knowledge, goal.doc.child(2).attrs.knowledge]).toEqual([null, null]);
    expect(listed(goal).map(piece => piece.title)).not.toContain("斜射影相似");
  });
});
