import { renderToStaticMarkup } from "react-dom/server";
import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { expect, it } from "vitest";
import { QuestionNodeView } from "./QuestionNodeView";

it("renders a question once more after the edit that took it out", () => {
  const schema = new Schema({ nodes: {
    doc: { content: "block+" }, paragraph: { group: "block", content: "text*" }, text: {},
    question: { group: "block", content: "questionStem", attrs: { id: { default: null }, number: { default: { mode: "auto" } }, runtimeClassFrame: { default: null } } },
    questionStem: { content: "paragraph+" }
  } });
  const stem = schema.node("questionStem", null, [schema.node("paragraph", null, schema.text("已经撤销的题"))]);
  const question = schema.node("question", { id: "q" }, [stem]);
  const state = EditorState.create({ doc: schema.node("doc", null, [schema.node("paragraph", null, schema.text("原来的段落"))]) });
  const editor = { state, isEditable: true, isDestroyed: false, view: { dom: { closest: () => null } } };
  for (const position of [2, 300]) {
    expect(() => renderToStaticMarkup(<QuestionNodeView {...{ editor, node: question, getPos: () => position, selected: true, decorations: [] } as any} />)).not.toThrow();
  }
});
