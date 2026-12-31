import { describe, expect, it } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, validateChalkLeeSemantics, type ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { extractQuestionBankEntries } from "../questionBank/search";
import { mergeChalkLeeDocuments, mergedName, mergeOrder, splitChalkLeeDocument, type CombineSource } from "./combine";

type Block = { type: string; attrs: Record<string, unknown>; content?: Block[] };
const text = (value: string) => [{ type: "text", text: value }];
const paragraph = (id: string, value?: string): Block => ({ type: "paragraph", attrs: { id }, ...(value ? { content: text(value) as never } : {}) });
const heading = (id: string, value: string, level = 1): Block => ({ type: "heading", attrs: { id, level }, content: text(value) as never });
const question = (id: string, stem: string, number: unknown = { mode: "auto" }, extra: Record<string, unknown> = {}): Block => ({
  type: "question", attrs: { id, number, ...extra },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, stem)] }]
});
const image = (id: string, assetId: string): Block => ({ type: "image", attrs: { id, assetId, widthPt: 100, heightPt: 60 } });
const png = (seed: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, seed]);

async function source(relativePath: string, blocks: Block[], pictures: Record<string, Uint8Array> = {}, edit?: (document: ChalkLeeDocument) => void): Promise<CombineSource> {
  const document = createEmptyChalkLeeDocument(relativePath.replace(/\.chalklee$/, ""));
  document.content.content = blocks as never;
  edit?.(document);
  const assets = Object.entries(pictures).map(([id, data]) => ({ id, path: `assets/${id}.png`, mediaType: "image/png", data }));
  // Through a real archive, as the files are read.
  const archive = await readChalkLeeArchive(await createChalkLeeArchive(document, assets));
  return { document: archive.document, assets: archive.manifest.assets, data: archive.assets, relativePath };
}

const blocksOf = (document: ChalkLeeDocument) => document.content.content as unknown as Block[];
const questionsOf = (document: ChalkLeeDocument) => blocksOf(document).filter(block => block.type === "question");
const numbers = (document: ChalkLeeDocument) => questionsOf(document).map(block => block.attrs.number);

async function reopened(result: { document: ChalkLeeDocument; assets: Array<{ id: string; path: string; mediaType: string; data: Uint8Array }> }) {
  const archive = await readChalkLeeArchive(await createChalkLeeArchive(result.document, result.assets));
  expect(validateChalkLeeSemantics(archive.document, archive.manifest)).toEqual([]);
  return archive;
}

