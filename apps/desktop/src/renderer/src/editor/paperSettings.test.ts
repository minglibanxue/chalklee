import { readFileSync } from "node:fs";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, validateChalkLeeSemantics, type ChalkLeeRootNode } from "@chalklee/format";
import { createEmptyChalkLeeDocument, sanitizeChalkLeeEditorJson } from "./editing";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeePaperSettings, chalkLeePaperSettingsTransaction, withChalkLeePaperSettings, type ChalkLeePaperSettings } from "./paperSettings";
import { chalkLeeContextTags, chalkLeeTagSuggestions } from "./tags";
import { questionPaperCitationOf, questionPaperContext, questionPaperRegionOf, questionPaperSubject, questionPaperTypeCourse, questionPaperCourseChoices } from "../../../shared/questionBank/search";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions]);
const setup = (paper: ChalkLeePaperSettings) => EditorState.create({ schema, plugins: [history()], doc: schema.nodeFromJSON({
  type: "doc", attrs: { runtimeMetadata: paper }, content: [{ type: "paragraph", attrs: { id: "p1" }, content: [{ type: "text", text: "2025 九年级期中" }] }]
}) });

function expectValidArchive(document: ReturnType<typeof createEmptyChalkLeeDocument>) {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  const validate = ajv.compile(JSON.parse(readFileSync(new URL("../../../../../../packages/format/schema/document.schema.json", import.meta.url), "utf8")));
  expect(validate(document), JSON.stringify(validate.errors)).toBe(true);
}

