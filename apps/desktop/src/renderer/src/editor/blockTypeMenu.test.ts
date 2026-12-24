import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import {
  CHALKLEE_TYPE_JOIN, CHALKLEE_TYPE_LOOK_RESTORE, CHALKLEE_TYPE_LOOK_SPREAD, chalkLeeAnswerChoice,
  chalkLeeParagraphTypeOptions,
  chalkLeeParagraphTypeValue, chalkLeeQuestionTypeOptions, chalkLeeQuestionTypeValue
} from "./blockTypeMenu";
import { chalkLeeBoxKindChoices } from "./boxKinds";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words));
const heading = (id: string, level: number, words: string) => schema.nodes.heading.create({ id, level }, schema.text(words));
const question = (id: string, category: number | null = null) => schema.nodes.question.create(
  { id, number: { mode: "auto" }, category },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, text(`${id}_body`, `第 ${id} 题`))
);
const layout = (styles?: ChalkLeeEditorLayout["styles"]) => ({ boxStyles: {}, ...(styles ? { styles } : {}) }) as unknown as ChalkLeeEditorLayout;
function paper(blocks: Parameters<typeof schema.nodes.doc.create>[1], caret = 1, styles?: ChalkLeeEditorLayout["styles"]) {
  const doc = schema.nodes.doc.create({ runtimeLayout: layout(styles) }, blocks);
  return EditorState.create({ doc, selection: TextSelection.create(doc, caret) });
}
const labels = (options: ReturnType<typeof chalkLeeParagraphTypeOptions>) => options.map(option => option.label);

const menuOf = (options: ReturnType<typeof chalkLeeParagraphTypeOptions>) => {
  const groups: Record<string, string[]> = {};
  for (const option of options) (groups[option.group?.trim() ?? ""] ??= []).push(option.label);
  return groups;
};

