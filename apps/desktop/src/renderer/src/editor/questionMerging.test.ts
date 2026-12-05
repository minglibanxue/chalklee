import { getSchema, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { projectChalkLeeGroupSolutions, restoreChalkLeeGroupSolutions } from "./groupSolutionContent";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { chalkLeeCanSplitGroupNode, chalkLeeFrameQuestionPlan, chalkLeeMergeQuestionsPlan, chalkLeeQuestionMergeRange, chalkLeeSplitQuestionGroupTransaction } from "./questionMerging";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);
const paragraph = (id: string, text: string): JSONContent => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const question = (id: string, number: string): JSONContent => ({
  type: "question", attrs: { id, number: { mode: "fixed", label: number } },
  content: [
    { type: "questionStem", attrs: { id: `${id}-stem` }, content: [paragraph(`${id}-p`, `第${number}题题干`)] },
    { type: "questionAnswer", attrs: { id: `${id}-answer` }, content: [paragraph(`${id}-a`, `答${number}`)] }
  ]
});
/** 二、磷酸亚铁锂: the material and questions 7 and 8 on it, then question 9 and a passage of its own. */
const paper = (): JSONContent[] => [
  question("q6", "6"),
  { type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "二、磷酸亚铁锂" }] },
  paragraph("flow", "以硫铁矿为原料制备磷酸亚铁锂"),
  paragraph("known", "已知 Ksp"),
  question("q7", "7"), question("q8", "8"), question("q9", "9")
];
const state = (content: JSONContent[]) => EditorState.create({
  doc: schema.nodeFromJSON({ type: "doc", content: content.map(node => projectChalkLeeGroupSolutions(node)) }),
  plugins: [history(), chalkLeeFixedNumberRunsPlugin()]
});
/** Where `text` starts (or ends) in the paper. */
const at = (doc: ProseMirrorNode, text: string, end = false) => {
  let found = -1;
  doc.descendants((node, position) => {
    if (found < 0 && node.isText && node.text!.includes(text)) found = position + node.text!.indexOf(text) + (end ? text.length : 0);
  });
  if (found < 0) throw new Error(text);
  return found;
};
const select = (current: EditorState, from: number, to: number) => current.apply(current.tr.setSelection(TextSelection.create(current.doc, from, to)));
const outline = (doc: ProseMirrorNode): string[] => {
  const out: string[] = [];
  doc.forEach(node => {
    if (node.type.name !== "questionGroup") { out.push(String(node.attrs.id)); return; }
    const list = node.content.content.find(child => child.type.name === "subQuestionList")!;
    out.push(`group[${list.content.content.map(sub => sub.attrs.number.label).join(",")}]`);
  });
  return out;
};
const merge = (current: EditorState) => {
  const plan = chalkLeeMergeQuestionsPlan(current);
  if (!plan || !("transaction" in plan)) throw new Error(plan ? plan.reason : "nothing to merge");
  return current.applyTransaction(closeHistory(plan.transaction)).state;
};

describe("合成一道题 from a selection", () => {
  it("takes the material before the first question selected, not the heading the selection starts on", () => {
    const current = select(state(paper()), at(state(paper()).doc, "二、"), at(state(paper()).doc, "第8题", true));
    const range = chalkLeeQuestionMergeRange(current)!;
    expect(range.blocks.map(block => block.attrs.id)).toEqual(["flow", "known", "q7", "q8"]);
    const next = merge(current);
    expect(outline(next.doc)).toEqual(["q6", "h", "group[7,8]", "q9"]);
    // The question after keeps its printed number; the questions put together keep theirs and their answers.
    expect(next.doc.lastChild!.attrs.number).toEqual({ mode: "fixed", label: "9" });
    const group = next.doc.child(2);
    expect(group.attrs.number).toEqual({ mode: "continue" });
    expect(group.content.content.filter(child => child.type.name === "questionSolution").map(child => child.attrs.questionId)).toEqual(["q7", "q8"]);
    expect(next.selection.$from.parent.attrs.id).toBe("flow");
  });

  it("leaves out a question the selection only reaches the start of", () => {
    const doc = state(paper()).doc;
    const current = select(state(paper()), at(doc, "以硫铁矿"), at(doc, "第9题"));
    expect(chalkLeeQuestionMergeRange(current)!.blocks.map(block => block.attrs.id)).toEqual(["flow", "known", "q7", "q8"]);
  });

  it("offers nothing for a selection in one question, and says why a question in parts cannot join", () => {
    const doc = state(paper()).doc;
    expect(chalkLeeMergeQuestionsPlan(select(state(paper()), at(doc, "第7题"), at(doc, "答7", true)))).toBeNull();
    const parts: JSONContent = { type: "questionGroup", attrs: { id: "g10", number: { mode: "fixed", label: "10" } }, content: [
      { type: "questionMaterial", attrs: { id: "g10-m" }, content: [paragraph("g10-mp", "电池示意图")] },
      { type: "subQuestionList", attrs: { id: "g10-list" }, content: [question("s1", "(1)"), question("s2", "(2)")] }
    ] };
    const withParts = state([...paper(), parts]);
    const plan = chalkLeeMergeQuestionsPlan(select(withParts, at(withParts.doc, "第9题"), at(withParts.doc, "答(2)", true)));
    expect(plan).toEqual({ reason: "第 10 题有自己的小题，不能再并进一道题" });
    expect(chalkLeeCanSplitGroupNode(withParts.doc.lastChild!)).toBe(false);
  });
});

