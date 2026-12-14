import { describe, expect, it } from "vitest";
import type { ChalkLeeDocument } from "@chalklee/format";
import { importAppearance, importText } from "../../shared/conversion/importDocument";
import { partlyConverted } from "../../shared/conversion/parts";
import { reconcileImportAnswers, type ImportAnswerEntry } from "./answers";
import { composeConvertedPart, keepConvertedParts, partialOriginal, recordConvertedPart, separatePartAssets, type ConvertedPages } from "./partMerge";
import { reconcileRepeatedQuestions } from "./repeatedQuestions";

let serial = 0;
/** Recognized text keeps the id its page gave it, the same each time the page is used. */
const text = (page: number, key: string, value: string): any => ({ type: "paragraph", attrs: { id: `page_${page}_${key}` }, content: [{ type: "text", text: value }] });
const title = (page: number, key: string, value: string): any => ({ ...text(page, key, value), type: "heading", attrs: { id: `page_${page}_${key}`, level: 2 } });
const question = (label: string, ...stem: any[]): any => ({ type: "question", attrs: { id: `node_${++serial}`, kind: "free-response", number: { mode: "fixed", label } }, content: [{ type: "questionStem", attrs: { id: `node_${++serial}` }, content: stem }] });
const answer = (label: string, ...content: any[]): any => ({ ...question(label), answerOnly: true, content: [{ type: "questionAnswer", attrs: { id: `node_${++serial}` }, content }] });

/** A run's result as conversion leaves it: every node anchored to all pages read together, and answers matched or waiting. */
function convert(blocks: any[], part: { from: number; to: number; context?: number[] }, pageCount = 195): ConvertedPages {
  const anchors: any[] = [], entries: ImportAnswerEntry[] = [];
  const pages = [...part.context ?? [], ...Array.from({ length: part.to - part.from + 1 }, (_, index) => part.from + index)];
  for (const block of blocks) {
    const walk = (node: any) => {
      if (node.attrs?.id) for (const page of /^page_/.test(node.attrs.id) ? [Number(node.attrs.id.split("_")[1])] : pages.slice(0, 3)) anchors.push({ nodeId: node.attrs.id, sourceId: "original", locator: { kind: "pdf", page } });
      node.content?.forEach(walk);
    };
    walk(block);
    if (block.answerOnly) { entries.push({ nodeId: block.attrs.id, parents: block.parents ?? [], continuesPrevious: false, unit: "", unitIndex: 0 }); delete block.answerOnly; delete block.parents; }
  }
  const document: ChalkLeeDocument = { schemaVersion: "chalklee/0.3", id: "doc", metadata: { title: "书", createdAt: "2026-11-30T00:00:00Z", updatedAt: "2026-11-30T00:00:00Z" }, appearance: importAppearance(),
    content: { type: "doc", content: blocks }, provenance: { method: "import", sources: [{ id: "original", type: "pdf", fileName: "书.pdf", sha256: "a".repeat(64) }], anchors } };
  const { pending, keyTitles } = reconcileImportAnswers(document, entries, false, partialOriginal({ part: { context: [], ...part }, pageCount }));
  return { document, pending, keyTitles };
}
function first(blocks: any[], part: { from: number; to: number }, pageCount = 195): ConvertedPages {
  const pages = convert(blocks, part, pageCount);
  recordConvertedPart(pages.document, pages.document, { ...part, context: [] }, pageCount, false);
  return pages;
}
const add = (base: ConvertedPages, blocks: any[], part: { from: number; to: number; context?: number[] }, pageCount = 195) =>
  composeConvertedPart(base, convert(blocks, part, pageCount), { context: [], ...part }, pageCount);
const lines = (pages: ConvertedPages) => pages.document.content.content.map(block => importText(block).replace(/\s+/g, " ").trim());
const parts = (pages: ConvertedPages) => partlyConverted(pages.document.provenance)?.parts.map(part => [part.from, part.to]);

