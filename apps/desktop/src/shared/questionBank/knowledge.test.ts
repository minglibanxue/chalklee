import { describe, expect, it } from "vitest";
import type { ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../document/newDocument";
import { chalkLeeSetColumnsRuns } from "../document/columnRuns";
import { extractKnowledgeEntries, indexKnowledgeEntry, knowledgeBlocks, knowledgeTitleWords, normalizeKnowledgeRequest, searchKnowledge, type IndexedKnowledge } from "./knowledge";
import { prepareKnowledgeInsertion } from "./questionCopy";

const text = (value: string) => ({ type: "text", text: value });
const paragraph = (id: string, value: string) => ({ type: "paragraph", attrs: { id }, content: [text(value)] });
const heading = (id: string, level: number, value: string) => ({ type: "heading", attrs: { id, level }, content: [text(value)] });
const box = (id: string, label: string | null, ...content: unknown[]) => ({ type: "box", attrs: { id, ...(label ? { label } : {}) }, content });
const question = (id: string, stem: string, tags: string[] = []) => ({
  type: "question",
  attrs: { id, number: { mode: "auto" }, ...(tags.length ? { tags } : {}) },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, stem)] }]
});

function documentWith(content: unknown[]): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument("讲义");
  // As documents made before knowledge was said on its blocks are: it is found by their headings.
  delete document.metadata.knowledgeMarked;
  document.content.content = content as ChalkLeeDocument["content"]["content"];
  return document;
}

const METHOD = "①判连接：先判断电路是串联还是并联；②看接入：滑片移动时接入电路的电阻怎样变化；③顺次推：由总电阻推电流，再推各部分电压。";

const lecture = () => documentWith([
  heading("title", 1, "第03讲 动态电路"),
  heading("k1", 2, "【考点一】滑动变阻器滑片移动引起的动态分析"),
  paragraph("k1p", METHOD),
  box("k1box", "大招", paragraph("k1bp", "串联电路中，电阻变大的那部分分得的电压也变大，简称“串大大”。")),
  question("q1", "如图所示，闭合开关后滑片向右移动……", ["动态电路", "欧姆定律"]),
  question("q2", "如图所示，电源电压不变……", ["动态电路"]),
  heading("k2", 2, "【考点二】开关通断引起的动态分析"),
  question("q3", "开关 S 由断开到闭合……", ["开关"]),
  heading("ex", 2, "课后作业"),
  paragraph("exp", "请同学们完成下面的题目，认真检查每一步的推理过程，注意单位换算。"),
  question("q4", "如图……")
]);

const indexOf = (document: ChalkLeeDocument, relativePath = "物理/第03讲.chalklee"): IndexedKnowledge[] =>
  extractKnowledgeEntries(document, { path: `/w/${relativePath}`, relativePath, documentTitle: relativePath.split("/").pop()!.replace(/\.chalklee$/, "") })
    .map(indexKnowledgeEntry);

