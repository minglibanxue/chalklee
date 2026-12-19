import { getSchema, getTextBetween, getTextSerializersFromSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { DOMParser, DOMSerializer, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { AllSelection, EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { ChalkLeeBlankNode, ChalkLeeBlockMathNode, ChalkLeeDocumentNode, ChalkLeeImageNode, ChalkLeeInlineMathNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import {
  ChalkLeeObjectEndSelection, ChalkLeeSelectedObjectsExtension, chalkLeeClearSelectionTransaction, chalkLeeObjectsInSelection, chalkLeeSelectedObjectsKey
} from "./selectedObjects";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeInlineMathNode, ChalkLeeBlockMathNode, ChalkLeeImageNode, ChalkLeeBlankNode]);
const { paragraph, mathInline, blockMath, image, blank } = schema.nodes;
const math = (latex: string) => mathInline.create({ latex });
// 已知 x 求 ____ 。 | image | 图后
const doc = schema.nodes.doc.create(null, [
  paragraph.create(null, [schema.text("已知"), math("x"), schema.text("求"), blank.create(), schema.text("。")]),
  image.create({ id: "figure", assetId: "a" }),
  paragraph.create(null, schema.text("图后"))
]);
const picture = doc.child(0).nodeSize, after = picture + 1;
const between = (anchor: number, head: number) => ChalkLeeObjectEndSelection.between(doc.resolve(anchor), doc.resolve(head));
const shape = (node: ProseMirrorNode) => node.content.content.map(child => child.type.name === "paragraph" ? child.textContent : child.type.name);

describe("objects inside a dragged selection", () => {
  const plugin = ChalkLeeSelectedObjectsExtension.config.addProseMirrorPlugins!.call({} as never)[0];
  const marks = (state: EditorState) => chalkLeeSelectedObjectsKey.getState(state)!;

  it("marks the formulas, blanks and pictures the drag runs over, and none for a caret or an object selected by itself", () => {
    let state = EditorState.create({ doc, plugins: [plugin] });
    expect(marks(state).positions).toEqual([]);
    state = state.apply(state.tr.setSelection(TextSelection.create(doc, 1, 4)));
    expect(marks(state).positions).toEqual([3]);
    const held = marks(state);
    // Reaching one more character, the marks are the same ones.
    state = state.apply(state.tr.setSelection(TextSelection.create(doc, 1, 5)));
    expect(marks(state)).toBe(held);
    state = state.apply(state.tr.setSelection(TextSelection.create(doc, 1, after + 2)));
    expect(marks(state).positions).toEqual([3, 5, picture]);
    expect(marks(state).decorations.find().map(mark => [mark.from, mark.to]).sort((a, b) => a[0] - b[0])).toEqual([[3, 4], [5, 6], [picture, after]]);
    state = state.apply(state.tr.setSelection(NodeSelection.create(doc, 3)));
    expect(marks(state).positions).toEqual([]);
    expect(chalkLeeObjectsInSelection({ doc, selection: new AllSelection(doc) })).toHaveLength(3);
  });

  it("takes in a picture on its own line when the drag ends on it, from either side", () => {
    expect(between(1, after)).toMatchObject({ anchor: 1, head: after });
    expect(between(after + 2, picture)).toMatchObject({ anchor: after + 2, head: picture });
    expect(between(1, after)).toBeInstanceOf(TextSelection);
    // Just the picture is the picture itself; with no object at an end it is an ordinary text selection.
    expect(between(picture, after)).toBeInstanceOf(NodeSelection);
    expect(between(1, after + 2)).not.toBeInstanceOf(ChalkLeeObjectEndSelection);
    expect(between(1, picture)).not.toBeInstanceOf(ChalkLeeObjectEndSelection);
  });

  it("stays over the same content when it is formatted", () => {
    const state = EditorState.create({ doc, selection: between(1, after) });
    const next = state.apply(state.tr.addMark(1, after, schema.marks.bold.create()));
    expect(next.selection).toBeInstanceOf(ChalkLeeObjectEndSelection);
    expect(next.selection).toMatchObject({ anchor: 1, head: after });
  });

  it("puts what is typed over it where it began, leaving the lines around it apart", () => {
    const typed = (anchor: number, head: number) => {
      const state = EditorState.create({ doc, selection: between(anchor, head) });
      return shape(state.apply(chalkLeeClearSelectionTransaction(state).insertText("新")).doc);
    };
    expect(typed(2, after)).toEqual(["已新", "图后"]);
    expect(typed(after, 2)).toEqual(["已新", "图后"]);
    expect(typed(picture, after + 2)).toEqual(["已知求。", "新后"]);
  });

  it("copies formulas and blanks into plain text", () => {
    const line = schema.nodes.doc.create(null, [
      paragraph.create(null, [schema.text("直线"), math("AB"), schema.text("，"), math("\\angle 1=90^\\circ"), schema.text("，则"), blank.create(), schema.text("。")]),
      blockMath.create({ latex: "\\frac{1}{2}" })
    ]);
    expect(getTextBetween(line, { from: 0, to: line.content.size }, { textSerializers: getTextSerializersFromSchema(schema) }).trim())
      .toBe("直线AB，$\\angle 1=90^\\circ$，则____。\n\n$\\frac{1}{2}$");
  });

  it("pastes formulas and blanks as they were copied", () => {
    const copied = schema.nodes.doc.create(null, [
      paragraph.create(null, [schema.text("若"), math("a<b\\text{ 且 }c"), schema.text("，"), math("90"), schema.text("，则"), blank.create({ label: "①", widthPt: 40 }), blank.create({ shape: "box" })]),
      blockMath.create({ latex: "\\frac{1}{2}", textAlign: "left" })
    ]);
    const { document } = parseHTML("<html><body></body></html>");
    const written = document.createElement("div");
    written.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(copied.content, { document: document as unknown as Document }));
    // Read back from the text of the clipboard, not from the elements it was written with.
    const clipboard = document.createElement("div");
    clipboard.innerHTML = written.innerHTML;
    const pasted: [string, Record<string, unknown>][] = [];
    DOMParser.fromSchema(schema).parseSlice(clipboard as unknown as HTMLElement, { preserveWhitespace: true }).content.descendants(node => {
      if (node.isAtom && !node.isText) pasted.push([node.type.name, node.attrs]);
    });
    expect(pasted).toMatchObject([
      ["mathInline", { latex: "a<b\\text{ 且 }c" }], ["mathInline", { latex: "90" }],
      ["blank", { label: "①", widthPt: 40, shape: null }], ["blank", { label: null, shape: "box" }],
      ["blockMath", { latex: "\\frac{1}{2}", textAlign: "left" }]
    ]);
  });
});
