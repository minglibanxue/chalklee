import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors, validateChalkLeeSemantics, type ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../document/newDocument";
import { extractKnowledgeEntries, indexKnowledgeEntry, knowledgeBlocks, knowledgeShownBlocks, searchKnowledge } from "./knowledge";
import { knowledgeInsertLevel, knowledgeItemsFrom, knowledgeMarkState, knowledgeMarksFor, knowledgeOutline, sameKnowledgeMarks, withKnowledgeDetails, withKnowledgeLevel, withKnowledgeMarks, withKnowledgeRemoved, withoutKnowledge } from "./knowledgeMarks";
import { prepareKnowledgeInsertion } from "./questionCopy";

const text = (value: string) => ({ type: "text", text: value });
const paragraph = (id: string, value: string, attrs: Record<string, unknown> = {}) => ({ type: "paragraph", attrs: { id, ...attrs }, content: [text(value)] });
const heading = (id: string, level: number, value: string, attrs: Record<string, unknown> = {}) => ({ type: "heading", attrs: { id, level, ...attrs }, content: [text(value)] });
const box = (id: string, label: string | null, ...content: unknown[]) => ({ type: "box", attrs: { id, ...(label ? { label } : {}) }, content });
const question = (id: string, stem: string, tags: string[] = []) => ({
  type: "question",
  attrs: { id, number: { mode: "auto" }, ...(tags.length ? { tags } : {}) },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, stem)] }]
});

function documentWith(content: unknown[], marked = false): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument("讲义");
  // As documents made before knowledge was said on its blocks are: it is found by their headings.
  document.content.content = content as ChalkLeeDocument["content"]["content"];
  if (!marked) delete document.metadata.knowledgeMarked;
  return document;
}

const LONG = "滑片向右移动时接入电路的电阻变大，总电阻变大，电流变小，定值电阻两端电压变小。";
const file = { path: "/w/讲义.chalklee", relativePath: "讲义.chalklee", documentTitle: "讲义" };

/** 【考点一】 then its method as a smaller heading and a box, questions, then a 课后作业 section. */
const handout = (marked = false, marks: Record<string, Record<string, unknown>> = {}) => documentWith([
  heading("title", 1, "第03讲 动态电路"),
  heading("k1", 2, "【考点一】滑动变阻器", marks.k1 ? { knowledge: marks.k1 } : {}),
  heading("m1", 3, "◆方法提炼", marks.m1 ? { knowledge: marks.m1 } : {}),
  paragraph("m1p", LONG),
  box("big", "大招", paragraph("bigp", "串联电路中电阻大的分得电压大，简称“串大大”。")),
  question("q1", "闭合开关后滑片向右移动……", ["动态电路", "欧姆定律"]),
  question("q2", "电源电压不变……", ["动态电路"]),
  heading("k2", 2, "【考点二】开关通断", marks.k2 ? { knowledge: marks.k2 } : {}),
  paragraph("k2p", LONG, marks.k2p ? { knowledge: marks.k2p } : {}),
  question("q3", "开关 S 由断开到闭合……", ["开关"]),
  heading("ex", 2, "课后作业"),
  paragraph("exp", "请同学们完成下面的题目，认真检查每一步的推理过程。")
], marked);

