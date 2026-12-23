import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it, vi } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeClearManualNumbersTransaction } from "./clearManualNumbers";
import { chalkLeeCategoryNameIn, chalkLeeDocumentCategories } from "./questionCategories";
import { ChalkLeeQuestionKeysExtension } from "./questionKeys";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions]);
const fixed = (label: string) => ({ mode: "fixed", label });
const auto = { mode: "auto" };
const paragraph = (id: string, text = "题干") => schema.nodes.paragraph.create({ id }, schema.text(text));
const question = (id: string, number: unknown, attrs: Record<string, unknown> = {}) =>
  schema.nodes.question.create({ id, number, ...attrs }, schema.nodes.questionStem.create({ id: `${id}_stem` }, paragraph(`${id}_text`)));
const group = (id: string, number: unknown, ...questions: ProseMirrorNode[]) => schema.nodes.questionGroup.create({ id, number }, [
  schema.nodes.questionMaterial.create({ id: `${id}_material` }, paragraph(`${id}_text`, "材料")), schema.nodes.subQuestionList.create({ id: `${id}_list` }, questions)
]);
const find = (doc: ProseMirrorNode, id: string) => {
  let found: { node: ProseMirrorNode; position: number } | undefined;
  doc.descendants((node, position) => { if (node.attrs.id === id) found = { node, position }; return !found; });
  return found!;
};

/** The paper with its keys, as the editor view asks the extension's plugin. */
function paper(...content: ProseMirrorNode[]) {
  const doc = schema.nodes.doc.create({ runtimeLayout: {} }, content);
  let state = EditorState.create({ doc, plugins: [history()] });
  const said: unknown[] = [];
  const view = {
    composing: false, get state() { return state; }, dispatch: (transaction: Transaction) => { state = state.apply(transaction); },
    dom: { dispatchEvent: (event: CustomEvent) => { said.push(event.detail); return true; } }
  };
  const config = (ChalkLeeQuestionKeysExtension as unknown as { config: { addKeyboardShortcuts(): Record<string, () => boolean>; addProseMirrorPlugins(): Array<{ props: { handleKeyDown(view: unknown, event: unknown): boolean } }> } }).config;
  const plugin = config.addProseMirrorPlugins()[0];
  return {
    said,
    /** Puts the caret in one question, or selects from one to another. */
    select(from: string, to?: string) {
      const start = find(state.doc, `${from}_text`).position + 1;
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, start, to ? find(state.doc, `${to}_text`).position + 2 : start)));
    },
    selectWhole(id: string) { state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, find(state.doc, id).position))); },
    press: (code: string, more: Record<string, unknown> = {}) => plugin.props.handleKeyDown(view, { code, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, repeat: false, ...more }),
    clear: () => config.addKeyboardShortcuts.call({ editor: { view } } as never)["Mod-9"](),
    undo: () => undo(state, transaction => { state = state.apply(transaction); }),
    attrs: (id: string) => find(state.doc, id).node.attrs,
    get state() { return state; }
  };
}

vi.stubGlobal("CustomEvent", class { detail: unknown; constructor(_type: string, init: { detail: unknown }) { this.detail = init.detail; } });