describe("the type tag's menu for a paragraph", () => {
  it("offers the four groups, 标题, 正文和其他, 题目 and 知识, and says what the paragraph is", () => {
    const state = paper([heading("h", 2, "一、选择题"), text("p", "计算 1+1。")]);
    expect(chalkLeeParagraphTypeValue(state)).toBe("heading-2");
    const frames = chalkLeeBoxKindChoices(state.doc);
    const options = chalkLeeParagraphTypeOptions(state, { frames, shortcut: level => `⌥⌘${level}` });
    // 大标题 and 标题 1 to 标题 3, and any deeper level the paper has; the rest under 更多. 学习目标 is not 知识.
    expect(menuOf(options)).toEqual({
      "标题": ["大标题", "副标题", "标题 1", "标题 2", "标题 3"], "正文和其他": ["正文", "学习目标"],
      "题目": ["普通题", "例题", "练习", "变式", "新种类"], "知识": ["知识要点", "方法", "注意", "新种类"], "": ["更多"]
    });
    expect(menuOf(chalkLeeParagraphTypeOptions(state, { frames, more: true }))["标题"]).toEqual(["大标题", "副标题", "标题 1", "标题 2", "标题 3", "标题 4", "标题 5"]);
    expect(menuOf(chalkLeeParagraphTypeOptions(state, { frames, more: true }))["正文和其他"]).toEqual(["正文", "学习目标", "作者与日期", "导语", "重点句", "引文", "说明", "有序列表", "无序列表"]);
    // 标题 2 (h3) is ⌥⌘2; 大标题 has no key.
    expect(options.find(option => option.value === "heading-3")?.meta).toBe("⌥⌘2");
    expect(options.find(option => option.value === "heading-1")?.meta).toBeUndefined();
    // Each kind says what its first question would print.
    expect(["普通题", "例题", "练习", "变式"].map(label => options.find(option => option.label === label)?.meta)).toEqual(["1.", "例1", "练习1", "变式1-1"]);
    // ＋ 新种类 is written in the menu itself.
    expect(options.filter(option => option.input).map(option => option.value)).toEqual(["kind:question:", "kind:knowledge:"]);
  });

  it("lists the kinds the document has, under their own names, each with what it prints", () => {
    const state = paper([text("p", "计算 1+1。"), question("a", 4)], 1, { version: 1, paragraphs: {}, categories: { 2: { label: "典例" }, 4: { label: "变式", numberStyle: "sub" } } } as unknown as ChalkLeeEditorLayout["styles"]);
    const options = chalkLeeParagraphTypeOptions(state);
    expect(menuOf(options)["题目"]).toEqual(["普通题", "典例", "练习", "变式", "新种类"]);
    expect(options.find(option => option.label === "变式")?.meta).toBe("变式1-1");
  });

  it("offers the kinds the teacher added before, which can be taken off the list", () => {
    const state = paper([text("p", "计算 1+1。")]);
    const options = chalkLeeParagraphTypeOptions(state, { frames: chalkLeeBoxKindChoices(state.doc, ["记忆口诀"]), questionKinds: ["跟踪训练", "例题"] });
    expect(menuOf(options)["题目"]).toEqual(["普通题", "例题", "练习", "变式", "跟踪训练", "新种类"]);
    expect(menuOf(options)["知识"]).toEqual(["知识要点", "方法", "注意", "记忆口诀", "新种类"]);
    expect(options.filter(option => option.removeLabel).map(option => option.label)).toEqual(["跟踪训练", "记忆口诀"]);
  });

  it("writes the key of each kind of question, which words can be made with, and offers every kind for words read as questions", () => {
    const state = paper([text("p", "【变式1】计算 1+1。"), text("a", "【答案】2")]);
    const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, state.doc.content.size - 1)));
    const kinds = (question: { kind: "make"; name: null } | null) => chalkLeeParagraphTypeOptions(selected, { question, kindShortcut: digit => `Alt+${digit}` })
      .filter(option => option.group === "题目" && !option.input).map(option => [option.label, option.meta, Boolean(option.disabled)]);
    expect(kinds({ kind: "make", name: null })).toEqual([["普通题", "Alt+0", false], ["例题", "Alt+1", false], ["练习", "Alt+2", false], ["变式", "Alt+3", false]]);
    expect(kinds(null).every(([, , disabled]) => disabled)).toBe(true);
    // The selection starts in a question: what follows it can go back into it from its own menu.
    expect(chalkLeeQuestionTypeOptions(state, { unmarkable: true, join: "第 3 题" })[0]).toMatchObject({ value: CHALKLEE_TYPE_JOIN, label: "并入第 3 题", action: true });
  });

  it("offers what selected words can be made, and a look to give or take back", () => {
    const state = paper([text("p", "计算 1+1。")]);
    const options = chalkLeeParagraphTypeOptions(state, { question: { kind: "join", name: "第 3 题" }, look: { label: "标题 2", spread: true } });
    expect(options.find(option => option.value === CHALKLEE_TYPE_JOIN)).toMatchObject({ label: "并入第 3 题", action: true });
    expect(options.find(option => option.value === CHALKLEE_TYPE_LOOK_SPREAD)).toMatchObject({ label: "所有标题 2 都改成这样", meta: "F3", action: true });
    expect(options.find(option => option.value === CHALKLEE_TYPE_LOOK_RESTORE)).toMatchObject({ label: "恢复成标题 2 的样子", action: true });
    // The only one of its kind has no others to give its look to; it can still go back to its kind's.
    const alone = chalkLeeParagraphTypeOptions(state, { look: { label: "正文", spread: false } });
    expect(alone.some(option => option.value === CHALKLEE_TYPE_LOOK_SPREAD)).toBe(false);
    expect(alone.find(option => option.value === CHALKLEE_TYPE_LOOK_RESTORE)?.label).toBe("恢复成正文的样子");
    // Words in a question cannot be framed: 知识 is not offered, nor is joining without a question before.
    expect(menuOf(chalkLeeParagraphTypeOptions(state))["知识"]).toBeUndefined();
    expect(chalkLeeParagraphTypeOptions(state).some(option => option.value === CHALKLEE_TYPE_JOIN)).toBe(false);
  });
});

