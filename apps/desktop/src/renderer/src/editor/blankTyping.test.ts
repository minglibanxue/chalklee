import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, NodeSelection, TextSelection, type Plugin } from "@tiptap/pm/state";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { ChalkLeeBlankNode, ChalkLeeDocumentNode, ChalkLeeInlineMathNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeQuestionShape } from "./questionTypeMarks";
import { ChalkLeeBlankTypingExtension, chalkLeeBlankArrowTransaction, chalkLeeBlankCaret, chalkLeeBlankCaretTransaction, chalkLeeBlankDeleteTransaction, chalkLeeBlankTypingTransaction, chalkLeeBlankToWordsTransaction, chalkLeeCanMakeBlank, chalkLeeMakeBlankLabel, chalkLeeMakeBlankTransaction } from "./blankTyping";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBlankNode]);
const plugins = ChalkLeeBlankTypingExtension.config.addProseMirrorPlugins!.call({} as never) as Plugin[];
const line = (...content: unknown[]) => schema.nodeFromJSON({ type: "doc", content: [{ type: "paragraph", attrs: { id: "p" }, content }] });
const text = (value: string) => ({ type: "text", text: value });
const blank = (widthPt: number, label?: string) => ({ type: "blank", attrs: { id: "b", widthPt, ...(label ? { label } : {}) } });
const at = (doc: ProseMirrorNode, position: number) => EditorState.create({ doc, selection: TextSelection.create(doc, position) });
const shape = (doc: ProseMirrorNode) => doc.firstChild!.content.content.map(node => node.isText ? node.text : `[${node.attrs.label ?? ""}:${node.attrs.widthPt}]`).join("");

