import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeTableCellNode, ChalkLeeTableNode, ChalkLeeTableRowNode } from "./extensions/tableNodes";
import { chalkLeeAllTablesTransaction, chalkLeeOneTableTransaction } from "./ChalkLeeTableStyles";
import { chalkLeeLayoutWithPaperPreview, chalkLeeTableStyleTransaction } from "./paperElements";
import { chalkLeeDesignedLooksIn } from "./documentLooks";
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

  it("puts the lines a document's CSS drew away for a style chosen, keeping its room, and draws them again", () => {
    const css = "h1 { color: #333333; }\n[data-chalklee-table] { width: 400pt; }\n[data-chalklee-table] td { border: 1pt solid #fac8a0; padding: 3pt; }";
    const layout = { page: {}, body: {} } as unknown as ChalkLeeEditorLayout;
    let state = EditorState.create({ schema, plugins: [history()], doc: schema.nodes.doc.create({ runtimeLayout: layout, runtimeDesign: { css } }, [table("a")]) });
    const drawnBy = () => (state.doc.attrs.runtimeDesign as { css: string }).css;
    // One table drawn as the application's plain grid is no longer drawn by the CSS.
    expect(chalkLeeOneTableTransaction(state, 0, {})!.doc.firstChild!.attrs.style).toEqual({ look: "grid", header: "row" });
    state = state.apply(chalkLeeTableStyleTransaction(state, { look: "threeLine", lineWidthPt: 1.5 })!);
    expect(drawnBy()).not.toContain("#fac8a0");
    expect(drawnBy()).toContain("padding: 3pt");
    expect(drawnBy()).toContain("width: 400pt");
    const [kept] = chalkLeeDesignedLooksIn(state, "tables");
    expect([kept.name, kept.current]).toEqual(["本文档", false]);
    state = state.apply(chalkLeeTableStyleTransaction(state, undefined, kept.look)!);
    expect(drawnBy()).toContain("#fac8a0");
    expect(state.doc.attrs.runtimeLayout).not.toHaveProperty("tableStyle");
    expect(chalkLeeDesignedLooksIn(state, "tables").map(look => look.current)).toEqual([true]);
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
