import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeTableCellNode, ChalkLeeTableNode, ChalkLeeTableRowNode } from "./extensions/tableNodes";
import { chalkLeeAlignTableTransaction, chalkLeeAlignTablesTransaction, chalkLeeNewBlocksAlignPlugin, chalkLeeTableAlign } from "./blockAlign";
import { chalkLeeAlignAllImagesTransaction, chalkLeeAlignPicturesTransaction, chalkLeeImageAlignment, findChalkLeeImage } from "./imageLayout";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeImageNode, ChalkLeeInlineImageNode,
  ChalkLeeTableNode, ChalkLeeTableRowNode, ChalkLeeTableCellNode, ...chalkLeeStructuralExtensions]);
const p = (text: string, id: string) => schema.nodes.paragraph.create({ id }, schema.text(text));
const img = (id: string, attrs: object = {}) => schema.nodes.image.create({ id, assetId: "asset", widthPt: 120, heightPt: 60, ...attrs });
const table = (id: string, attrs: object = {}) => schema.nodes.table.create({ id, widthPt: 200, ...attrs },
  schema.nodes.tableRow.create(null, ["甲", "乙"].map(text => schema.nodes.tableCell.create(null, p(text, `${id}-${text}`)))));
const stateFor = (...children: Parameters<typeof schema.nodes.doc.create>[1][]) => EditorState.create({ schema, plugins: [history(), chalkLeeNewBlocksAlignPlugin()],
  doc: schema.nodes.doc.create({ runtimeLayout: { boxStyles: {} } }, children.flat() as never) });
const apply = (state: EditorState, transaction: Transaction | null | undefined) => { expect(transaction).toBeTruthy(); return state.apply(transaction!); };
const layoutOf = (state: EditorState) => state.doc.attrs.runtimeLayout as { pictureAlign?: string; tableAlign?: string };
const tableNamed = (state: EditorState, id: string) => { let found: { pos: number; align: string } | null = null; state.doc.descendants((node, pos) => { if (node.type.name === "table" && node.attrs.id === id) found = { pos, align: chalkLeeTableAlign(node) }; }); return found!; };

describe("图片 and 表格 for the whole paper", () => {
  it("aligns every picture and keeps the choice for pictures put in later, in one undoable step", () => {
    let state = stateFor(img("one", { textAlign: "left" }), p("说明", "words"), img("two"), img("wrapped", { layout: "wrap-right" }));
    const original = state.doc;
    const aligned = chalkLeeAlignPicturesTransaction(state, "right")!;
    expect(aligned.changed).toBe(2);
    state = apply(state, aligned.transaction);
    const alignment = (id: string) => chalkLeeImageAlignment(state.doc, findChalkLeeImage(state.doc, id)!.pos);
    expect([alignment("one"), alignment("two"), findChalkLeeImage(state.doc, "wrapped")!.node.attrs.layout, layoutOf(state).pictureAlign]).toEqual(["right", "right", "wrap-right", "right"]);
    // A picture put in later stands so too, and one undo takes it out as it came.
    const before = state.doc;
    state = state.apply(state.tr.insert(state.doc.content.size, img("new")));
    expect(alignment("new")).toBe("right");
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(before)).toBe(true);
    // Moved within the paper, a picture keeps the place the teacher gave it.
    state = apply(state, state.tr.setNodeMarkup(findChalkLeeImage(state.doc, "one")!.pos, undefined, { ...findChalkLeeImage(state.doc, "one")!.node.attrs, textAlign: "left" }));
    const one = findChalkLeeImage(state.doc, "one")!;
    state = state.apply(state.tr.delete(one.pos, one.pos + one.node.nodeSize).insert(state.doc.content.size - one.node.nodeSize, one.node));
    expect(alignment("one")).toBe("left");
    undo(state, transaction => { state = state.apply(transaction); });
    undo(state, transaction => { state = state.apply(transaction); });
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(original)).toBe(true);
  });

  it("makes the toolbar's 全部居中 the paper's choice too, offered only where other pictures stand elsewhere", () => {
    let state = stateFor(img("one", { textAlign: "center" }), img("two", { textAlign: "center" }));
    const all = chalkLeeAlignAllImagesTransaction(state, "one")!;
    expect(all.changed).toBe(0);
    state = apply(state, all.transaction);
    expect(layoutOf(state).pictureAlign).toBe("center");
    expect(chalkLeeAlignAllImagesTransaction(state, "one")).toBeNull();
  });

  it("places one table or all of them, leaving tables without lines, and the new ones follow", () => {
    let state = stateFor(table("t1"), p("说明", "words"), table("t2", { align: "right" }), table("grid", { borderless: true }));
    state = apply(state, chalkLeeAlignTableTransaction(state, tableNamed(state, "t1").pos, "center"));
    expect([tableNamed(state, "t1").align, layoutOf(state).tableAlign]).toEqual(["center", undefined]);
    expect(chalkLeeAlignTableTransaction(state, tableNamed(state, "t1").pos, "center")).toBeNull();
    const all = chalkLeeAlignTablesTransaction(state, "center")!;
    expect(all.changed).toBe(1);
    state = apply(state, all.transaction);
    expect(["t1", "t2", "grid"].map(id => tableNamed(state, id).align)).toEqual(["center", "center", "left"]);
    expect(layoutOf(state).tableAlign).toBe("center");
    state = state.apply(state.tr.insert(state.doc.content.size, table("t3")));
    expect(tableNamed(state, "t3").align).toBe("center");
    // Back at the left, nothing is written on the table.
    state = apply(state, chalkLeeAlignTablesTransaction(state, "left")!.transaction);
    expect(state.doc.child(0).attrs.align).toBeNull();
  });
});