describe("ChalkLee blanks edited like underscores", () => {
  it("turns three typed underscores into a blank and lengthens it with each one more", () => {
    let state = at(line(text("It is __")), 9);
    expect(chalkLeeBlankTypingTransaction(at(line(text("It is _")), 8), 8, 8, "_")).toBeNull();
    state = state.apply(chalkLeeBlankTypingTransaction(state, 9, 9, "_")!);
    expect(shape(state.doc)).toBe("It is [:18]");
    state = state.apply(chalkLeeBlankTypingTransaction(state, state.selection.from, state.selection.from, "_")!);
    expect(shape(state.doc)).toBe("It is [:24]");
  });

  it("never shortens a line wider than typing makes one when an underscore is typed", () => {
    // A writing row made on conversion is 400pt, wider than the 360pt typing stops at.
    const state = at(line(blank(400)), 2);
    const typed = chalkLeeBlankTypingTransaction(state, 2, 2, "_");
    expect(typed ? shape(state.apply(typed).doc) : shape(state.doc)).toBe("[:400]");
    expect(shape(at(line(blank(354)), 2).apply(chalkLeeBlankTypingTransaction(at(line(blank(354)), 2), 2, 2, "_")!).doc)).toBe("[:360]");
  });

  it("lengthens a line up to the width of its line on the paper", () => {
    const state = at(line(blank(400)), 2);
    // With room to the end of a 450pt line it grows on; at the end of the line it stops there.
    expect(shape(state.apply(chalkLeeBlankTypingTransaction(state, 2, 2, "_", () => 450)!).doc)).toBe("[:406]");
    expect(shape(state.apply(chalkLeeBlankTypingTransaction(state, 2, 2, "__", () => 403)!).doc)).toBe("[:403]");
    const full = at(line(blank(403)), 2), typed = chalkLeeBlankTypingTransaction(full, 2, 2, "_", () => 403);
    expect(typed ? shape(full.apply(typed).doc) : "[:403]").toBe("[:403]");
  });

  it("takes an underscore off a blank on each Backspace or Delete beside it, keeping its number, until it is gone", () => {
    let state = at(line(text("Stay "), blank(24, "11"), text(".")), 7);
    state = state.apply(chalkLeeBlankDeleteTransaction(state, "backward")!);
    expect(shape(state.doc)).toBe("Stay [11:18].");
    state = state.apply(chalkLeeBlankDeleteTransaction(state, "backward")!);
    expect(shape(state.doc)).toBe("Stay .");
    const before = at(line(text("Stay "), blank(30), text(".")), 6);
    expect(shape(before.apply(chalkLeeBlankDeleteTransaction(before, "forward")!).doc)).toBe("Stay [:24].");
    expect(shape(before.apply(chalkLeeBlankTypingTransaction(before, 6, 6, "__")!).doc)).toBe("Stay [:42].");
    expect(chalkLeeBlankDeleteTransaction(at(line(text("Stay "), blank(30), text(".")), 3), "backward")).toBeNull();
  });

  it("puts the caret between a blank's underscores, where typing and deleting work as on text", () => {
    const doc = line(text("Stay "), blank(24), text("."));
    let state = EditorState.create({ doc, plugins, selection: TextSelection.create(doc, 6) });
    state = state.apply(chalkLeeBlankArrowTransaction(state, 1)!);
    expect(chalkLeeBlankCaret(state)).toEqual({ pos: 6, offset: 1 });
    state = state.apply(chalkLeeBlankCaretTransaction(state, 6, 2));
    state = state.apply(chalkLeeBlankTypingTransaction(state, 6, 7, "_")!);
    expect(shape(state.doc)).toBe("Stay [:30].");
    expect(chalkLeeBlankCaret(state)).toEqual({ pos: 6, offset: 3 });
    state = state.apply(chalkLeeBlankDeleteTransaction(state, "backward")!);
    state = state.apply(chalkLeeBlankDeleteTransaction(state, "forward")!);
    expect(shape(state.doc)).toBe("Stay [:18].");
    expect(chalkLeeBlankCaret(state)).toEqual({ pos: 6, offset: 2 });
    const spaced = state.apply(chalkLeeBlankTypingTransaction(state, 6, 7, " ")!);
    expect(shape(spaced.doc)).toBe("Stay [:18] .");
    state = state.apply(chalkLeeBlankArrowTransaction(state, 1)!);
    expect(state.selection.from).toBe(7);
    expect(chalkLeeBlankCaret(state)).toBeNull();
    state = state.apply(chalkLeeBlankArrowTransaction(state, -1)!);
    expect(shape(state.apply(chalkLeeBlankDeleteTransaction(state, "backward")!).doc)).toBe("Stay .");
  });

  it("moves the caret into the line when underscores are typed in front of it", () => {
    const doc = line(text("Stay "), blank(24), text("."));
    const state = EditorState.create({ doc, plugins, selection: TextSelection.create(doc, 6) });
    const next = state.apply(chalkLeeBlankTypingTransaction(state, 6, 6, "_")!);
    expect(shape(next.doc)).toBe("Stay [:30].");
    expect(chalkLeeBlankCaret(next)).toEqual({ pos: 6, offset: 1 });
  });

  it("edits a blank's number where the caret stands, as in ___11___", () => {
    const doc = line(text("Stay "), blank(24, "11"), text("."));
    let state = EditorState.create({ doc, plugins, selection: NodeSelection.create(doc, 6) });
    // Two underscores, the number's two characters, two underscores: offset 3 is between the ones.
    state = state.apply(chalkLeeBlankCaretTransaction(state, 6, 3));
    state = state.apply(chalkLeeBlankTypingTransaction(state, 6, 7, "2")!);
    expect(shape(state.doc)).toBe("Stay [121:24].");
    expect(chalkLeeBlankCaret(state)).toEqual({ pos: 6, offset: 4 });
    state = state.apply(chalkLeeBlankDeleteTransaction(state, "backward")!);
    state = state.apply(chalkLeeBlankDeleteTransaction(state, "forward")!);
    expect(shape(state.doc)).toBe("Stay [1:24].");
    state = state.apply(chalkLeeBlankDeleteTransaction(state, "backward")!);
    expect(shape(state.doc)).toBe("Stay [:24].");
    expect(chalkLeeBlankCaret(state)).toEqual({ pos: 6, offset: 2 });
    state = state.apply(chalkLeeBlankTypingTransaction(state, 6, 7, "5")!);
    expect(shape(state.doc)).toBe("Stay [5:24].");
    expect(chalkLeeBlankCaret(state)).toEqual({ pos: 6, offset: 3 });
    state = state.apply(chalkLeeBlankCaretTransaction(state, 6, 1));
    state = state.apply(chalkLeeBlankTypingTransaction(state, 6, 7, "_")!);
    expect(shape(state.doc)).toBe("Stay [5:30].");
    expect(chalkLeeBlankCaret(state)).toEqual({ pos: 6, offset: 2 });
  });
});