describe("knowledge extraction", () => {
  it("keeps a column layout out of the library without hiding the lesson it belongs to", () => {
    const body = [paragraph("one", "活动一　图形拼搭"), paragraph("two", "活动二　测量操场的周长，比较估算结果和实际测量值。"), paragraph("three", "活动三　设计两种购物方案。")];
    const note = documentWith([heading("title", 1, "数学日"), ...body]);
    expect(indexOf(note)).toEqual([]);
    chalkLeeSetColumnsRuns(note, 1, 3, { count: 3 }, () => "cols");
    expect(indexOf(note)).toEqual([]);
    const lesson = documentWith([heading("key", 2, "【考点一】图形测量"), ...body]);
    const [before] = indexOf(lesson);
    expect(before.knowledgeId).toBe("key");
    chalkLeeSetColumnsRuns(lesson, 1, 3, { count: 2 }, () => "cols");
    expect(indexOf(lesson)).toMatchObject([{ knowledgeId: "key", text: before.text }]);
  });

  it("keeps explanations apart from their examples and honours marks inside a column run", () => {
    const explanation = paragraph("method", METHOD);
    const example = question("q", "电路怎样连接？", ["电路"]);
    const lesson = documentWith([heading("key", 2, "【考点一】电路分析"), explanation, example]);
    const original = indexOf(lesson);
    expect(original).toMatchObject([{ knowledgeId: "key", tags: ["电路"] }]);
    chalkLeeSetColumnsRuns(lesson, 1, 2, { count: 2 }, () => "cols");
    expect(indexOf(lesson)).toEqual(original);
    expect(knowledgeBlocks(lesson, "讲义.chalklee", "key")?.blocks.map(node => node.attrs?.id)).toEqual(["key", "method"]);

    const marked = documentWith([paragraph("intro", "讲义"), { ...explanation, attrs: {
      ...explanation.attrs, knowledge: { title: "连接方法", lastBlockId: "last", tags: ["电路分析"] }
    } }, paragraph("last", "最后计算总电阻。"), paragraph("next", "下节预习"), example]);
    marked.metadata.knowledgeMarked = true;
    const before = indexOf(marked);
    expect(before).toMatchObject([{ knowledgeId: "method", title: "连接方法", tags: ["电路分析"] }]);
    chalkLeeSetColumnsRuns(marked, 1, 3, { count: 2 }, () => "cols");
    expect(indexOf(marked)).toEqual(before);
    expect(knowledgeBlocks(marked, "讲义.chalklee", "method")?.blocks.map(node => node.attrs?.id)).toEqual(["method", "last"]);
  });

  it("takes a heading's explanation up to its first question, with its boxes and the tags of the questions after it", () => {
    const [entry, ...rest] = indexOf(lecture());
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      knowledgeId: "k1",
      title: "【考点一】滑动变阻器滑片移动引起的动态分析",
      trail: ["第03讲 动态电路"],
      blockCount: 3,
      tags: ["动态电路", "欧姆定律"]
    });
    expect(entry.text).toContain("判连接");
    expect(entry.text).toContain("串大大");
  });

  it("leaves out the document title, headings straight into questions and exercise headings", () => {
    const ids = indexOf(lecture()).map(entry => entry.knowledgeId);
    expect(ids).not.toContain("title");
    expect(ids).not.toContain("k2");
    expect(ids).not.toContain("ex");
  });

  it("leaves out answering instructions and a single line leading into questions", () => {
    const document = documentWith([
      heading("h", 2, "一、动态分析"),
      paragraph("p", "本大题共 5 小题，每小题 3 分，共 15 分。在每小题给出的选项中，只有一项符合题目要求。"),
      question("q1", "……"),
      heading("h2", 2, "二、电路识别"),
      paragraph("p2", "根据电路图判断下列说法是否正确。"),
      question("q2", "……")
    ]);
    expect(indexOf(document)).toEqual([]);
  });

  it("takes a box without questions on its own, titled by its label or first line", () => {
    const document = documentWith([
      paragraph("intro", "一些开头的话"),
      box("b1", "方法总结", paragraph("b1p", METHOD)),
      box("b2", null, paragraph("b2t", "易错提醒"), paragraph("b2p", "电压表并联在哪个用电器两端，测的就是哪个用电器的电压，不要看错。")),
      box("b3", "例题", question("q1", "……")),
      question("q2", "……", ["电路"])
    ]);
    const entries = indexOf(document);
    expect(entries.map(entry => [entry.knowledgeId, entry.title])).toEqual([["b1", "方法总结"], ["b2", "易错提醒"]]);
    expect(entries[1].text).not.toContain("易错提醒");
  });

  it("gives a section without questions of its own the tags of the section it is part of", () => {
    const document = documentWith([
      heading("t", 2, "专题一 不等式"),
      heading("k", 3, "一、知识要点和基本方法"),
      paragraph("kp", "不等式的基本性质：不等式两边同时加上或减去同一个数，不等号的方向不变。"),
      heading("e", 3, "二、例题精讲"),
      question("q1", "……", ["不等式的性质"])
    ]);
    expect(indexOf(document)).toMatchObject([{ knowledgeId: "k", tags: ["不等式的性质"] }]);
  });

  it("reads the same blocks back for a snapshot", () => {
    const found = knowledgeBlocks(lecture(), "物理/第03讲.chalklee", "k1");
    expect(found?.blocks.map(block => block.attrs?.id)).toEqual(["k1", "k1p", "k1box"]);
    expect(knowledgeBlocks(lecture(), "物理/第03讲.chalklee", "k2")).toBeNull();
  });
});

