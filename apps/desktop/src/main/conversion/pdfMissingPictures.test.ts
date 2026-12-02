import { describe, expect, it } from "vitest";
import type { ImportUnit } from "../../shared/conversion/types";
import { addMissingPictures, pdfMissingPictures } from "./pdfMissingPictures";
import type { ImportTranscript } from "./transcript";

type Box = [number, number, number, number];
const picture = (id: string, pageBounds: Box, widthPt = pageBounds[2] * .6, heightPt = pageBounds[3] * .84) => ({ id, dataUrl: "data:image/png;base64,", widthPt, heightPt, pageBounds });
const page = (id: string, images: ReturnType<typeof picture>[], extra: object = {}) => ({ id, label: id, blocks: [], images: [{ id, dataUrl: "", widthPt: 595, heightPt: 842 }, ...images],
  pdfText: { candidate: false, reason: "", blocks: [], lines: [], omittedMargins: [], words: [["下列实验操作规范的是", 100, 560], ["配制草酸溶液", 100, 714], ["润洗滴定管", 300, 714], ["下一道题从这里开始", 100, 850]]
    .map(([text, x, y]) => ({ text, box: [x, y, 150, 12] })) }, ...extra }) as unknown as ImportUnit;
const reading = (markdown: string, figures: object[] = [], extra: object = {}) => ({ markdown, figures, warnings: [], uncertainties: [], ...extra }) as unknown as ImportTranscript;
const markdown = "3. 下列实验操作规范的是\n\n| 水 | 摇匀 |\n| --- | --- |\n| 配制草酸溶液 | 润洗滴定管 |\n\n4. 下一道题从这里开始";
const drawings = [picture("pdf_image_1", [100, 607, 100, 89]), picture("pdf_image_2", [300, 615, 100, 74])];
const missed = (unit: ImportUnit, transcript: ImportTranscript, others: ImportUnit[] = []) => pdfMissingPictures(unit, transcript, others).map(image => image.id);

describe("pictures of a PDF that its page's reading does not show", () => {
  it("are the ones no figure shows, also where OCR gave only the words in them", () => {
    expect(missed(page("p", drawings), reading(markdown))).toEqual(["pdf_image_1", "pdf_image_2"]);
    expect(missed(page("p", drawings), reading(markdown, [{ id: "figure_1", assetId: "pdf_image_1" }, { id: "figure_2", crop: [296, 610, 110, 84] }]))).toEqual([]);
    // A picture of two charts cut into one figure each is all there; one of the two is not.
    const charts = page("p", [picture("pdf_image_1", [91, 112, 693, 162])]);
    expect(missed(charts, reading("", [{ id: "figure_1", crop: [89, 110, 281, 165] }, { id: "figure_2", crop: [441, 128, 344, 147] }]))).toEqual([]);
    expect(missed(charts, reading("", [{ id: "figure_1", crop: [89, 110, 281, 165] }]))).toEqual(["pdf_image_1"]);
  });

  it("are not formulas, margins, backgrounds, what every page has, or what the reading says is none", () => {
    expect(missed(page("p", [picture("formula", [100, 300, 300, 35]), picture("header", [100, 0, 300, 38], 180, 40), picture("background", [0, 0, 900, 900])]), reading(markdown))).toEqual([]);
    expect(missed(page("p", drawings, { scanned: true }), reading(markdown))).toEqual([]);
    expect(missed(page("p", drawings), reading(markdown, [], { ignoredAssetIds: ["pdf_image_1"] }))).toEqual(["pdf_image_2"]);
    expect(missed(page("p", drawings), reading(markdown), [page("q", [picture("pdf_image_9", [101, 609, 99, 88])])])).toEqual(["pdf_image_2"]);
    expect(missed(page("p", [...drawings, picture("part", [110, 620, 60, 60])]), reading(markdown))).toEqual(["pdf_image_1", "pdf_image_2"]);
    expect(missed(page("p", [drawings[0], picture("again", [100, 607, 100, 89])]), reading(markdown))).toEqual(["pdf_image_1"]);
  });
});

