import { getSchema, type Editor } from "@tiptap/core";
import { GapCursor } from "@tiptap/pm/gapcursor";
import { history, redo, undo } from "@tiptap/pm/history";
import { DOMSerializer, type Node } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { chalkLeeHeldQuestionLeadIns, chalkLeeQuestionLeadIns } from "../closingFlow";
import { sanitizeChalkLeeEditorJson } from "../editing";
import { chalkLeeExtensions } from "../editorSchema";
import { setAsideUnknownAttrs } from "../unknownAttrs";
import { ChalkLeePaginationGapsExtension, setChalkLeePageGaps } from "./pageGaps";

const schema = getSchema(chalkLeeExtensions);
const paragraph = (id: string, text?: string) => schema.nodes.paragraph.create({ id }, text ? schema.text(text) : null);

function paper(lines: Node[], nextPage = true) {
  const first = schema.nodes.question.createAndFill({ id: "a" })!;
  const last = schema.nodes.question.createAndFill({ id: "b" })!;
  const doc = schema.nodes.doc.create(null, [first, ...lines, last]);
  const plugins = ChalkLeePaginationGapsExtension.config.addProseMirrorPlugins!.call({} as never);
  const selection = lines.length ? TextSelection.create(doc, first.nodeSize + 1) : new GapCursor(doc.resolve(first.nodeSize));
  let state = EditorState.create({ doc, plugins: [...plugins, history()], selection });
  const dispatch = (tr: Transaction) => { state = state.apply(tr); };
  const editor = { get state() { return state; }, view: { dispatch } } as unknown as Editor;
  if (nextPage) setChalkLeePageGaps(editor, [{ pos: first.nodeSize + (lines[0]?.nodeSize ?? 0), page: 2, startPx: 800,
    fillPx: 120, marginTopPx: 80, marginBottomPx: 80, marginLeftPx: 80, marginRightPx: 80, bandPx: 32 }]);
  return { editor, dispatch };
}

function introductions(doc: Node) {
  const { document } = parseHTML('<main class="chalklee-editor-content"><section class="chalklee-question-object"></section></main>');
  const flow = document.querySelector("main")! as unknown as HTMLElement;
  const serializer = DOMSerializer.fromSchema(schema);
  doc.forEach(block => {
    if (block.type.name === "paragraph") flow.lastElementChild!.before(serializer.serializeNode(block, { document: flow.ownerDocument }));
  });
  const typing = flow.querySelector("p")!;
  return [chalkLeeHeldQuestionLeadIns(flow, typing, undefined, undefined).leadIns, chalkLeeQuestionLeadIns(flow)]
    .map(lines => lines.map(line => line.textContent));
}

describe("writing in the space before a question on the next page", () => {
  it("also keeps a paragraph typed directly between two questions above the break", () => {
    const { editor, dispatch } = paper([]);
    const pos = editor.state.doc.firstChild!.nodeSize;
    const tr = editor.state.tr.insert(pos, paragraph("typed", "正文"));
    dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 3)));
    expect(introductions(editor.state.doc)).toEqual([[], []]);
  });

  it("keeps the new paragraph independent while typing, after leaving it, on reopening and through undo", () => {
    const { editor, dispatch } = paper([paragraph("blank"), paragraph("intro", "Read the passage.")]);
    const original = editor.state.doc;
    dispatch(editor.state.tr.insertText("正文"));
    const expected = [["Read the passage."], ["Read the passage."]];
    expect(introductions(editor.state.doc)).toEqual(expected);
    const saved = sanitizeChalkLeeEditorJson(editor.state.doc.toJSON());
    expect(introductions(schema.nodeFromJSON(setAsideUnknownAttrs(saved)))).toEqual(expected);
    expect(undo(editor.state, dispatch)).toBe(true);
    expect(editor.state.doc.eq(original)).toBe(true);
    expect(redo(editor.state, dispatch)).toBe(true);
    expect(introductions(editor.state.doc)).toEqual(expected);
  });

  it("keeps same-page introductions and edits to existing instructions with the question", () => {
    for (const [text, nextPage] of [["", false], ["说明", true]] as const) {
      const { editor, dispatch } = paper([paragraph("p", text)], nextPage);
      dispatch(editor.state.tr.insertText("新"));
      expect(introductions(editor.state.doc)).toEqual([["新" + text], ["新" + text]]);
    }
  });
});
