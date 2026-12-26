import { getSchema } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode, Slice } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Plugin } from "@tiptap/pm/state";
import type { DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { ChalkLeeAnswerBracketExtension } from "./answerBrackets";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeDropImageTransaction, chalkLeeImageLayoutTransaction, chalkLeeNudgeImageTransaction } from "./imageLayout";
import { pastePictures } from "./imagePaste";
import { chalkLeeQuestionTypePlugin } from "./questionTypeMarks";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ...chalkLeeStructuralExtensions
]);
const paragraph = (text = "") => schema.nodes.paragraph.create(null, text ? schema.text(text) : undefined);
const options = (...texts: string[]) => schema.nodes.optionGroup.create(null, texts.map((text, i) => schema.nodes.option.create({ label: "ABCD"[i] }, paragraph(text))));
const question = (id: string, stem: string, ...choices: string[]) =>
  schema.nodes.question.create({ id }, [schema.nodes.questionStem.create(null, paragraph(stem)), ...(choices.length ? [options(...choices)] : [])]);

const brackets = (ChalkLeeAnswerBracketExtension.config.addProseMirrorPlugins as () => Plugin[])()[0];
const paper = (look: string | { place?: string; width: number } | null, ...content: ProseMirrorNode[]) => EditorState.create({
  doc: schema.nodes.doc.create({ runtimeLayout: { boxStyles: {}, ...(typeof look === "string" ? { answerBracket: look } : look ? { ...(look.place ? { answerBracket: look.place } : {}), answerBracketWidth: look.width } : {}) } }, content), plugins: [chalkLeeQuestionTypePlugin(), brackets]
});
/** What is drawn on each question: the words a mark covers, or a widget's own bracket. */
const drawn = (state: EditorState) => (brackets.getState(state).decorations as DecorationSet).find().sort((a, b) => a.from - b.from || a.to - b.to)
  .filter(mark => mark.spec.answerBracket !== "line" && mark.spec.answerBracket !== "question")
  .map(mark => mark.spec.answerBracket ? `${mark.spec.answerBracket}:${state.doc.textBetween(mark.from, mark.to)}` : String(mark.spec.key).split(":").slice(0, 3).join(":"));
const at = (state: EditorState, text: string) => {
  let found = -1;
  state.doc.descendants((node, position) => { if (node.isText && node.text!.includes(text)) found = position + node.text!.indexOf(text); });
  return found;
};