describe("marked knowledge", () => {
  it("takes only the marked pieces once a document is marked, each to its last block, with its own name and points", () => {
    const document = handout(true, { k1: { lastBlockId: "big", title: "滑片移动的动态分析", tags: ["动态电路"] } });
    const entries = extractKnowledgeEntries(document, file);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ knowledgeId: "k1", title: "滑片移动的动态分析", blockCount: 4, tags: ["动态电路"], marked: true, trail: ["第03讲 动态电路"] });
    expect(entries[0].text).toContain("串大大");
    expect(knowledgeBlocks(document, file.relativePath, "k1")!.blocks.map(block => (block.attrs as { id: string }).id)).toEqual(["k1", "m1", "m1p", "big"]);
  });

  it("names knowledge in a block printed 知识 by its own words", () => {
    const document = documentWith([
      box("kb", "知识", paragraph("kbp", "同旁内角互补，两直线平行。")),
      heading("h", 2, "【考点】平行线的判定", { knowledge: { lastBlockId: "hb" } }),
      box("hb", "知识", paragraph("hbp", LONG))
    ], true);
    (document.content.content[0] as { attrs: Record<string, unknown> }).attrs.knowledge = {};
    const entries = extractKnowledgeEntries(document, file);
    expect(entries.map(entry => entry.title)).toEqual(["同旁内角互补，两直线平行。", "【考点】平行线的判定"]);
    expect(entries[1].text).toContain("滑片向右移动");
  });

  it("runs a mark without its last block to the next question, mark or heading at its level, never into a question", () => {
    const document = handout(true, { k1: {}, k2p: { lastBlockId: "ex" } });
    const entries = extractKnowledgeEntries(document, file);
    expect(entries.map(entry => [entry.knowledgeId, entry.blockCount])).toEqual([["k1", 4], ["k2p", 1]]);
    // Without points of its own it takes those of the questions after it.
    expect(entries[0].tags).toEqual(["动态电路", "欧姆定律"]);
    // A paragraph on its own is named by its opening words and keeps them all.
    expect(entries[1].text).toContain("滑片向右移动");
  });

  it("shows a copy named otherwise as one card with the found one, and finds it by its heading's own words", () => {
    const named = indexKnowledgeEntry(extractKnowledgeEntries(handout(true, { k2: { title: "开关引起的动态电路" } }), { ...file, path: "/w/新.chalklee", relativePath: "新.chalklee" })[0]);
    const found = extractKnowledgeEntries(handout(), file).map(indexKnowledgeEntry);
    const result = searchKnowledge([...found, named], { query: "开关通断" }, {});
    expect(result.items).toHaveLength(1);
    expect(result.items[0].copies).toBe(1);
  });

  it("reads marks only in a marked document, and a marked document without any has no knowledge", () => {
    // Found by the headings, 【考点一】 is cut off from its method by the smaller heading under it: what marking puts right.
    expect(extractKnowledgeEntries(handout(false, { k1: {} }), file).map(entry => entry.knowledgeId)).toEqual(["m1", "k2"]);
    expect(extractKnowledgeEntries(handout(true), file)).toEqual([]);
  });

  it("is valid in the format and survives being copied into another document, its range named afresh", () => {
    const document = handout(true, { k1: { lastBlockId: "big", tags: ["动态电路"] } });
    expect(chalkLeeSchemaErrors(document)).toEqual([]);
    expect(validateChalkLeeSemantics(document)).toEqual([]);
    const blocks = knowledgeBlocks(document, file.relativePath, "k1")!.blocks;
    let next = 0;
    const prepared = prepareKnowledgeInsertion({ nodes: blocks as never, assets: [] }, { document: createEmptyChalkLeeDocument("新讲义"), manifest: { assets: [] } }, () => `n${++next}`);
    expect(prepared.nodes[0].attrs?.knowledge).toEqual({ tags: ["动态电路"], lastBlockId: prepared.blockIds.at(-1) });
  });
});

