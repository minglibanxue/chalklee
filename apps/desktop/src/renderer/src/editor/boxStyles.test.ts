import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, NodeSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { CHALKLEE_BOX_PRESETS, chalkLeeBoxPresetStyleName } from "../../../shared/document/boxPresets";
import { chalkLeeApplyBoxStyleToKindTransaction, chalkLeeApplyBoxStyleTransaction, chalkLeeBoxLookForKindTransaction, chalkLeeRestoreBoxLookTransaction } from "./boxStyles";
import { ChalkLeeBoxKeyboardExtension, ChalkLeeBoxNode } from "./extensions/boxNodes";
import type { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeBoxLabel, type ChalkLeeEditorLayout } from "./layoutAppearance";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions]);
const p = (id: string) => schema.nodes.paragraph.create({ id }, schema.text("内容"));
const box = (id: string, attrs: Record<string, unknown> = {}) => schema.nodes.box.create({ id, ...attrs }, p(`${id}-p`));
const layout = (boxStyles: ChalkLeeEditorLayout["boxStyles"] = {}, boxStyleRef?: string) => ({ boxStyles, ...(boxStyleRef ? { boxStyleRef } : {}) }) as ChalkLeeEditorLayout;
const preset = (id: string) => {
  const found = CHALKLEE_BOX_PRESETS.find(item => item.id === id)!;
  return { name: chalkLeeBoxPresetStyleName(found.id), style: found.style };
};
function state(boxes: ReturnType<typeof box>[], current: ChalkLeeEditorLayout, selected = 0) {
  const doc = schema.nodes.doc.create({ runtimeLayout: current }, boxes);
  let position = 0;
  doc.forEach((node, offset, index) => { if (index === selected) position = offset; });
  return EditorState.create({ doc, selection: NodeSelection.create(doc, position), plugins: [history()] });
}
const styles = (current: EditorState) => (current.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles;
const refs = (current: EditorState) => current.doc.content.content.map(node => node.attrs.styleRef);

describe("choosing a box style", () => {
  it("copies a preset into the document, keeps the box selected with its own title, and undoes in one step", () => {
    const before = state([box("a", { label: "定义" }), box("b")], layout({ "box.note": { frame: { label: "注意" } } }));
    const after = before.apply(chalkLeeApplyBoxStyleTransaction(before, "a", preset("grid"))!);
    expect(refs(after)).toEqual(["box.preset-grid", null]);
    expect(styles(after)["box.preset-grid"]).toEqual(preset("grid").style);
    expect(styles(after)["box.note"]).toBeDefined();
    expect(after.doc.firstChild!.attrs.label).toBe("定义");
    expect(after.selection instanceof NodeSelection && after.selection.from).toBe(0);
    expect(undo(after, tr => { expect(tr.doc.eq(before.doc)).toBe(true); })).toBe(true);
  });

  it("drops a preset copy no box uses any more, and keeps a different style of the same name", () => {
    const first = state([box("a"), box("b")], layout());
    const grid = first.apply(chalkLeeApplyBoxStyleTransaction(first, "a", preset("grid"))!);
    const sticky = grid.apply(chalkLeeApplyBoxStyleTransaction(grid, "a", preset("sticky"))!);
    expect(Object.keys(styles(sticky))).toEqual(["box.preset-sticky"]);

    const changed = state([box("a")], layout({ "box.preset-grid": { ...preset("grid").style, backgroundColor: "#ffffff" } }));
    const chosen = changed.apply(chalkLeeApplyBoxStyleTransaction(changed, "a", preset("grid"))!);
    expect(refs(chosen)).toEqual(["box.preset-grid-2"]);
  });

  it("keeps a box numbered by its title (例1) numbered under that title in another look, one box or its kind", () => {
    const example = { frame: { label: "例", numbered: true } };
    const before = state([box("a", { styleRef: "box.example" }), box("b", { styleRef: "box.example" }), box("c", { styleRef: "box.note" })],
      layout({ "box.example": example, "box.note": { frame: { label: "注意" } } }));
    const one = before.apply(chalkLeeApplyBoxStyleTransaction(before, "a", preset("grid"))!);
    expect(refs(one)).toEqual(["box.preset-grid.numbered", "box.example", "box.note"]);
    expect(styles(one)["box.preset-grid.numbered"]).toEqual({ ...preset("grid").style, frame: { ...preset("grid").style.frame, numbered: true } });
    expect(one.doc.firstChild!.attrs.label).toBe("例");
    const all = before.apply(chalkLeeApplyBoxStyleToKindTransaction(before, "a", preset("grid"))!);
    expect(refs(all)).toEqual(["box.preset-grid.numbered", "box.preset-grid.numbered", "box.note"]);
    expect(all.doc.content.content.map(node => node.attrs.label)).toEqual(["例", "例", null]);
    // The template's own styles stay, used or not.
    expect(Object.keys(styles(all)).sort()).toEqual(["box.example", "box.note", "box.preset-grid.numbered"]);
    // Written as before too: 【变式1-1】 stays so, beside 例1 in the same look.
    const practice = { frame: { label: "变式", numbered: true, numberStyle: "sub" as const, numberBrackets: true } };
    const mixed = state([box("a", { styleRef: "box.example" }), box("b", { styleRef: "box.practice" })], layout({ "box.example": example, "box.practice": practice }));
    const first = mixed.apply(chalkLeeApplyBoxStyleToKindTransaction(mixed, "a", preset("grid"))!);
    const both = first.apply(chalkLeeApplyBoxStyleToKindTransaction(first, "b", preset("grid"))!);
    expect(refs(both).map(ref => styles(both)[ref].frame)).toEqual([
      { ...preset("grid").style.frame, numbered: true },
      { ...preset("grid").style.frame, numbered: true, numberStyle: "sub", numberBrackets: true }
    ]);
  });

  it("keeps a box selected whole from being replaced by pasted text", () => {
    const addPlugins = ChalkLeeBoxKeyboardExtension.config.addProseMirrorPlugins as unknown as (this: unknown) => Plugin[];
    const plugin = addPlugins.call({})[0];
    const current = state([box("a", { label: "定义" })], layout());
    const view = { state: current, dispatch: () => { throw new Error("nothing is written"); } } as unknown as EditorView;
    expect(plugin.props.handlePaste!.call(plugin, view, { clipboardData: { getData: () => "明天第三节课" } } as unknown as ClipboardEvent, null as never)).toBe(true);
    expect(plugin.props.handleTextInput!.call(plugin, view, 1, 1, "x", () => current.tr)).toBe(true);
  });
});

describe("排版里给一种盒子换样式", () => {
  const titles = (current: EditorState) => current.doc.content.content.map(node => chalkLeeBoxLabel(current.doc.attrs.runtimeLayout as ChalkLeeEditorLayout, node.attrs));

  it("gives every box of the kind the look, keeps their titles, leaves other kinds, and undoes in one step", () => {
    const before = state([
      box("a", { styleRef: "box.example", label: "例1" }), box("b", { styleRef: "box.example", label: "例2" }),
      box("c", { styleRef: "box.example", label: "变式1" }), box("d", { styleRef: "box.note" }), box("e", { styleRef: "box.note" })
    ], layout({ "box.example": { frame: { label: "例题" } }, "box.note": { frame: { label: "注意" } } }));
    const examples = before.apply(chalkLeeApplyBoxStyleToKindTransaction(before, "b", preset("grid"))!);
    expect(refs(examples)).toEqual(["box.preset-grid", "box.preset-grid", "box.example", "box.note", "box.note"]);
    const notes = examples.apply(chalkLeeApplyBoxStyleToKindTransaction(examples, "d", preset("sticky"))!);
    expect(refs(notes)).toEqual(["box.preset-grid", "box.preset-grid", "box.example", "box.preset-sticky", "box.preset-sticky"]);
    expect(titles(notes)).toEqual(["例1", "例2", "变式1", "注意", "注意"]);
    expect(undo(notes, tr => { expect(tr.doc.eq(examples.doc)).toBe(true); })).toBe(true);
  });

  it("changes only the kind's own blocks, the template's default staying for the others", () => {
    const before = state([box("a"), box("b", { label: "方法1" }), box("c", { label: "学习目标" })], layout({ "box.plain": { frame: { label: "" } } }, "box.plain"));
    const after = before.apply(chalkLeeApplyBoxStyleToKindTransaction(before, "a", preset("grid"))!);
    // A title of its own makes a type of its own: 方法1 and 学习目标 keep the old look.
    expect(refs(after)).toEqual(["box.preset-grid", null, null]);
    expect((after.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyleRef).toBe("box.plain");
    expect(titles(after).slice(1)).toEqual(["方法1", "学习目标"]);
  });
});

describe("只这一处", () => {
  const kinded = () => state([
    box("a", { kind: "方法", styleRef: "box.method" }), box("b", { kind: "方法", styleRef: "box.method" }), box("c", { kind: "注意", styleRef: "box.note" })
  ], layout({ "box.method": { frame: { label: "方法" } }, "box.note": { frame: { label: "注意" } } }));

  it("looks its own way and stays so when its kind's look changes, until it takes its kind's again", () => {
    const before = kinded();
    const alone = before.apply(chalkLeeApplyBoxStyleTransaction(before, "a", preset("sticky"), true)!);
    expect(refs(alone)).toEqual(["box.preset-sticky", "box.method", "box.note"]);
    expect(alone.doc.firstChild!.attrs).toMatchObject({ kind: "方法", ownStyle: true });
    const kind = alone.apply(chalkLeeApplyBoxStyleToKindTransaction(alone, "b", preset("grid"))!);
    expect(refs(kind)).toEqual(["box.preset-sticky", "box.preset-grid", "box.note"]);
    const restored = kind.apply(chalkLeeRestoreBoxLookTransaction(kind, "a")!);
    expect(refs(restored)).toEqual(["box.preset-grid", "box.preset-grid", "box.note"]);
    expect(restored.doc.firstChild!.attrs.ownStyle).toBeNull();
    // The copy nothing draws any more goes; what the template came with stays.
    expect(Object.keys(styles(restored)).sort()).toEqual(["box.method", "box.note", "box.preset-grid"]);
    expect(chalkLeeRestoreBoxLookTransaction(restored, "a")).toBeNull();
  });

  it("gives its look to its whole kind, in one step to undo", () => {
    const before = kinded();
    const alone = before.apply(chalkLeeApplyBoxStyleTransaction(before, "a", preset("sticky"), true)!);
    const all = alone.apply(chalkLeeBoxLookForKindTransaction(alone, "a")!);
    expect(refs(all)).toEqual(["box.preset-sticky", "box.preset-sticky", "box.note"]);
    expect(all.doc.content.content.map(node => node.attrs.ownStyle)).toEqual([null, null, null]);
    expect(undo(all, tr => { expect(refs(all.apply(tr))).toEqual(["box.method", "box.method", "box.note"]); })).toBe(true);
  });

  it("leaves knowledge one can still see: a cleared name is back in a look with no line and no fill", () => {
    const words = { name: "box.words", style: { frame: { label: "", design: "line" as const } } };
    const before = state([box("a", { kind: "方法", styleRef: "box.method", label: "" }), box("b", { kind: "学习目标", styleRef: "box.method", label: "" })], layout({ "box.method": preset("sticky").style }));
    const knowledge = before.apply(chalkLeeApplyBoxStyleToKindTransaction(before, "a", words)!);
    expect(knowledge.doc.firstChild!.attrs.label).toBe("方法");
    // 学习目标 is 正文, which may look as it.
    const goal = before.apply(chalkLeeApplyBoxStyleToKindTransaction(before, "b", words)!);
    expect(goal.doc.child(1).attrs.label).toBe("");
  });
});