describe("adding a converted part to the document", () => {
  it("puts parts in the order they are printed, in whatever order they were converted, and loses none", () => {
    let book = first([title(60, "t", "第九讲"), question("1", text(60, "1", "第九讲的题"))], { from: 60, to: 67 });
    const before = structuredClone(book.document);
    book = add(book, [title(1, "t", "第一讲"), question("1", text(2, "1", "第一讲的题"))], { from: 1, to: 10 });
    book = add(book, [text(170, "t", "综合测试题")], { from: 170, to: 175 });
    book = add(book, [title(11, "t", "第二讲"), question("1", text(12, "1", "第二讲的题"))], { from: 11, to: 59, context: [10, 60] });
    expect(lines(book)).toEqual(["第一讲", "第一讲的题", "第二讲", "第二讲的题", "第九讲", "第九讲的题", "综合测试题"]);
    expect(parts(book)).toEqual([[1, 10], [11, 59], [60, 67], [170, 175]]);
    expect(book.document.provenance!.sources[0]).toMatchObject({ coverage: "partial", pageCount: 195 });
    expect(before.content.content.every(block => book.document.content.content.some(item => item.attrs.id === block.attrs.id))).toBe(true);
  });

  it("completes a question cut off at the end of the last part, and repeats nothing else from that page", () => {
    const base = first([question("9", text(10, "a", "第九题，在第十页印完")), question("10", text(10, "b", "第十题从这里开始，"))], { from: 1, to: 10 });
    const [, cut] = base.document.content.content;
    const result = add(base, [question("9", text(10, "a", "第九题，在第十页印完")), question("10", text(10, "b", "第十题从这里开始，"), text(11, "a", "到下一页才问完。")), question("11", text(11, "b", "第十一题"))],
      { from: 11, to: 20, context: [10] });
    expect(lines(result)).toEqual(["第九题，在第十页印完", "第十题从这里开始， 到下一页才问完。", "第十一题"]);
    expect(result.document.content.content[1].attrs.id).toBe(cut.attrs.id);
    expect([...result.extended]).toEqual([cut.attrs.id]);
    expect(result.notices).toEqual([]);
  });

  it("completes a question whose end was converted first", () => {
    const base = first([text(60, "a", "前一题的后半句，求它的周长。"), question("5", text(60, "b", "第五题"))], { from: 60, to: 67 });
    const result = add(base, [question("4", text(59, "a", "第四题的前半句，"), text(60, "a", "前一题的后半句，求它的周长。")), question("5", text(60, "b", "第五题"))], { from: 50, to: 59, context: [60] });
    expect(lines(result)).toEqual(["第四题的前半句， 前一题的后半句，求它的周长。", "第五题"]);
  });

  it("keeps both and says so when it can't tell which piece a question continues", () => {
    const base = first([question("10", text(10, "old", "换过模型后文字对不上的旧内容"))], { from: 1, to: 10 });
    const result = add(base, [question("10", text(10, "new", "新识别出来的同一道题"), text(11, "a", "题目后半"))], { from: 11, to: 20, context: [10] });
    expect(lines(result)).toEqual(["换过模型后文字对不上的旧内容", "新识别出来的同一道题 题目后半"]);
    expect(result.notices).toMatchObject([{ message: expect.stringContaining("核对有没有重复"), page: 11 }]);
  });

  it("replaces only these pages when they are converted again", () => {
    let book = first([question("1", text(1, "a", "第一页")), question("2", text(10, "a", "第十页"))], { from: 1, to: 10 });
    book = add(book, [question("3", text(11, "a", "第十一页，识别错了")), question("4", text(20, "a", "第二十页开头，"))], { from: 11, to: 20, context: [10] });
    book = add(book, [question("4", text(20, "a", "第二十页开头，"), text(21, "a", "第二十一页接完")), question("5", text(21, "b", "第二十一页"))], { from: 21, to: 30, context: [20] });
    const again = add(book, [question("3", text(11, "b", "第十一页，识别对了")), question("4", text(20, "a", "第二十页开头，"), text(21, "a", "第二十一页接完"))], { from: 11, to: 20, context: [10, 21] });
    expect(lines(again)).toEqual(["第一页", "第十页", "第十一页，识别对了", "第二十页开头， 第二十一页接完", "第二十一页"]);
    expect(parts(again)).toEqual([[1, 10], [11, 20], [21, 30]]);
  });

  it("records a part without content, but not one that fell short, and counts the whole only at the end", () => {
    const base = first([question("1", text(1, "a", "题"))], { from: 1, to: 10 }, 30);
    const short = composeConvertedPart(base, convert([question("2", text(11, "a", "只转好一部分"))], { from: 11, to: 20 }, 30), { from: 11, to: 20, context: [10] }, 30, false);
    expect(lines(short)).toEqual(["题", "只转好一部分"]);
    expect(parts(short)).toEqual([[1, 10]]);
    expect(short.complete).toBe(false);
    const done = add(short, [question("2", text(11, "a", "只转好一部分")), question("3", text(12, "a", "这次都转好了"))], { from: 11, to: 20, context: [10] }, 30);
    expect(lines(done)).toEqual(["题", "只转好一部分", "这次都转好了"]);
    const blank = add(done, [], { from: 21, to: 30, context: [20] }, 30);
    expect(blank.document.provenance!.sources[0]).toMatchObject({ coverage: "whole", convertedParts: [{ from: 1, to: 10 }, { from: 11, to: 20 }, { from: 21, to: 30, empty: true }] });
    expect(blank.complete).toBe(true);
  });

  it("gives a block another id when both parts used the same one", () => {
    const base = first([question("1", text(1, "a", "题"))], { from: 1, to: 10 });
    const clash = question("2", text(11, "a", "另一道题"));
    clash.attrs.id = base.document.content.content[0].attrs.id;
    const result = add(base, [clash], { from: 11, to: 20 });
    expect(lines(result)).toEqual(["题", "另一道题"]);
    expect(new Set(result.document.content.content.map(block => block.attrs.id)).size).toBe(2);
    expect(result.document.provenance!.anchors!.some(anchor => anchor.nodeId === result.document.content.content[1].attrs.id)).toBe(true);
  });

  it("brings answers to their questions as each arrives, whichever was converted first, and clears the key at the end", () => {
    const answersOf = (pages: ConvertedPages, stem: string) => pages.document.content.content.flatMap((block: any) => importText(block).startsWith(stem)
      ? block.content.filter((region: any) => region.type === "questionAnswer").map((region: any) => importText(region)) : []);
    const key = [title(21, "k", "习题解答"), title(21, "k1", "第一讲 找规律"), text(21, "p1", "练习题"), answer("1", text(21, "a1", "第一讲的答案")),
      title(22, "k2", "第二讲 填数"), text(22, "p2", "练习题"), answer("1", text(22, "a2", "第二讲的答案"))];
    let book = first(key, { from: 21, to: 22 }, 22);
    expect(book.pending).toHaveLength(2);
    book = add(book, [title(1, "t", "第一讲 找规律"), text(1, "p", "练 习 题"), question("1", text(1, "q", "第一讲题干"))], { from: 1, to: 10 }, 22);
    expect(answersOf(book, "第一讲题干")).toEqual(["第一讲的答案"]);
    expect(book.pending).toHaveLength(1);
    expect(lines(book)).toEqual(expect.arrayContaining(["第二讲 填数", "第 1 题答案（待关联）", "第二讲的答案"]));
    const done = add(book, [title(11, "t", "第二讲 填数"), text(11, "p", "练 习 题"), question("1", text(11, "q", "第二讲题干"))], { from: 11, to: 20, context: [10, 21] }, 22);
    expect(answersOf(done, "第一讲题干")).toEqual(["第一讲的答案"]);
    expect(answersOf(done, "第二讲题干")).toEqual(["第二讲的答案"]);
    expect(done.pending).toEqual([]);
    expect(done.complete).toBe(true);
    expect(lines(done)).toEqual(["第一讲 找规律", "练 习 题", expect.stringContaining("第一讲题干"), "第二讲 填数", "练 习 题", expect.stringContaining("第二讲题干")]);
  });

  it("keeps a question's id when its pages are converted again, and not another chapter's of the same number", () => {
    let book = first([question("1", text(1, "a", "第一讲第一题"))], { from: 1, to: 10 });
    book = add(book, [question("1", text(12, "a", "第二讲第一题，识别错了"))], { from: 11, to: 20, context: [10] });
    const [kept, replaced] = book.document.content.content.map(block => block.attrs.id);
    const again = add(book, [question("1", text(12, "b", "第二讲第一题，识别对了")), question("2", text(13, "a", "漏掉的第二题"))], { from: 11, to: 20, context: [10] });
    expect(lines(again)).toEqual(["第一讲第一题", "第二讲第一题，识别对了", "漏掉的第二题"]);
    expect(again.document.content.content.map(block => block.attrs.id).slice(0, 2)).toEqual([kept, replaced]);
  });

  it("replaces the answers pages gave before when they are converted again", () => {
    const solution = (pages: ConvertedPages) => (pages.document.content.content[1] as any).content.filter((region: any) => region.type === "questionAnswer").map((region: any) => importText(region));
    let book = first([title(1, "t", "第一讲"), question("1", text(1, "q", "题干"))], { from: 1, to: 10 }, 40);
    book = add(book, [title(39, "k", "第一讲"), answer("1", text(39, "a", "识别错的答案"))], { from: 39, to: 40 }, 40);
    expect(solution(book)).toEqual(["识别错的答案"]);
    const again = add(book, [title(39, "k", "第一讲"), answer("1", text(39, "a2", "识别对的答案"))], { from: 39, to: 40 }, 40);
    expect(solution(again)).toEqual(["识别对的答案"]);
    expect(again.report).toMatchObject({ matched: 1, conflicting: 0 });
  });

  it("brings an undone part back, with the answers it gave", () => {
    const whole = () => [title(39, "k", "第一讲"), answer("1", text(39, "a", "答案"))];
    const one = first([title(1, "t", "第一讲"), question("1", text(1, "q", "题干"))], { from: 1, to: 10 }, 40);
    const two = add(one, [question("2", text(11, "q", "第二批的题"))], { from: 11, to: 20, context: [10] }, 40);
    const three = add(two, whole(), { from: 39, to: 40 }, 40);
    expect(lines(three)).toContain("第二批的题");
    const undone = keepConvertedParts(three, [{ from: 1, to: 10 }]);
    expect(lines(undone)).toEqual(lines(one));
    expect(parts(undone)).toEqual([[1, 10]]);
    const back = add(add(undone, [question("2", text(11, "q", "第二批的题"))], { from: 11, to: 20, context: [10] }, 40), whole(), { from: 39, to: 40 }, 40);
    expect(lines(back)).toEqual(lines(three));
    expect(back.report).toMatchObject({ matched: 1, conflicting: 0 });
    expect(keepConvertedParts(three, three.document.provenance!.sources[0].convertedParts!)).toBe(three);
  });

  it("gives a different picture under a used id its own, and leaves the same picture alone", () => {
    const image = (assetId: string) => ({ type: "image", attrs: { id: `node_${++serial}`, assetId } });
    const document = first([image("page_10_figure_1"), image("page_11_figure_1")], { from: 1, to: 20 }).document;
    const asset = (id: string, ...data: number[]) => ({ id, path: `assets/${id}.png`, mediaType: "image/png", data: new Uint8Array(data) });
    const existing: Record<string, Uint8Array> = { page_10_figure_1: new Uint8Array([1]), page_11_figure_1: new Uint8Array([2]) };
    const separate = () => separatePartAssets([structuredClone(document)], [asset("page_10_figure_1", 1), asset("page_11_figure_1", 9)], id => existing[id]);
    expect(separate()[0]).toMatchObject({ id: "page_10_figure_1", path: "assets/page_10_figure_1.png" });
    expect(separate()[1].id).toMatch(/^page_11_figure_1_[0-9a-f]{8}$/);
    expect(separate()[1].path).toBe(`assets/${separate()[1].id}.png`);
    const changed = structuredClone(document);
    const [, renamed] = separatePartAssets([changed], [asset("page_10_figure_1", 1), asset("page_11_figure_1", 9)], id => existing[id]);
    expect(changed.content.content.map((node: any) => node.attrs.assetId)).toEqual(["page_10_figure_1", renamed.id]);
  });

  describe("a paper's solved copy running over into the next part", () => {
    const masthead = (page: number) => ({ ...text(page, "m", "2025学年九年级数学"), type: "heading", attrs: { id: `page_${page}_m`, level: 1 } });
    const solved = (label: string, stem: any, ...content: any[]) => ({ ...question(label, stem), content: [...question(label, stem).content, { type: "questionAnswer", attrs: { id: `node_${++serial}` }, content }] });
    const printed = "计算 3+4 的值，并写出完整的计算过程和每一步的理由。", read = "计算 3十4 的值，并写出完整的计算过程和每一步的理由。";
    it("joins a question of the copy read a little differently to the paper's, which keeps its words", () => {
      // The copy began on page 3 and gave the first question its answer on page 4, the last page before.
      const base = first([masthead(1), solved("1", text(1, "1", "第一题"), text(4, "a", "答案一")), question("2", text(2, "2", printed))], { from: 1, to: 4 }, 6);
      const result = add(base, [solved("2", text(5, "2", read), text(5, "a", "7"))], { from: 5, to: 6 }, 6);
      expect(lines(result)).toEqual(["2025学年九年级数学", "第一题 答案一", `${printed} 7`]);
      expect(result.notices.map(notice => notice.message).join()).toContain("印得不完全一致");
      expect(result.report.links).toHaveLength(1);
    });
    it("still brings the answers waiting on these pages to their questions", () => {
      const base = first([masthead(1), solved("1", text(1, "1", "第一题"), text(4, "a", "答案一")), question("2", text(2, "2", printed)),
        question("3", text(2, "3", "第三题")), question("4", text(3, "4", "第四题"))], { from: 1, to: 4 }, 6);
      const result = add(base, [answer("3", text(5, "a3", "答案三")), answer("4", text(5, "a4", "答案四")), solved("2", text(5, "2", read), text(5, "a", "7"))], { from: 5, to: 6 }, 6);
      expect(lines(result)).toEqual(["2025学年九年级数学", "第一题 答案一", `${printed} 7`, "第三题 答案三", "第四题 答案四"]);
      expect(result.pending).toEqual([]);
    });
    it("finds the answers on these pages in the section the copy had reached, though its questions there had joined the paper", () => {
      const part = (label: string, value: string) => question(label, text(2, `p${label}`, value));
      const group: any = { type: "questionGroup", attrs: { id: `node_${++serial}`, kind: "composite", number: { mode: "fixed", label: "18" } }, content: [
        { type: "questionMaterial", attrs: { id: `node_${++serial}` }, content: [text(2, "18", "如图，AB 是直径。")] },
        { type: "subQuestionList", attrs: { id: `node_${++serial}` }, content: [part("(1)", "求证：CD 是切线；"), part("(2)", "求 BC 的长。")] }] };
      const pages = first([title(1, "s1", "一、选择题"), question("7", text(1, "7", "新定义：对于二次函数 y=x² 和 y=2x²。")), title(2, "s3", "三、解答题"),
        question("17", text(2, "17", "计算：1+2+3。")), group,
        title(3, "s1", "一、选择题"), solved("7", text(3, "7", "新定义：对于二次函数和，若顶点在上方。"), text(3, "a7", "C")), title(3, "s3", "三、解答题"),
        solved("17", text(4, "17", "计算：1+2+3。"), text(4, "a17", "6"))], { from: 1, to: 4 }, 6);
      // The copy's questions on these pages join the paper as they are converted, its title over them kept for the pages to come.
      reconcileRepeatedQuestions(pages.document, [], [], undefined, true);
      expect(lines(pages)).toEqual(["一、选择题", expect.any(String), "三、解答题", "计算：1+2+3。 6", expect.any(String), "一、选择题", expect.any(String), "三、解答题"]);
      const parts = [{ ...answer("(1)", text(5, "a1", "证明：连接 OC。")), parents: ["18"] }, { ...answer("(2)", text(5, "a2", "BC=4。")), parents: ["18"] }];
      const result = add(pages, parts, { from: 5, to: 6 }, 6);
      expect(result.pending).toEqual([]);
      expect(result.report.unmatched).toBe(0);
      expect(lines(result)).toEqual(["一、选择题", expect.any(String), "三、解答题", "计算：1+2+3。 6", "如图，AB 是直径。 求证：CD 是切线； 证明：连接 OC。 求 BC 的长。 BC=4。",
        "一、选择题", expect.stringContaining("新定义")]);
    });
    it("keeps both and says so when the pages before did not end in such a copy", () => {
      // Each question has its answer under it: the last one's on the page before is its own.
      const base = first([masthead(1), question("2", text(2, "2", printed)), solved("3", text(3, "3", "第三题"), text(4, "a", "答案三"))], { from: 1, to: 4 }, 6);
      const result = add(base, [solved("2", text(5, "2", read), text(5, "a", "7"))], { from: 5, to: 6 }, 6);
      expect(lines(result)).toEqual(["2025学年九年级数学", printed, "第三题 答案三", `${read} 7`]);
      expect(result.notices.map(notice => notice.message).join()).toContain("未能合并");
    });
  });

  it("goes on placing parts by their questions' pages after answers from the end are in them", () => {
    let book = first([title(1, "t", "第一讲"), question("1", text(1, "q", "第一讲题干"))], { from: 1, to: 10 }, 40);
    book = add(book, [title(39, "k", "第一讲"), answer("1", text(39, "a", "答案"))], { from: 31, to: 40 }, 40);
    expect(book.pending).toEqual([]);
    book = add(book, [title(11, "t", "第二讲"), question("1", text(11, "q", "第二讲题干"))], { from: 11, to: 30, context: [10, 31] }, 40);
    expect(lines(book).filter(line => line.includes("题干") || line.includes("第二讲"))).toEqual([expect.stringContaining("第一讲题干"), "第二讲", "第二讲题干"]);
  });
});