describe("pictures left out of a reading", () => {
  const put = (unit: ImportUnit, before: ImportTranscript) => {
    const { transcript, added, unsure } = addMissingPictures(unit, before, unit.images.slice(1));
    return { lines: transcript.markdown.split("\n").filter(line => line), from: transcript.figures.slice(before.figures.length).map(figure => [figure.id, figure.assetId]), added, unsure, transcript };
  };
  const words = (...runs: [text: string, x: number, y: number][]) => ({ candidate: false, reason: "", blocks: [], lines: [], omittedMargins: [], words: runs.map(([text, x, y]) => ({ text, box: [x, y, text.length * 14, 12] })) });

  it("go into the cells of the table's row that has only the words in them, in their order", () => {
    const unit = page("p", [picture("right", [300, 615, 100, 74]), picture("left", [100, 607, 100, 89])], { text: "3. 下列实验操作规范的是 配制草酸溶液 润洗滴定管" });
    const result = put(unit, reading(markdown));
    expect(result.lines).toEqual(["3. 下列实验操作规范的是", "| [[figure_1]] | [[figure_2]] |", "| --- | --- |", "| 配制草酸溶液 | 润洗滴定管 |", "4. 下一道题从这里开始"]);
    expect([result.from, result.unsure]).toEqual([[["figure_1", "left"], ["figure_2", "right"]], []]);
    // A name in one of three pictures is in the question too.
    const three = page("p", [picture("a", [100, 607, 100, 89]), picture("b", [300, 607, 100, 89]), picture("c", [500, 607, 100, 89])], { text: "用草酸溶液滴定" });
    expect(put(three, reading("| 水 | 摇匀 | 草酸 溶液 |\n| --- | --- | --- |\n| A | B | C |")).lines).toEqual(["| [[figure_1]] | [[figure_2]] | [[figure_3]] |", "| --- | --- | --- |", "| A | B | C |"]);
    // Words the page itself has are no picture's, nor is one picture a row of two.
    const printed = put({ ...unit, text: `${unit.text} 水 摇匀` } as ImportUnit, reading(markdown));
    expect(printed.lines).toContain("| 水 | 摇匀 |");
    expect(put(page("p", [picture("only", [100, 607, 100, 89])], { text: "" }), reading(markdown)).lines).toContain("| 水 | 摇匀 |");
  });

  it("go into the empty brackets of their line, as many as there are, or after the words on their left", () => {
    const text = words(["在溶有冠醚的有机溶剂中", 100, 200], ["苄氯反应", 400, 200]);
    const two = page("p", [picture("b", [480, 170, 60, 70]), picture("a", [280, 170, 60, 70])], { pdfText: text });
    const result = put(two, reading("4. 在溶有冠醚( )的有机溶剂中，苄氯反应（ ）发生。\n\n下一行"));
    expect(result.lines[0]).toBe("4. 在溶有冠醚([[figure_1]])的有机溶剂中，苄氯反应([[figure_2]])发生。");
    expect([result.from, result.unsure]).toEqual([[["figure_1", "a"], ["figure_2", "b"]], []]);
    const option = page("p", [picture("atom", [480, 170, 60, 70])], { pdfText: words(["的原子结构示意图为", 100, 200]) });
    const end = put(option, reading("D. $He$ 的原子结构示意图为\n\n3. 下一题"));
    expect(end.lines[0]).toBe("D. $He$ 的原子结构示意图为 [[figure_1]]");
    expect(end.unsure).toEqual(["figure_1"]);
    // The numbers OCR read in the drawing give way to it, and what the page has in print does not.
    expect(put(option, reading("D. $He$ 的原子结构示意图为 ( +2 ) ( 2 ) ( 2 )")).lines[0]).toBe("D. $He$ 的原子结构示意图为 [[figure_1]]");
    expect(put({ ...option, text: "的原子结构示意图为 (2)" } as ImportUnit, reading("D. $He$ 的原子结构示意图为 (2)")).lines[0]).toBe("D. $He$ 的原子结构示意图为 (2) [[figure_1]]");
    // The brackets for a question's answer are not a picture's.
    expect(put(page("p", [picture("plan", [480, 170, 60, 70])], { pdfText: words(["下图所示的装置是", 100, 200]) }), reading("5. 下图所示的装置是（ ）")).lines[0]).toBe("5. 下图所示的装置是（ ） [[figure_1]]");
  });

  it("come after what is printed above them otherwise, with the next numbers, never in the middle of a table", () => {
    const above = put(page("p", [picture("pdf_image_3", [100, 580, 100, 60])], { text: "" }), reading(markdown, [{ id: "figure_2", crop: [0, 0, 10, 10], alt: "" }]));
    expect(above.transcript.markdown).toBe(markdown.replace("规范的是\n", "规范的是\n\n[[figure_3]]\n\n"));
    expect([above.added, above.unsure]).toEqual([["figure_3"], ["figure_3"]]);
    const table = put(page("p", [picture("right", [300, 740, 100, 74]), picture("left", [100, 740, 100, 74])], { text: "水 摇匀 配制草酸溶液 润洗滴定管" }), reading(markdown));
    expect(table.lines).toEqual(["3. 下列实验操作规范的是", "| 水 | 摇匀 |", "| --- | --- |", "| 配制草酸溶液 | 润洗滴定管 |", "[[figure_1]]", "[[figure_2]]", "4. 下一道题从这里开始"]);
    expect(table.from.map(([, asset]) => asset)).toEqual(["left", "right"]);
  });

  it("come first or last on a page with no words to go by, and nothing changes where none is left out", () => {
    const unit = page("p", [picture("low", [100, 600, 100, 80]), picture("high", [100, 100, 100, 80])], { pdfText: undefined });
    const result = put(unit, reading("一段文字"));
    expect(result.lines).toEqual(["[[figure_1]]", "一段文字", "[[figure_2]]"]);
    expect(result.from.map(([, asset]) => asset)).toEqual(["high", "low"]);
    const before = reading(markdown);
    expect(addMissingPictures(unit, before, [])).toEqual({ transcript: before, added: [], unsure: [] });
  });
});