describe("the bracket to answer in, on the paper", () => {
  const questions = () => [question("q1", "正确的是（　　）。", "甲", "乙"), question("q2", "与（　　）相等的是", "甲", "乙"), question("q3", "正确的是", "甲", "乙"), question("q4", "计算", )];

  it("is drawn nowhere else unless the paper says so, and leaves the document as it is", () => {
    expect(drawn(paper(null, ...questions()))).toEqual([]);
    const state = paper("beforeNumber", ...questions());
    expect(drawn(state)).toEqual(["bracket:q1:（　　）", "away:（　　）", "bracket:q3:（　　）"]);
    expect(state.doc.child(0).textContent).toBe("正确的是（　　）。甲乙");
    expect(drawn(paper("right", ...questions()))).toEqual(["right:（　　）", "bracket-end:q1:（　　）"]);
  });

  it("hides the spaces typed to push the bracket to the right, but not a single one", () => {
    expect(drawn(paper("right", question("q1", "正确的是     （）", "甲", "乙")))).toEqual(["spaces:     ", "right:（）", "bracket-end:q1:（）"]);
    expect(drawn(paper("right", question("q1", "正确的是 （）", "甲", "乙")))).toEqual(["right:（）", "bracket-end:q1:（）"]);
  });

  it("keeps a picture dropped on a right-aligned answer before the whole bracket and its padding", () => {
    const picture = schema.nodes.imageInline.create({ id: "pic", assetId: "a" });
    let state = paper("right", question("q", "正确的是    （　　）。", "甲", "乙"));
    state = state.apply(state.tr.insert(at(state, "正确"), picture));
    const move = chalkLeeDropImageTransaction(state, "pic", { kind: "inline", pos: at(state, "（") + 2 });
    state = state.apply(move!);
    const line = state.doc.firstChild!.firstChild!.firstChild!;
    expect(line.children.map(n => n.text ?? n.type.name)).toEqual(["正确的是", "imageInline", "    （　　）。"]);
    expect(drawn(state)).toEqual(["spaces:    ", "right:（　　）", "bracket-end:q:（　　）"]);
    expect(chalkLeeNudgeImageTransaction(state, "pic", "right")).toBeNull();
  });

  it("keeps the answer intact when a float anchored inside it becomes inline", () => {
    const picture = schema.nodes.image.create({ id: "pic", assetId: "a", layout: "wrap-right", freeFloat: true,
      pictureAnchor: { blockId: "s", textOffset: 5, side: "right", insetPt: 0, offsetPt: 0 } });
    const line = schema.nodes.paragraph.create({ id: "s" }, schema.text("正确的是（B）"));
    const stem = schema.nodes.questionStem.create(null, [picture, line]);
    const state = paper("right", schema.nodes.question.create({ id: "q" }, [stem, options("甲", "乙")]));
    const next = state.apply(chalkLeeImageLayoutTransaction(state, "pic", "inline")!);
    expect(next.doc.firstChild!.firstChild!.firstChild!.children.map(n => n.text ?? n.type.name)).toEqual(["正确的是", "imageInline", "（B）"]);
    expect(drawn(next)).toContain("right:（B）");
  });

  it("pastes a row at a bracket caret without consuming the opening parenthesis, leaving ordinary text alone", () => {
    const images = ["a", "b"].map(id => schema.nodes.imageInline.create({ id, assetId: id }));
    const paste = (words: string) => {
      let state = paper("right", question("q", words, "甲", "乙"));
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at(state, "（") + 2)));
      return state.apply(pastePictures(state, new Slice(Fragment.from(images), 0, 0), new Map())!);
    };
    const result = paste("正确的是（　　）");
    expect(result.doc.firstChild!.firstChild!.firstChild!.children.map(n => n.text ?? n.attrs.id)).toEqual(["正确的是", "a", "b", "（　　）"]);
    expect(drawn(result)).toContain("right:（　　）");
    const middle = paste("与（　　）相等的是");
    expect(middle.doc.firstChild!.firstChild!.firstChild!.children.map(n => n.text ?? n.attrs.id)).toEqual(["与（　", "a", "b", "　）相等的是"]);
  });

  it("is as wide as the spaces typed in it, until the paper makes them all alike", () => {
    const spacing = (state: EditorState) => (brackets.getState(state).decorations as DecorationSet).find(undefined, undefined, spec => /right|wide/.test(spec.answerBracket ?? ""))
      .map(mark => /letter-spacing:([^;]*)/.exec((mark as unknown as { type: { attrs: { style: string } } }).type.attrs.style)![1]);
    let state = paper("right", question("q1", "正确的是（　　）", "甲", "乙"));
    expect(spacing(state)).toEqual(["0em"]);
    const space = at(state, "（") + 1;
    state = state.apply(state.tr.delete(space, space + 1));
    expect(drawn(state)).toEqual(["right:（　）", "bracket-end:q1:（　）"]);
    expect(spacing(state)).toEqual(["0em"]);
    // （　） and （） both take 3 characters' room, and one inside a sentence with them.
    const all = () => [question("q1", "正确的是（　）", "甲", "乙"), question("q2", "与（）相等的是", "甲", "乙"), question("q3", "甲（），乙（）", "甲", "乙"), question("q4", "计算（）")];
    expect(spacing(paper({ place: "right", width: 3 }, ...all()))).toEqual(["1em", "3em"]);
    expect(drawn(paper({ width: 3 }, ...all()))).toEqual(["wide:（　）", "wide:（）"]);
    expect(drawn(paper({ place: "beforeNumber", width: 3 }, ...all()))).toEqual(["bracket:q1:（　　　）", "away:（　）", "wide:（）"]);
  });

  it("makes room for the teacher's letters printed in it, however narrow it is typed", () => {
    const answered = (id: string, stem: string, letters: string) => schema.nodes.question.create({ id }, [
      schema.nodes.questionStem.create(null, paragraph(stem)), options("甲", "乙"), schema.nodes.questionAnswer.create(null, paragraph(letters))]);
    const inStem = (width?: number, place?: string) => EditorState.create({
      doc: schema.nodes.doc.create({ runtimeLayout: { boxStyles: {}, answersInStem: true, ...(place ? { answerBracket: place } : {}), ...(width ? { answerBracketWidth: width } : {}) } },
        [answered("q1", "正确的是（）", "A"), answered("q2", "正确的是（　　）", "B"), answered("q3", "正确的是（　）", "ACD")]),
      plugins: [brackets]
    });
    const marks = (state: EditorState) => (brackets.getState(state).decorations as DecorationSet).find(undefined, undefined, spec => /inStem|wide|right/.test(spec.answerBracket ?? ""))
      .filter(mark => state.doc.textBetween(mark.from, mark.to).startsWith("（"))
      .map(mark => { const attrs = (mark as unknown as { type: { attrs: { style?: string; "data-answer-in-bracket"?: string } } }).type.attrs;
        return `${state.doc.textBetween(mark.from, mark.to)}${attrs["data-answer-in-bracket"]}:${/letter-spacing:([^;]*)/.exec(attrs.style ?? "")?.[1] ?? "as typed"}`; });
    // A letter takes .7 of a character, with half a character on each side.
    expect(marks(inStem())).toEqual(["（）A:1.7em", "（　　）B:as typed", "（　）ACD:1.05em"]);
    expect(marks(inStem(3))).toEqual(["（）A:3em", "（　　）B:0.333em", "（　）ACD:1.05em"]);
    expect(marks(inStem(undefined, "right"))).toEqual(["（）A:1.7em", "（　　）B:0em", "（　）ACD:1.05em"]);
  });

  it("shows the answer printed in a bracket under its question only while the caret is at it", () => {
    const stem = schema.nodes.questionStem.create(null, paragraph("正确的是（　　）"));
    const answered = schema.nodes.question.create({ id: "q" }, [stem, options("甲", "乙"), schema.nodes.questionAnswer.create(null, paragraph("B"))]);
    const state = EditorState.create({ doc: schema.nodes.doc.create({ runtimeLayout: { boxStyles: {}, answersInStem: true } }, [answered]), plugins: [brackets] });
    const opened = (position: number) => {
      const at = state.apply(state.tr.setSelection(TextSelection.create(state.doc, position)));
      return (brackets.props.decorations!.call(brackets, at) as DecorationSet).find()
        .filter(mark => (mark as unknown as { type: { attrs?: { class?: string } } }).type.attrs?.class === "is-answer-open").map(mark => state.doc.textBetween(mark.from, mark.to));
    };
    expect(opened(at(state, "正确") + 1)).toEqual([]);
    expect(opened(at(state, "（"))).toEqual([]);
    expect(opened(at(state, "（") + 2)).toEqual(["B"]);
    expect(opened(at(state, "B") + 1)).toEqual(["B"]);
    expect(opened(at(state, "甲"))).toEqual([]);
  });

  it("follows 判断题 named by a heading, and stops when the heading no longer says so", () => {
    const heading = schema.nodes.heading.create({ level: 2 }, schema.text("二、判断题"));
    let state = paper("beforeNumber", heading, question("q1", "直角都相等。"));
    expect(drawn(state)).toEqual(["bracket:q1:（　　）"]);
    state = state.apply(state.tr.insertText("解答题", at(state, "判断题"), at(state, "判断题") + 3));
    expect(drawn(state)).toEqual([]);
  });

  it("reads a question again as it is typed in", () => {
    let state = paper("right", question("q0", "甲（　　）", "甲", "乙"), question("q1", "正确的是", "甲", "乙"));
    const end = at(state, "正确的是") + 4;
    state = state.apply(state.tr.insertText("（", end));
    expect(drawn(state)).toHaveLength(2);
    state = state.apply(state.tr.insertText("）", end + 1));
    expect(drawn(state)).toEqual(["right:（　　）", "bracket-end:q0:（　　）", "right:（）", "bracket-end:q1:（）"]);
    // Words after it make it part of a sentence, which it stays in.
    state = state.apply(state.tr.insertText("的数", end + 2));
    expect(drawn(state)).toHaveLength(2);
  });

  it("moves a group's subquestions' brackets, adding none where they answer from shared choices", () => {
    const sub = (id: string, stem: string, ...choices: string[]) => question(id, stem, ...choices);
    const group = (...content: ProseMirrorNode[]) => schema.nodes.questionGroup.create({ id: "g" }, content);
    const list = (...subs: ProseMirrorNode[]) => schema.nodes.subQuestionList.create(null, subs);
    const material = schema.nodes.questionMaterial.create(null, paragraph("材料"));
    expect(drawn(paper("beforeNumber", group(material, list(sub("s1", "主旨是（　　）", "甲", "乙"), sub("s2", "为什么？")))))).toEqual(["bracket:s1:（　　）", "away:（　　）"]);
    expect(drawn(paper("beforeNumber", group(material, options("甲", "乙"), list(sub("s1", "喜欢运动。（　　）"), sub("s2", "喜欢读书。")))))).toEqual(["bracket:s1:（　　）", "away:（　　）"]);
  });

  it("keeps the caret in front of a bracket printed elsewhere", () => {
    const state = paper("beforeNumber", ...questions());
    const start = at(state, "正确的是（") + 4;
    const moved = state.applyTransaction(state.tr.setSelection(TextSelection.create(state.doc, start + 4))).state;
    expect(moved.selection.from).toBe(start);
    const free = paper("right", ...questions());
    expect(free.applyTransaction(free.tr.setSelection(TextSelection.create(free.doc, start + 2))).state.selection.from).toBe(start + 2);
  });
});
