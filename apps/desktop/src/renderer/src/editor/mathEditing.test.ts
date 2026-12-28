import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { describe, expect, it } from "vitest";
import { ChalkLeeBlockMathNode, ChalkLeeDocumentNode, ChalkLeeInlineMathNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions, insertChalkLeeParagraphAtGap } from "./extensions/questionNodes";
import { chalkLeeInlineMathEditingKey, chalkLeeInlineMathEditingPlugin, chalkLeeInlineMathSelectedSource } from "./inlineMathEditing";
import { chalkLeeInlineMathKeyAction, chalkLeeMathCommitTransaction, chalkLeeMathEditorKeyAction, chalkLeeMathTarget, mapChalkLeeMathTarget, readChalkLeeMathFieldValue, setChalkLeeMathFieldValue, writeBesideBlockFormula } from "./mathEditing";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBlockMathNode, ChalkLeeInlineMathNode, ...chalkLeeStructuralExtensions
]);
const paragraph = (text = "") => schema.nodes.paragraph.create(null, text ? schema.text(text) : undefined);
const math = (latex = "x^2") => schema.nodes.mathInline.create({ latex });
const key = (key: string, rest = {}) => ({ key, metaKey: false, ctrlKey: false, ...rest });

describe("transactional formula editing", () => {
  it("keeps selected text untouched until a nonempty formula is completed", () => {
    const doc = schema.nodes.doc.create(null, paragraph("甲乙丙"));
    const state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, 2, 3) });
    const target = chalkLeeMathTarget(state, { kind: "insert-inline" })!;
    expect(state.doc.textContent).toBe("甲乙丙");
    expect(chalkLeeMathCommitTransaction(state, target, "   ")).toBeNull();
    expect(target.bookmark.resolve(doc).toJSON()).toEqual(state.selection.toJSON());
    const transaction = chalkLeeMathCommitTransaction(state, target, "a+b")!;
    expect(transaction.doc.firstChild?.childCount).toBe(3);
    expect(transaction.doc.firstChild?.child(1).attrs.latex).toBe("a+b");
    expect(transaction.doc.textContent).toBe("甲丙");
    expect(transaction.selection.from).toBe(3);
    expect(transaction.selection.empty).toBe(true);
  });

  it("preserves inline formatting and restores the replaced text with one undo", () => {
    const bold = schema.marks.bold.create();
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, schema.text("代数式", [bold])));
    let state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, 1, 4), plugins: [history()] });
    const target = chalkLeeMathTarget(state, { kind: "insert-inline" })!;
    state = state.apply(chalkLeeMathCommitTransaction(state, target, "\\frac{1}{2}")!);
    state = state.apply(closeHistory(state.tr));
    expect(state.doc.firstChild?.firstChild?.marks[0].type.name).toBe("bold");
    expect((state.storedMarks ?? state.selection.$from.marks())[0]?.type.name).toBe("bold");
    const dispatch = (tr: Transaction) => { state = state.apply(tr); };
    expect(undo(state, dispatch)).toBe(true);
    expect(state.doc.eq(doc)).toBe(true);
    expect(redo(state, dispatch)).toBe(true);
    expect(state.doc.firstChild?.firstChild?.attrs.latex).toBe("\\frac{1}{2}");
  });

  it("returns to the end of the formula, keeping following punctuation and separate text undo", () => {
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [schema.text("已知"), math(), schema.text("，求解。") ]));
    let state = EditorState.create({ schema, doc, selection: NodeSelection.create(doc, 3), plugins: [history()] });
    const target = chalkLeeMathTarget(state, { kind: "edit", position: 3 })!;
    state = state.apply(chalkLeeMathCommitTransaction(state, target, "x^3")!);
    state = state.apply(closeHistory(state.tr));
    expect(state.selection.from).toBe(4);
    state = state.apply(state.tr.insertText("+1"));
    expect(state.doc.textContent).toBe("已知+1，求解。");
    const dispatch = (tr: Transaction) => { state = state.apply(tr); };
    undo(state, dispatch);
    expect(state.doc.nodeAt(3)?.attrs.latex).toBe("x^3");
    undo(state, dispatch);
    expect(state.doc.eq(doc)).toBe(true);
  });

  it("leaves a formula done without writing on no longer selected", () => {
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [schema.text("已知"), math(), schema.text("，求解。") ]));
    const state = EditorState.create({ schema, doc, selection: NodeSelection.create(doc, 3), plugins: [history()] });
    const target = chalkLeeMathTarget(state, { kind: "edit", position: 3 })!;
    for (const draft of ["x^3", String(doc.nodeAt(3)?.attrs.latex)]) {
      const next = state.apply(chalkLeeMathCommitTransaction(state, target, draft, false)!);
      expect(next.selection instanceof TextSelection && next.selection.from).toBe(4);
      expect(next.doc.nodeAt(3)?.attrs.latex).toBe(draft);
    }
  });

  it("inserts a block formula and a continuation paragraph inside the original question region", () => {
    const stem = schema.nodes.questionStem.create(null, paragraph("题干"));
    const answer = schema.nodes.questionAnswer.create(null, paragraph("答案保留"));
    const question = schema.nodes.question.create({ id: "q1" }, [stem, answer]);
    const doc = schema.nodes.doc.create(null, question);
    const position = 2 + stem.content.size;
    let state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, 3), plugins: [history()] });
    const target = chalkLeeMathTarget(state, { kind: "insert-block", position })!;
    state = state.apply(chalkLeeMathCommitTransaction(state, target, "a=b")!);
    expect(state.doc.firstChild?.child(0).childCount).toBe(3);
    expect(state.doc.firstChild?.child(0).child(1).type.name).toBe("blockMath");
    expect(state.selection.$from.parent.type.name).toBe("paragraph");
    expect(state.selection.$from.node(-1).type.name).toBe("questionStem");
    expect(state.doc.firstChild?.child(1).eq(answer)).toBe(true);
    undo(state, tr => { state = state.apply(tr); });
    expect(state.doc.eq(doc)).toBe(true);
  });

  it("reuses the following paragraph and preserves block alignment and id", () => {
    const formula = schema.nodes.blockMath.create({ id: "block-1", latex: "x", textAlign: "right" });
    const doc = schema.nodes.doc.create(null, [formula, paragraph("继续输入")]);
    const state = EditorState.create({ schema, doc, selection: NodeSelection.create(doc, 0) });
    const target = chalkLeeMathTarget(state, { kind: "edit", position: 0 })!;
    const transaction = chalkLeeMathCommitTransaction(state, target, "y")!;
    expect(transaction.doc.childCount).toBe(2);
    expect(transaction.doc.firstChild?.attrs).toMatchObject({ id: "block-1", latex: "y", textAlign: "right" });
    expect(transaction.selection.from).toBe(2);
  });

  it("left past one end on its own line, goes on beside the formula on that line, set and spaced as it was", () => {
    const doc = schema.nodes.doc.create(null, [paragraph("上一行"), schema.nodes.blockMath.create({ id: "block-1", latex: "x", textAlign: "right" }), paragraph("下一行")]);
    const space = { spaceBeforePt: 6.75, spaceAfterPt: 6.75 };
    for (const side of ["after", "before"] as const) {
      const state = EditorState.create({ schema, doc, selection: NodeSelection.create(doc, 5) });
      const target = chalkLeeMathTarget(state, { kind: "edit", position: 5 })!;
      const transaction = chalkLeeMathCommitTransaction(state, target, "y", true, { side, onItsLine: space })!;
      const line = transaction.doc.child(1);
      expect(line.type.name).toBe("paragraph");
      expect(line.attrs).toMatchObject({ id: "block-1", textAlign: "right", ...space });
      expect(line.childCount).toBe(1);
      expect(line.firstChild?.attrs.latex).toBe("y");
      expect(transaction.selection.$from.parent).toBe(line);
      expect(transaction.selection.$from.parentOffset).toBe(side === "after" ? 1 : 0);
    }
  });

  it("keeps the steps of a solution at the left when words are written beside them", () => {
    const latex = "\\begin{align*}x+1&=2\\\\x&=1\\end{align*}";
    const doc = schema.nodes.doc.create(null, [schema.nodes.blockMath.create({ latex, textAlign: "center" })]);
    const state = EditorState.create({ schema, doc, selection: NodeSelection.create(doc, 0) });
    const line = writeBesideBlockFormula(state.tr, 0, "after", { spaceBeforePt: 6.75, spaceAfterPt: 6.75 }).doc.firstChild;
    expect(line?.type.name).toBe("paragraph");
    expect(line?.attrs.textAlign).toBe("left");
  });

  it("finishes an unchanged formula between steps or at the end of a solution without adding a line or an undo", () => {
    const latex = "\\begin{align*}x+1&=2\\\\x&=1\\end{align*}";
    const stem = schema.nodes.questionStem.create(null, paragraph("求解"));
    const steps = [latex, " x=1 "].map(value => schema.nodes.blockMath.create({ latex: value }));
    const analysis = schema.nodes.questionAnalysis.create(null, steps);
    const doc = schema.nodes.doc.create(null, schema.nodes.question.create(null, [stem, analysis]));
    for (const [index, step] of steps.entries()) {
      const position = stem.nodeSize + 2 + index;
      const state = EditorState.create({ schema, doc, selection: NodeSelection.create(doc, position), plugins: [history()] });
      const target = chalkLeeMathTarget(state, { kind: "edit", position })!;
      const done = state.apply(chalkLeeMathCommitTransaction(state, target, step.attrs.latex)!);
      expect(done.doc.eq(doc)).toBe(true);
      expect(undo(done)).toBe(false);
      expect(done.selection.empty).toBe(true);
      expect(done.selection.from).toBe(position + step.nodeSize);
      const next = done.tr;
      expect(insertChalkLeeParagraphAtGap(next)).toBe(true);
      next.insertText("因此");
      const written = next.doc.firstChild!.lastChild!;
      expect(written.child(index + 1).textContent).toBe("因此");
      expect(written.children.filter(n => n.type.name === "blockMath")).toEqual(steps);
      let current = done.apply(next);
      expect(undo(current, tr => { current = current.apply(tr); })).toBe(true);
      expect(current.doc.eq(doc)).toBe(true);
      expect(current.selection.eq(done.selection)).toBe(true);
    }
  });

  it("does not add a paragraph or steal the current selection when applying from an outside click", () => {
    const doc = schema.nodes.doc.create(null, schema.nodes.blockMath.create({ latex: "x" }));
    const state = EditorState.create({ schema, doc });
    const target = chalkLeeMathTarget(state, { kind: "edit", position: 0 })!;
    const transaction = chalkLeeMathCommitTransaction(state, target, "y", false)!;
    expect(transaction.doc.childCount).toBe(1);
    expect(transaction.selection.from).toBe(state.selection.from);
  });

  it("tracks the original formula as content is inserted before it", () => {
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [schema.text("甲"), math(), math("z")]));
    let state = EditorState.create({ schema, doc });
    const target = chalkLeeMathTarget(state, { kind: "edit", position: 2 })!;
    const other = state.tr.insertText("前缀", 1);
    const mapped = mapChalkLeeMathTarget(target, other)!;
    state = state.apply(other);
    const transaction = chalkLeeMathCommitTransaction(state, mapped, "y")!;
    expect(transaction.doc.nodeAt(4)?.attrs.latex).toBe("y");
    expect(transaction.doc.nodeAt(5)?.attrs.latex).toBe("z");
  });

  it("abandons a deleted target and refuses to overwrite a formula changed elsewhere", () => {
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [math(), math("z")]));
    const state = EditorState.create({ schema, doc });
    const target = chalkLeeMathTarget(state, { kind: "edit", position: 1 })!;
    expect(mapChalkLeeMathTarget(target, state.tr.delete(1, 2))).toBeNull();
    const changed = state.apply(state.tr.setNodeMarkup(1, undefined, { latex: "external" }));
    expect(chalkLeeMathCommitTransaction(changed, target, "mine")).toBeNull();
  });

  it("maps the original insertion selection independently of later cursor movement", () => {
    const doc = schema.nodes.doc.create(null, [paragraph("原位置"), paragraph("其他位置")]);
    let state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, 2) });
    const target = chalkLeeMathTarget(state, { kind: "insert-inline" })!;
    const other = state.tr.insertText("前", 1);
    other.setSelection(TextSelection.create(other.doc, 7));
    const mapped = mapChalkLeeMathTarget(target, other)!;
    state = state.apply(other);
    const transaction = chalkLeeMathCommitTransaction(state, mapped, "x")!;
    expect(transaction.doc.nodeAt(3)?.attrs.latex).toBe("x");
    expect(transaction.doc.child(1).textContent).toBe("其他位置");
  });

  it("fits a new inline formula into an empty document or a selected block", () => {
    for (const doc of [schema.nodes.doc.create(), schema.nodes.doc.create(null, schema.nodes.blockMath.create({ latex: "old" }))]) {
      const state = EditorState.create({ schema, doc });
      const target = chalkLeeMathTarget(state, { kind: "insert-inline" })!;
      const transaction = chalkLeeMathCommitTransaction(state, target, "x+1")!;
      expect(transaction).not.toBeNull();
      expect(transaction.doc.firstChild?.type.name).toBe("paragraph");
      expect(transaction.doc.firstChild?.firstChild?.attrs.latex).toBe("x+1");
      expect(transaction.selection.$from.parent.type.name).toBe("paragraph");
      expect(() => transaction.doc.check()).not.toThrow();
    }
  });

  it("replaces a selection across paragraphs and restores the original structure on undo", () => {
    const doc = schema.nodes.doc.create(null, [paragraph("甲乙"), paragraph("丙丁")]);
    let state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, 2, 6), plugins: [history()] });
    const target = chalkLeeMathTarget(state, { kind: "insert-inline" })!;
    state = state.apply(chalkLeeMathCommitTransaction(state, target, "x")!);
    expect(state.doc.childCount).toBe(1);
    expect(state.doc.textContent).toBe("甲丁");
    undo(state, tr => { state = state.apply(tr); });
    expect(state.doc.eq(doc)).toBe(true);
  });
});