describe("a question framed on the original", () => {
  const apply = (current: EditorState, found: ReturnType<typeof chalkLeeFrameQuestionPlan>) => {
    if (!found || !("transaction" in found.plan)) throw new Error(found && "reason" in found.plan ? found.plan.reason : "nothing to do");
    return current.applyTransaction(found.plan.transaction).state.doc;
  };

  it("puts together what lies from the first block framed to the last, leaving the heading out, and names the questions", () => {
    const current = state(paper());
    // Printed in the frame: the heading, the material's first paragraph and a line of question 8's stem.
    const found = chalkLeeFrameQuestionPlan(current, ["h", "flow", "q8-p"])!;
    expect(found.names).toBe("材料和第 7–8 题");
    expect(found.questions).toEqual(["q7", "q8"]);
    expect(outline(apply(current, found))).toEqual(["q6", "h", "group[7,8]", "q9"]);
    expect(chalkLeeFrameQuestionPlan(current, ["q7-p"])).toBeNull();
  });

  it("gives a question what the conversion left after it, and makes paragraphs framed alone a question", () => {
    const current = state([question("q6", "6"), paragraph("figure", "（第6题图）"), paragraph("lead", "7．小球从静止释放"), paragraph("rest", "求落地时间"), question("q8", "8")]);
    const six = chalkLeeFrameQuestionPlan(current, ["q6-p", "figure"])!;
    expect(six.names).toBe("第 6 题和后面的内容");
    const doc = apply(current, six);
    expect(outline(doc)).toEqual(["q6", "lead", "rest", "q8"]);
    expect(doc.firstChild!.firstChild!.textContent).toBe("第6题题干（第6题图）");
    const seven = chalkLeeFrameQuestionPlan(current, ["lead", "rest"])!;
    expect(seven.names).toBe("这几段");
    const made = apply(current, seven).child(2);
    expect(made.type.name).toBe("question");
    expect(made.attrs.number).toEqual({ mode: "fixed", label: "7" });
    expect(made.textContent).toBe("小球从静止释放求落地时间");
  });
});

describe("拆开", () => {
  it("puts the paper back as it was, numbers and answers included, and undoes in one step", () => {
    const original = state(paper());
    const merged = merge(select(original, at(original.doc, "以硫铁矿"), at(original.doc, "第8题", true)));
    const position = (() => { let found = -1; merged.doc.forEach((node, offset) => { if (node.type.name === "questionGroup") found = offset; }); return found; })();
    expect(chalkLeeCanSplitGroupNode(merged.doc.nodeAt(position)!)).toBe(true);
    const split = merged.applyTransaction(closeHistory(chalkLeeSplitQuestionGroupTransaction(merged, position)!)).state;
    expect(split.doc.toJSON()).toEqual(original.doc.toJSON());
    let undone = split;
    undo(undone, transaction => { undone = undone.apply(transaction); });
    expect(outline(undone.doc)).toEqual(["q6", "h", "group[7,8]", "q9"]);
    expect(restoreChalkLeeGroupSolutions(undone.doc.child(2).toJSON()).content![1].content![0].content!.map((part: JSONContent) => part.type))
      .toEqual(["questionStem", "questionAnswer"]);
  });
});
