import { getSchema, type Editor } from "@tiptap/core";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it, vi } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeStableIdExtension, chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeDeleteQuestionInTransaction } from "./extensions/questionCommands";
import { PaperWindow, paperRange } from "./paperWindow";
import { bindPaperWindow, paperSnapshot, prepareOutlineTarget } from "./paperSession";
import { snapshotChalkLeeEditorContent } from "./editing";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { closeHistory } from "@tiptap/pm/history";
import { ChalkLeeAutoNumberExtension, chalkLeeAutoNumberDecorations } from "./autoNumbers";
import { chalkLeeDocumentHasStripeChoice, chalkLeeQuestionStripes } from "./questionStripes";
import { chalkLeeQuestionTypeMark, chalkLeeQuestionTypePlugin } from "./questionTypeMarks";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions
]);
const paragraph = (id: string) => schema.nodes.paragraph.create({ id }, schema.text(id));
const question = (id: string) => schema.nodes.question.create({ id, number: { mode: "auto" } },
  schema.nodes.questionStem.create({ id: id + "-stem" }, paragraph(id + "-body")));
const original = schema.nodes.doc.create(null, [paragraph("intro"), question("a"), question("b"), paragraph("end")]);
function view(paper: PaperWindow) {
  const plugins = ChalkLeeStableIdExtension.config.addProseMirrorPlugins!.call({} as never);
  return EditorState.create({ doc: paper.visible.doc, selection: paper.localSelection(), plugins });
}
function edit(paper: PaperWindow, state: EditorState, transaction: Transaction) {
  const { transactions, state: next } = state.applyTransaction(transaction);
  paper.apply(transactions[0], transactions.slice(1));
  expect(paper.visible.doc).toBe(next.doc);
  return next;
}