describe("formulas written in the line", () => {
  it("keeps a text range when extending from either edge over just the formula", () => {
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [schema.text("甲"), math(), schema.text("乙")]));
    const plugin = chalkLeeInlineMathEditingPlugin();
    const view = { editable: true } as EditorView;
    const event = { button: 0, detail: 1, shiftKey: true } as MouseEvent;
    for (const [anchor, head] of [[3, 2], [2, 3]]) {
      const state = EditorState.create({ doc, selection: TextSelection.create(doc, anchor), plugins: [plugin] });
      plugin.props.handleDOMEvents!.mousedown!.call(plugin, view, event);
      const selected = state.apply(state.tr.setSelection(NodeSelection.create(doc, 2)).setMeta("pointer", true));
      expect(selected.selection.eq(TextSelection.create(doc, anchor, head))).toBe(true);
      expect(selected.apply(selected.tr.insertText("新")).doc.textContent).toBe("甲新乙");
      plugin.props.handleDOMEvents!.mouseup!.call(plugin, view, event);
      expect(plugin.props.handleClickOn!.call(plugin, view, head, doc.nodeAt(2)!, 2, event, true)).toBe(true);
      // Escape from the formula field can still select it for the object tools.
      expect(selected.apply(selected.tr.setSelection(NodeSelection.create(doc, 2))).selection).toBeInstanceOf(NodeSelection);
    }
  });

  it("goes back to the text on the side the caret left by, and removes an emptied formula in one undo", () => {
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [schema.text("甲"), math(), schema.text("乙")]));
    let state = EditorState.create({ schema, doc, plugins: [history()] });
    const target = chalkLeeMathTarget(state, { kind: "edit", position: 2, caret: "end" })!;
    const before = chalkLeeMathCommitTransaction(state, target, "x^3", true, { side: "before" })!;
    expect(before.doc.nodeAt(2)?.attrs.latex).toBe("x^3");
    expect(before.selection.from).toBe(2);
    expect(chalkLeeMathCommitTransaction(state, target, "  ", true)).toBeNull();
    const removed = chalkLeeMathCommitTransaction(state, target, "", true, { removeEmpty: true })!;
    state = state.apply(removed);
    expect(state.doc.textContent).toBe("甲乙");
    expect(state.selection.from).toBe(2);
    let restored: EditorState = state;
    undo(state, transaction => { restored = state.apply(transaction); });
    expect(restored.doc.nodeAt(2)?.attrs.latex).toBe("x^2");
  });

  it("removes an emptied formula standing on its own line, an option it was all of keeping a line to write in", () => {
    const formula = schema.nodes.blockMath.create({ latex: "+" });
    const stem = schema.nodes.questionStem.create(null, [paragraph("甲"), formula, paragraph("乙")]);
    const options = schema.nodes.optionGroup.create(null, schema.nodes.option.create({ label: "A" }, formula));
    const doc = schema.nodes.doc.create(null, schema.nodes.question.create(null, [stem, options]));
    const formulas = (document: typeof doc) => { const found: number[] = []; document.descendants((node, position) => { if (node.type.name === "blockMath") found.push(position); }); return found; };
    let state = EditorState.create({ schema, doc, plugins: [history()] });
    for (const position of formulas(doc).reverse())
      state = state.apply(chalkLeeMathCommitTransaction(state, chalkLeeMathTarget(state, { kind: "edit", position })!, "", true, { removeEmpty: true })!);
    expect(formulas(state.doc)).toEqual([]);
    expect(() => state.doc.check()).not.toThrow();
    const [left, choices] = state.doc.firstChild!.children;
    expect(left.children.map(node => node.textContent)).toEqual(["甲", "乙"]);
    expect(choices.firstChild!.children.map(node => [node.type.name, node.childCount])).toEqual([["paragraph", 0]]);
    undo(state, transaction => { state = state.apply(transaction); });
    expect(formulas(state.doc)).toHaveLength(1);
  });

  it("shows the field in the formula's place and follows edits elsewhere", () => {
    const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [schema.text("甲"), math(), schema.text("乙")]));
    let state = EditorState.create({ schema, doc, plugins: [chalkLeeInlineMathEditingPlugin()] });
    const element = {} as HTMLElement;
    state = state.apply(state.tr.setMeta(chalkLeeInlineMathEditingKey, { key: "k", position: 2, editing: true, replaced: null, element }));
    state = state.apply(state.tr.insertText("前", 1));
    expect(chalkLeeInlineMathEditingKey.getState(state)?.position).toBe(3);
    state = state.apply(state.tr.delete(3, 4));
    expect(chalkLeeInlineMathEditingKey.getState(state)).toBeNull();
  });

  it("starts a new formula from selected plain text in one paragraph only", () => {
    const doc = schema.nodes.doc.create(null, [paragraph("设 x2+1 为"), paragraph("下一段")]);
    const state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, 3, 7) });
    expect(chalkLeeInlineMathSelectedSource(state)).toEqual({ from: 3, to: 7, text: "x2+1" });
    expect(chalkLeeInlineMathSelectedSource(state.apply(state.tr.setSelection(TextSelection.create(doc, 3, 12))))).toBeNull();
  });

  it("finishes with Enter, cancels with Escape, removes an empty formula and deletes on into the text at its ends", () => {
    const field = (empty: boolean, atStart = false, atEnd = false) => ({ empty, atStart, atEnd });
    expect(chalkLeeInlineMathKeyAction(key("Enter"), field(false))).toBe("commit");
    expect(chalkLeeInlineMathKeyAction(key("Escape"), field(false))).toBe("cancel");
    expect(chalkLeeInlineMathKeyAction(key("Backspace"), field(true, true, true))).toBe("remove");
    expect(chalkLeeInlineMathKeyAction(key("Delete"), field(true, true, true))).toBe("remove-forward");
    expect(chalkLeeInlineMathKeyAction(key("Backspace"), field(false))).toBeNull();
    expect(chalkLeeInlineMathKeyAction(key("Backspace"), field(false, true))).toBe("delete-before");
    expect(chalkLeeInlineMathKeyAction(key("Delete"), field(false, false, true))).toBe("delete-after");
    expect(chalkLeeInlineMathKeyAction(key("Backspace", { altKey: true }), field(false, true))).toBeNull();
    expect(chalkLeeInlineMathKeyAction(key("Enter", { isComposing: true }), field(false))).toBeNull();
  });
});

