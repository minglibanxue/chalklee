import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState } from "@tiptap/pm/state";
import { expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { pictureLinePlugin } from "./pictureLines";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ...chalkLeeStructuralExtensions] as never);
const picture = (id: string) => schema.nodes.imageInline.create({ id, assetId: "asset", widthPt: 120, heightPt: 60 });
const line = (id: string, textAlign: string | null, ...content: string[]) => schema.nodes.paragraph.create({ id, textAlign }, content.map(item => item.startsWith("#") ? picture(item) : schema.text(item)));

it("marks the lines of pictures alone, and follows typing, alignment and moves beside one another", () => {
  const plugin = pictureLinePlugin();
  let state = EditorState.create({ plugins: [plugin], doc: schema.nodes.doc.create(null, [
    line("one", "center", "#a"), line("two", "right", "#b", " ", "#c"), line("text", null, "如图", "#d"), line("plain", null, "题干"),
    schema.nodes.question.create({ id: "q" }, [
      schema.nodes.questionStem.create({ id: "stem" }, [line("row", null, "#e", "#f")]),
      schema.nodes.optionGroup.create({ id: "options" }, ["A", "B"].map(label => schema.nodes.option.create({ id: label, label }, [line(`${label}-line`, null, `#${label}`)])))
    ])
  ]) });
  const marks = () => Object.fromEntries(plugin.getState(state)!.find().sort((a, b) => a.from - b.from)
    .map(mark => [state.doc.nodeAt(mark.from)!.attrs.id, (mark as unknown as { type: { attrs: Record<string, string> } }).type.attrs["data-picture-line"]]));
  const held = () => plugin.getState(state)!.find().filter(mark => "data-picture-align" in (mark as unknown as { type: { attrs: object } }).type.attrs).length;
  expect(held()).toBe(2);
  const at = (id: string) => { let found = -1; state.doc.descendants((node, position) => { if (node.attrs.id === id) found = position; }); return found; };
  const original = { one: "one", two: "right", row: "left" };
  expect(marks()).toEqual(original);

  state = state.apply(state.tr.insertText("图", at("one") + 1));
  expect(marks()).toEqual({ two: "right", row: "left" });
  state = state.apply(state.tr.delete(at("one") + 1, at("one") + 2));
  expect(marks()).toEqual(original);

  state = state.apply(state.tr.setNodeMarkup(at("two"), undefined, { ...state.doc.nodeAt(at("two"))!.attrs, textAlign: "center" }));
  expect(marks()).toEqual({ ...original, two: "center" });
  state = state.apply(state.tr.delete(at("text") + 1, at("text") + 3));
  expect(marks()).toEqual({ ...original, two: "center", text: "one" });
  state = state.apply(state.tr.join(at("text")));
  expect(marks()).toEqual({ ...original, two: "center" });
  state = state.apply(state.tr.delete(at("two"), at("two") + state.doc.nodeAt(at("two"))!.nodeSize));
  expect(marks()).toEqual({ one: "one", row: "left" });
});
