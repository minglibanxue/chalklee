import { describe, expect, it } from "vitest";
import { DEFAULT_TAGGING_PREFERENCES, normalizeTaggingPreferences, subjectTagging, taggingGroups, type TaggingPreferences } from "./taggingScope";
import type { QuestionTagGroup, QuestionTagTree } from "./tagTree";

const catalog = { knowledge: 300, textbooks: new Set(["人教版 七年级上册", "人教版 八年级上册"]) };
const group = (id: string, name: string, children: QuestionTagGroup["children"]): QuestionTagGroup => ({ id, name, children });
const tags = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`);
/** `tagged`: questions carrying each tag, as if none carried two. */
const scopeOf = (tree: QuestionTagTree, tagged: Record<string, number> = {}, preferences: TaggingPreferences = DEFAULT_TAGGING_PREFERENCES, course: string | null = "初中数学") =>
  subjectTagging(tree, course, preferences, catalog, list => list.reduce((sum, tag) => sum + (tagged[tag] ?? 0), 0));

describe("what a subject's questions are tagged with", () => {
  it("offers the knowledge points to a workspace without classifications", async () => {
    expect(await scopeOf({ groups: [], tags: ["随手标签"] })).toEqual({ teacherInUse: false, grown: null, knowledge: "catalog" });
    // Grown ones keep growing while nothing of the teacher's is in use.
    const grown = group("k", "知识点", ["一次函数"]);
    expect(await scopeOf({ groups: [group("c", "初中数学", [grown])], tags: [] })).toMatchObject({ teacherInUse: false, grown, knowledge: "catalog" });
  });

  it("counts a textbook added from the preset as in use, and leaves a few grown knowledge points alone", async () => {
    const grown = group("k", "知识点", ["一次函数", "平方根"]);
    const tree = { groups: [group("c", "初中数学", [group("b", "人教版 八年级上册", ["16.1.1 同底数幂的乘法"]), grown])], tags: [] };
    const scope = await scopeOf(tree, { "16.1.1 同底数幂的乘法": 4000, 一次函数: 3, 平方根: 2 });
    expect(scope).toEqual({ teacherInUse: true, grown, knowledge: "off" });
    expect(taggingGroups(tree, "初中数学", scope)).toEqual([group("c", "初中数学", [group("b", "人教版 八年级上册", ["16.1.1 同底数幂的乘法"])])]);
  });

  it("keeps knowledge points in use beside a textbook added later", async () => {
    const tree = { groups: [group("c", "初中数学", [group("b", "人教版 七年级上册", []), group("k", "知识点", ["一次函数"])])], tags: [] };
    expect(await scopeOf(tree, { 一次函数: 500 })).toMatchObject({ teacherInUse: true, knowledge: "catalog" });
  });

  it("counts a classification the teacher built as in use once it is sizeable, even before any question is tagged", async () => {
    const review = group("r", "一轮复习", tags("专题", 15));
    expect(await scopeOf({ groups: [review], tags: [] })).toMatchObject({ teacherInUse: true, knowledge: "off" });
    // A few groups tried out are not; nor are a few tags used on a few questions.
    const tried = { groups: [group("f", "函数", ["一次函数", "反比例函数"]), group("e", "易错题", ["粗心"])], tags: [] };
    expect(await scopeOf(tried, { 一次函数: 5 })).toMatchObject({ teacherInUse: false, knowledge: "catalog" });
    // Used on many questions, it is.
    expect(await scopeOf(tried, { 一次函数: 15, 粗心: 6 })).toMatchObject({ teacherInUse: true, knowledge: "off" });
  });

  it("treats knowledge points the teacher added as theirs: picked from as they are, never grown", async () => {
    const added = group("k", "知识点", ["一次函数"]);
    const tree = { groups: [group("c", "初中数学", [added])], tags: [] };
    expect(await scopeOf(tree, {}, { onlyExisting: false, presets: ["k"] })).toEqual({ teacherInUse: true, grown: null, knowledge: "off" });
    expect(taggingGroups(tree, "初中数学", await scopeOf(tree, {}, { onlyExisting: false, presets: ["k"] }))).toEqual(tree.groups);
    // Most of the catalog, as an add from before adds were recorded.
    const whole = { groups: [group("c", "初中数学", [group("k", "知识点", tags("点", 150))])], tags: [] };
    expect(await scopeOf(whole)).toMatchObject({ teacherInUse: true, grown: null, knowledge: "off" });
  });

  it("offers only the knowledge points already grown when the teacher asked for no new tags", async () => {
    const grown = group("k", "知识点", ["一次函数"]);
    const tree = { groups: [group("c", "初中数学", [grown])], tags: [] };
    const scope = await scopeOf(tree, {}, { onlyExisting: true, presets: [] });
    expect(scope.knowledge).toBe("existing");
    expect(taggingGroups(tree, "初中数学", scope)).toEqual(tree.groups);
  });

  it("decides subject by subject, showing a paper only its subject's groups and the teacher's own", async () => {
    const tree = { groups: [group("m", "初中数学", [group("b", "人教版 八年级上册", [])]), group("p", "初中物理", [group("pk", "知识点", ["力"])]), group("o", "我的专题", ["压轴"])], tags: [] };
    expect(await scopeOf(tree, {}, DEFAULT_TAGGING_PREFERENCES, "初中物理")).toMatchObject({ teacherInUse: false, knowledge: "catalog" });
    const physics = await scopeOf(tree, {}, DEFAULT_TAGGING_PREFERENCES, "初中物理");
    expect(taggingGroups(tree, "初中物理", physics).map(item => item.name)).toEqual(["我的专题"]);
    // Not knowing the subject, every group is shown and no knowledge point offered.
    expect(await scopeOf(tree, {}, DEFAULT_TAGGING_PREFERENCES, null)).toMatchObject({ knowledge: "off" });
  });

  it("reads saved choices defensively", () => {
    expect(normalizeTaggingPreferences({ onlyExisting: "yes", presets: ["a", "a", 3, "bad id!"] })).toEqual({ onlyExisting: false, presets: ["a"] });
    expect(normalizeTaggingPreferences(null)).toEqual(DEFAULT_TAGGING_PREFERENCES);
  });
});
