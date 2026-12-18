import { describe, expect, it } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument, type ChalkLeeQuestionNode } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { createChalkLeeMarkdown } from "./mdExport";

const paragraph = (id: string, text: string) => ({ type: "paragraph" as const, attrs: { id }, content: [{ type: "text" as const, text }] });
const png = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64"));

const question = (): ChalkLeeQuestionNode => ({ type: "question", attrs: { id: "q1", number: { mode: "fixed", label: "例1" } }, content: [
  { type: "questionStem", attrs: { id: "q1-stem" }, content: [paragraph("q1-p", "选择正确的结果")] },
  { type: "optionGroup", attrs: { id: "q1-options" }, content: ["A", "B"].map(label => ({ type: "option", attrs: { id: `q1-${label}`, label }, content: [paragraph(`q1-${label}-p`, label === "A" ? "甲" : "乙")] })) },
  { type: "questionAnswer", attrs: { id: "q1-answer" }, content: [paragraph("q1-answer-p", "正确答案甲")] },
  { type: "questionAnalysis", attrs: { id: "q1-analysis" }, content: [paragraph("q1-analysis-p", "推理过程乙")] }
] });

async function archive(document: ChalkLeeDocument) {
  return readChalkLeeArchive(await createChalkLeeArchive(document, [{ id: "picture", path: "assets/picture.png", mediaType: "image/png", data: png }]));
}

describe("Markdown export", () => {
  it("writes question numbers, options and solutions as Markdown", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.content.content.push(question());
    const result = createChalkLeeMarkdown(await archive(document));
    // Each part is its own paragraph: lines set apart by a single line break would run together in Markdown.
    expect(result.markdown).toContain("例1. 选择正确的结果\n\nA. 甲\n\nB. 乙\n\n");
    expect(result.markdown).toContain("**【答案】** 正确答案甲");
    expect(result.markdown).toContain("**【解析】** 推理过程乙");
  });

  it("writes a question's note as a quotation unless it is left out", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    const noted = question();
    noted.attrs.note = "3 班错得多\n讲评时多讲*符号*";
    document.content.content.push(noted);
    const archived = await archive(document);
    expect(createChalkLeeMarkdown(archived).markdown).toContain("**【解析】** 推理过程乙\n\n> **备注：** 3 班错得多\n> 讲评时多讲\\*符号\\*");
    expect(createChalkLeeMarkdown(archived, { notes: false }).markdown).not.toContain("备注");
  });

  it("prints a question's citation after its number unless the document hides citations", async () => {
    const document = createEmptyChalkLeeDocument("组卷");
    const cited = question();
    cited.attrs.citation = "2018 蛟川二模";
    document.content.content.push(cited);
    expect(createChalkLeeMarkdown(await archive(document)).markdown).toContain("例1. （2018 蛟川二模）选择正确的结果");
    // Square brackets as chosen; a label or outline, which text cannot draw, in round ones.
    document.appearance.citationStyle = { look: "bracket" };
    expect(createChalkLeeMarkdown(await archive(document)).markdown).toContain("例1. 【2018 蛟川二模】选择正确的结果");
    document.appearance.citationStyle = { look: "tag" };
    expect(createChalkLeeMarkdown(await archive(document)).markdown).toContain("例1. （2018 蛟川二模）选择正确的结果");
    document.appearance.hideCitations = true;
    expect(createChalkLeeMarkdown(await archive(document)).markdown).not.toContain("蛟川");
  });

  it("prints a question's difficulty as stars before its citation only when the document shows difficulty", async () => {
    const document = createEmptyChalkLeeDocument("组卷");
    const rated = question();
    rated.attrs.citation = "2018 蛟川二模";
    rated.attrs.difficulty = "easy";
    document.content.content.push(rated);
    expect(createChalkLeeMarkdown(await archive(document)).markdown).not.toContain("★");
    document.appearance.showDifficulty = true;
    expect(createChalkLeeMarkdown(await archive(document)).markdown).toContain("例1. ★（2018 蛟川二模）选择正确的结果");
    // A label is written as its word.
    document.appearance.difficultyStyle = { look: "tag" };
    expect(createChalkLeeMarkdown(await archive(document)).markdown).toContain("例1. 〔易〕（2018 蛟川二模）选择正确的结果");
  });

  it("writes images locally and references them with relative paths", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.content.content.push({ type: "image", attrs: { id: "img1", assetId: "picture", alt: "配图" } });
    const result = createChalkLeeMarkdown(await archive(document));
    expect(result.markdown).toContain("![配图](images/picture.png)");
    expect(result.assets).toEqual([{ path: "images/picture.png", data: png }]);
  });

  it("writes a picture set in a line once, in the given folder", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    const picture = { type: "imageInline" as const, attrs: { id: "i1", assetId: "picture", widthPt: 40 } };
    document.content.content.push({ type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "看图 " }, picture, { type: "text", text: " 和 " }, { ...picture, attrs: { ...picture.attrs, id: "i2" } }] });
    const result = createChalkLeeMarkdown(await archive(document), { assetFolder: "讲义 图片" });
    expect(result.markdown).toContain("看图 ![图片](%E8%AE%B2%E4%B9%89%20%E5%9B%BE%E7%89%87/picture.png)");
    expect(result.assets.map(asset => asset.path)).toEqual(["讲义 图片/picture.png"]);
  });

  it("keeps text that looks like formatting as text", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.content.content.push({ type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "单价 $3，*号表示[选做]" }] });
    expect(createChalkLeeMarkdown(await archive(document)).markdown).toContain("单价 \\$3，\\*号表示\\[选做\\]");
  });

  it("gathers solutions at the end without repeating them after the questions", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.content.content.push(question());
    const { markdown } = createChalkLeeMarkdown(await archive(document), { solutionPlacement: "end" });
    expect(markdown.match(/正确答案甲/g)).toHaveLength(1);
    expect(markdown.indexOf("## 参考答案与解析")).toBeGreaterThan(markdown.indexOf("B. 乙"));
    expect(markdown).toContain("**例1**\n\n**【答案】** 正确答案甲");
  });

  it("omits answers and analysis when requested", async () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.content.content.push(question());
    const result = createChalkLeeMarkdown(await archive(document), { answers: false, analysis: false });
    expect(result.markdown).not.toContain("正确答案甲");
    expect(result.markdown).not.toContain("推理过程乙");
  });
});