describe("knowledge outline", () => {
  it("gives each block a line by its position, questions in a row one line with their points", () => {
    const outline = knowledgeOutline(handout());
    expect(outline.parts).toHaveLength(1);
    const lines = outline.parts[0].split("\n");
    expect(lines[0]).toBe("b1 H1 第03讲 动态电路");
    expect(lines).toContain("b5 BOX[大招] 串联电路中电阻大的分得电压大，简称“串大大”。");
    expect(lines).toContain("b6 Q×2 [动态电路、欧姆定律]");
    expect(lines.some(line => line.startsWith("b7 "))).toBe(false);
    expect(outline.documentTags).toEqual(["动态电路", "欧姆定律", "开关"]);
  });

  it("cuts a long document into parts at headings", () => {
    const blocks = Array.from({ length: 40 }, (_, index) => index % 4 === 0 ? heading(`h${index}`, 2, `考点 ${index}`) : paragraph(`p${index}`, LONG.repeat(2)));
    const outline = knowledgeOutline(documentWith(blocks), 1200);
    expect(outline.parts.length).toBeGreaterThan(1);
    for (const part of outline.parts.slice(1)) expect(part.split("\n")[0]).toMatch(/^b\d+ H2 /);
    expect(outline.parts.join("\n").split("\n")).toHaveLength(40);
  });

  it("keeps from a reply pieces that start at a heading, paragraph or box, cut before a question, the first of overlapping ones", () => {
    const outline = knowledgeOutline(handout());
    const items = knowledgeItemsFrom(outline, { knowledge: [
      { start: "b2", end: "b7", title: "滑片移动的动态分析", points: ["动态电路", "编的知识点", "初三"] },
      { start: "b3", end: "b4" },
      { start: "b6", end: "b6" },
      { start: "b8", end: "b9", title: null },
      { start: "b99" }
    ] }, new Set(["动态电路", "初三"]));
    expect(items).toEqual([
      { id: "k1", lastBlockId: "big", title: "滑片移动的动态分析", tags: ["动态电路"] },
      { id: "k2", lastBlockId: "k2p" }
    ]);
    expect(() => knowledgeItemsFrom(outline, { pieces: [] }, null)).toThrow();
  });

  it("leaves out a heading at the end of a piece, which leads into the examples after it", () => {
    const document = documentWith([
      heading("k", 2, "一、知识要点和基本方法"), paragraph("kp", LONG), heading("ex", 2, "二、例题精讲"), question("q", "例1 ……")
    ]);
    const outline = knowledgeOutline(document);
    expect(knowledgeItemsFrom(outline, { knowledge: [{ start: "b1", end: "b4", title: "整除的性质" }] }, null)).toEqual([{ id: "k", lastBlockId: "kp", title: "整除的性质" }]);
    // Marked so before, it is read without it too.
    const marked = documentWith([...document.content.content.map(node => node.attrs?.id === "k" ? { ...node, attrs: { ...node.attrs, knowledge: { title: "整除的性质", lastBlockId: "ex" } } } : node)], true);
    expect(extractKnowledgeEntries(marked, file).map(entry => entry.blockCount)).toEqual([2]);
  });

  it("names a wrong id to an AI app marking by block ids", () => {
    const outline = knowledgeOutline(handout());
    expect(knowledgeItemsFrom(outline, { knowledge: [{ start: "k1", end: "big" }] }, null, true)).toEqual([{ id: "k1", lastBlockId: "big" }]);
    expect(() => knowledgeItemsFrom(outline, { knowledge: [{ start: "q1" }] }, null, true)).toThrow(/start「q1」/);
    expect(() => knowledgeItemsFrom(outline, { knowledge: [{ start: "k1", end: "nope" }] }, null, true)).toThrow(/end「nope」/);
  });

  it("starts a table named as a piece at the heading leading into it, never back into another piece or a question", () => {
    const table = (id: string) => ({ type: "table", attrs: { id }, content: [] });
    const document = documentWith([
      heading("title", 1, "Unit 1 知识清单"),
      heading("w", 2, "二、核心词汇"), paragraph("wp", "共 20 个，页码为教材页码。"), table("wt"),
      heading("p", 2, "三、重点短语"), table("pt"),
      question("q", "用所给词的适当形式填空。"), table("qt")
    ]);
    const outline = knowledgeOutline(document);
    expect(knowledgeItemsFrom(outline, { knowledge: [{ start: "b4", end: "b4", title: "核心词汇表" }, { start: "b6" }, { start: "b8" }] }, null))
      .toEqual([{ id: "w", lastBlockId: "wt", title: "核心词汇表" }, { id: "p", lastBlockId: "pt" }]);
    // An AI app naming the table by its id is read the same way.
    expect(knowledgeItemsFrom(outline, { knowledge: [{ start: "pt" }] }, null, true)).toEqual([{ id: "p", lastBlockId: "pt" }]);
    expect(() => knowledgeItemsFrom(outline, { knowledge: [{ start: "qt" }] }, null, true)).toThrow(/start「qt」/);
  });

  it("names a piece left unnamed under a heading each section repeats for its section", () => {
    const document = documentWith([
      heading("l1", 1, "第一讲 找规律填图形"), heading("k1", 2, "一、知识要点和基本方法"), paragraph("k1p", LONG), heading("e1", 2, "二、例题精讲"), question("q1", "例1 ……"),
      heading("l2", 1, "第二讲 找规律填数"), heading("k2", 2, "一、知识要点和基本方法"), paragraph("k2p", LONG), heading("e2", 2, "二、例题精讲"), question("q2", "例1 ……"),
      heading("k3", 2, "三、等差数列的通项"), paragraph("k3p", LONG)
    ]);
    const items = knowledgeItemsFrom(knowledgeOutline(document), { knowledge: [
      { start: "b2", end: "b3", title: null }, { start: "b7", end: "b8", title: "数列的概念" }, { start: "b11", end: "b12" }
    ] }, null);
    expect(items).toEqual([
      { id: "k1", lastBlockId: "k1p", title: "找规律填图形" },
      { id: "k2", lastBlockId: "k2p", title: "数列的概念" },
      // A heading the document does not repeat names its piece itself.
      { id: "k3", lastBlockId: "k3p" }
    ]);
  });
});