describe("knowledge search", () => {
  const entries = [...indexOf(lecture()), ...indexOf(lecture(), "物理/复习/第03讲 副本.chalklee"), ...indexOf(documentWith([
    heading("m", 2, "知识点1 欧姆定律"),
    paragraph("mp", "导体中的电流，跟导体两端的电压成正比，跟导体的电阻成反比。公式 I=U/R。"),
    question("q", "……", ["欧姆定律"])
  ]), "物理/欧姆定律.chalklee")];

  it("lists one card for an explanation repeated in several documents", () => {
    const result = searchKnowledge(entries, { query: "" }, {});
    expect(result.total).toBe(2);
    expect(result.knowledgeCount).toBe(2);
    expect(result.items.find(item => item.knowledgeId === "k1")?.copies).toBe(1);
  });

  it("ranks title matches first and filters by tags and folders", () => {
    expect(searchKnowledge(entries, { query: "欧姆定律" }, {}).items.map(item => item.knowledgeId)).toEqual(["m", "k1"]);
    expect(searchKnowledge(entries, { query: "", tagUnits: [["开关"]] }, {}).total).toBe(0);
    expect(searchKnowledge(entries, { query: "", tagUnits: [["动态电路"]] }, {}).items.map(item => item.knowledgeId)).toEqual(["k1"]);
    const inFolder = searchKnowledge(entries, { query: "", folders: ["物理/复习"] }, {});
    expect(inFolder.items.map(item => [item.knowledgeId, item.relativePath])).toEqual([["k1", "物理/复习/第03讲 副本.chalklee"]]);
    expect(inFolder.facets.folders).toEqual(expect.arrayContaining([{ value: "物理", count: 2 }, { value: "物理/复习", count: 1 }]));
  });

  it("shares document and folder selection and counts repeated knowledge once per location", () => {
    const copy = "物理/复习/第03讲 副本.chalklee", second = "物理/欧姆定律.chalklee";
    const exact = searchKnowledge(entries, normalizeKnowledgeRequest({ documents: [copy] }), {});
    expect(exact.items.map(item => item.relativePath)).toEqual([copy]);
    expect(exact.facets.documents).toContainEqual({ value: second, count: 1 });
    const mixed = searchKnowledge(entries, { query: "", documents: [second], folders: ["物理/复习"] }, {});
    expect(mixed.items.map(item => item.relativePath).sort()).toEqual([copy, second].sort());
    expect(mixed.facets.folders).toContainEqual({ value: "物理", count: 2 });
  });

  it("sorts knowledge by relevance, recent updates and document order, ignoring question-only sorts", () => {
    expect(normalizeKnowledgeRequest({ query: "", sort: "recent" }).sort).toBe("recent");
    expect(normalizeKnowledgeRequest({ query: "", sort: "document" }).sort).toBe("document");
    expect(normalizeKnowledgeRequest({ query: "", sort: "difficulty-asc" }).sort).toBe("default");
    const modifiedAt: Record<string, number> = {
      "/w/物理/第03讲.chalklee": 1000,
      "/w/物理/复习/第03讲 副本.chalklee": 5000,
      "/w/物理/欧姆定律.chalklee": 3000
    };
    const run = (query: string, sort: "default" | "recent" | "document") =>
      searchKnowledge(entries, { query, sort }, { documentModifiedAt: filePath => modifiedAt[filePath] ?? 0 }).items.map(item => item.knowledgeId);
    // Title match ("欧姆定律") leads in default sort; document order keeps path order even with a query.
    expect(run("欧姆定律", "default")).toEqual(["m", "k1"]);
    expect(run("欧姆定律", "document")).toEqual(["k1", "m"]);
    // Duplicate group uses its most recently modified copy (5000 > 3000).
    expect(run("", "recent")).toEqual(["k1", "m"]);
    modifiedAt["/w/物理/欧姆定律.chalklee"] = 9000;
    expect(run("", "recent")).toEqual(["m", "k1"]);
  });
});

