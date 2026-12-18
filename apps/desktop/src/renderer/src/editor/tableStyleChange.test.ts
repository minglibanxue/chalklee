import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeTableCellNode, ChalkLeeTableNode, ChalkLeeTableRowNode } from "./extensions/tableNodes";
import { chalkLeeAllTablesTransaction, chalkLeeOneTableTransaction } from "./ChalkLeeTableStyles";
import { chalkLeeLayoutWithPaperPreview, chalkLeeTableStyleTransaction } from "./paperElements";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeTableNode, ChalkLeeTableRowNode, ChalkLeeTableCellNode]);
const table = (id: string, attrs = {}) => schema.nodes.table.create({ id, ...attrs }, schema.nodes.tableRow.create(null, schema.nodes.tableCell.create({ colspan: 1, rowspan: 1 }, schema.nodes.paragraph.create())));

describe("table style changes", () => {
  it("draws the tables another way as one undoable step, and leaves nothing for the standard grid", () => {
    const layout = { page: {}, body: {} } as unknown as ChalkLeeEditorLayout;
    let state = EditorState.create({ schema, plugins: [history()], doc: schema.nodes.doc.create({ runtimeLayout: layout }, schema.nodes.paragraph.create()) });
    const style = () => (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).tableStyle;
    state = state.apply(chalkLeeTableStyleTransaction(state, { look: "threeLine", header: "both" })!);
    expect(style()).toEqual({ look: "threeLine", header: "both" });
    // The same look again changes nothing.
    expect(chalkLeeTableStyleTransaction(state, { look: "threeLine", header: "both" })).toBeNull();
    state = state.apply(chalkLeeTableStyleTransaction(state, { look: "grid", header: "row" })!);
    expect(state.doc.attrs.runtimeLayout).not.toHaveProperty("tableStyle");
    undo(state, tr => { state = state.apply(tr); });
    expect(style()).toEqual({ look: "threeLine", header: "both" });
    // Pointing at a look shows it without changing the document.
    expect(chalkLeeLayoutWithPaperPreview(layout, { element: "tables", style: { look: "stripes" } }).tableStyle).toEqual({ look: "stripes" });
  });

  it("draws one table its own way, back to the document's, and gives a look to every table at once", () => {
    const layout = { page: {}, body: {}, tableStyle: { look: "stripes" } } as unknown as ChalkLeeEditorLayout;
    let state = EditorState.create({ schema, plugins: [history()], doc: schema.nodes.doc.create({ runtimeLayout: layout }, [table("a"), table("b"), table("plain", { borderless: true })]) });
    const own = (id: string) => { let found: unknown; state.doc.descendants(node => { if (node.attrs.id === id) found = node.attrs.style; }); return found; };
    const at = (id: string) => { let found = -1; state.doc.descendants((node, pos) => { if (node.attrs.id === id) found = pos; }); return found; };
    state = state.apply(chalkLeeOneTableTransaction(state, at("a"), { look: "threeLine" })!);
    expect(own("a")).toEqual({ look: "threeLine", header: "row" });
    expect(own("b")).toBeNull();
    // The document's look again leaves it following the document.
    state = state.apply(chalkLeeOneTableTransaction(state, at("a"), { look: "stripes" })!);
    expect(own("a")).toBeNull();
    undo(state, tr => { state = state.apply(tr); });
    expect(own("a")).toEqual({ look: "threeLine", header: "row" });
    // Every table three lines, as one step: the document's look, and no table its own.
    state = state.apply(chalkLeeAllTablesTransaction(state, { look: "threeLine" })!);
    expect((state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).tableStyle).toEqual({ look: "threeLine" });
    expect([own("a"), own("b")]).toEqual([null, null]);
    undo(state, tr => { state = state.apply(tr); });
    expect(own("a")).toEqual({ look: "threeLine", header: "row" });
    expect((state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).tableStyle).toEqual({ look: "stripes" });
  });
});
