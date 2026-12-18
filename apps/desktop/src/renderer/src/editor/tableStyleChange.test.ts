import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeLayoutWithPaperPreview, chalkLeeTableStyleTransaction } from "./paperElements";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode]);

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
});
