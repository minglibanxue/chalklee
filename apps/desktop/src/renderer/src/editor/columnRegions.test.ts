import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeBoxColumnsTransaction, chalkLeeColumnsRunTransaction, chalkLeeColumnsTarget } from "./columnRegions";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions]);
const p = (id: string, text = "内容") => schema.nodes.paragraph.create({ id }, text ? schema.text(text) : undefined);
const h = (id: string) => schema.nodes.heading.create({ level: 2 }, schema.text(id));
const state = (blocks: Parameters<typeof schema.nodes.doc.create>[1], layout: Partial<ChalkLeeEditorLayout> = { boxStyles: {} }) =>
  EditorState.create({ doc: schema.nodes.doc.create({ runtimeLayout: layout }, blocks), plugins: [history()] });
const outline = (current: EditorState) => {
  const rows: string[] = [];
  current.doc.forEach(node => rows.push(node.type.name === "box" ? `${node.attrs.kind}[${node.content.content.map(child => child.attrs.id ?? child.textContent).join(",")}]` : node.attrs.id ?? node.textContent));
  return rows;
};

describe("setting runs of the paper in columns", () => {
  it("puts each run between headings in a block of 分栏 without a frame, the headings across the page, in one step", () => {
    const before = state([p("a"), h("一"), p("b"), p("blank", ""), p("c"), h("二"), p("d")]);
    const after = before.apply(chalkLeeColumnsRunTransaction(before, 0, before.doc.content.size, 2, { style: "dashed" })!);
    expect(outline(after)).toEqual(["分栏[a]", "一", "分栏[b,blank,c]", "二", "分栏[d]"]);
    const run = after.doc.child(2);
    expect(run.attrs).toMatchObject({ kind: "分栏", label: "", columns: { count: 2, rule: { style: "dashed" } } });
    const styles = (after.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles;
    expect(styles[run.attrs.styleRef]).toMatchObject({ appliesTo: ["分栏"] });
    expect(undo(after, transaction => { expect(transaction.doc.eq(before.doc)).toBe(true); })).toBe(true);
  });

  it("uses the template's own look for 分栏 where it has one", () => {
    const before = state([p("a"), p("b")], { boxStyles: { "box.cols": { name: "两栏", appliesTo: ["分栏"], spaceBeforePt: 12 } } });
    const after = before.apply(chalkLeeColumnsRunTransaction(before, 0, before.doc.content.size, 3)!);
    expect(after.doc.firstChild!.attrs.styleRef).toBe("box.cols");
    expect(Object.keys((after.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles)).toEqual(["box.cols"]);
  });

  it("changes the count of a run keeping its line, and one column takes the run away", () => {
    const first = state([p("a"), p("b")]);
    const set = first.apply(chalkLeeColumnsRunTransaction(first, 0, first.doc.content.size, 2, { style: "solid" })!);
    const three = set.apply(chalkLeeBoxColumnsTransaction(set, 0, 3)!);
    expect(three.doc.firstChild!.attrs.columns).toEqual({ count: 3, rule: { style: "solid" } });
    const plain = three.apply(chalkLeeBoxColumnsTransaction(three, 0, 3, null)!);
    expect(plain.doc.firstChild!.attrs.columns).toEqual({ count: 3 });
    const back = plain.apply(chalkLeeBoxColumnsTransaction(plain, 0, 1)!);
    expect(outline(back)).toEqual(["a", "b"]);
  });

  it("takes only the columns from a framed box, which stays", () => {
    const framed = schema.nodes.box.create({ id: "key", kind: "知识要点", styleRef: "box.key", columns: { count: 2 } }, [p("a"), p("b")]);
    const before = state([framed], { boxStyles: { "box.key": { border: { style: "solid", widthPt: 1, color: "#000000" } } } });
    const after = before.apply(chalkLeeBoxColumnsTransaction(before, 0, 1)!);
    expect(outline(after)).toEqual(["知识要点[a,b]"]);
    expect(after.doc.firstChild!.attrs.columns).toBeNull();
  });

  it("aims at the box the cursor is in, the blocks selected, or with nothing selected the whole paper", () => {
    const framed = schema.nodes.box.create({ id: "key", kind: "知识要点" }, [p("a")]);
    const at = (current: EditorState, from: number, to = from) => chalkLeeColumnsTarget(current.apply(current.tr.setSelection(TextSelection.create(current.doc, from, to)))).kind;
    const current = state([p("x"), framed, p("y")]);
    const inBox = current.doc.child(0).nodeSize + 3;
    expect(at(current, inBox)).toBe("box");
    expect(at(current, 2)).toBe("paper");
    expect(at(current, 2, inBox)).toBe("blocks");
  });
});