describe("paper editing ranges", () => {
  it("saves one whole revision and refuses detached, stale or failed views", async () => {
    const paper = new PaperWindow(original, 1, 3);
    let state = view(paper);
    let apply!: (event: { transaction: Transaction; appendedTransactions: Transaction[] }) => void;
    const editor = {
      get state() { return state; },
      on(_name: string, listener: typeof apply) { apply = listener; }
    } as unknown as Editor;
    expect(() => paperSnapshot(editor)).toThrow("不同步");
    bindPaperWindow(editor, paper, async () => {});
    const snapshot = paperSnapshot(editor);
    const { transactions, state: next } = state.applyTransaction(state.tr.insertText("改", 3));
    state = next;
    expect(() => paperSnapshot(editor)).toThrow("不同步");
    const event = { transaction: transactions[0], appendedTransactions: transactions.slice(1) };
    apply(event);
    expect(await snapshotChalkLeeEditorContent(snapshot)).toEqual(await snapshotChalkLeeEditorContent(original));
    const latest = paperSnapshot(editor);
    expect(latest.firstChild).toBe(original.firstChild);
    expect(latest.child(1).textContent).toBe("改a-body");
    expect(latest.lastChild).toBe(original.lastChild);
    expect(() => apply(event)).toThrow(RangeError);
    expect(() => paperSnapshot(editor)).toThrow("不同步");
  });

  it("ignores late outline jumps after another click or a document change", async () => {
    const paper = new PaperWindow(original, 0, 1);
    const state = view(paper);
    const mounted = vi.fn(() => false);
    const editor = { state, view: { dom: { querySelector: mounted } }, on() {} } as unknown as Editor;
    const mount = vi.fn(async () => {});
    bindPaperWindow(editor, paper, mount);
    vi.stubGlobal("CSS", { escape: (s: string) => s });
    try {
      const first = prepareOutlineTarget(editor, "a");
      const next = prepareOutlineTarget(editor, "b");
      expect(mount).toHaveBeenLastCalledWith(original, original.child(0).nodeSize + original.child(1).nodeSize, expect.any(Function));
      mounted.mockReturnValue(true);
      expect(await first).toBe(false);
      expect(await next).toBe(true);
      expect(prepareOutlineTarget(editor, "b")).toBeUndefined();
      mounted.mockReturnValue(false);
      const pending = prepareOutlineTarget(editor, "a");
      paper.apply(state.tr.insertText("改", 1));
      expect(await pending).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps a single undo history across distant edits and restores the right selection", () => {
    const paper = new PaperWindow(original, 0, 1);
    let state = view(paper);
    state = edit(paper, state, state.tr.insertText("首", 1));
    const first = paper.doc;
    paper.show(3, 4);
    state = view(paper);
    state = edit(paper, state, state.tr.setSelection(TextSelection.create(state.doc, 2)));
    const at = paper.visible.offset + 2;
    edit(paper, state, state.tr.insertText("尾"));
    const both = paper.doc;
    expect(both.textBetween(at, at + 1)).toBe("尾");
    paper.show(1, 2);
    expect(paper.history("undo", false)).toBe(true);
    expect(paper.doc).toBe(both);
    expect(paper.history("undo")).toBe(true);
    expect(paper.doc.eq(first)).toBe(true);
    expect(paper.selection.from).toBe(at);
    expect(paper.localSelection().from).toBe(2);
    expect(paper.history("undo")).toBe(true);
    expect(paper.doc.eq(original)).toBe(true);
    expect(paper.history("redo")).toBe(true);
    expect(paper.history("redo")).toBe(true);
    expect(paper.doc.eq(both)).toBe(true);
  });

  it("restores the local caret when typing immediately into a newly shown range", () => {
    const paper = new PaperWindow(original, 0, 1);
    paper.show(3, 4);
    const state = view(paper);
    edit(paper, state, state.tr.insertText("尾"));
    expect(paper.doc.lastChild?.textContent).toBe("尾end");
    expect(paper.history("undo")).toBe(true);
    expect(paper.doc.eq(original)).toBe(true);
    expect(paper.selection.$head.index(0)).toBe(3);
    expect(paper.localSelection().from).toBe(1);
  });

  it("does not append a paragraph at an interior edge, including after continued typing", () => {
    const paper = new PaperWindow(original, 1, 3);
    let state = view(paper);
    state = edit(paper, state, state.tr.insertText("中", 3));
    edit(paper, state, state.tr.insertText("文", 4));
    expect(paper.doc.childCount).toBe(4);
    expect(paper.doc.child(1).textContent).toBe("中文a-body");
    expect(paper.doc.lastChild).toBe(original.lastChild);
    expect(paper.history("undo")).toBe(true);
    expect(paper.doc.eq(original)).toBe(true);
  });

  it("keeps the real trailing paragraph and undoes appended repairs with the edit", () => {
    const doc = schema.nodes.doc.create(null, [paragraph("intro"), question("a")]);
    const paper = new PaperWindow(doc, 1, 2), state = view(paper);
    edit(paper, state, state.tr.insertText("改", 3));
    expect(paper.doc.lastChild?.type.name).toBe("paragraph");
    expect(paper.doc.lastChild?.attrs.id).toBeTruthy();
    expect(paper.history("undo")).toBe(true);
    expect(paper.doc.eq(doc)).toBe(true);
  });

  it("maps node selections and consecutive steps at an interior boundary", () => {
    const paper = new PaperWindow(original, 1, 3);
    let state = view(paper);
    state = edit(paper, state, state.tr.setSelection(NodeSelection.create(state.doc, 0)));
    expect(paper.selection.from).toBe(original.child(0).nodeSize);
    edit(paper, state, state.tr.deleteSelection().insertText("改", 3));
    expect(paper.doc.childCount).toBe(3);
    expect(paper.doc.child(1).textContent).toBe("改b-body");
    expect(paper.doc.firstChild).toBe(original.firstChild);
    expect(paper.doc.lastChild).toBe(original.lastChild);
    expect(paper.history("undo")).toBe(true);
    expect(paper.doc.eq(original)).toBe(true);
    expect(paper.localSelection()).toBeInstanceOf(NodeSelection);
  });

  it("renumbers a fixed run beyond the visible questions, stopping at a break in the sequence", () => {
    const questions = Array.from({ length: 5000 }, (_, index) => {
      const node = question("q" + index);
      const label = String(101 + index + (index >= 4900 ? 10 : 0));
      return node.type.create({ ...node.attrs, number: { mode: "fixed", label } }, node.content);
    });
    const doc = schema.nodes.doc.create(null, [...questions, paragraph("end")]);
    const paper = new PaperWindow(doc, 2484, 2516);
    let state = view(paper);
    const pos = paperRange(state.doc, 16, 17).offset;
    state = edit(paper, state, state.tr.setSelection(NodeSelection.create(state.doc, pos)));
    const tr = state.tr;
    expect(chalkLeeDeleteQuestionInTransaction(state, tr, pos)).toBe(true);
    edit(paper, state, tr);
    const deleted = paper.doc;
    expect(deleted.childCount).toBe(5000);
    expect(deleted.child(2500).attrs.id).toBe("q2501");
    expect(deleted.child(2500).attrs.number.label).toBe("2601");
    expect(deleted.child(4898).attrs.number.label).toBe("4999");
    expect(deleted.child(4899)).toBe(doc.child(4900));
    paper.show(0, 32);
    expect(paper.history("undo")).toBe(true);
    expect(paper.doc.eq(doc)).toBe(true);
    expect(paper.history("redo")).toBe(true);
    expect(paper.doc.eq(deleted)).toBe(true);
  });

  it("continues automatic numbers and shading across ranges while deleting, typing and undoing", () => {
    const group = schema.nodes.questionGroup.create({ id: "group", number: { mode: "continue" } }, [
      schema.nodes.questionMaterial.create({ id: "material" }, paragraph("body")),
      schema.nodes.subQuestionList.create({ id: "list" }, [question("sub1"), question("sub2")])
    ]);
    const doc = schema.nodes.doc.create(null, [group, question("a"), question("b"), question("c"), paragraph("end")]);
    const paper = new PaperWindow(doc, 1, 3);
    const numbers = ChalkLeeAutoNumberExtension.config.addProseMirrorPlugins!.call({} as never)[0];
    const mount = () => EditorState.create({ doc: paper.visible.doc, plugins: [
      ...ChalkLeeStableIdExtension.config.addProseMirrorPlugins!.call({} as never), numbers
    ] });
    let state = mount();
    const check = () => {
      const { doc, offset } = paper.visible;
      const end = offset + doc.content.size;
      const expected = chalkLeeAutoNumberDecorations(paper.doc).find(offset, end)
        .filter(d => d.from >= offset && d.to <= end).map(d => [d.from - offset, d.to - offset, d.spec.autoNumber]);
      expect(numbers.getState(state).find().map((d: { from: number; to: number; spec: { autoNumber?: number } }) =>
        [d.from, d.to, d.spec.autoNumber])).toEqual(expected);
      expect(chalkLeeDocumentHasStripeChoice(doc)).toBe(true);
      expect([...chalkLeeQuestionStripes(doc)]).toEqual([...chalkLeeQuestionStripes(paper.doc)]
        .filter(([pos]) => pos >= offset && pos < end).map(([pos, flush]) => [pos - offset, flush]));
    };
    check();
    expect([...chalkLeeQuestionStripes(paper.visible.doc)]).toEqual([[0, false]]);
    const tr = state.tr;
    expect(chalkLeeDeleteQuestionInTransaction(state, tr, 0)).toBe(true);
    state = edit(paper, state, closeHistory(tr));
    check();
    state = edit(paper, state, closeHistory(state.tr));
    state = edit(paper, state, state.tr.insertText("改"));
    check();
    expect(paper.history("undo")).toBe(true);
    expect(paper.history("undo")).toBe(true);
    state = mount();
    check();
    paper.show(2, 4);
    state = mount();
    check();
  });

  it("keeps the section type when its heading is outside the range and the first visible question is deleted", () => {
    const heading = schema.nodes.heading.create({ level: 2 }, schema.text("二、判断题"));
    const doc = schema.nodes.doc.create(null, [heading, question("a"), question("b"), question("c"), paragraph("end")]);
    const full = EditorState.create({ doc, plugins: [chalkLeeQuestionTypePlugin()] });
    const expected = chalkLeeQuestionTypeMark(full, "c");
    expect(expected?.type).toBe("判断题");
    const paper = new PaperWindow(doc, 2, 4);
    const state = EditorState.create({ doc: paper.visible.doc, plugins: [
      ...ChalkLeeStableIdExtension.config.addProseMirrorPlugins!.call({} as never), chalkLeeQuestionTypePlugin()
    ] });
    expect(chalkLeeQuestionTypeMark(state, "c")).toEqual(expected);
    const tr = state.tr;
    expect(chalkLeeDeleteQuestionInTransaction(state, tr, 0)).toBe(true);
    const next = edit(paper, state, tr);
    expect(chalkLeeQuestionTypeMark(next, "c")).toEqual(expected);
    expect(chalkLeeQuestionTypeMark(next, "b")).toBeNull();
  });

  it.each(["", "例"])("renumbers a fixed run (prefix %j) after deleting a group and typing in the next question", prefix => {
    const fixed = (n: number) => ({ mode: "fixed", label: prefix + n });
    const item = (n: number) => {
      const q = question("q" + n);
      return q.type.create({ ...q.attrs, number: fixed(n) }, q.content);
    };
    const group = schema.nodes.questionGroup.create({ id: "group", number: fixed(2) }, [
      schema.nodes.questionMaterial.create({ id: "material" }, paragraph("body")),
      schema.nodes.subQuestionList.create({ id: "list" }, [question("sub")])
    ]);
    const doc = schema.nodes.doc.create(null, [
      item(1), group, ...Array.from({ length: 28 }, (_, i) => item(i + 3)), item(40), paragraph("end")
    ]);
    const paper = new PaperWindow(doc, 1, 5);
    let state = EditorState.create({ doc: paper.visible.doc, plugins: [chalkLeeFixedNumberRunsPlugin()] });
    const tr = state.tr;
    expect(chalkLeeDeleteQuestionInTransaction(state, tr, 0)).toBe(true);
    state = edit(paper, state, closeHistory(tr));
    const deleted = paper.doc;
    for (let i = 1; i <= 28; i++) {
      expect(deleted.child(i).attrs.number).toEqual(fixed(i + 1));
      expect(deleted.child(i).content.eq(doc.child(i + 1).content)).toBe(true);
    }
    expect(deleted.child(29)).toBe(doc.child(30));
    state = edit(paper, state, closeHistory(state.tr));
    edit(paper, state, state.tr.insertText("试写"));
    const written = paper.doc;
    expect(written.child(1).textContent).toBe("试写q3-body");
    paper.show(25, 30);
    for (const [cmd, expected] of [["undo", deleted], ["undo", doc], ["redo", deleted], ["redo", written]] as const) {
      expect(paper.history(cmd)).toBe(true);
      expect(paper.doc.eq(expected)).toBe(true);
    }
  });

  it("repairs duplicate IDs on the first edit and again after a structural paste", () => {
    const plugins = ChalkLeeStableIdExtension.config.addProseMirrorPlugins!.call({} as never);
    const repeated = paragraph("text");
    let state = EditorState.create({ doc: schema.nodes.doc.create(null, [repeated, repeated]), plugins });
    state = state.apply(state.tr.insertText("先", 1));
    expect(state.doc.child(1).attrs.id).not.toBe("text");
    const repaired = state.doc.child(1).attrs.id;
    state = state.apply(state.tr.insertText("后", 2));
    state = state.apply(state.tr.delete(1, 2));
    state = state.apply(state.tr.insert(state.doc.content.size, repeated));
    expect(new Set(state.doc.content.content.map(node => node.attrs.id)).size).toBe(3);
    expect(state.doc.child(1).attrs.id).toBe(repaired);
    expect(state.doc.firstChild?.textContent).toBe("后text");
  });

  it("rejects stale and invalid ranges without publishing a partial batch", () => {
    const paper = new PaperWindow(original, 1, 2);
    const stale = view(paper).tr.insertText("旧", 3);
    paper.show(1, 2);
    const valid = view(paper).tr.insertText("新", 3);
    expect(() => paper.apply(valid, [stale])).toThrow();
    expect(() => paper.apply(stale)).toThrow();
    expect(() => paperRange(original, -1, 2)).toThrow();
    expect(() => paper.show(0, 5)).toThrow();
    expect(paper.doc).toBe(original);
    expect(paper.history("undo")).toBe(false);
  });
});