describe("writing marks", () => {
  it("replaces a document's marks and puts them back as they were", () => {
    const before = handout(false, { m1: { title: "旧的" } });
    const state = knowledgeMarkState(before);
    const marked = withKnowledgeMarks(before, knowledgeMarksFor([{ id: "k1", lastBlockId: "big", tags: ["动态电路"] }]));
    expect(marked.metadata.knowledgeMarked).toBe(true);
    expect(knowledgeMarkState(marked).marks).toEqual({ k1: { tags: ["动态电路"], lastBlockId: "big" } });
    expect(before.metadata.knowledgeMarked).toBeUndefined();
    const restored = withKnowledgeMarks(marked, state);
    expect(sameKnowledgeMarks(knowledgeMarkState(restored), state)).toBe(true);
    expect(restored.metadata.knowledgeMarked).toBeUndefined();
    expect((restored.content.content[1].attrs as Record<string, unknown>).knowledge).toBeUndefined();
  });

  it("takes one piece off: the rest of a found document are marked as found, so nothing else changes", () => {
    const found = handout();
    const next = withoutKnowledge(found, file.relativePath, "m1")!;
    expect(next.marked).toBe(true);
    expect(Object.keys(next.marks)).toEqual(["k2"]);
    expect(extractKnowledgeEntries(withKnowledgeMarks(found, next), file).map(entry => [entry.knowledgeId, entry.blockCount]))
      .toEqual(extractKnowledgeEntries(found, file).filter(entry => entry.knowledgeId !== "m1").map(entry => [entry.knowledgeId, entry.blockCount]));
    expect(withoutKnowledge(found, file.relativePath, "k1")).toBeNull();
    const marked = handout(true, { k1: {}, k2: {} });
    expect(Object.keys(withoutKnowledge(marked, file.relativePath, "k2")!.marks)).toEqual(["k1"]);
    expect(withoutKnowledge(marked, file.relativePath, "m1")).toBeNull();
  });
});