describe("答案和解析 in the type tag's menu", () => {
  const accepts = (typed: string) => typed === "12";

  it("gives the lines selected to the question before them, or to another by its number, ahead of the kinds", () => {
    const state = paper([question("a"), text("p", "因为 2 是偶数。")]);
    const options = chalkLeeParagraphTypeOptions(state, { answer: { name: "第 3 题", labelled: false, inside: null, accepts } });
    expect(options.slice(0, 4).map(({ label, group }) => [label, group])).toEqual(["第 3 题的答案", "第 3 题的解析", "其他题的答案", "其他题的解析"].map(label => [label, "答案和解析"]));
    expect(options[2].input?.accept?.("12")).toBe(true);
    expect(options[2].input?.accept?.("13")).toBe(false);
    expect(options.slice(0, 4).map(({ value }) => chalkLeeAnswerChoice(value.endsWith(":") ? `${value}12` : value))).toEqual([
      { part: "questionAnswer" }, { part: "questionAnalysis" }, { part: "questionAnswer", typed: "12" }, { part: "questionAnalysis", typed: "12" }]);
    expect(chalkLeeAnswerChoice("question")).toBeNull();
  });

  it("leaves out the part the lines are in, asks for nothing the words say, and has none for a caret", () => {
    const state = paper([question("a")], 3);
    const inside = chalkLeeQuestionTypeOptions(state, { unmarkable: true, answer: { name: "第 1 题", labelled: false, inside: "questionAnswer", accepts } });
    expect(menuOf(inside)["答案和解析"]).toEqual(["第 1 题的解析", "其他题的答案", "其他题的解析"]);
    const labelled = chalkLeeQuestionTypeOptions(state, { unmarkable: true, answer: { name: "第 1 题", labelled: true, inside: null, accepts } });
    expect(menuOf(labelled)["答案和解析"]).toEqual(["放进第 1 题", "放进其他题"]);
    expect(chalkLeeAnswerChoice(labelled[0].value)).toEqual({ part: null });
    expect(menuOf(chalkLeeQuestionTypeOptions(state, { unmarkable: true }))["答案和解析"]).toBeUndefined();
  });
});

describe("the type tag's menu for a question", () => {
  it("says the question's kind, and offers 正文 only where the question can go back to its words", () => {
    const state = paper([question("a", 2)], 3);
    expect(chalkLeeQuestionTypeValue(2)).toBe("category:2");
    // A question of no class is 普通题.
    expect(chalkLeeQuestionTypeValue(null)).toBe("question");
    expect(chalkLeeQuestionTypeValue(1)).toBe("question");
    const options = chalkLeeQuestionTypeOptions(state, { unmarkable: false });
    expect(labels(options)).toEqual(["普通题", "例题", "练习", "变式", "新种类", "正文"]);
    expect(options.find(option => option.label === "正文")?.disabled).toBe(true);
    expect(chalkLeeQuestionTypeOptions(state, { unmarkable: true }).find(option => option.label === "正文")?.disabled).toBe(false);
    // Each kind has its key beside it by its place, 变式 too before the document has one; those only remembered have none.
    const keyed = chalkLeeQuestionTypeOptions(state, { unmarkable: true, kinds: ["跟踪训练"], shortcut: digit => `Alt+${digit}` });
    expect(keyed.map(option => [option.label, option.meta]).slice(0, 5)).toEqual([["普通题", "Alt+0"], ["例题", "Alt+1"], ["练习", "Alt+2"], ["变式", "Alt+3"], ["跟踪训练", undefined]]);
    expect(keyed[3].title).toBe("题号如“变式1-1”");
  });
});