describe("reading a formula from its field", () => {
  it("keeps boxes not written in empty and ends a system of equations at its last row", () => {
    const field = (latex: string) => ({ getValue: (format?: string) => format === "latex-without-placeholders" ? latex : `${latex}\\placeholder{}` }) as unknown as HTMLElement;
    expect(readChalkLeeMathFieldValue(field("\\frac{a}{}"))).toBe("\\frac{a}{}");
    expect(readChalkLeeMathFieldValue(field("\\begin{cases}x+y=1\\\\ x-y=2\\\\ \\end{cases}"))).toBe("\\begin{cases}x+y=1\\\\ x-y=2\\end{cases}");
    expect(readChalkLeeMathFieldValue(field("\\begin{cases}1, & x>0\\\\ 0, & x\\le 0\\\\ , & \\end{cases}"))).toBe("\\begin{cases}1, & x>0\\\\ 0, & x\\le 0\\end{cases}");
  });
});

describe("formula input and viewport boundaries", () => {
  it("does not complete or cancel during IME composition and preserves multiline commands", () => {
    for (const surface of ["visual", "source"] as const) {
      expect(chalkLeeMathEditorKeyAction(key("Enter", { isComposing: true, ctrlKey: true }), surface)).toBeNull();
      expect(chalkLeeMathEditorKeyAction(key("Escape", { keyCode: 229 }), surface)).toBeNull();
      expect(chalkLeeMathEditorKeyAction(key("Enter", { altKey: true }), surface)).toBeNull();
      expect(chalkLeeMathEditorKeyAction(key("Enter", { shiftKey: true }), surface)).toBeNull();
    }
  });

  it("updates the preview silently so source typing cannot feed back and reset its selection", () => {
    let options: unknown;
    setChalkLeeMathFieldValue({ setValue: (_value, next) => { options = next; } } as Parameters<typeof setChalkLeeMathFieldValue>[0], "\\sqrt{x}");
    expect(options).toEqual({ silenceNotifications: true });
  });

  it("gives a field an operator's argument spaced as on the paper, adding nothing to the source", () => {
    const given = (source: string) => {
      let value = "";
      setChalkLeeMathFieldValue({ setValue: next => { value = String(next); } } as Parameters<typeof setChalkLeeMathFieldValue>[0], source);
      return value;
    };
    expect(given("\\sin{x}+1")).toBe("\\sin x+1");
    expect(given("\\sin{x}^{2}")).toBe("\\sin{x}^{2}");
  });
});