describe("merging ChalkLee", () => {
  it("puts the documents one after another, each later one on a new page, with the first one's look", async () => {
    const first = await source("单元/第一单元.chalklee", [heading("t1", "第一单元"), question("q1", "一"), question("q2", "二"), paragraph("end")],
      {}, document => { document.appearance.page.marginsPt.left = 40; });
    const second = await source("第二单元.chalklee", [heading("t2", "第二单元"), question("q3", "三"), paragraph("end2")]);
    const merged = mergeChalkLeeDocuments([first, second], "单元合集");
    expect(merged.document.metadata.title).toBe("单元合集");
    expect(merged.document.appearance.page.marginsPt.left).toBe(40);
    expect(blocksOf(merged.document).map(block => block.type)).toEqual(["heading", "question", "question", "pageBreak", "heading", "question", "paragraph"]);
    const archive = await reopened(merged);
    expect(archive.document.id).not.toBe(first.document.id);
  });

  it("keeps a cleared year, grade and region on the original questions in a mixed paper", async () => {
    const first = await source("2024年杭州市中考数学试题.chalklee", [question("q1", "一")], {},
      doc => { Object.assign(doc.metadata, { year: "", grade: "", region: "" }); });
    const second = await source("2025年宁波市中考数学试题.chalklee", [question("q2", "二")]);
    const { document } = await reopened(mergeChalkLeeDocuments([first, second], "合集"));
    const bank = extractQuestionBankEntries(document, { path: "合集.chalklee", relativePath: "合集.chalklee", documentTitle: "合集" });
    expect(bank[0]).toMatchObject({ years: [], grades: [] });
    expect(bank[0].region).toBeUndefined();
    expect(bank[1]).toMatchObject({ years: [2025], grades: [9], region: "浙江/宁波" });
  });

  it("keeps the numbers each question printed instead of counting on", async () => {
    const first = await source("a.chalklee", [question("q1", "一"), question("q2", "二")]);
    const second = await source("b.chalklee", [question("q3", "三"), question("q4", "四", { mode: "fixed", label: "例" })]);
    const merged = mergeChalkLeeDocuments([first, second], "合并");
    expect(numbers(merged.document)).toEqual([{ mode: "auto" }, { mode: "auto" }, { mode: "fixed", label: "1" }, { mode: "fixed", label: "例" }]);
  });

  it("retains each paper's region in a mixed collection, respecting individual sources", async () => {
    const first = await source("a.chalklee", [question("q1", "一")], {}, document => { document.metadata.region = "浙江/杭州"; });
    const second = await source("b.chalklee", [question("q2", "二"), question("q3", "三", { mode: "auto" }, { citation: "上海中考" })],
      {}, document => { document.metadata.region = "北京"; });
    const merged = mergeChalkLeeDocuments([first, second], "练习");
    expect(merged.document.metadata.region).toBeUndefined();
    const entries = extractQuestionBankEntries((await reopened(merged)).document, {
      path: "/w/练习.chalklee", relativePath: "练习.chalklee", documentTitle: "练习"
    });
    expect(entries.map(entry => entry.region)).toEqual(["浙江/杭州", "北京", "上海"]);
    expect(entries.every(entry => !entry.ownRegion)).toBe(true);
  });

  it("keeps a national title without a year through merging, splitting and saving in a local folder", async () => {
    const national = await source("原题.chalklee", [question("q", "求面积")], {}, doc => { doc.metadata.title = "新高考Ⅰ卷"; });
    const local = await source("宁波中考.chalklee", [question("q", "求体积")]);
    const merged = await reopened(mergeChalkLeeDocuments([local, national], "周测"));
    const regions = (document: ChalkLeeDocument) => extractQuestionBankEntries(document, {
      path: "/w/杭州/周测.chalklee", relativePath: "杭州/周测.chalklee", documentTitle: "周测"
    }).map(entry => entry.region);
    expect(regions(merged.document)).toEqual(["浙江/宁波", undefined]);
    const [part] = splitChalkLeeDocument(national, [{ firstId: "q", name: "练习" }]);
    expect(regions((await reopened(part)).document)).toEqual([undefined]);
    expect(questionsOf(national.document)[0].attrs).toEqual({ id: "q", number: { mode: "auto" } });
  });

  it("keeps a corrected paper region when the old file name alone suggests a national exam", async () => {
    const paper = await source("新高考Ⅰ.chalklee", [question("q", "求周长")], {}, doc => { doc.metadata.region = "浙江/杭州"; });
    const second = await source("月考.chalklee", [question("q2", "求面积")], {}, doc => { doc.metadata.region = "浙江/杭州"; });
    const [part] = splitChalkLeeDocument(paper, [{ firstId: "q", name: "练习" }]);
    for (const result of [part, mergeChalkLeeDocuments([paper, second], "练习")]) {
      const { document } = await reopened(result);
      expect(document.metadata.region).toBe("浙江/杭州");
      const entries = () => extractQuestionBankEntries(document, {
        path: "/w/练习.chalklee", relativePath: "练习.chalklee", documentTitle: "练习"
      });
      const [item] = entries();
      expect(item.region).toBe("浙江/杭州");
      expect(item.ownRegion).toBeUndefined();
      document.metadata.region = "上海";
      expect(entries().map(entry => entry.region)).toEqual(result === part ? ["上海"] : ["上海", "上海"]);
    }
  });

  it("preserves an inferred city on a part, allowing automatic recognition after a temporary override", async () => {
    const original = await source("宁波/练习.chalklee", [question("q", "求周长")], {}, doc => { doc.metadata.title = "练习"; });
    const [part] = splitChalkLeeDocument(original, [{ firstId: "q", name: "单元测验" }]);
    const { document } = await reopened(part);
    const region = () => extractQuestionBankEntries(document, {
      path: "/w/杭州/单元测验.chalklee", relativePath: "杭州/单元测验.chalklee", documentTitle: "单元测验"
    })[0].region;
    expect(document.metadata.region).toBeUndefined();
    expect(region()).toBe("浙江/宁波");
    document.metadata.region = "上海";
    expect(region()).toBe("上海");
    delete document.metadata.region;
    expect(region()).toBe("浙江/宁波");
    document.metadata.citation = "2025 新高考Ⅱ";
    expect(region()).toBeUndefined();
  });

  it("prints each paper's citation on its questions once papers with different citations are merged", async () => {
    const first = await source("a.chalklee", [question("q1", "一")], {}, document => { document.metadata.citation = "2018 蛟川二模"; });
    const second = await source("b.chalklee", [question("q2", "二"), question("q3", "三", { mode: "auto" }, { citation: "2016 保送" })], {}, document => { document.metadata.citation = "2019 蛟川一模"; });
    const merged = mergeChalkLeeDocuments([first, second], "合并");
    expect(questionsOf(merged.document).map(block => block.attrs.citation)).toEqual(["2018 蛟川二模", "2019 蛟川一模", "2016 保送"]);
    expect(merged.document.metadata.citation).toBeUndefined();
    await reopened(merged);
    // Two parts of one paper stay one paper.
    const again = mergeChalkLeeDocuments([first, await source("c.chalklee", [question("q4", "四")], {}, document => { document.metadata.citation = "2018 蛟川二模"; })], "合并");
    expect(questionsOf(again.document).map(block => block.attrs.citation)).toEqual([undefined, undefined]);
    expect(again.document.metadata.citation).toBe("2018 蛟川二模");
  });

  it("takes each paper's citation from its file's name where the teacher wrote none", async () => {
    const first = await source("卷/2018年宁波市蛟川书院二模数学试卷.chalklee", [question("q1", "一")]);
    const second = await source("卷/2019年宁波市蛟川书院一模数学试卷（解析版）.chalklee", [question("q2", "二")]);
    const merged = mergeChalkLeeDocuments([first, second], "合并");
    expect(questionsOf(merged.document).map(block => block.attrs.citation)).toEqual(["2018 宁波蛟川二模", "2019 宁波蛟川一模"]);
    // Parts of one paper keep where it comes from, though the merged file's name no longer says it.
    const parts = mergeChalkLeeDocuments([first, await source("卷/2018年宁波市蛟川书院二模数学试卷（第二页）.chalklee", [question("q3", "三")])], "合并");
    expect(questionsOf(parts.document).map(block => block.attrs.citation)).toEqual([undefined, undefined]);
    expect(parts.document.metadata.citation).toBe("2018 宁波蛟川二模");
  });

  it("keeps a paper's cleared citation through splitting and merging under an exam name", async () => {
    const original = await source("2024年杭州市中考.chalklee", [question("q1", "一")], {}, doc => { doc.metadata.citation = ""; });
    const part = splitChalkLeeDocument(original, [{ name: "2025年杭州市中考", firstId: "q1" }])[0];
    const other = await source("2023年宁波市中考.chalklee", [question("q2", "二")]);
    const merged = mergeChalkLeeDocuments([other, { ...original, document: part.document }], "2026年杭州市中考");
    const { document } = await reopened(merged);
    const entries = extractQuestionBankEntries(document, { path: "/w/合并.chalklee", relativePath: "合并.chalklee", documentTitle: document.metadata.title });
    expect(entries.map(item => item.citation)).toEqual(["2023 宁波中考", undefined]);
  });

  it("gives clashing IDs and pictures new ones, keeps the same picture once, and records where questions came from", async () => {
    const first = await source("a.chalklee", [question("q1", "一"), image("img", "fig_1")], { fig_1: png(1) });
    const second = await source("sub/b.chalklee", [question("q1", "同号"), image("img", "fig_1"), image("img2", "fig_2")], { fig_1: png(2), fig_2: png(1) });
    const merged = mergeChalkLeeDocuments([first, second], "合并");
    const ids: string[] = [];
    const walk = (blocks: Block[]) => blocks.forEach(block => { if (typeof block.attrs?.id === "string") ids.push(block.attrs.id); walk(block.content ?? []); });
    walk(blocksOf(merged.document));
    expect(new Set(ids).size).toBe(ids.length);
    // fig_2 of the second is the first one's fig_1: stored once.
    expect(merged.assets).toHaveLength(2);
    const pictures = blocksOf(merged.document).filter(block => block.type === "image").map(block => block.attrs.assetId);
    expect(pictures[0]).toBe("fig_1");
    expect(pictures[1]).not.toBe("fig_1");
    expect(pictures[2]).toBe("fig_1");
    const [kept, renamed] = questionsOf(merged.document);
    expect(merged.document.provenance?.sources.map(item => item.relativePath)).toEqual(["a.chalklee", "sub/b.chalklee"]);
    expect(merged.document.provenance?.anchors).toEqual([
      { nodeId: "q1", sourceId: merged.document.provenance!.sources[0].id, locator: { kind: "chalklee", nodeId: "q1" } },
      { nodeId: renamed.attrs.id, sourceId: merged.document.provenance!.sources[1].id, locator: { kind: "chalklee", nodeId: "q1" } }
    ]);
    expect(kept.attrs.id).toBe("q1");
    await reopened(merged);
  });

  it("brings along the box styles a later document's boxes and classes use, and the 例 numbers they printed", async () => {
    const example = { border: { style: "solid" as const, widthPt: .75, color: "#1d4e89" }, frame: { label: "例", numbered: true } };
    const practice = { border: { style: "dashed" as const, widthPt: .75, color: "#1d4e89" }, frame: { label: "变式训练" } };
    const box = (id: string, styleRef: string, content: Block[]): Block => ({ type: "box", attrs: { id, styleRef }, content } as Block);
    const first = await source("a.chalklee", [box("b1", "box.example", [question("q1", "一")])], {}, document => { document.appearance.boxStyles = { "box.example": example }; });
    const second = await source("b.chalklee", [box("b2", "box.example", [question("q2", "二")]), box("b3", "box.practice", [question("q3", "三")])], {}, document => {
      document.appearance.boxStyles = { "box.example": example, "box.practice": practice };
    });
    const merged = mergeChalkLeeDocuments([first, second], "合并");
    expect(merged.document.appearance.boxStyles).toEqual({ "box.example": example, "box.practice": practice });
    // A box that numbered the one question it held is read as a question of 二类, framed by that box's style. The
    // second document's 例1 would come out as 例2 after the first's: it keeps the number it printed, and still counts.
    const blocks = blocksOf(merged.document).filter(block => block.type === "box" || block.type === "question");
    expect(blocks.map(block => block.type === "box" ? `box:${block.attrs.id}` : `${block.attrs.id}:${block.attrs.category ?? "-"}`)).toEqual(["q1:2", "q2:2", "box:b3"]);
    expect(blocks.slice(0, 2).map(block => block.attrs.number)).toEqual([{ mode: "auto" }, { mode: "fixed", label: "例1" }]);
    expect(merged.document.appearance.styles?.categories).toEqual({ 2: { boxStyleRef: "box.example" } });
    await reopened(merged);
  });

  it("drops the conversion record of the first document, so the merge is not taken for its conversion", async () => {
    const first = await source("a.chalklee", [question("q1", "一")], {}, document => {
      document.provenance = { method: "import", sources: [{ id: "original", type: "pdf", fileName: "a.pdf", sha256: "0".repeat(64) }], anchors: [{ nodeId: "q1", sourceId: "original", locator: { kind: "pdf", page: 1 } }] };
    });
    const second = await source("b.chalklee", [paragraph("p", "答案：1. A")]);
    const merged = mergeChalkLeeDocuments([first, second], "合并");
    expect(merged.document.provenance?.method).toBe("manual");
    expect(merged.document.provenance?.sources.map(item => item.type)).toEqual(["chalklee"]);
  });
});