describe("knowledge changed by hand", () => {
  const pieces = (document: ChalkLeeDocument) => extractKnowledgeEntries(document, file).map(entry => [entry.knowledgeId, entry.title, entry.blockCount]);

  it("renames a piece found by its headings and keeps the others as they were found", () => {
    const document = handout();
    // 【考点一】 has nothing of its own before 方法提炼, so the headings find 方法提炼.
    expect(pieces(document)).toEqual([["m1", "◆方法提炼", 3], ["k2", "【考点二】开关通断", 2]]);
    const state = withKnowledgeDetails(document, file.relativePath, "k2", { title: "  开关通断\n的动态分析 ", tags: ["开关", "开关", " 电路 "] })!;
    const renamed = withKnowledgeMarks(document, state);
    expect(extractKnowledgeEntries(renamed, file).map(entry => [entry.knowledgeId, entry.title, entry.tags, entry.blockCount])).toEqual([
      ["m1", "◆方法提炼", ["动态电路", "欧姆定律"], 3],
      ["k2", "开关通断 的动态分析", ["开关", "电路"], 2]
    ]);
    // Emptied, the name and points go back to the heading's and the questions'.
    const back = withKnowledgeMarks(renamed, withKnowledgeDetails(renamed, file.relativePath, "k2", { title: "", tags: [] })!);
    expect(extractKnowledgeEntries(back, file)[1]).toMatchObject({ title: "【考点二】开关通断", tags: ["开关"] });
    expect(withKnowledgeDetails(back, file.relativePath, "k2", { title: "" })).toBeNull();
    expect(withKnowledgeDetails(back, file.relativePath, "q1", { title: "题目" })).toBeNull();
  });

  it("sets a piece's grade as a grade tag, leaving its knowledge points to its questions", () => {
    const eighth = { path: "/w/八年级/讲义.chalklee", relativePath: "八年级/讲义.chalklee", documentTitle: "讲义" };
    const grades = (document: ChalkLeeDocument) => extractKnowledgeEntries(document, eighth).map(entry => [entry.knowledgeId, entry.tags, entry.ownGrades, entry.autoGrades]);
    // Without a grade of its own a piece is for its document's, here read from its folder.
    expect(grades(handout())).toEqual([["m1", ["动态电路", "欧姆定律"], [], [8]], ["k2", ["开关"], [], [8]]]);
    const seventh = withKnowledgeMarks(handout(), withKnowledgeDetails(handout(), eighth.relativePath, "k2", { grade: 7 })!);
    expect(knowledgeMarkState(seventh).marks.k2.tags).toEqual(["七年级"]);
    expect(grades(seventh)[1]).toEqual(["k2", ["开关"], [7], [8]]);
    // Its knowledge points set by hand keep its grade, and a grade typed among them sets it.
    const tagged = withKnowledgeMarks(seventh, withKnowledgeDetails(seventh, eighth.relativePath, "k2", { tags: ["开关", "电路"] })!);
    expect(grades(tagged)[1]).toEqual(["k2", ["开关", "电路"], [7], [8]]);
    const typed = withKnowledgeMarks(tagged, withKnowledgeDetails(tagged, eighth.relativePath, "k2", { tags: ["开关", "初三"] })!);
    expect(grades(typed)[1]).toEqual(["k2", ["开关"], [9], [8]]);
    // Taken off, it is for its document's grade again.
    const back = withKnowledgeMarks(typed, withKnowledgeDetails(typed, eighth.relativePath, "k2", { grade: null })!);
    expect(grades(back)[1]).toEqual(["k2", ["开关"], [], [8]]);
    // Seven knowledge points at most six, the grade beside them.
    const many = withKnowledgeDetails(seventh, eighth.relativePath, "k2", { tags: ["a", "b", "c", "d", "e", "f", "g"] })!;
    expect(many.marks.k2.tags).toEqual(["a", "b", "c", "d", "e", "f", "七年级"]);
    expect(grades(withKnowledgeMarks(seventh, many))[1]).toEqual(["k2", ["a", "b", "c", "d", "e", "f"], [7], [8]]);
  });

  it("takes several pieces out at once, leaving the rest", () => {
    // In an unmarked document only the named pieces are left out, while the remaining ones become marked.
    const unmarked = documentWith([
      heading("a", 2, "考点一 欧姆定律"), paragraph("ap", LONG),
      heading("b", 2, "考点二 电功率"), paragraph("bp", LONG),
      heading("c", 2, "考点三 焦耳定律"), paragraph("cp", LONG)
    ]);
    const reduced = withKnowledgeMarks(unmarked, withoutKnowledge(unmarked, file.relativePath, ["a", "c"])!);
    expect(pieces(reduced).map(([id]) => id)).toEqual(["b"]);
    const rest = withKnowledgeMarks(reduced, withoutKnowledge(reduced, file.relativePath, ["b"])!);
    expect(pieces(rest)).toEqual([]);
    expect(chalkLeeSchemaErrors(rest)).toEqual([]);
  });
});

