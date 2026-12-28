import { describe, expect, it } from "vitest";
import type { ChalkLeeDocument } from "@chalklee/format";
import type { ImportUnit } from "../../shared/conversion/types";
import { ownDocumentGaps } from "./ownDocumentGaps";

type Box = [number, number, number, number];
const line = (text: string, box: Box = [80, 300, 800, 30]) => ({ ref: `l_${text.length}_${box[1]}`, text, box });
const page = (number: number, lines: ReturnType<typeof line>[], figures: Box[] = []): ImportUnit => ({ id: `page_${number}`, label: `第${number}页`, page: number, blocks: [],
  images: [{ id: `page_${number}`, dataUrl: "", widthPt: 600, heightPt: 800 }, ...figures.map((pageBounds, index) => ({ id: `pdf_candidate_${number}_${index}`, dataUrl: "", widthPt: 100, heightPt: 80, pageBounds }))],
  pdfText: { candidate: true, reason: "", blocks: [], lines, omittedMargins: [] } });
const paragraph = (...content: any[]) => ({ type: "paragraph", attrs: { id: `p${Math.random()}` }, content });
const text = (value: string) => ({ type: "text", text: value });
const paper = (...blocks: any[]) => ({ content: { type: "doc", content: blocks } }) as unknown as ChalkLeeDocument;

describe("what of the original a document made outside ChalkLee leaves out", () => {
  it("names a sentence left out, and not headers, figure labels, margins or formulas", async () => {
    const units = [
      page(1, [line("第一中学七年级期中测试", [80, 60, 800, 30]), line("1．在平面直角坐标系中，点位于第几象限", [80, 300, 800, 30]),
        line("5．小明从家出发沿一条笔直的公路向东走了三千米", [80, 400, 800, 30]), line("北东学校公园", [100, 620, 150, 20]),
        line("第1页（共6页）这一页的页脚文字", [80, 980, 800, 15]), line("A.2和3之间 B.3和4之间", [80, 500, 800, 30])], [[90, 600, 200, 100]]),
      page(2, [line("第一中学七年级期中测试", [80, 60, 800, 30]), line("6．把一张长方形纸片沿虚线折叠，使两边重合", [80, 300, 800, 30])])
    ];
    const document = paper(paragraph(text("在平面直角坐标系中，点 "), { type: "mathInline", attrs: { latex: "(6,-8)" } }, text(" 位于第几象限（　）")),
      paragraph(text("2 和 3 之间")), paragraph(text("3 和 4 之间")),
      paragraph(text("把一张长方形纸片（厚度不计）沿虚线折叠，使 AB 边与 CD 边重合")));
    const gaps = await ownDocumentGaps(units, document);
    expect(gaps).toEqual([expect.objectContaining({ page: 1, lines: ["5．小明从家出发沿一条笔直的公路向东走了三千米"] })]);
    expect(gaps[0].issue).toContain("原稿第 1 页有 1 行文字在文档中找不到");
  });

  it("finds a line that runs over two paragraphs, and words drawn into a redrawn figure", async () => {
    const units = [page(1, [line("读下面的材料，回答问题。小明家离学校有三千米远", [80, 300, 800, 30]), line("图中标出了小明家学校和公园", [80, 600, 800, 30])])];
    const document = paper(paragraph(text("读下面的材料，回答问题。")), paragraph(text("小明家离学校有三千米远。")),
      { type: "graphic", attrs: { id: "g", svg: "<svg viewBox=\"0 0 10 10\"><text>图中标出了小明家</text><text>学校和公园</text></svg>" } });
    expect(await ownDocumentGaps(units, document)).toEqual([]);
  });

  it("counts a repeated word once per line, even just after a match", async () => {
    const missing = "Birds sing and birds listen";
    const units = [page(1, [
      line("Birds travel north each year"), line(missing), line("Birds fly south after the rain")
    ])];
    const document = paper(paragraph(text("Birds travel north")), paragraph(text("Birds fly")), paragraph(text("after")));
    expect((await ownDocumentGaps(units, document)).map(gap => gap.lines)).toEqual([[missing]]);
  });

  it("reports a page left out as a page, and English sentences as well as Chinese", async () => {
    const sentences = ["Tom and his sister went to the park on Sunday", "They saw many birds singing in the tall trees", "It began to rain so they ran back home quickly", "Their mother made them some hot tea at home"];
    const units = [page(1, sentences.map((value, index) => line(value, [80, 200 + index * 60, 800, 30])))];
    const gaps = await ownDocumentGaps(units, paper(paragraph(text("Tom and his sister went to the park on Sunday."))));
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ page: 1, place: "原稿第 1 页的文字大多没有收进文档" });
    expect(gaps[0].lines).toHaveLength(3);
  });

  it("asks once about a solved copy the program could not join, and checks the order of the paper before it", async () => {
    const question = (id: string, label: string, words: string) => ({ type: "question", attrs: { id, number: { mode: "fixed", label } }, content: [{ type: "questionStem", attrs: { id: `${id}_s` }, content: [paragraph(text(words))] }] });
    // The paper's 1 and 3 printed in the wrong order, then its solved copy, whose 2 and 3 were not joined.
    const document = paper(question("q1", "1", "甲"), question("q3", "3", "丙"), question("q2", "2", "乙"), question("c2", "2", "乙"), question("c3", "3", "丙"), question("c1", "1", "甲"));
    const gaps = await ownDocumentGaps([], document, [{ id: "c2", number: "2" }, { id: "c3", number: "3" }]);
    expect(gaps.map(gap => gap.issue)).toEqual([expect.stringContaining("第3题排在了第2题前面"), expect.stringContaining("第2、3题和前面的同号题目像是同一道题")]);
    expect(gaps[1]).toMatchObject({ nodeId: "c2", place: expect.stringContaining("两处都保留了") });
  });

  it("compares a Word original by its paragraphs, and leaves a scan alone", async () => {
    const word: ImportUnit = { id: "part_1", label: "第1部分", nativeReferences: true, images: [], blocks: [
      paragraph(text("阅读短文，完成下面的练习题目。")), paragraph(text("春天来了，小草从地下探出头来。"))] as any };
    const scan: ImportUnit = { id: "page_1", label: "第1页", page: 1, scanned: true, nativeReferences: true, images: [], blocks: [paragraph(text("扫描页上识别出的文字内容"))] as any };
    const gaps = await ownDocumentGaps([word, scan], paper(paragraph(text("阅读短文，完成下面的练习题目。"))));
    expect(gaps).toEqual([expect.objectContaining({ lines: ["春天来了，小草从地下探出头来。"], place: "原稿第1部分有 1 行文字没有收进文档：“春天来了，小草从地下探出头来。”" })]);
  });
});