describe("splitting ChalkLee", () => {
  const book = () => source("书.chalklee", [
    heading("t", "复习"), heading("u1", "第一讲"), question("q1", "一"), question("q2", "二", { mode: "auto" }), image("img", "fig_1"),
    { type: "divider", attrs: { id: "cut" } },
    heading("u2", "第二讲"), question("q3", "三"), question("q4", "四"), paragraph("tail")
  ], { fig_1: png(1), fig_2: png(2) });

  it("makes one document per part, each with only its own pictures and the numbers it printed", async () => {
    const original = await book();
    const parts = splitChalkLeeDocument(original, [
      { name: "第一讲", firstId: "t", lastId: "cut" },
      { name: "第二讲", firstId: "u2", lastId: "tail" }
    ]);
    expect(parts.map(part => part.document.metadata.title)).toEqual(["第一讲", "第二讲"]);
    // The divider only separated the parts; a new document ends with room to type.
    expect(blocksOf(parts[0].document).map(block => block.type)).toEqual(["heading", "heading", "question", "question", "image", "paragraph"]);
    expect(parts[0].assets.map(asset => asset.id)).toEqual(["fig_1"]);
    expect(parts[1].assets).toEqual([]);
    expect(numbers(parts[0].document)).toEqual([{ mode: "auto" }, { mode: "auto" }]);
    expect(numbers(parts[1].document)).toEqual([{ mode: "fixed", label: "3" }, { mode: "fixed", label: "4" }]);
    expect(parts[1].document.provenance?.anchors?.map(anchor => anchor.locator.nodeId)).toEqual(["q3", "q4"]);
    for (const part of parts) await reopened(part);
  });

  it("leaves the parts left out, and refuses parts that no longer match the document", async () => {
    const original = await book();
    expect(splitChalkLeeDocument(original, [{ name: "第二讲", firstId: "u2", lastId: "q4" }])).toHaveLength(1);
    expect(() => splitChalkLeeDocument(original, [{ name: "x", firstId: "q4", lastId: "q1" }])).toThrow("文档内容已经变化");
    expect(() => splitChalkLeeDocument(original, [{ name: "x", firstId: "gone", lastId: "q1" }])).toThrow("文档内容已经变化");
  });

  it("keeps where the paper comes from in each part, whatever the part is called", async () => {
    const paper = await source("2024年杭州市中考数学试卷.chalklee", [question("q1", "一"), { type: "divider", attrs: { id: "cut" } }, question("q2", "二")]);
    const parts = splitChalkLeeDocument(paper, [{ name: "选择题", firstId: "q1", lastId: "cut" }, { name: "解答题", firstId: "q2" }]);
    for (const part of parts) {
      const { document } = await reopened(part);
      expect(document.metadata.region).toBeUndefined();
      const [item] = extractQuestionBankEntries(document, {
        path: "/w/上海/试卷.chalklee", relativePath: "上海/试卷.chalklee", documentTitle: "试卷"
      });
      expect(item.region).toBe("浙江/杭州");
      expect(item.ownRegion).toBeUndefined();
    }
    expect(parts.map(part => part.document.metadata.citation)).toEqual(["2024 杭州中考", "2024 杭州中考"]);
    const book = splitChalkLeeDocument(await source("书.chalklee", [question("q1", "一")]), [{ name: "第一讲", firstId: "q1" }]);
    expect(book[0].document.metadata.citation).toBeUndefined();
  });
});

