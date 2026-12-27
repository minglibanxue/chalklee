import { describe, expect, it } from "vitest";
import type { ChalkLeeDocument } from "@chalklee/format";
import { blockDepths, distinctNames, splitBlocks, splitParts, splitPresets, suggestedSplit } from "./splitPlan";

let next = 0;
const id = () => `n${++next}`;
const text = (value: string) => [{ type: "text", text: value }];
const heading = (level: number, value: string) => ({ type: "heading", attrs: { id: id(), level }, content: text(value) });
const paragraph = (value = "") => ({ type: "paragraph", attrs: { id: id() }, content: value ? text(value) : [] });
const question = (stem: string, number?: { mode: string; label?: string }) => ({
  type: "question", attrs: { id: id(), ...(number ? { number } : {}) },
  content: [{ type: "questionStem", attrs: { id: id() }, content: [paragraph(stem)] }]
});
const document = (...content: unknown[]) => ({ content: { type: "doc", content } }) as unknown as ChalkLeeDocument;

describe("ChalkLee split suggestions", () => {
  it("lists headings, dividers and questions with their printed numbers, leaving out empty paragraphs", () => {
    const blocks = splitBlocks(document(heading(1, "期中复习"), paragraph(), question("计算"), question("化简"), { type: "divider", attrs: { id: id() } }, question("证明", { mode: "fixed", label: "例1" })));
    expect(blocks.map(block => [block.kind, block.text])).toEqual([
      ["heading", "期中复习"], ["question", "1. 计算"], ["question", "2. 化简"], ["divider", "分割线"], ["question", "例1. 证明"]
    ]);
    expect(blocks[0].title).toBe(true);
    // A question that prints no number is listed by its words alone.
    expect(splitBlocks(document(question("辨1 判断", { mode: "none" })))[0]).toMatchObject({ text: "辨1 判断", questions: 1 });
    expect(splitBlocks(document(question("辨1 判断", { mode: "none" })))[0].numbers).toBeUndefined();
  });

  it("takes a later column's start for no place to split at", () => {
    const blocks = splitBlocks(document(question("甲"), { type: "pageBreak", attrs: { id: id(), column: 2 } }, question("乙"), { type: "pageBreak", attrs: { id: id() } }, question("丙")));
    expect(blocks.map(block => block.kind)).toEqual(["question", "question", "pageBreak", "question"]);
  });

  it("offers each heading level that repeats and the document's dividers, never a cut before everything", () => {
    const blocks = splitBlocks(document(heading(2, "第一节"), question("甲"), heading(2, "第二节"), question("乙"), { type: "pageBreak", attrs: { id: id() } }, question("丙")));
    const presets = splitPresets(blocks);
    expect(presets.map(preset => preset.label)).toEqual(["按标题 1", "按分页符"]);
    expect(presets[0].cuts).toEqual([blocks[2].id]);
    expect(suggestedSplit(blocks)).toEqual([blocks[2].id]);
  });

  it("starts from the top chapters below the title when there are no dividers", () => {
    const blocks = splitBlocks(document(heading(1, "讲义"), heading(1, "第一章"), question("甲"), heading(1, "第二章"), question("乙")));
    expect(blocks[0].title).toBe(true);
    expect(suggestedSplit(blocks)).toEqual([blocks[3].id]);
    expect(splitParts(blocks, new Set(suggestedSplit(blocks)), "讲义").map(part => part.name)).toEqual(["第一章", "第二章"]);
    // An introduction before the first question goes with the first chapter.
    const introduced = splitBlocks(document(heading(2, "专题一"), paragraph("导语"), heading(3, "考点1"), question("甲"), heading(3, "考点2"), question("乙")));
    expect(introduced[0].title).toBe(true);
    expect(suggestedSplit(introduced)).toEqual([introduced[4].id]);
    expect(splitParts(introduced, new Set(suggestedSplit(introduced)), "专题一").map(part => part.name)).toEqual(["考点1", "考点2"]);
    // Without questions, the headings alone split it.
    const notes = splitBlocks(document(heading(2, "一"), paragraph("甲"), heading(2, "二"), paragraph("乙")));
    expect(suggestedSplit(notes)).toEqual([notes[2].id]);
    const titled = splitBlocks(document(heading(1, "讲义"), heading(2, "一"), question("甲"), heading(2, "二"), question("乙")));
    expect(titled[0].title).toBe(true);
    expect(suggestedSplit(titled)).toEqual([titled[3].id]);
    expect([...blockDepths(titled).values()]).toEqual([0, 1, 2, 1, 2]);
    // The title goes with the first chapter, which is named after its own heading.
    expect(splitParts(titled, new Set(suggestedSplit(titled)), "讲义").map(part => part.name)).toEqual(["一", "二"]);
  });

  it("makes parts named after their opening heading, with the questions they hold", () => {
    const blocks = splitBlocks(document(heading(1, "周测"), question("甲"), heading(2, "选择题"), question("乙"), question("丙"), heading(2, "选择题"), question("丁")));
    const parts = splitParts(blocks, new Set([blocks[2].id, blocks[5].id]), "周测");
    expect(parts.map(part => [part.name, part.questions, part.numbers])).toEqual([
      ["周测 1", 1, ["1", "1"]], ["选择题", 2, ["2", "3"]], ["选择题 2", 1, ["4", "4"]]
    ]);
    expect(parts[1]).toMatchObject({ firstId: blocks[2].id, lastId: blocks[4].id });
  });

  it("names parts without headings after the document and their place", () => {
    const blocks = splitBlocks(document(question("甲"), { type: "divider", attrs: { id: id() } }, question("乙")));
    expect(splitParts(blocks, new Set([blocks[1].id]), "练习").map(part => part.name)).toEqual(["练习 1", "练习 2"]);
    expect(distinctNames(["练习", "练习 2", "练习"])).toEqual(["练习", "练习 2", "练习 3"]);
  });
});
