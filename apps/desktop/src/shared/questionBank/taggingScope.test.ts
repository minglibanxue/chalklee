import { describe, expect, it } from "vitest";
import { afterGroupRemoval, chooseBranches, DEFAULT_TAGGING_PREFERENCES as defaults, groupTaggingToggle, KNOWLEDGE_KEY, normalizeTaggingPreferences, subjectTagging, supplementsKnowledge } from "./taggingScope";
import { removeTagGroup, tagsInGroup, type QuestionTagGroup } from "./tagTree";

const group = (id: string, name: string, children: QuestionTagGroup["children"]): QuestionTagGroup => ({ id, name, children });
const book = group("b", "人教版 七年级上册", [group("a", "第一章", ["1.1 正数与负数"]), group("d", "第二章", ["2.1 有理数"])]);
const knowledge = group("k", "知识点", ["数轴", "绝对值"]);
const math = "初中数学";
const tree = { groups: [group("m", math, [book, group("t", "跨章节专题", ["综合"]), knowledge])], tags: ["旧标签"] };
const scope = (choices = {}) => subjectTagging(tree, math, { ...defaults, choices: { [math]: choices } });

describe("automatic tagging by subject", () => {
  it("supplements by default with no groups, textbooks, custom groups or a manually added knowledge preset", () => {
    expect(supplementsKnowledge(defaults)).toBe(true);
    expect(subjectTagging({ groups: [], tags: [] }, math, defaults).catalog).toBe(true);
    expect(subjectTagging({ groups: [group("m", math, [book])], tags: [] }, math, defaults).catalog).toBe(true);
    expect(subjectTagging({ groups: [group("g", "专题", ["专题一"])], tags: [] }, math, defaults).catalog).toBe(true);
    expect(subjectTagging(tree, math, { ...defaults, presets: ["k"] }).catalog).toBe(true);
    expect(subjectTagging(tree, "初中物理", defaults).catalog).toBe(true);
    expect(subjectTagging(tree, null, defaults).groups).toEqual([]);
    expect(subjectTagging(tree, "小学道德与法治", defaults).catalog).toBe(false);
  });
  it("includes existing knowledge alongside textbooks until the teacher turns supplementation off", () => {
    expect(scope()).toMatchObject({ catalog: true, loose: false });
    expect(scope().groups.flatMap(tagsInGroup)).toEqual(["1.1 正数与负数", "2.1 有理数", "综合", "数轴", "绝对值"]);
    const disabled = { ...defaults, supplementKnowledge: false };
    const current = subjectTagging(tree, math, disabled);
    expect(current).toMatchObject({ catalog: false, loose: false });
    expect(current.groups.flatMap(tagsInGroup)).toEqual(["1.1 正数与负数", "2.1 有理数", "综合"]);
    expect(groupTaggingToggle(tree, knowledge, disabled)?.state).toBe(false);
    const existing = subjectTagging(tree, math, { ...disabled, choices: { [math]: { $knowledge: true, $loose: true } } });
    expect(existing).toMatchObject({ catalog: false, loose: true });
    expect(existing.groups.flatMap(tagsInGroup)).toContain("数轴");
  });
  it("keeps the workspace switch independent from the group shortcut and respects a teacher's exclusions", () => {
    const enabled = { ...defaults, supplementKnowledge: true };
    const disabled = { ...defaults, supplementKnowledge: false };
    expect(subjectTagging(tree, math, enabled).catalog).toBe(true);
    expect(subjectTagging({ groups: [], tags: [] }, math, disabled).catalog).toBe(false);
    const included = groupTaggingToggle(tree, knowledge, disabled)!;
    const current = subjectTagging(tree, math, { ...disabled, choices: included.choices });
    expect(current.catalog).toBe(false);
    expect(current.groups.flatMap(tagsInGroup)).toContain("数轴");
    const excluded = groupTaggingToggle(tree, knowledge, enabled)!;
    const limited = subjectTagging(tree, math, { ...enabled, choices: excluded.choices });
    expect(limited.catalog).toBe(false);
    expect(limited.groups.flatMap(tagsInGroup)).not.toContain("数轴");
    expect(subjectTagging(tree, math, { ...enabled, onlyExisting: true }).catalog).toBe(true);
    expect(subjectTagging(tree, math, { ...disabled, presets: ["k"] }).groups.flatMap(tagsInGroup)).toContain("数轴");
  });
  it("remembers nested choices, including a child turned back on and no groups at all", () => {
    const off = chooseBranches({}, scope().branches, false);
    expect(scope(off)).toMatchObject({ catalog: false, loose: false, groups: [] });
    const partial = chooseBranches(off, [scope(off).branches[0].children[1]], true);
    expect(scope(partial).groups.flatMap(tagsInGroup)).toEqual(["2.1 有理数"]);
    expect(scope(partial).branches[0].state).toBe("mixed");
    const all = chooseBranches(partial, [scope(partial).branches[0]], true);
    expect(scope(all).groups.flatMap(tagsInGroup)).toEqual(tagsInGroup(book));
    const toggled = groupTaggingToggle(tree, book, defaults)!;
    expect(scope(toggled.choices[math]).groups.flatMap(tagsInGroup)).toEqual(["综合", "数轴", "绝对值"]);
  });
  it("does not regenerate a deleted knowledge branch even without a textbook", () => {
    const original = { groups: [group("m", math, [knowledge])], tags: [] };
    const after = removeTagGroup(original, "k", new Set(["数轴"]));
    const saved = afterGroupRemoval(original, knowledge, defaults);
    expect(saved.choices?.[math][KNOWLEDGE_KEY]).toBe(false);
    expect(subjectTagging(after, math, { ...defaults, choices: saved.choices })).toMatchObject({ catalog: false, loose: false });
    expect(after.tags).toEqual(["数轴"]);
  });
  it("keeps legacy restrictions and rejects malformed choices", () => {
    const saved = normalizeTaggingPreferences({ onlyExisting: true, presets: ["a", "a", 3, "bad id!"], choices: { [math]: { b: false, c: 1 }, Bad: { d: true } } });
    expect(saved).toEqual({ onlyExisting: true, presets: ["a"], choices: { [math]: { b: false } } });
    expect(subjectTagging(tree, "初中物理", saved).catalog).toBe(false);
  });
});
