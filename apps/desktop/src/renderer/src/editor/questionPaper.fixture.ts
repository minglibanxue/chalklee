import { getSchema, type JSONContent } from "@tiptap/core";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { expect } from "vitest";
import { CHALKLEE_ANSWERS_PLACED } from "./answerPlacing";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { projectChalkLeeGroupSolutions, restoreChalkLeeGroupSolutions } from "./groupSolutionContent";

/** Papers for tests of moving words into questions: built from a few words each, and read back the same way. */
export const schema = getSchema(chalkLeeExtensions);
export const p = (id: string, text: string): JSONContent => ({ type: "paragraph", attrs: { id }, content: text ? [{ type: "text", text }] : [] });
export const image = (id: string): JSONContent => ({ type: "image", attrs: { id, assetId: `${id}.png` } });
export const heading = (id: string, text: string): JSONContent => ({ type: "heading", attrs: { id, level: 2 }, content: [{ type: "text", text }] });
export const part = (type: string, id: string, ...blocks: JSONContent[]): JSONContent => ({ type, attrs: { id }, content: blocks });
export const fixed = (label: string) => ({ mode: "fixed", label });
export const question = (id: string, label: string, text: string, ...more: JSONContent[]): JSONContent =>
  ({ type: "question", attrs: { id, number: fixed(label) }, content: [part("questionStem", `${id}-stem`, p(`${id}-p`, text)), ...more] });
export const group = (id: string, label: string, ...questions: JSONContent[]): JSONContent => ({
  type: "questionGroup", attrs: { id, number: fixed(label) }, content: [part("questionMaterial", `${id}-m`, p(`${id}-mp`, "材料")), { type: "subQuestionList", content: questions }]
});
export const waiting = (id: string, path: string, answer: JSONContent[], analysis: JSONContent[] = []): JSONContent[] => [
  p(id, `第 ${path} 题答案（待关联）`), ...answer.length ? [p(`${id}-a`, "答案"), ...answer] : [], ...analysis.length ? [p(`${id}-x`, "解析"), ...analysis] : []
];

export const paper = (...content: JSONContent[]) => {
  const state = EditorState.create({
    doc: schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: {} }, content: content.map(node => projectChalkLeeGroupSolutions(node)) }),
    plugins: [history(), chalkLeeFixedNumberRunsPlugin()]
  });
  state.doc.check();
  return state;
};
export const at = (doc: ProseMirrorNode, id: string, end = false) => {
  let found = -1;
  doc.descendants((node, position) => { if (node.attrs.id === id) found = position + 1 + (end ? node.content.size : 0); });
  if (found < 0) throw new Error(id);
  return found;
};
export const select = (state: EditorState, from: string, to: string) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(state.doc, from), at(state.doc, to, true))));
export const text = (node: JSONContent): string => node.type === "text" ? node.text! : node.type === "image" ? "[图]" : (node.content ?? []).map(text).join(node.type === "paragraph" ? "" : "/");
/** The paper as it is saved: each block's words, a question as its number and parts. */
export const read = (doc: ProseMirrorNode) => doc.content.content.map(block => {
  const show = (node: JSONContent): unknown => node.type === "question" || node.type === "questionGroup" ? Object.fromEntries([
    ["n", node.attrs!.number.label ?? node.attrs!.number.mode],
    ...node.content!.map(child => [child.type!.replace(/^question/, "").toLowerCase(), child.type === "subQuestionList" ? child.content!.map(show) : text(child)])
  ]) : text(node);
  return show(restoreChalkLeeGroupSolutions(block.toJSON() as JSONContent));
});
export const apply = (state: EditorState, made: { transaction: EditorState["tr"]; notice: string } | null) => {
  if (!made) throw new Error("nothing placed");
  const next = state.applyTransaction(closeHistory(made.transaction)).state;
  next.doc.check();
  const ids: string[] = [];
  next.doc.descendants(node => { if (node.type.name !== "questionSolution" && node.attrs.id) ids.push(node.attrs.id); });
  expect(new Set(ids).size).toBe(ids.length);
  return { state: next, notice: made.notice, placed: made.transaction.getMeta(CHALKLEE_ANSWERS_PLACED) };
};
export const undone = (state: EditorState) => { let next = state; undo(state, transaction => { next = state.apply(transaction); }); return next; };
