import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeInlineMathNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeMathPunctuationExtension, chalkLeeMathPunctuationDecorations } from "./mathPunctuation";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false, heading: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeInlineMathNode]);
/** A paragraph from text where $…$ is a formula. */
const line = (source: string) => schema.nodes.paragraph.create(null, source.split(/(\$[^$]+\$)/).filter(Boolean)
  .map(part => part.startsWith("$") ? schema.nodes.mathInline.create({ latex: part.slice(1, -1) }) : schema.text(part)));
const held = (doc: ReturnType<typeof schema.nodes.doc.create>, decorations = chalkLeeMathPunctuationDecorations(doc)) =>
  decorations.map(decoration => [doc.nodeAt(decoration.from)?.attrs.latex, (decoration as unknown as { type: { attrs: { class: string } } }).type.attrs.class]);

describe("formulas held to the marks beside them", () => {
  it("keeps a closing mark off the next line's start and an opening one off the line's end, still letting a run of formulas wrap after its marks", () => {
    const doc = schema.nodes.doc.create(null, [
      line("交于点$P$．"),
      line("连$EM$、$MN$、$NA$，求周长"),
      line("则（$x+1$）$y$中"),
      line("$a$ 与 $b$")
    ]);
    expect(held(doc)).toEqual([
      ["P", "chalklee-math-before-closing"],
      ["EM", "chalklee-math-before-closing"], ["MN", "chalklee-math-before-closing"], ["NA", "chalklee-math-before-closing"],
      ["x+1", "chalklee-math-before-closing chalklee-math-after-opening"]
    ]);
  });

  it("looks again at the line a change touches", () => {
    const plugin = ChalkLeeMathPunctuationExtension.config.addProseMirrorPlugins!.call({} as never)[0];
    let state = EditorState.create({ doc: schema.nodes.doc.create(null, [line("点$P$在"), line("点$Q$．")]), plugins: [plugin] });
    const decorations = () => held(state.doc, plugin.getState(state)!.find());
    expect(decorations()).toEqual([["Q", "chalklee-math-before-closing"]]);
    // Type “．” right after P, then delete the “．” after Q.
    state = state.apply(state.tr.insertText("．", 3));
    const end = state.doc.content.size - 1;
    state = state.apply(state.tr.delete(end - 1, end));
    expect(decorations()).toEqual([["P", "chalklee-math-before-closing"]]);
  });
});