describe("工具栏的填空线", () => {
  const mathSchema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBlankNode, ChalkLeeInlineMathNode]);
  const doc = mathSchema.nodeFromJSON({ type: "doc", content: [
    { type: "paragraph", attrs: { id: "a" }, content: [text("当"), { type: "mathInline", attrs: { id: "m", latex: "x=2" } }, text("时取最大值 max")] },
    { type: "paragraph", attrs: { id: "b" }, content: [text("第二段")] }
  ] });
  const over = (from: number, to: number) => EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });
  const blanked = (state: EditorState, ...more: [number?, number?]) => state.apply(chalkLeeMakeBlankTransaction(state, ...more)!);

  it("换成同样宽的填空线，光标留在后面", () => {
    const state = blanked(over(4, 8));
    expect(shape(state.doc)).toBe("当[:undefined]时[:48] max");
    expect(state.selection.empty && state.selection.from).toBe(5);
    expect(shape(blanked(over(9, 12)).doc).endsWith("[:18]")).toBe(true);
  });

  it("公式单独选中或连同文字选中都可以，跨段不行", () => {
    const alone = EditorState.create({ doc, selection: NodeSelection.create(doc, 2) });
    expect(shape(blanked(alone).doc)).toBe("当[:18]时取最大值 max");
    expect(shape(blanked(over(1, 4)).doc)).toBe("[:42]取最大值 max");
    const second = doc.firstChild!.nodeSize + 1;
    expect(chalkLeeCanMakeBlank(over(4, second + 2))).toBe(false);
    // The line made from the formula keeps it, and goes back to it.
    const line = blanked(alone), chosen = line.apply(line.tr.setSelection(NodeSelection.create(line.doc, 2)));
    expect(chalkLeeMakeBlankLabel(chosen)).toBe("填空变回文字");
    expect(shape(chosen.apply(chalkLeeBlankToWordsTransaction(chosen)!).doc)).toBe(shape(doc));
  });

  it("留下选中的字作这条线的答案，变回文字时原样回来并选中", () => {
    const state = blanked(over(1, 4));
    const made = state.doc.firstChild!.child(0);
    expect(made.attrs.answer).toBe("当$x=2$时");
    const chosen = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, 1)));
    const back = chosen.apply(chalkLeeBlankToWordsTransaction(chosen)!);
    expect(back.doc.firstChild!.textContent).toBe(doc.firstChild!.textContent);
    expect(back.doc.firstChild!.child(1).attrs.latex).toBe("x=2");
    expect([back.selection.from, back.selection.to]).toEqual([1, 4]);
    // A line put in at the caret has no words to keep.
    expect(blanked(over(4, 4)).doc.firstChild!.child(3).attrs.answer).toBeNull();
  });

  it("长选区变回文字时完整保留首尾、空格和非 BMP 字符", () => {
    for (const length of [199, 200, 201, 209]) {
      const value = "甲".repeat(length - 3) + "🌍乙";
      const start = at(line(text(value)), 1);
      const made = blanked(start.apply(start.tr.setSelection(TextSelection.create(start.doc, 1, value.length + 1))));
      const selected = made.apply(made.tr.setSelection(NodeSelection.create(made.doc, 1)));
      expect(selected.apply(chalkLeeBlankToWordsTransaction(selected)!).doc.textContent).toBe(value);
    }
  });

  it("价格和公式共存时，存盘后还原各自的文字和公式", () => {
    const formula = { type: "mathInline", attrs: { latex: "x=2" } };
    const contents = [text(" 原价 $20，现价 $15，"), formula, text("，折扣 $5 ")] as const;
    const doc = mathSchema.nodeFromJSON({ type: "doc", content: [{ type: "paragraph", content: contents }] });
    const made = blanked(EditorState.create({ doc, selection: TextSelection.create(doc, 1, 1 + doc.firstChild!.content.size) }));
    const saved = mathSchema.nodeFromJSON(made.doc.toJSON());
    const selected = EditorState.create({ doc: saved, selection: NodeSelection.create(saved, 1) });
    const restored = selected.apply(chalkLeeBlankToWordsTransaction(selected)!).doc.firstChild!;
    expect(restored.childCount).toBe(3);
    expect(restored.child(0).text).toBe(contents[0].text);
    expect(restored.child(1).attrs.latex).toBe("x=2");
    expect(restored.child(2).text).toBe(contents[2].text);
  });

  it("选择含原填空或其他无法保存的行内内容时不替换选区", () => {
    for (const node of [blank(42, "1"), { type: "hardBreak" }]) {
      const doc = line(text("前"), node, text("后"));
      const state = EditorState.create({ doc, selection: TextSelection.create(doc, 1, 4) });
      expect(chalkLeeCanMakeBlank(state)).toBe(false);
      expect(chalkLeeMakeBlankTransaction(state)).toBeNull();
    }
  });

  it("没有选中内容时在光标处加一条，不紧挨着已有的填空线", () => {
    expect(chalkLeeMakeBlankLabel(over(4, 8))).toBe("选中内容变填空");
    expect(chalkLeeMakeBlankLabel(over(4, 4))).toBe("填空线");
    const state = blanked(over(4, 4));
    expect(shape(state.doc)).toBe("当[:undefined]时[:72]取最大值 max");
    expect(state.selection.empty && state.selection.from).toBe(5);
    expect(blanked(over(4, 4), undefined, 50).doc.firstChild!.child(3).attrs.widthPt).toBe(50);
    expect([4, 5, 6].map(at => chalkLeeCanMakeBlank(state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)))))).toEqual([false, false, true]);
  });

  it("按卷面上量到的宽度，不短于三个下划线，不超出所在的行", () => {
    const width = (...more: [number?, number?]) => blanked(over(4, 8), ...more).doc.firstChild!.child(3).attrs.widthPt;
    expect([width(91), width(4), width(900), width(900, 200)]).toEqual([90, 18, 360, 200]);
  });
});

describe("typing a fill-in line into a question", () => {
  const questionSchema = getSchema([
    StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBlankNode,
    ...chalkLeeStructuralExtensions
  ]);
  const stemDoc = (stem: unknown[]) => questionSchema.nodeFromJSON({ type: "doc", content: [{
    type: "question", attrs: { id: "q", number: { mode: "auto" } },
    content: [{ type: "questionStem", attrs: { id: "stem" }, content: [{ type: "paragraph", attrs: { id: "body" }, content: stem }] }]
  }] });
  const typeUnderscores = (doc: ProseMirrorNode) => {
    let state = EditorState.create({ doc, selection: TextSelection.create(doc, 3 + doc.firstChild!.firstChild!.firstChild!.content.size) });
    for (const _ of "___") {
      const transaction = chalkLeeBlankTypingTransaction(state, state.selection.from, state.selection.from, "_");
      state = state.apply(transaction ?? state.tr.insertText("_"));
    }
    return state.doc.firstChild!;
  };

  it("makes a 解答题 a 填空题 by its shape, like pasting the same text", () => {
    expect(chalkLeeQuestionShape(typeUnderscores(stemDoc([text("最小值是")])))).toMatchObject({ blanks: true });
  });
});
