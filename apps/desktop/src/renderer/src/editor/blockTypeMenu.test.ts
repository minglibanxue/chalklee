import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import {
  CHALKLEE_TYPE_JOIN, CHALKLEE_TYPE_KNOWLEDGE, CHALKLEE_TYPE_LOOK_RESTORE, CHALKLEE_TYPE_LOOK_SPREAD, CHALKLEE_TYPE_UNKNOWLEDGE,
  chalkLeeParagraphTypeOptions,
  chalkLeeParagraphTypeValue, chalkLeeQuestionTypeOptions, chalkLeeQuestionTypeValue
} from "./blockTypeMenu";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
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

describe("the type tag's menu for a paragraph", () => {
  it("says what the paragraph is and offers 正文, the headings, 一类 to 三类题 and lists", () => {
    const state = paper([heading("h", 2, "一、选择题"), text("p", "计算 1+1。")]);
    expect(chalkLeeParagraphTypeValue(state)).toBe("heading-2");
    const options = chalkLeeParagraphTypeOptions(state, { shortcut: level => `⌥⌘${level}` });
    // 大标题 and 副标题 under it, the levels the paper has and the next one down; the rest under 更多.
    expect(labels(options)).toEqual(["正文", "大标题", "副标题", "标题 1", "标题 2", "一类题", "二类题", "三类题", "更多"]);
    expect(labels(chalkLeeParagraphTypeOptions(state, { more: true }))).toEqual(["正文", "大标题", "副标题", "标题 1", "标题 2", "标题 3", "标题 4", "标题 5",
      "一类题", "二类题", "三类题", "作者与日期", "导语", "重点句", "引文", "说明", "有序列表", "无序列表"]);
    // 标题 2 (h3) is ⌥⌘2; 大标题 has no key.
    expect(options.find(option => option.value === "heading-3")?.meta).toBe("⌥⌘2");
    expect(options.find(option => option.value === "heading-1")?.meta).toBeUndefined();
    // Each says what its first question would print: 一类 the paper's 1., 二类 例1, 三类 练习1.
    expect(["一类题", "二类题", "三类题"].map(label => options.find(option => option.label === label)?.meta)).toEqual(["1.", "例1", "练习1"]);
    // Sections are told apart without names: no header is drawn for a blank one.
    expect(new Set(options.map(option => option.group?.trim()))).toEqual(new Set([""]));
  });

  it("lists the classes the document added after 三类, each with what it prints", () => {
    const state = paper([text("p", "计算 1+1。"), question("a", 4)], 1, { version: 1, paragraphs: {}, categories: { 4: { label: "变式", numberStyle: "sub" } } } as unknown as ChalkLeeEditorLayout["styles"]);
    const options = chalkLeeParagraphTypeOptions(state);
    expect(labels(options)).toEqual(expect.arrayContaining(["一类题", "二类题", "三类题", "四类题"]));
    expect(options.find(option => option.label === "四类题")?.meta).toBe("变式1-1");
  });

  it("offers what selected words can be made: 知识, or more of the question before them", () => {
    const state = paper([text("p", "计算 1+1。")]);
    const options = chalkLeeParagraphTypeOptions(state, { question: { kind: "join", name: "第 3 题" }, knowledge: true, look: { label: "标题 2", spread: true } });
    expect(options.find(option => option.value === CHALKLEE_TYPE_JOIN)).toMatchObject({ label: "并入第 3 题", action: true });
    // 知识 is a 栏目, the first of them, before 学习目标, 注意 and 方法; not an action and not a paragraph type.
    const knowledge = options.findIndex(option => option.value === CHALKLEE_TYPE_KNOWLEDGE);
    expect(options[knowledge]).toMatchObject({ label: "知识" });
    expect(options[knowledge].action).toBeFalsy();
    expect(knowledge).toBeGreaterThan(options.findIndex(option => option.value === "paragraph"));
    expect(options.find(option => option.value === CHALKLEE_TYPE_LOOK_SPREAD)).toMatchObject({ label: "所有标题 2 都改成这样", meta: "F3", action: true });
    expect(options.find(option => option.value === CHALKLEE_TYPE_LOOK_RESTORE)).toMatchObject({ label: "恢复成标题 2 的样子", action: true });
    // The only one of its kind has no others to give its look to; it can still go back to its kind's.
    const alone = chalkLeeParagraphTypeOptions(state, { look: { label: "正文", spread: false } });
    expect(alone.some(option => option.value === CHALKLEE_TYPE_LOOK_SPREAD)).toBe(false);
    expect(alone.find(option => option.value === CHALKLEE_TYPE_LOOK_RESTORE)?.label).toBe("恢复成正文的样子");
    // Without them, neither is offered.
    expect(chalkLeeParagraphTypeOptions(state).some(option => option.value === CHALKLEE_TYPE_KNOWLEDGE || option.value === CHALKLEE_TYPE_JOIN)).toBe(false);
  });

  it("calls the plain words of a piece of knowledge 知识, as a question's are its class, and can undo the piece", () => {
    const state = paper([text("p", "勾股定理：直角三角形两直角边的平方和等于斜边的平方。")]);
    const options = chalkLeeParagraphTypeOptions(state, { inKnowledge: true });
    expect(options.find(option => option.value === "paragraph")?.label).toBe("知识");
    expect(options.find(option => option.value === CHALKLEE_TYPE_UNKNOWLEDGE)).toMatchObject({ label: "不是知识", action: true });
    expect(options.findIndex(option => option.value === CHALKLEE_TYPE_UNKNOWLEDGE)).toBeLessThan(options.findIndex(option => option.value === "paragraph"));
    // Its headings stay headings; elsewhere plain words are 正文.
    expect(labels(options)).toEqual(expect.arrayContaining(["大标题", "标题 1"]));
    expect(chalkLeeParagraphTypeOptions(state).find(option => option.value === "paragraph")?.label).toBe("正文");
    expect(chalkLeeParagraphTypeOptions(state).some(option => option.value === CHALKLEE_TYPE_UNKNOWLEDGE)).toBe(false);
  });
});

describe("the type tag's menu for a question and a piece of knowledge", () => {
  it("says the question's class, and offers 正文 only where the question can go back to its words", () => {
    const state = paper([question("a", 2)], 3);
    expect(chalkLeeQuestionTypeValue(2)).toBe("category:2");
    // A question of no class is 一类.
    expect(chalkLeeQuestionTypeValue(null)).toBe("question");
    expect(chalkLeeQuestionTypeValue(1)).toBe("question");
    const options = chalkLeeQuestionTypeOptions(state, { unmarkable: false });
    expect(labels(options)).toEqual(["一类题", "二类题", "三类题", "正文"]);
    expect(options.find(option => option.label === "正文")?.disabled).toBe(true);
    expect(chalkLeeQuestionTypeOptions(state, { unmarkable: true }).find(option => option.label === "正文")?.disabled).toBe(false);
    // In 排版, where the tag says 题干, the section says what the choices are about.
    expect(chalkLeeQuestionTypeOptions(state, { unmarkable: true, group: "这道题是" })[0].group).toBe("这道题是");
  });
});