describe("设题目种类的快捷键", () => {
  it("Alt+1 设为例题、Alt+2 设为练习、Alt+0 改回普通题，手动编号让给种类，一步可撤销", () => {
    const page = paper(question("q1", fixed("12"), { ownLook: { numberLook: "pill" } }), question("q2", auto));
    page.select("q1");
    expect(page.press("Digit1")).toBe(true);
    expect(page.attrs("q1")).toMatchObject({ category: 2, number: auto, ownLook: null });
    expect(page.attrs("q2").category).toBeNull();
    page.undo();
    expect(page.attrs("q1")).toMatchObject({ category: null, number: fixed("12"), ownLook: { numberLook: "pill" } });
    page.press("Digit2");
    expect(page.attrs("q1").category).toBe(3);
    page.press("Digit0");
    expect(page.attrs("q1").category).toBeNull();
  });

  it("选中几道题一起设；已经是这一种的不变；小题里按的是整道题", () => {
    const page = paper(question("q1", auto), question("q2", auto, { category: 2 }), group("g", auto, question("g1", auto), question("g2", auto)), question("q3", auto));
    page.select("q1", "g1");
    page.press("Digit1");
    expect(["q1", "q2", "g", "g1", "q3"].map(id => page.attrs(id).category)).toEqual([2, 2, 2, null, null]);
    page.undo();
    page.select("g2");
    page.press("Digit2");
    expect(["g", "g2"].map(id => page.attrs(id).category)).toEqual([3, null]);
    // 选中整道题后可以接着换。
    page.selectWhole("q3");
    page.press("Digit1");
    page.press("Digit2");
    expect(page.attrs("q3").category).toBe(3);
    const before = page.state;
    expect(page.press("Digit2")).toBe(true);
    expect(page.state).toBe(before);
  });

  it("文档还没有变式时，接在最后的那个键加上这一种，与设种类一起撤销；再按还是它", () => {
    const page = paper(question("q1", fixed("3")), question("q2", auto), question("q3", auto, { category: 4 }));
    page.select("q1");
    expect(page.press("Digit4")).toBe(true);
    expect(page.attrs("q1")).toMatchObject({ category: 5, number: auto });
    expect(chalkLeeCategoryNameIn(page.state.doc, 5)).toBe("变式");
    page.select("q2");
    page.press("Digit4");
    expect(page.attrs("q2").category).toBe(5);
    expect(page.press("Digit5")).toBe(false);
    page.undo();
    page.undo();
    expect(page.attrs("q1")).toMatchObject({ category: null, number: fixed("3") });
    expect(chalkLeeDocumentCategories(page.state.doc)).toEqual([1, 2, 3, 4]);
  });

  it("还是正文的内容先成题：光标在哪一行就是哪一行的题，选中的一起成题，各按一步撤销", () => {
    const page = paper(paragraph("a_text", "1．计算"), paragraph("b_text", "【答案】2"), paragraph("c_text", "例2 证明"), question("q1", auto, { category: 3 }));
    page.select("b");
    expect(page.press("Digit0")).toBe(true);
    expect(page.said).toEqual([{ state: "words-to-questions", part: "已设为第 1 题，可撤销" }]);
    expect(page.state.doc.firstChild!.childCount).toBe(2);
    page.undo();
    expect(page.state.doc.firstChild!.type.name).toBe("paragraph");
    // 选区里已经是题的不动；再按一次才一起换。
    page.select("a", "q1");
    page.press("Digit1");
    expect(page.state.doc.content.content.map(node => node.attrs.category)).toEqual([2, 2, 3]);
    page.undo();
    page.select("a");
    expect(page.press("Digit1", { repeat: true })).toBe(false);
  });

  it("文档自己的种类接在后面；没有这一种、小键盘和其他组合键照常输入", () => {
    const page = paper(paragraph("p_text"), question("q1", auto), question("q2", auto, { category: 7 }));
    page.select("q1");
    expect(page.press("Digit3")).toBe(true);
    expect(page.attrs("q1").category).toBe(7);
    expect(page.press("Digit5")).toBe(false);
    expect(page.press("Numpad1")).toBe(false);
    for (const more of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { isComposing: true }, { altKey: false }]) expect(page.press("Digit1", more)).toBe(false);
    expect(page.attrs("q1").category).toBe(7);
    page.select("p");
    expect(page.press("Digit5")).toBe(false);
  });
});

describe("取消手动编号", () => {
  it("光标所在的题改回自动编号，不显示的不动，一步可撤销", () => {
    const page = paper(question("q1", fixed("例2")), question("q2", { mode: "none" }), question("q3", fixed("例5")));
    page.select("q1");
    expect(page.clear()).toBe(true);
    expect(["q1", "q2", "q3"].map(id => page.attrs(id).number)).toEqual([auto, { mode: "none" }, fixed("例5")]);
    expect(page.said).toEqual([{ state: "manual-numbers-cleared", part: "1" }]);
    expect(page.clear()).toBe(true);
    expect(page.said.at(-1)).toEqual({ state: "manual-numbers-none", part: "1" });
    page.undo();
    expect(page.attrs("q1").number).toEqual(fixed("例2"));
    page.select("q1", "q3");
    page.clear();
    expect(["q1", "q2", "q3"].map(id => page.attrs(id).number)).toEqual([auto, { mode: "none" }, auto]);
    expect(page.said.at(-1)).toEqual({ state: "manual-numbers-cleared", part: "2" });
  });

  it("题组的小题一起；印着全卷题号的小题仍接着全卷编号", () => {
    const parts = paper(group("g", fixed("三、"), question("g1", fixed("(1)")), question("g2", fixed("(2)"))));
    parts.select("g2");
    parts.clear();
    expect(["g", "g1", "g2"].map(id => parts.attrs(id).number)).toEqual([auto, auto, auto]);
    const passage = paper(group("g", { mode: "none" }, question("g1", fixed("21")), question("g2", fixed("22."))));
    passage.select("g1");
    passage.clear();
    expect(["g", "g1", "g2"].map(id => passage.attrs(id).number)).toEqual([{ mode: "continue" }, auto, auto]);
    // 只有几个小题自己编了号、题组本来就不编号时，题组不变。
    const some = paper(group("g", { mode: "none" }, question("g1", fixed("(1)")), question("g2", auto)));
    some.select("g");
    some.clear();
    expect(["g", "g1", "g2"].map(id => some.attrs(id).number)).toEqual([{ mode: "none" }, auto, auto]);
  });

  it("题外不处理；由外框编号的题没有自己的号", () => {
    const page = paper(paragraph("p_text"), question("q1", fixed("3")));
    page.select("p");
    expect(page.clear()).toBe(false);
    const doc = schema.nodes.doc.create(null, [schema.nodes.box.create({ id: "b", runtimeFrame: { label: "例", numbered: true } }, question("q1", fixed("例1")))]);
    const state = EditorState.create({ doc, selection: TextSelection.create(doc, find(doc, "q1_text").position + 1) });
    expect(chalkLeeClearManualNumbersTransaction(state)).toBeNull();
  });
});