describe("paper year and grade in document properties", () => {
  it("is one undoable step that refuses impossible values", () => {
    let state = setup({ year: null, grade: null, note: null });
    state = state.apply(closeHistory(chalkLeePaperSettingsTransaction(state, { year: 2024 })!));
    expect(state.doc.attrs.runtimeMetadata).toEqual({ year: 2024, grade: null, note: null });
    expect(chalkLeePaperSettingsTransaction(state, { year: 2024 })).toBeNull();
    expect(chalkLeePaperSettingsTransaction(state, { grade: 13 })).toBeNull();
    expect(chalkLeePaperSettingsTransaction(state, { year: 1800 })).toBeNull();
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.attrs.runtimeMetadata).toEqual({ year: null, grade: null, note: null });
  });

  it("keeps blank properties through an archive round trip and detects them again only on request", async () => {
    const paper = createEmptyChalkLeeDocument("练习");
    const blank = { year: "", grade: "", region: "", subject: "" } as const;
    let state = setup(chalkLeePaperSettings(paper.metadata));
    state = state.apply(closeHistory(chalkLeePaperSettingsTransaction(state, blank)!));
    paper.metadata = withChalkLeePaperSettings(paper.metadata, state.doc.attrs.runtimeMetadata);
    const { document } = await readChalkLeeArchive(await createChalkLeeArchive(paper));
    expectValidArchive(document);
    expect(chalkLeePaperSettings(document.metadata)).toMatchObject(blank);
    const path = "2025年宁波市中考数学试题.chalklee";
    expect(questionPaperContext(document, path)).toEqual({ years: [], grades: [] });
    expect(questionPaperRegionOf(document, path)).toBeNull();
    expect(questionPaperSubject(document, path)).toBeNull();
    const gradeOnly = { ...document, metadata: { ...document.metadata, subject: "数学" } };
    expect(questionPaperTypeCourse(gradeOnly, "七年级数学.chalklee")).toBe("数学");
    expect(questionPaperTypeCourse(document, path)).toBeNull();
    expect(questionPaperCourseChoices(document, path).some(course => course.subject === "英语")).toBe(true);
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    document.metadata = withChalkLeePaperSettings(document.metadata, state.doc.attrs.runtimeMetadata);
    expect(questionPaperContext(document, path)).toEqual({ years: [2025], grades: [9] });
    expect(questionPaperRegionOf(document, path)).toBe("浙江/宁波");
    expect(questionPaperTypeCourse(document, path)).toBe("初中数学");
  });

  it("undoes a region correction without changing the year or the automatic source", () => {
    let state = setup({ year: 2024, grade: 9, note: null, citation: "杭州中考", region: null });
    expect(chalkLeePaperSettingsTransaction(state, { region: "浙江/苏州" })).toBeNull();
    state = state.apply(closeHistory(chalkLeePaperSettingsTransaction(state, { region: "上海" })!));
    expect(state.doc.attrs.runtimeMetadata.region).toBe("上海");
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.attrs.runtimeMetadata).toMatchObject({ region: null, year: 2024, citation: "杭州中考" });
  });

  it.each([undefined, "期末真题"])("keeps a cleared citation blank after saving, reopening and renaming (original %s)", async original => {
    const paper = createEmptyChalkLeeDocument("2024年杭州市中考数学试题");
    if (original) paper.metadata.citation = original;
    let state = setup(chalkLeePaperSettings(paper.metadata));
    const snapshot = () => ({ ...paper, metadata: withChalkLeePaperSettings(paper.metadata, state.doc.attrs.runtimeMetadata) });
    const path = "2024年杭州市中考数学试题.chalklee";
    const before = original ?? "2024 杭州中考";
    expect(questionPaperCitationOf(snapshot(), path)).toBe(before);
    state = state.apply(closeHistory(chalkLeePaperSettingsTransaction(state, { citation: null })!));
    expect(questionPaperCitationOf(snapshot(), path)).toBeNull();
    expect(chalkLeePaperSettingsTransaction(state, { citation: "" })).toBeNull();
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(questionPaperCitationOf(snapshot(), path)).toBe(before);
    expect(redo(state, tr => { state = state.apply(tr); })).toBe(true);
    const { document } = await readChalkLeeArchive(await createChalkLeeArchive(snapshot()));
    state = setup(chalkLeePaperSettings(document.metadata));
    const renamed = "2025年宁波市中考数学试题.chalklee";
    expect(questionPaperCitationOf(snapshot(), renamed)).toBeNull();
    state = state.apply(chalkLeePaperSettingsTransaction(state, { citation: "（校内练习）" })!);
    expect(questionPaperCitationOf(snapshot(), renamed)).toBe("校内练习");
  });

  it("keeps a note as one undoable step, without surrounding blank space, and an empty note as none", () => {
    let state = setup({ year: 2024, grade: null, note: null });
    state = state.apply(closeHistory(chalkLeePaperSettingsTransaction(state, { note: "  实验中学期中\n均分 78  \n" })!));
    expect(state.doc.attrs.runtimeMetadata).toEqual({ year: 2024, grade: null, note: "实验中学期中\n均分 78" });
    expect(chalkLeePaperSettingsTransaction(state, { note: "实验中学期中\n均分 78 " })).toBeNull();
    state = state.apply(closeHistory(chalkLeePaperSettingsTransaction(state, { note: "   " })!));
    expect(state.doc.attrs.runtimeMetadata).toEqual({ year: 2024, grade: null, note: null });
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.attrs.runtimeMetadata).toEqual({ year: 2024, grade: null, note: "实验中学期中\n均分 78" });
  });

  it("saves into metadata, survives reopening and drops the setting when set back to automatic", async () => {
    const document = createEmptyChalkLeeDocument("期中");
    document.metadata = { ...document.metadata, subject: "数学", tags: ["原有文档标签"] };
    const state = setup({ year: 2024, grade: 9, region: "浙江/宁波", note: "实验中学 2024 期中，均分 78" });
    document.content = sanitizeChalkLeeEditorJson(state.doc.toJSON()) as ChalkLeeRootNode;
    expect(document.content).not.toHaveProperty("attrs");
    document.metadata = withChalkLeePaperSettings(document.metadata, state.doc.attrs.runtimeMetadata);
    const archive = await readChalkLeeArchive(await createChalkLeeArchive(document, []));
    expect(archive.document.metadata).toMatchObject({ subject: "数学", tags: ["原有文档标签"], year: 2024, grade: 9, note: "实验中学 2024 期中，均分 78" });
    expect(chalkLeePaperSettings(archive.document.metadata)).toEqual({ year: 2024, grade: 9, note: "实验中学 2024 期中，均分 78", citation: null, region: "浙江/宁波", subject: "数学", knowledgeMarked: true });
    expect(validateChalkLeeSemantics(archive.document, archive.manifest)).toEqual([]);
    expectValidArchive(archive.document);
    const automatic = withChalkLeePaperSettings(archive.document.metadata, { year: null, grade: 9, region: null, note: null });
    expect(automatic).not.toHaveProperty("region");
    expect(automatic).not.toHaveProperty("year");
    expect(automatic).not.toHaveProperty("note");
    expect(automatic).toMatchObject({ subject: "数学", grade: 9 });
  });

  it("sets the subject, keeps one written another way while it names the same subject, and returns to automatic", () => {
    const metadata = { ...createEmptyChalkLeeDocument("期中").metadata, subject: "高二数学" };
    expect(chalkLeePaperSettings(metadata).subject).toBe("数学");
    expect(withChalkLeePaperSettings(metadata, { year: null, grade: null, note: null, subject: "数学" }).subject).toBe("高二数学");
    expect(withChalkLeePaperSettings(metadata, { year: null, grade: null, note: null, subject: "物理" }).subject).toBe("物理");
    expect(withChalkLeePaperSettings(metadata, { year: null, grade: null, note: null, subject: null })).not.toHaveProperty("subject");
    let state = setup({ year: null, grade: null, note: null, subject: null });
    const set = chalkLeePaperSettingsTransaction(state, { subject: "英语" })!;
    state = state.apply(set);
    expect(state.doc.attrs.runtimeMetadata).toMatchObject({ subject: "英语" });
    expect(chalkLeePaperSettingsTransaction(state, { subject: "英语" })).toBeNull();
    expect(chalkLeePaperSettingsTransaction(state, { subject: "体育" })).toBeNull();
  });

  it("keeps whether the knowledge is marked, unless the editor's settings say otherwise", () => {
    const metadata = { ...createEmptyChalkLeeDocument("讲义").metadata, knowledgeMarked: true };
    const paper = chalkLeePaperSettings(metadata);
    expect(paper.knowledgeMarked).toBe(true);
    expect(withChalkLeePaperSettings(metadata, { ...paper, grade: 8 })).toMatchObject({ knowledgeMarked: true, grade: 8 });
    expect(withChalkLeePaperSettings(metadata, { year: null, grade: null, note: null })).toMatchObject({ knowledgeMarked: true });
    expect(withChalkLeePaperSettings(metadata, { ...paper, knowledgeMarked: false })).not.toHaveProperty("knowledgeMarked");
  });
});