describe("the name a merge suggests", () => {
  it.each([
    [["期中（原卷版）.pdf", "期中（解析版）.pdf"], "期中（含答案）"],
    [["数学试卷.pdf", "数学答案.pdf"], "数学（含答案）"],
    [["试卷 题目.pdf", "试卷 答案.pdf"], "试卷（含答案）"],
    [["扫描件001.pdf", "扫描件002.pdf", "扫描件003.pdf"], "扫描件001–003"],
    [["Unit 1 练习.chalklee", "Unit 2 练习.chalklee"], "Unit 1–2 练习"],
    [["第一单元.chalklee", "第二单元.chalklee"], "第一、二单元"],
    [["第一单元.chalklee", "第二单元.chalklee", "第三单元.chalklee"], "第一至三单元"],
    [["一次函数 第1课.chalklee", "一次函数 第3课.chalklee"], "一次函数 第1、3课"],
    [["期中复习 1.chalklee", "期中复习 1 拓展.chalklee"], "期中复习"],
    [["专题一｜不等式.chalklee", "课后作业.chalklee"], "专题一｜不等式等 2 份"],
    [["专题一｜不等式.chalklee", "专题二｜性质.chalklee", "专题三｜解法.chalklee"], "专题一至三"],
    [["第3讲 函数.chalklee", "第4讲 方程.chalklee"], "第3–4讲"],
    [["Unit 1 Reading.pdf", "Unit 2 Grammar.pdf"], "Unit 1–2"]
  ])("for %j is %s", (names, expected) => {
    expect(mergedName(names)).toBe(expected);
  });
});

describe("the order a merge starts with", () => {
  it.each([
    [["课后作业.chalklee", "专题二.chalklee", "专题一.chalklee"], ["课后作业.chalklee", "专题一.chalklee", "专题二.chalklee"]],
    [["第十讲.chalklee", "第九讲.chalklee", "第十一讲.chalklee"], ["第九讲.chalklee", "第十讲.chalklee", "第十一讲.chalklee"]],
    [["期中答案.pdf", "期中试卷.pdf"], ["期中试卷.pdf", "期中答案.pdf"]],
    [["Unit 10.pdf", "Unit 2.pdf"], ["Unit 2.pdf", "Unit 10.pdf"]]
  ])("for %j is %j", (names, expected) => {
    expect(mergeOrder(names).map(index => names[index])).toEqual(expected);
  });
});
