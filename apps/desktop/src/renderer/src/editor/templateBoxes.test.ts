import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { CHALKLEE_BUILTIN_LAYOUTS } from "../../../shared/document/layouts";
import { chalkLeeLayoutFromSampleDocument, chalkLeeLayoutSampleDocument } from "../../../shared/document/layoutSample";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeAddQuestionKindTransaction, chalkLeeRemoveCategoryTransaction } from "./questionCategories";
import { chalkLeeTemplateBoxKeywordsTransaction, chalkLeeWithSampleKindQuestion, chalkLeeWithoutSampleKindQuestions, parseTemplateBoxKeywords, validateTemplateBoxName } from "./templateBoxes";

describe("template box helpers", () => {
  it("validates new and renamed template box names", () => {
    const existing = ["默认框", "学习目标", "注意"];
    expect(validateTemplateBoxName("", existing)).toBe("请输入名称");
    expect(validateTemplateBoxName("默认框", existing)).toContain("不能使用");
    expect(validateTemplateBoxName("默认盒子", existing)).toContain("不能使用");
    expect(validateTemplateBoxName("注意", existing)).toBe("已有“注意”");
    expect(validateTemplateBoxName("注意", existing, "注意")).toBeNull();
    expect(validateTemplateBoxName("实验步骤", existing)).toBeNull();
    expect(validateTemplateBoxName("一二三四五六七八九十一二三四五六七八九十一", existing)).toContain("最多 20 字");
  });

  it("parses bulk keywords separated by Chinese or English punctuation", () => {
    expect(parseTemplateBoxKeywords("实验、现象, 结论；器材 实验")).toEqual(["实验", "现象", "结论", "器材"]);
  });

  it("takes a name one style is now for from the style that had it", () => {
    const schema = getSchema(chalkLeeExtensions);
    const box = (id: string, label: string) => ({ type: "box", attrs: { id, kind: label, label }, content: [{ type: "paragraph", attrs: { id: `${id}_p` } }] });
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: { boxStyles: {} } }, content: [box("a", "方法"), box("b", "口诀")] }) });
    const shown = [{ id: "a", keywords: ["技巧", "记忆口诀"] }, { id: "b", keywords: [] }];
    const next = state.apply(chalkLeeTemplateBoxKeywordsTransaction(state, "b", ["记忆口诀"], shown)!);
    expect(next.doc.attrs.runtimeLayout.templateBoxKeywords).toEqual({ a: ["技巧"], b: ["记忆口诀"] });
  });

  it("shows a question of a kind added to a template, again when it is opened, and takes it off with the kind", () => {
    const schema = getSchema(chalkLeeExtensions);
    const layout = CHALKLEE_BUILTIN_LAYOUTS.find(item => item.styles)!;
    const sample = chalkLeeLayoutSampleDocument(layout);
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", attrs: { runtimeLayout: { boxStyles: layout.boxStyles, styles: sample.appearance.styles } }, content: sample.content.content.filter(node => node.type === "question") }) });
    const classes = (doc: typeof state.doc) => { const found: unknown[] = []; doc.forEach(node => found.push(node.attrs.category)); return found; };
    const before = classes(state.doc);
    const added = chalkLeeAddQuestionKindTransaction(state, "思考题")!;
    const next = state.apply(chalkLeeWithSampleKindQuestion(added.transaction, added.category));
    expect(classes(next.doc)).toEqual([2, 3, 4, ...before.slice(2)]);
    const removed = next.apply(chalkLeeRemoveCategoryTransaction(next, added.category, transaction => chalkLeeWithoutSampleKindQuestions(transaction, added.category))!);
    expect(classes(removed.doc)).toEqual(before);

    sample.appearance.styles = next.doc.attrs.runtimeLayout.styles;
    const kept = chalkLeeLayoutFromSampleDocument(sample, "我的");
    expect(kept.styles?.categories?.["4"]).toEqual({ label: "思考题" });
    expect(chalkLeeLayoutSampleDocument(kept).content.content.flatMap(node => node.type === "question" && node.attrs.category ? [node.attrs.category] : [])).toEqual([2, 3, 4]);
  });
});