describe("tag suggestions", () => {
  const workspace = [{ value: "代数式求值", count: 12 }, { value: "整式", count: 8 }, { value: "代数式", count: 5 }, { value: "易错", count: 20 }];
  it("puts exact and prefix matches first and skips tags the question has; year and grade have rows of their own", () => {
    expect(chalkLeeTagSuggestions("代数式", workspace, [])).toEqual([{ tag: "代数式", meta: "5 题" }, { tag: "代数式求值", meta: "12 题" }]);
    expect(chalkLeeTagSuggestions("代数式", workspace, ["代数式"]).map(item => item.tag)).toEqual(["代数式求值"]);
    expect(chalkLeeTagSuggestions("初", workspace, ["初一"])).toEqual([]);
    expect(chalkLeeTagSuggestions("2024", workspace, [])).toEqual([]);
    expect(chalkLeeTagSuggestions("  ", workspace, [])).toEqual([]);
    // Tags in the library's groups name their group.
    expect(chalkLeeTagSuggestions("代数式", workspace, [], 8, new Map([["代数式", "数与式"]]))[0]).toEqual({ tag: "代数式", meta: "数与式 · 5 题" });
  });

  it("sets a question's year or grade as the one tag of its kind, keeping the other tags in order", () => {
    expect(chalkLeeContextTags(["2024", "初三", "代数式"], "year", 2019)).toEqual(["初三", "代数式", "2019年"]);
    expect(chalkLeeContextTags(["2024", "2023年", "代数式"], "year", null)).toEqual(["代数式"]);
    expect(chalkLeeContextTags(["初三", "九年级", "中考", "代数式"], "grade", 10)).toEqual(["中考", "代数式", "高一"]);
    expect(chalkLeeContextTags([], "grade", 8)).toEqual(["八年级"]);
  });
});