describe("blocks that are knowledge by their kind", () => {
  const block = (id: string, kind: string, value: string, attrs: Record<string, unknown> = {}) => ({ type: "box", attrs: { id, kind, ...attrs }, content: value ? [paragraph(`${id}p`, value)] : [{ type: "paragraph", attrs: { id: `${id}p` } }] });

  it("are pieces each by itself, however short, named by the heading they are under or by what is printed on them", () => {
    const document = documentWith([
      heading("title", 1, "第1讲 三角形的性质"), heading("h", 2, "要点梳理"),
      block("a", "知识要点", "内角和是 180°。"), block("b", "方法", "遇中点，倍长中线。"), block("c", "方法", "见角平分线，作垂线。", { label: "大招" }),
      heading("e", 2, "例题精讲"), block("d", "注意", "别漏掉负根。"), block("goal", "学习目标", "掌握内角和定理。"),
      { type: "box", attrs: { id: "q", kind: "方法" }, content: [question("q1", "已知三角形 ABC……")] }, block("empty", "方法", "")
    ], true);
    const entries = extractKnowledgeEntries(document, file);
    // 学习目标 is 正文 in a frame; a frame round a question is not knowledge; an empty one has nothing to list yet.
    expect(entries.map(entry => [entry.knowledgeId, entry.kind, entry.title])).toEqual([
      ["a", "知识要点", "要点梳理"], ["b", "方法", "要点梳理"], ["c", "方法", "大招"], ["d", "注意", "别漏掉负根。"]
    ]);
    // The heading it takes its name from is not part of it.
    expect(knowledgeBlocks(document, file.relativePath, "a")!.blocks.map(item => (item.attrs as { id: string }).id)).toEqual(["a"]);
    expect(entries[2].trail).toEqual(["第1讲 三角形的性质", "要点梳理"]);
    const found = searchKnowledge(entries.map(indexKnowledgeEntry), { query: "", kind: "方法" }, {});
    expect(found.items.map(item => item.knowledgeId).sort()).toEqual(["b", "c"]);
    // The kinds listed are what choosing another would show.
    expect(found.facets.kinds).toEqual([{ value: "方法", count: 2 }, { value: "知识要点", count: 1 }, { value: "注意", count: 1 }]);
  });

  it("join what an older document holds under its headings without changing it, each word listed once", () => {
    const content = (handout().content.content as unknown[]).slice();
    content.splice(4, 0, block("tip", "注意", "滑片移到端点时电阻最大。"));
    const document = documentWith(content);
    expect(extractKnowledgeEntries(document, file).map(entry => [entry.knowledgeId, entry.kind ?? null])).toEqual([["m1", null], ["tip", "注意"], ["k2", null]]);
    expect(knowledgeBlocks(document, file.relativePath, "m1")!.blocks.map(item => (item.attrs as { id: string }).id)).toEqual(["m1", "m1p", "big"]);
    expect(extractKnowledgeEntries(document, file)[0].text).not.toContain("滑片移到端点");
  });

  it("leave the question bank and come back with the document's words unchanged", () => {
    const document = documentWith([block("a", "方法", "遇中点，倍长中线。", { knowledge: { tags: ["全等三角形"] } }), block("b", "注意", "别漏掉负根。")], true);
    const out = withKnowledgeMarks(document, withoutKnowledge(document, file.relativePath, "a")!);
    expect(extractKnowledgeEntries(out, file).map(entry => entry.knowledgeId)).toEqual(["b"]);
    expect((out.content.content[0] as { attrs: Record<string, unknown> }).attrs).toMatchObject({ kind: "方法", knowledge: { removed: true } });
    expect(JSON.stringify(out.content.content[0])).toContain("遇中点，倍长中线。");
    expect(chalkLeeSchemaErrors(out)).toEqual([]);
    const back = withKnowledgeMarks(out, withKnowledgeRemoved(out, ["a"], false)!);
    expect(extractKnowledgeEntries(back, file)[0]).toMatchObject({ knowledgeId: "a", tags: ["全等三角形"] });
  });
});

