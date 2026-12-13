import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { withKnowledgeDetails, withKnowledgeRange, withoutKnowledge } from "../../../shared/questionBank/knowledgeMarks";
import { chalkLeeInsertKnowledgeTransaction, chalkLeeKnowledgeAfter, chalkLeeKnowledgeReplacePlan, chalkLeeKnowledgeDocument, chalkLeeKnowledgeInsertPlan, chalkLeeKnowledgeMarksTransaction, chalkLeeKnowledgePairTransaction, chalkLeeKnowledgePieces, chalkLeeKnowledgeSelection, chalkLeeKnowledgeSpans, chalkLeeSelectKnowledgeTransaction } from "./knowledgePieces";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions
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
  it("finds the knowledge as the question bank does, and selects all of a piece's text", () => {
    const state = handout();
    expect(pieces(state)).toEqual([["k1", "【考点一】滑动变阻器", 2, false], ["k2", "【考点二】开关通断", 3, false]]);
    const [first] = chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "物理/第03讲.chalklee");
    const selected = state.apply(chalkLeeSelectKnowledgeTransaction(state, first)!);
    expect(selected.doc.textBetween(selected.selection.from, selected.selection.to, "\n")).toBe(`【考点一】滑动变阻器\n${LONG}`);
  });

  it("marks, renames and takes off knowledge by hand in steps the teacher undoes, keeping the words", () => {
    let state = handout();
    const starts: number[] = [];
    state.doc.forEach((_node, offset) => starts.push(offset));
    // Words inside one paragraph are not a piece to make.
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, starts[6] + 1, starts[6] + 5)));
    expect(chalkLeeKnowledgeSelection(state)).toBeNull();
    // Selecting 考点二's explanation and 小结 and making them knowledge: 考点二's heading now ends before them, and the
    // paper is marked, keeping 考点一 as it was found.
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, starts[5] + 1, starts[6] + 5)));
    const selection = chalkLeeKnowledgeSelection(state)!;
    expect(selection).toMatchObject({ firstId: "k2p", lastId: "k2q", from: 5, to: 6 });
    state = apply(state, document => withKnowledgeRange(document, "物理/第03讲.chalklee", selection.firstId, selection.lastId));
    expect(pieces(state)).toEqual([["k1", "【考点一】滑动变阻器", 2, true], ["k2", "【考点二】开关通断", 1, true], ["k2p", `${LONG.slice(0, 24)}…`, 2, true]]);
    // A selection over a question cannot be knowledge.
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, starts[2] + 1, starts[4] + 3)));
    expect(chalkLeeKnowledgeSelection(state)).toBeNull();
    // Dragged on to the first place in the question after it, it ends before that question.
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, starts[1] + 1, starts[3] + 3)));
    expect(chalkLeeKnowledgeSelection(state)).toMatchObject({ firstId: "k1", lastId: "k1p" });

    state = apply(state, document => withKnowledgeDetails(document, "物理/第03讲.chalklee", "k2p", { title: "短路", tags: ["短路"] }));
    expect(chalkLeeKnowledgePieces(state.doc, "第03讲 动态电路", "").find(piece => piece.id === "k2p")).toMatchObject({ title: "短路", ownTitle: "短路", tags: ["短路"], ownTags: true });
    state = apply(state, document => withoutKnowledge(document, "物理/第03讲.chalklee", "k1"));
    expect(pieces(state).map(([id]) => id)).toEqual(["k2", "k2p"]);
    expect(state.doc.textContent).toBe(handout().doc.textContent);

    // Each change one step back, down to the paper found by its headings again.
    const back = () => undo(state, transaction => { state = state.apply(transaction); });
    back();
    expect(pieces(state).map(([id]) => id)).toEqual(["k1", "k2", "k2p"]);
    back();
    back();
    expect(pieces(state)).toEqual([["k1", "【考点一】滑动变阻器", 2, false], ["k2", "【考点二】开关通断", 3, false]]);
    expect((state.doc.attrs.runtimeMetadata as { knowledgeMarked?: boolean } | null)?.knowledgeMarked ?? false).toBe(false);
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

  it("offers a box selected whole as itself, not with the block after it", () => {
    const doc = schema.nodes.doc.create({}, [heading("title", 1, "讲义"), schema.nodes.box.create({ id: "box" }, paragraph("bp", LONG)), schema.nodes.paragraph.create({ id: "after" })]);
    let state = EditorState.create({ doc });
    let at = 0;
    state.doc.forEach((node, offset) => { if (node.attrs.id === "box") at = offset; });
    state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, at)));
    expect(chalkLeeKnowledgeSelection(state)).toMatchObject({ firstId: "box", lastId: "box", from: 1, to: 1 });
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
});
