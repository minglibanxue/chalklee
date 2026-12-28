import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { history, undo, undoDepth } from "@tiptap/pm/history";
import type { Node as PaperNode } from "@tiptap/pm/model";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeRootNode } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { chalkLeeExtensions } from "./editorSchema";
import { sanitizeChalkLeeEditorJson } from "./editing";
import { equalsAction, equalsMarks, toggleEqualsTransaction, unalignedCalculations } from "./equalsAlignment";
import { chalkLeeTidyFindings, chalkLeeTidyTransaction } from "./tidyFindings";
import { writeBesideBlockFormula } from "./mathEditing";

const schema = getSchema(chalkLeeExtensions);
const line = (id: string, text: string, latex?: string) => schema.nodes.paragraph.create({ id },
  [...(text ? [schema.text(text)] : []), ...(latex ? [schema.nodes.mathInline.create({ latex })] : [])]);
const math = (id: string, latex: string) => schema.nodes.blockMath.create({ id, latex });
const paper = (...nodes: PaperNode[]) => EditorState.create({ doc: schema.nodes.doc.create(null, nodes), plugins: [history()] });
const select = (state: EditorState, from: number, to = from) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));

describe("按等号对齐", () => {
  it("tidies only calculations with 原式, once per solution, and undoes the whole batch", () => {
    const question = schema.nodes.question.create({ id: "q" }, [
      schema.nodes.questionStem.create({ id: "s" }, line("p", "原式=9")),
      schema.nodes.questionAnalysis.create({ id: "a" }, [
        line("a1", "=0"), line("a2", "解：原式", "=1+2"), math("a3", "=3"), line("a4", "2x=4"), line("a5", "x=2")
      ])
    ]);
    let state = paper(question, line("b", "原式＝3＋4"), line("c", "＝7"));
    const before = state.doc;
    const items = chalkLeeTidyFindings(state.doc).filter(item => item.group === "equals");
    expect(items.map(item => state.doc.nodeAt(item.from)?.attrs.id)).toEqual(["a2", "b"]);
    state = state.apply(chalkLeeTidyTransaction(state, items)!);
    expect(unalignedCalculations(state.doc)).toHaveLength(0);
    expect(equalsMarks(state.doc).map(mark => state.doc.nodeAt(mark.from)?.attrs.id).sort()).toEqual(["a2", "a3", "b", "c"]);
    expect(undoDepth(state)).toBe(1);
    undo(state, tr => { state = state.apply(tr); });
    expect(state.doc.eq(before)).toBe(true);
  });

  it("keeps equations editable across a save and removes alignment from the caret without changing their text", async () => {
    let state = paper(line("a", "", "2x+3=7"), line("b", "移项，"), line("c", "2x=4"), line("d", "", "x=2"));
    const before = state.doc;
    state = select(state, 1, state.doc.content.size - 1);
    state = state.apply(toggleEqualsTransaction(state)!);
    expect(equalsAction(state)?.active).toBe(true);
    expect(equalsMarks(state.doc).map(mark => state.doc.nodeAt(mark.from)?.attrs.id)).toEqual(["a", "c", "d"]);
    const document = createEmptyChalkLeeDocument("解方程");
    document.content = sanitizeChalkLeeEditorJson(state.doc.toJSON()) as ChalkLeeRootNode;
    const { document: saved } = await readChalkLeeArchive(await createChalkLeeArchive(document, []));
    const opened = schema.nodeFromJSON(saved.content);
    expect(opened.eq(state.doc)).toBe(true);
    state = select(EditorState.create({ doc: opened, plugins: [history()] }), opened.content.size - 1);
    state = state.apply(toggleEqualsTransaction(state)!);
    expect(state.doc.eq(before)).toBe(true);
    undo(state, tr => { state = state.apply(tr); });
    expect(state.doc.eq(opened)).toBe(true);
  });

  it("aligns numbered equations in one action and cancels just the one at the caret", () => {
    let state = paper(
      line("a", "（1）5x＋15＝40"), line("b", "5x＝25"), line("c", "x＝5"), line("gap", ""),
      line("d", "（2）", "2y=6"), line("e", "", "y=3")
    );
    const before = state.doc;
    state = select(state, 1, state.doc.content.size - 1);
    state = state.apply(toggleEqualsTransaction(state)!);
    const aligned = state.doc;
    const ids = () => equalsMarks(state.doc).map(mark => state.doc.nodeAt(mark.from)?.attrs.id);
    expect(ids()).toEqual(["a", "b", "c", "d", "e"]);
    state = select(state, state.doc.content.size - 1);
    state = state.apply(toggleEqualsTransaction(state)!);
    expect(ids()).toEqual(["a", "b", "c"]);
    undo(state, tr => { state = state.apply(tr); });
    expect(state.doc.eq(aligned)).toBe(true);
    undo(state, tr => { state = state.apply(tr); });
    expect(state.doc.eq(before)).toBe(true);
  });

  it("keeps the alignment when a block equation becomes a line with an editable formula", () => {
    let state = paper(math("m", "原式=1+2"), math("n", "=3"));
    state = state.apply(chalkLeeTidyTransaction(state, unalignedCalculations(state.doc))!);
    state = state.apply(writeBesideBlockFormula(state.tr, 0, "after", { spaceBeforePt: 4, spaceAfterPt: 4 }));
    expect(equalsMarks(state.doc)).toHaveLength(2);
    expect(state.doc.child(0).firstChild?.attrs.latex).toBe("原式=1+2");
  });

  it("aligns the preceding calculation when just its final step is selected, and undoes in one step", () => {
    const result = line("c", "=6");
    let state = paper(line("a", "S=ab"), line("b", "=2×3"), result);
    const original = state.doc;
    const from = original.content.size - result.nodeSize + 1;
    expect(equalsAction(select(state, from))).toBeNull();
    state = select(state, from, original.content.size - 1);
    expect(equalsAction(state)?.active).toBe(false);
    state = state.apply(toggleEqualsTransaction(state)!);
    expect(equalsMarks(state.doc)).toHaveLength(3);
    expect(equalsAction(state)?.active).toBe(true);
    expect(state.apply(toggleEqualsTransaction(state)!).doc.eq(original)).toBe(true);
    undo(state, tr => { state = state.apply(tr); });
    expect(state.doc.eq(original)).toBe(true);
  });

  it("aligns a selected block formula with its starting line and leaves later steps alone", () => {
    const first = line("a", "原式＝1＋2＋3");
    let state = paper(first, math("b", "=3+3"), line("c", "＝6"));
    state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, first.nodeSize)));
    expect(equalsAction(state)?.active).toBe(false);
    state = state.apply(toggleEqualsTransaction(state)!);
    expect(equalsMarks(state.doc).map(mark => state.doc.nodeAt(mark.from)?.attrs.id)).toEqual(["a", "b"]);
  });

  it("stops at the end of a manual selection and lets the teacher extend it", () => {
    let state = paper(line("a", "原式=1+2+3"), line("b", "=3+3"), line("c", "=6"));
    const original = state.doc;
    state = select(state, 1, state.doc.content.size - state.doc.lastChild!.nodeSize - 1);
    state = state.apply(toggleEqualsTransaction(state)!);
    expect(equalsMarks(state.doc)).toHaveLength(2);
    expect(state.doc.lastChild).toBe(original.lastChild);
    state = select(state, 1, state.doc.content.size - 1);
    state = state.apply(toggleEqualsTransaction(state)!);
    expect(equalsMarks(state.doc)).toHaveLength(3);
    state = state.apply(toggleEqualsTransaction(state)!);
    expect(state.doc.eq(original)).toBe(true);
  });

  it("does not mark a lone equation, append an unrelated calculation or rewrite plain text", () => {
    const state = paper(line("a", "x=2"), line("b", "文字"), line("c", "另一段"));
    expect(toggleEqualsTransaction(select(state, 1, state.doc.content.size - 1))).toBeNull();
    expect(toggleEqualsTransaction(select(state, 1))).toBeNull();
  });
});