describe("knowledge shown and put in elsewhere", () => {
  it("reads a heading by the name given to it and leaves out exercise headings inside, keeping its other headings", () => {
    const blocks = [heading("k", 2, "一、知识要点和基本方法"), paragraph("kp", LONG), heading("m", 3, "方法"), heading("ex", 3, "二、例题精讲"), paragraph("lead", LONG)];
    const shown = knowledgeShownBlocks(blocks as never, "整除的性质");
    expect(shown.map(block => [block.attrs?.id, block.content?.[0]?.text])).toEqual([["k", "整除的性质"], ["kp", LONG], ["m", "方法"], ["lead", LONG]]);
    expect(knowledgeShownBlocks(blocks as never)[0].content?.[0]?.text).toBe("一、知识要点和基本方法");
  });

  it("keeps one card for copies titled by their name and moved to another level", () => {
    const own = documentWith([heading("k", 2, "一、知识要点和基本方法", { knowledge: { title: "整除的性质" } }), paragraph("kp", LONG), question("q", "例1 ……", ["整除"])], true);
    const copy = documentWith([heading("t", 1, "专题"), heading("c", 3, "整除的性质"), paragraph("cp", LONG), question("q2", "例1 ……", ["整除"])]);
    const [a] = extractKnowledgeEntries(own, file);
    const [b] = extractKnowledgeEntries(copy, { ...file, path: "/w/专题.chalklee", relativePath: "专题.chalklee" });
    expect(a.wordsHash).toBe(b.wordsHash);
  });

  it("is marked as one piece wherever it goes, with its name only where its heading does not say it", () => {
    const target = documentWith([paragraph("p", "")]);
    let next = 0;
    const id = () => `node_${++next}`;
    const named = prepareKnowledgeInsertion({ nodes: [heading("k", 2, "一、知识要点"), paragraph("kp", LONG)], assets: [], tags: ["整除"] }, { document: target, manifest: { assets: [] } }, id);
    expect(named.nodes[0].attrs!.knowledge).toEqual({ tags: ["整除"], lastBlockId: "node_2" });
    const found = prepareKnowledgeInsertion({ nodes: [heading("k", 2, "整除的性质", { knowledge: { title: "整除的性质", lastBlockId: "x" } }), paragraph("kp", LONG)], assets: [] }, { document: target, manifest: { assets: [] } }, id);
    expect(found.nodes[0].attrs!.knowledge).toEqual({ lastBlockId: "node_4" });
  });

  it("stays the kind it was and takes the look of that kind where it goes", () => {
    const target = documentWith([paragraph("p", LONG)], true);
    const { appearance } = target;
    appearance.boxStyles = {
      "box.main": { frame: { label: "要点", design: "line" } },
      "box.method": { name: "方法", frame: { label: "方法", design: "line" } }
    } as never;
    appearance.defaults = { ...appearance.defaults, boxStyleRef: "box.main" };
    const copied = (attrs: Record<string, unknown>) => prepareKnowledgeInsertion(
      { nodes: [{ type: "box", attrs: { id: "b", styleRef: "box.elsewhere", ownStyle: true, ...attrs }, content: [paragraph("bp", "先化简再合并")] }] as never, assets: [] },
      { document: target, manifest: { assets: [] } }, () => "n").nodes[0].attrs!;
    expect(copied({ kind: "解题方法" })).toEqual(expect.objectContaining({ kind: "解题方法", styleRef: "box.method", label: "解题方法" }));
    expect(copied({ kind: "解题方法" })).not.toHaveProperty("ownStyle");
    // A kind no style is for takes the default's, under its own name; a name cleared on the paper stays cleared.
    const plain = copied({ kind: "记忆口诀", label: "" });
    expect(plain).toEqual(expect.objectContaining({ kind: "记忆口诀", label: "" }));
    expect(plain).not.toHaveProperty("styleRef");
    // With blocks of the kind already there, it looks as they do.
    target.content.content.push({ type: "box", attrs: { id: "there", kind: "记忆口诀", styleRef: "box.method" }, content: [paragraph("tp", LONG)] } as never);
    expect(copied({ kind: "记忆口诀" })).toEqual(expect.objectContaining({ styleRef: "box.method", label: "记忆口诀" }));
  });

  it("starts beside knowledge before it, else one level under the heading before it", () => {
    const blocks = [heading("t", 1, "讲义"), heading("s", 2, "01 理解概念"), heading("k", 3, "考点1"), paragraph("kp", LONG)] as never[];
    expect(knowledgeInsertLevel(blocks, 4, new Set(["k"]))).toBe(3);
    expect(knowledgeInsertLevel(blocks, 2, new Set(["k"]))).toBe(3);
    expect(knowledgeInsertLevel(blocks, 1, new Set())).toBe(2);
    expect(knowledgeInsertLevel(blocks, 0, new Set())).toBeNull();
    // After a piece holding a smaller heading of its own: beside the piece, not under that heading.
    const inner = [heading("t", 1, "讲义"), heading("k", 2, "一、整除"), heading("k2", 3, "1. 性质"), paragraph("kp", LONG)] as never[];
    expect(knowledgeInsertLevel(inner, 4, new Set(["k"]), new Map([["k", "kp"]]))).toBe(2);
    expect(knowledgeInsertLevel(inner, 4, new Set(["k"]), new Map([["k", "k"]]))).toBe(4);
    const moved = withKnowledgeLevel([heading("a", 2, "考点"), heading("b", 3, "方法"), paragraph("p", LONG)] as never[], 4);
    expect(moved.map(node => (node as { attrs: { level?: number } }).attrs.level)).toEqual([4, 5, undefined]);
  });
});