describe("knowledge grades", () => {
  it("filters by each copy's grade and counts the grades over the other conditions", () => {
    const entries = [...indexOf(lecture(), "八年级/第03讲.chalklee"), ...indexOf(lecture(), "九年级/复习/第03讲.chalklee"), ...indexOf(documentWith([
      heading("m", 2, "知识点1 欧姆定律"),
      paragraph("mp", "导体中的电流，跟导体两端的电压成正比，跟导体的电阻成反比。公式 I=U/R。"),
      question("q", "……", ["欧姆定律"])
    ]), "九年级/欧姆定律.chalklee")];
    expect(searchKnowledge(entries, { query: "" }, {}).facets.grades).toEqual([{ value: 8, count: 1 }, { value: 9, count: 2 }]);
    const ninth = searchKnowledge(entries, { query: "", grade: 9 }, {});
    // The explanation in both documents is listed from the ninth-grade one.
    expect(ninth.items.map(item => [item.knowledgeId, item.relativePath])).toEqual([["k1", "九年级/复习/第03讲.chalklee"], ["m", "九年级/欧姆定律.chalklee"]]);
    expect(ninth.facets.grades).toEqual([{ value: 8, count: 1 }, { value: 9, count: 2 }]);
    expect(searchKnowledge(entries, { query: "", grade: 7 }, {})).toMatchObject({ total: 0, facets: { grades: [{ value: 7, count: 0 }, { value: 8, count: 1 }, { value: 9, count: 2 }] } });
    expect(searchKnowledge(entries, { query: "", folders: ["八年级"] }, {}).facets.grades).toEqual([{ value: 8, count: 1 }]);
  });
});

describe("knowledge insertion", () => {
  it("copies the blocks with fresh ids and reuses a picture the target already holds", () => {
    const target = documentWith([paragraph("p", "")]);
    const picture = { id: "asset_a", path: "assets/a.png", mediaType: "image/png", sha256: "a".repeat(64), data: new Uint8Array([1]).buffer };
    const fresh = { id: "asset_b", path: "assets/b.png", mediaType: "image/png", sha256: "b".repeat(64), data: new Uint8Array([2]).buffer };
    let next = 0;
    const prepared = prepareKnowledgeInsertion({
      nodes: [heading("k1", 2, "考点"), { type: "paragraph", attrs: { id: "k1p" }, content: [{ type: "imageInline", attrs: { id: "i1", assetId: "asset_a" } }, { type: "imageInline", attrs: { id: "i2", assetId: "asset_b" } }] }],
      assets: [picture, fresh]
    }, { document: target, manifest: { assets: [{ id: "asset_x", path: "assets/x.png", mediaType: "image/png", byteLength: 1, sha256: "a".repeat(64) }] } },
    () => `node_${++next}`, () => "asset_new");
    expect(prepared.blockIds).toEqual(["node_1", "node_2"]);
    const images = prepared.nodes[1].content!.map(node => node.attrs!.assetId);
    expect(images).toEqual(["asset_x", "asset_new"]);
    expect(prepared.assets.map(asset => asset.id)).toEqual(["asset_new"]);
  });
});

describe("knowledge title words", () => {
  it("drops numbering to search for related questions", () => {
    expect(knowledgeTitleWords("【考点一】滑动变阻器滑片移动引起的动态分析")).toBe("滑动变阻器滑片移动引起的动态分析");
    expect(knowledgeTitleWords("知识点1 欧姆定律")).toBe("欧姆定律");
    expect(knowledgeTitleWords("三、整式的加减（重点）")).toBe("整式的加减");
    expect(knowledgeTitleWords("方法总结")).toBe("方法总结");
  });
});
