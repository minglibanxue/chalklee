import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importAppearance, importText } from "../../shared/conversion/importDocument";
import { wordSourceEntries, wordSourceText } from "../../shared/conversion/wordSource";
import type { ImportUnit, PreparedImport } from "../../shared/conversion/types";
vi.mock("./pdfNativeText", () => ({ checkPdfNativeText: vi.fn() }));
vi.mock("./pdfTextFidelity", async importOriginal => ({ ...await importOriginal<typeof import("./pdfTextFidelity")>(), checkPdfTranscriptText: vi.fn(async (_credentials: unknown, transcript: unknown) => transcript) }));
vi.mock("./pdfFigureFidelity", async importOriginal => ({ ...await importOriginal<typeof import("./pdfFigureFidelity")>(), checkPdfTranscriptFigures: async (_credentials: unknown, transcript: unknown) => transcript, completePdfFigureStrokes: (transcript: unknown) => transcript, trimOptionLetters: (transcript: unknown) => transcript, groupAdjacentPdfFigures: (transcript: unknown) => transcript, assertPdfTranscriptFigures: vi.fn(), repairPdfTranscriptFigures: vi.fn() }));
vi.mock("./pdfFigureCandidates", () => ({ pdfFigureRepairCandidates: (unit: unknown) => unit }));
vi.mock("./crop", async importOriginal => ({ ...await importOriginal<typeof import("./crop")>(),
  uncoveredPageInk: vi.fn(() => 0),
  importCropRect: (_url: string, box: number[]) => ({ image: { crop: () => ({ toDataURL: () => "data:image/png;base64,Y3JvcA==", getSize: () => ({ width: 10, height: 10 }) }) }, size: { width: 1000, height: 1000 }, rect: { x: box[0], y: box[1], width: box[2], height: box[3] } }) }));
vi.mock("./model", () => ({ runImportAgent: vi.fn() }));
vi.mock("./halfReadings", async importOriginal => ({ ...await importOriginal<typeof import("./halfReadings")>(), readPageHalves: vi.fn(async () => undefined) }));
const ocr = vi.hoisted(() => ({ recognize: vi.fn() }));
/** What is printed on a page, where a test says so, and what of it is drawn. */
const printed = vi.hoisted(() => ({ ink: vi.fn((): unknown => undefined), drawn: vi.fn((): unknown[] => []) }));
vi.mock("./ocrPageCheck", async importOriginal => ({ ...await importOriginal<typeof import("./ocrPageCheck")>(), readOcrPageInk: printed.ink }));
vi.mock("./inlineDrawings", async importOriginal => ({ ...await importOriginal<typeof import("./inlineDrawings")>(), drawnInLines: printed.drawn }));
vi.mock("./baiduOcr", async importOriginal => ({
  ...await importOriginal<typeof import("./baiduOcr")>(),
  BaiduPageRecognizer: class { recognize = ocr.recognize; }
}));
import { BaiduOcrError } from "./baiduOcr";
import type { OcrReference } from "./ocrReference";
import { checkPdfNativeText } from "./pdfNativeText";
import { runImportAgent } from "./model";
import { readPageHalves } from "./halfReadings";
import { RunawayReplyError } from "./runaway";
import { uncoveredPageInk } from "./crop";
import { assignPdfSourceRoles, pdfTranscriptReferences } from "./pdfReferenceSource";
import { preparePdfReferences } from "./pdfReferences";
import { assertPdfTranscriptFigures, FigureFindingsError, repairPdfTranscriptFigures, UncheckedFiguresError } from "./pdfFigureFidelity";
import { checkPdfTranscriptText } from "./pdfTextFidelity";
import { recognitionDoubtConcerns } from "./referenceFallback";
import { parseTranscript } from "./transcript";
const image = (id: string) => ({ id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 });
const unit = (page: number): ImportUnit => ({ id: `page_${page}`, label: `第${page}页`, page, blocks: [], images: [image(`page_${page}`)] });
const transcript = (markdown: string) => ({ markdown, figures: [], uncertainties: [], warnings: [] });
it("keeps a formula that ends at a printed blank as a formula, and money as text", () => {
  const nodes = (markdown: string) => (pdfTranscriptReferences(unit(1), transcript(markdown)).blocks[0] as any).content.map((node: any) => node.type === "text" ? node.text : node.type === "mathInline" ? `[${node.attrs.latex}]` : node.type);
  expect(nodes("分解因式：$x^2 - 9 = $____。")).toEqual(["分解因式：", "[x^2 - 9 =]", "blank", "。"]);
  expect(nodes("则 $k = $ ____，$a \\times $ ____")).toEqual(["则 ", "[k =]", " ", "blank", "，", "[a \\times]", " ", "blank"]);
  expect(nodes("It costs $5 and $10.").join("")).toBe("It costs $5 and $10.");
  expect(nodes("Change $5 = $10 today.").join("")).toBe("Change $5 = $10 today.");
});
it("keeps a printed zero as an underlined answer and positive cloze numbers as blanks", () => {
  const source = pdfTranscriptReferences(unit(1), transcript("1. 温差为 ____0____ 度。\n\nFill in ____2____."));
  const [answer, passage] = source.blocks;
  expect(answer).toMatchObject({ content: expect.arrayContaining([{ type: "text", text: "0", marks: [{ type: "underline" }] }]) });
  expect(passage).toMatchObject({ content: expect.arrayContaining([expect.objectContaining({ type: "blank", attrs: expect.objectContaining({ label: "2" }) })]) });
  const cached = unit(2);
  cached.blocks = [{ type: "paragraph", attrs: { id: "p" }, content: [
    { type: "text", text: "结果为 " }, { type: "blank", attrs: { id: "line", label: "0", widthPt: 60 } }
  ] }];
  assignPdfSourceRoles([cached]);
  expect(cached.blocks.map(wordSourceText)).toEqual(["结果为 0"]);
});
it("reads printed boxes and circles to fill in as blanks of that shape, one choice per box", () => {
  const prepared = pdfTranscriptReferences(unit(1), transcript("(1)[□]+3=7\n\n7+2 [○] 9−1\n\n5个[□]  7个[□]  10个[□]\n\n在□里画√。"));
  expect(prepared.blocks.map(wordSourceText)).toEqual(["(1)[□]+3=7", "7+2 [○] 9−1", "5个[□]", "7个[□]", "10个[□]", "在□里画√。"]);
  // The printed "(1)" before a box stays the subquestion's number, not the blank's.
  expect((prepared.blocks[0] as any).content).toMatchObject([{ type: "text", text: "(1)" }, { type: "blank", attrs: { shape: "box" } }, { type: "text", text: "+3=7" }]);
  expect((prepared.blocks[1] as any).content[1]).toMatchObject({ type: "blank", attrs: { shape: "circle" } });
});
it("reads lines set in from the side as the words, formulas and pictures of the page", () => {
  const page = { ...transcript("8. 求 OE 的长.\n\n      [[figure_1]]\n\n    (1) 若 $a=2$，求 b."), figures: [{ id: "figure_1", crop: [100, 100, 200, 200] as [number, number, number, number], alt: "" }] };
  const { blocks } = pdfTranscriptReferences(unit(1), page) as { blocks: any[] };
  expect(blocks[1]).toMatchObject({ type: "paragraph", content: [{ attrs: { assetId: "page_1_figure_1" } }] });
  expect(blocks[2].content).toMatchObject([{ text: "(1) 若 " }, { type: "mathInline" }, { text: "，求 b." }]);
});
it("preserves bold bracket labels next to Chinese prose without printing markup", () => {
  const result = pdfTranscriptReferences(unit(1), transcript("**【活动准备】**准备量尺。\n**【活动地点】**操场。"));
  expect(result.blocks[0]).toMatchObject({ content: [{ type: "text", text: "【活动准备】", marks: [{ type: "bold" }] }, { type: "text", text: "准备量尺。" }] });
  expect(result.blocks[1]).toMatchObject({ content: [{ type: "text", text: "【活动地点】", marks: [{ type: "bold" }] }, { type: "text", text: "操场。" }] });
});
it("ends a recognized table before following prose without requiring an empty line", () => {
  const prepared = pdfTranscriptReferences(unit(1), transcript("|年级|分数|\n|---|---|\n|七年级|8|\nb. 其余数据如下。\n（1）求平均数。\n|项目|次数|\n|---|---|\n|甲|3|\n【分析数据】"));
  expect(prepared.blocks.map(block => block.type)).toEqual(["table", "paragraph", "paragraph", "table", "paragraph"]);
  expect(prepared.blocks[0]).toMatchObject({ type: "table", content: [expect.anything(), expect.anything()] });
  expect(wordSourceText(prepared.blocks[1])).toBe("b. 其余数据如下。");
  expect(wordSourceText(prepared.blocks[4])).toBe("【分析数据】");
});
it("exposes a trailing subquestion illustration as a separate source without losing its text", () => {
  const page = unit(1);
  page.blocks = [{ type: "paragraph", attrs: { id: "child" }, content: [{ type: "text", text: "（2）求速度。" }, { type: "imageInline", attrs: { id: "plot", assetId: "plot" } }] }];
  assignPdfSourceRoles([page]);
  expect(page.blocks.map(wordSourceText)).toEqual(["（2）求速度。", "[图片 plot]"]);
  expect(page.blocks.map(block => block.attrs.id)).toEqual(["child", "child_figure"]);
});
it("preserves each scanned writing rule as an editable row while keeping an inline answer blank", () => {
  const lines = "_".repeat(40);
  const prepared = pdfTranscriptReferences(unit(1), transcript(`Dear friend,\n\nLast week, ____\n\n${lines}\n${lines}\n${lines}\n\nYours,`));
  const writing = prepared.blocks.find(block => block.type === "answerLines");
  expect(writing?.type === "answerLines" && writing.content).toHaveLength(3);
  expect(prepared.blocks.filter(block => block.type === "paragraph")).toHaveLength(3);
  expect(wordSourceText(prepared.blocks[1])).toContain("____");
});
it("preserves Markdown rule variants as full editable writing rows", () => {
  const prepared = pdfTranscriptReferences(unit(1), transcript("Write here:\n\n---\n\n___\n\n***\n\n---"));
  expect(prepared.blocks.map(block => block.type)).toEqual(["paragraph", "answerLines"]);
  const writing = prepared.blocks[1];
  expect(writing.type === "answerLines" && writing.content).toHaveLength(4);
  expect(JSON.stringify(prepared.blocks)).not.toContain("────────");
});
let cacheDirectory: string;
beforeEach(async () => {
  cacheDirectory = await mkdtemp(path.join(tmpdir(), "chalklee-pdf-refs-"));
  vi.mocked(checkPdfNativeText).mockReset().mockResolvedValue({ useNative: false, reason: "需要识别" });
  vi.mocked(runImportAgent).mockReset();
  ocr.recognize.mockReset();
  vi.mocked(assertPdfTranscriptFigures).mockReset().mockImplementation(async (_credentials, transcript) => transcript);
  vi.mocked(repairPdfTranscriptFigures).mockReset();
});
afterEach(async () => { await rm(cacheDirectory, { recursive: true, force: true }); });
const prepare = (units: ImportUnit[], cachedOnly = false, signal = new AbortController().signal, withOcr = false, progress: (event: { message?: string }) => void = () => {}) => preparePdfReferences({
  input: { sourcePath: "test.pdf", sourceHash: "source-hash", page: importAppearance().page, units, warnings: [] },
  cacheDirectory, credentials: { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal, progress, cachedOnly,
  ...(withOcr ? { ocr: { provider: "baidu-paddleocr-vl" as const, credentials: { apiKey: "ocr-key", secretKey: "ocr-secret" } } } : {})
});
const ocrPage = (text: string): OcrReference => ({ unitId: "page_1", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]",
  layouts: [{ id: "t", type: "text", box: [100, 100, 600, 20], text }, { id: "i", type: "image", box: [100, 140, 200, 100] }], tables: [], imageCandidates: [] });

describe("PDF content references", () => {
  it("uses visible baselines on cached visual pages without reinterpreting scans", async () => {
    const original = unit(1);
    original.pdfText = { candidate: false, reason: "需要识别", blocks: [], lines: [], omittedMargins: [] };
    vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify(transcript("1. 计算 $\\frac{5^a+3}{7^a-2}$。")));
    const read = async (page: ImportUnit, cached = true) => {
      const result = (await prepare([page], cached))!;
      if (cached) expect(result.cachedUnits).toBe(1);
      return result.input.units[0].blocks.map(wordSourceText).join("");
    };
    expect(await read(original, false)).toContain("5^a");
    original.pdfText.local = { reason: "", lines: [], blocks: [], baselineFractions: ["5a+3/7a-2"] };
    expect(await read(original)).toContain("\\frac{5a+3}{7a-2}");
    expect(await read({ ...original, scanned: true })).toContain("5^a");
    expect(runImportAgent).toHaveBeenCalledTimes(1);
  });

  it("keeps completed pages for continuation when a service outage interrupts recognition", async () => {
    vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify(transcript("1. 原文保留")));
    await prepare([unit(1)]);
    vi.mocked(runImportAgent).mockReset().mockRejectedValueOnce(new Error("500: Internal Server Error"));
    await expect(prepare([unit(1), unit(2)])).rejects.toThrow("500");
    expect(await readdir(cacheDirectory)).toHaveLength(1);
    vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify(transcript("2. 继续原文")));
    const result = (await prepare([unit(1), unit(2)]))!;
    expect(result.cachedUnits).toBe(1);
    expect(result.failure).toBe("");
    expect(result.input.units.flatMap(unit => unit.blocks.map(wordSourceText))).toEqual(["1. 原文保留", "2. 继续原文"]);
    expect(JSON.stringify(result.input.units)).not.toContain("unconverted_source");
  });
  it("replaces a page's earlier recognition and keeps the other pages", async () => {
    vi.mocked(runImportAgent).mockImplementation(async (_credentials, prompt) => JSON.stringify(transcript(`${JSON.parse(prompt).page}. 原文`)));
    await prepare([unit(1), unit(10)]);
    const result = (await prepare([{ ...unit(1), text: "重新排版后的第1页" }, unit(10)]))!;
    expect(result.cachedUnits).toBe(1);
    const files = await readdir(cacheDirectory);
    expect(files.filter(name => name.startsWith("page_1-"))).toHaveLength(1);
    expect(files.filter(name => name.startsWith("page_10-"))).toHaveLength(1);
    expect((await prepare([{ ...unit(1), text: "重新排版后的第1页" }, unit(10)], true))!.cachedUnits).toBe(2);
  });
  it("keeps raised and lowered text as such", () => {
    const { blocks } = pdfTranscriptReferences(unit(1), { ...transcript("aabbX<sup>H</sup>X<sub>h</sub> 和 <u>下划线</u>"), figures: [] });
    expect((blocks[0] as any).content.map((node: any) => [node.text, node.marks?.[0]?.type])).toEqual([["aabbX", undefined], ["H", "superscript"], ["X", undefined], ["h", "subscript"], [" 和 ", undefined], ["下划线", "underline"]]);
  });
  it("provides candidates in the same whole-page coordinate convention as returned crops", async () => {
    const page = unit(1);
    // As low as a formula, so that leaving it out is no reason to read the page again.
    page.images.push({ ...image("figure_candidate"), heightPt: 30, pageBounds: [120, 230, 300, 170] });
    vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify({ ...transcript("1. 看图。"), figures: [] }));
    await prepare([page]);
    const source = JSON.parse(vi.mocked(runImportAgent).mock.calls[0][1]);
    expect(source.images).toEqual([{ id: "page_1" }, { id: "figure_candidate", crop: [120, 230, 420, 400] }]);
    expect(page.images[1].pageBounds).toEqual([120, 230, 300, 170]);
  });
  it("restores side-by-side figure order after repair and keeps vertical drawings and options separate", () => {
    const paragraph = (id: string, content: any[]) => ({ type: "paragraph" as const, attrs: { id }, content });
    const picture = (id: string) => ({ type: "imageInline", attrs: { id: `${id}_inline`, assetId: id, widthPt: 80 } });
    const page = { ...unit(1), blocks: [paragraph("q", [{ type: "text", text: "22. 看图" }]),
      ...["a", "c", "b", "d"].map(id => paragraph(id, [picture(id)])), paragraph("option", [{ type: "text", text: "A. " }, picture("e")])],
      images: [image("page_1"), ...["a", "b", "c", "d", "e"].map((id, i) => ({ ...image(id), pageBounds: [100 + i * 150, i < 3 ? 200 : 600, 100, 100] as [number, number, number, number] }))] };
    const original = structuredClone(page.blocks);
    assignPdfSourceRoles([page]);
    expect(page.blocks[1].content?.map((node: any) => node.attrs.assetId)).toEqual(["a", "b", "c"]);
    expect(page.blocks.slice(2)).toEqual(original.slice(4));
    expect(original[2].content?.[0]).toEqual(picture("c"));
    const grouped = structuredClone(page.blocks);
    assignPdfSourceRoles([page]);
    expect(page.blocks).toEqual(grouped);
  });
  it("retains caption ownership in frozen references and their cached reuse", async () => {
    const source = { ...transcript("11. 如图求值\n12. 如图证明\n[[figure_1]]\n[[figure_2]]"), figures: [
      { id: "figure_1", crop: [100, 100, 100, 100], questionNumber: "11", alt: "第11题图" },
      { id: "figure_2", crop: [300, 100, 100, 100], questionNumber: "12", alt: "第12题图" }
    ] };
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(source));
    for (const cachedOnly of [false, true]) {
      const result = (await prepare([unit(1)], cachedOnly))!;
      expect(result.failure).toBe("");
      const prepared = result.input.units[0];
      const figures = wordSourceEntries(prepared.blocks, prepared.sourceRoles, prepared.sourceQuestionNumbers).filter(entry => entry.text.includes("figure_"));
      expect(figures.map(entry => entry.questionNumber)).toEqual(["11", "12"]);
    }
    expect(runImportAgent).toHaveBeenCalledTimes(1);
  });
  it("puts parts printed side by side each on its own line, and leaves statements and references alone", () => {
    const lines = (markdown: string) => pdfTranscriptReferences(unit(1), transcript(markdown)).blocks.map(wordSourceText);
    expect(lines("21. 计算\n\n(1) $\\sqrt{9}$  (2) $\\sqrt{16}$\n\n（3）解方程组 $x+y=1$　（4）$2x=3$")).toEqual(["21. 计算", "(1) $\\sqrt{9}$", "(2) $\\sqrt{16}$", "（3）解方程组 $x+y=1$", "（4）$2x=3$"]);
    expect(lines("①a>0    ②b<0")).toEqual(["①a>0", "②b<0"]);
    for (const text of ["①a>0；②b<0；③c=0", "(1) 由 (3) 可知结论成立", "6. 由(1)(2)得 x=1"]) expect(lines(text)).toEqual([text]);
  });
  it("keeps an asterisk printed as a symbol, and still reads asterisks around words as formatting", () => {
    const read = (markdown: string) => (pdfTranscriptReferences(unit(1), transcript(markdown)).blocks[0] as any).content
      .map((node: any) => `${node.text}${(node.marks ?? []).map((mark: any) => `<${mark.type}>`).join("")}`);
    expect(read("图里只有“*”号，(a)、(b)里“*”号的个数分别是5、4，所以应该是3个“*”。")).toEqual(["图里只有“*”号，(a)、(b)里“*”号的个数分别是5、4，所以应该是3个“*”。"]);
    expect(read("定义新运算（*）：a（*）b，再算 (**)")).toEqual(["定义新运算（*）：a（*）b，再算 (**)"]);
    expect(read("选出*不*正确的和“*重点*”部分，**注意**单位")).toEqual(["选出", "不<italic>", "正确的和“", "重点<italic>", "”部分，", "注意<bold>", "单位"]);
  });
  it("reads a question number glued to the stem's first number by the paper's numbering, and leaves decimals alone", () => {
    const page = { ...unit(1), ...pdfTranscriptReferences(unit(1), transcript(["一、选择题", "1.36 的平方根是（ ）.", "A. 6", "2.计算：", "2.5×4 的值是", "3.求值。"].join("\n\n"))) };
    assignPdfSourceRoles([page]);
    expect(page.blocks.map(block => [wordSourceText(block), page.sourceQuestionNumbers?.[block.attrs.id]])).toEqual([
      ["一、选择题", undefined], ["1. 36 的平方根是（ ）.", "1"], ["A. 6", "1"], ["2.计算：", "2"], ["2.5×4 的值是", "2"], ["3.求值。", "3"]
    ]);
  });
  it("gives figures printed on the next page to the questions their captions name, each on its own", () => {
    const first = pdfTranscriptReferences(unit(1), transcript("5. 如图，求距离。\n\nA. 甲\n\n6. 如图，求角。\n\nA. 乙\n\n8. 如图，将大正方形剪掉两个小正方形"));
    // As transcribed by a model the captions are left out; as read by OCR each stays after its figure.
    // A model may also write the whole row on one line.
    const row = (captions: boolean, oneLine = false) => pdfTranscriptReferences(unit(2), { ...transcript(["则剩余部分的面积为（ ）.", "A. 86",
      ...oneLine ? ["[[figure_1]] [[figure_2]] [[figure_3]]"] : [1, 2, 3].flatMap(n => [`[[figure_${n}]]`, ...captions ? [`第${[5, 6, 8][n - 1]}题图`] : []]), "9. 求点的坐标。"].join("\n\n")),
      figures: [5, 6, 8].map((number, index) => ({ id: `figure_${index + 1}`, crop: [60 + index * 200, 150, 180, 110] as [number, number, number, number], alt: `第${number}题图`, questionNumber: String(number) })) });
    for (const [captions, oneLine] of [[false, false], [true, false], [false, true]]) {
      const units = [{ ...unit(1), ...first }, { ...unit(2), ...row(captions, oneLine) }];
      assignPdfSourceRoles(units);
      const owners = units[1].blocks.map(block => [wordSourceText(block), units[1].sourceQuestionNumbers?.[block.attrs.id]]);
      expect(owners).toEqual([
        ["则剩余部分的面积为（ ）.", "8"], ["A. 86", "8"],
        ["[图片 page_2_figure_1]", "5"], ...captions ? [["第5题图", "5"]] : [],
        ["[图片 page_2_figure_2]", "6"], ...captions ? [["第6题图", "6"]] : [],
        ["[图片 page_2_figure_3]", "8"], ...captions ? [["第8题图", "8"]] : [],
        ["9. 求点的坐标。", "9"]
      ]);
    }
  });
  it("retains a visually identified answer key without an answer title, including misprinted numbers", () => {
    const source = { ...transcript("1. Read the passage.\n\nI. 选择题\n\n1. B 2. C 3. A\n\n· A篇：4. A 5. B\n\n第二节：6. D 7. A\n\nIII. 语法填空\n\n36. cleaner 37. her 38. the\n\n37. to make 42. so 43. are\n\nIV. 书面表达\n\nDear Alex,"), hasAnswers: true };
    const prepared = pdfTranscriptReferences(unit(1), source);
    expect(prepared.answerStartRef).toBeDefined();
    assignPdfSourceRoles([prepared]);
    const entries = wordSourceEntries(prepared.blocks, prepared.sourceRoles, prepared.sourceQuestionNumbers);
    expect(entries[0]).toMatchObject({ role: "body", questionNumber: "1" });
    expect(entries.filter(entry => entry.role === "answer" && entry.questionNumber).map(entry => entry.questionNumber)).toEqual(["1", "2", "3", "4", "5", "6", "7", "36", "37", "38", "37", "42", "43"]);
    expect(entries.at(-1)).toMatchObject({ role: "answer" });
    expect(entries.at(-1)?.questionNumber).toBeUndefined();
    expect(pdfTranscriptReferences(unit(1), { ...source, hasAnswers: false }).answerStartRef).toBeUndefined();
    // OCR gives no flag: a row of five or more choice answers starts the key by itself, a short one does not.
    const ocr = { ...transcript("1. Read the passage.\n\nI、完形填空\n\n1.B 2.C 3.D 4.A 5.C 6.B\n\n· A篇：7. A 8. B"), hasAnswers: undefined };
    expect(pdfTranscriptReferences(unit(1), ocr).answerStartRef).toBeDefined();
    expect(pdfTranscriptReferences(unit(1), { ...source, hasAnswers: undefined }).answerStartRef).toBeUndefined();
  });
  it("uses the native text with recognized formula strips instead of recognizing the whole page again", async () => {
    const box: [number, number, number, number] = [80, 100, 800, 30];
    const line = { type: "paragraph" as const, attrs: { id: "pdf_1_line_1" }, content: [{ type: "text" as const, text: "1．下列转化正确的是" }] };
    const region = { ref: "pdf_1_formula_1", text: "干馏\nA．煤 → 煤油", box };
    const page: ImportUnit = { ...unit(1), pdfText: { candidate: false, reason: "有 1 处公式需要看图识别", omittedMargins: [], regions: [region],
      blocks: [line, { type: "paragraph", attrs: { id: region.ref }, content: [{ type: "text", text: region.text }] }],
      lines: [{ ref: line.attrs.id, text: "1．下列转化正确的是", box }, { ref: region.ref, text: region.text, box }] } };
    vi.mocked(runImportAgent).mockResolvedValueOnce("A．煤 $\\xrightarrow{\\text{干馏}}$ 煤油");
    vi.mocked(checkPdfNativeText).mockResolvedValueOnce({ useNative: true, reason: "原生文字与原图一致" });
    const result = (await prepare([page], false, undefined, true))!;
    expect(vi.mocked(checkPdfNativeText).mock.calls[0][1].pdfText).toMatchObject({ candidate: true });
    expect(result.units[0]).toMatchObject({ recognition: "native-text" });
    expect(result.units[0].ocrFallback).toBeUndefined();
    expect(ocr.recognize).not.toHaveBeenCalled();
    expect(result.input.units[0].blocks.map(wordSourceText)).toEqual(["1．下列转化正确的是", "A．煤 $\\xrightarrow{\\text{干馏}}$ 煤油"]);
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    // Each block is where its lines of type are printed.
    expect(result.input.units[0].sourceBoxes).toEqual(Object.fromEntries(result.input.units[0].blocks.map(block => [block.attrs.id, box])));
    // A strip that cannot keep its printed characters sends the page to visual recognition.
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce("A．煤").mockResolvedValueOnce("A．煤").mockResolvedValueOnce(JSON.stringify(transcript("1．下列转化正确的是")));
    const fallback = (await prepare([{ ...page, id: "page_2", page: 2, images: [image("page_2")] }]))!;
    expect(fallback.units[0]).toMatchObject({ recognition: "visual", recognitionReason: expect.stringMatching(/^部分公式未能按文字层可靠识别，使用视觉识别（pdf_1_formula_1：转录的汉字/) });
    // Words a model wrote from the page's picture are where the text layer prints them.
    expect(fallback.input.units[0].sourceBoxes).toEqual({ [fallback.input.units[0].blocks[0].attrs.id]: box });
    expect(JSON.parse(await readFile(path.join(cacheDirectory, "rejected-region-pdf_1_formula_1.json"), "utf8"))).toMatchObject({ textLayer: region.text, response: "A．煤" });
  });
  it("keeps later questions as questions after an inline answer that covers a shared group", () => {
    const pages = [
      pdfTranscriptReferences(unit(1), transcript("6．氧原子数为 $0.1N_A$ 的是\n\nA．甲\n\nB．乙\n\n7．正确的比较是\n\nA．丙\n\nB．丁")),
      pdfTranscriptReferences(unit(2), { ...transcript("【答案】6．A　7．D\n\n【分析】X 为 NO。\n\n6．A．氧原子数为 $0.1N_A$，A 正确；\n\nB．错误；\n\n7．A．键角较小，A 错误；\n\n三、单选题\n\n8．下列说法错误的是\n\nA．该物质中 Ni 为 $+2$ 价\n\nB．第一电离能较大\n\n【答案】C\n\n【详解】A．正确；\n\n9．不能实现实验目的的是\n\nA．试剂一\n\n【答案】A"), hasAnswers: true })];
    assignPdfSourceRoles(pages);
    const entries = pages.flatMap(page => wordSourceEntries(page.blocks, page.sourceRoles, page.sourceQuestionNumbers));
    const line = (start: string) => entries.find(entry => entry.text.startsWith(start));
    expect(line("6．氧原子数")).toMatchObject({ role: "body", questionNumber: "6" });
    expect(line("7．正确")).toMatchObject({ role: "body", questionNumber: "7" });
    expect(entries.filter(entry => entry.role === "answer").map(entry => [entry.text, entry.questionNumber])).toEqual([["6. A", "6"], ["7. D", "7"], ["【答案】C", "8"], ["【答案】A", "9"]]);
    expect(line("6．A．")).toMatchObject({ role: "analysis", questionNumber: "6" });
    expect(line("B．错误")).toMatchObject({ role: "analysis", questionNumber: "6" });
    expect(line("7．A．")).toMatchObject({ role: "analysis", questionNumber: "7" });
    expect(line("三、单选题")).toMatchObject({ role: "heading" });
    for (const start of ["8．", "A．该物质", "B．第一", "9．", "A．试剂"]) expect(line(start)?.role).toBe("body");
    expect(line("8．")?.questionNumber).toBe("8");
    expect(line("【详解】")).toMatchObject({ role: "analysis", questionNumber: "8" });
  });
  it("links each restated solution of a key printed after the paper to its own question", () => {
    const pages = [
      pdfTranscriptReferences(unit(1), transcript("一、选择题\n\n材料，据此完成下面小题。\n\n1．原因是\n\nA．甲\n\nB．乙\n\n2．作用是\n\nA．丙\n\nB．丁\n\n二、非选择题\n\n3．阅读图文材料，完成下列要求。")),
      pdfTranscriptReferences(unit(2), { ...transcript("答案解析部分\n\n【答案】1．B\n\n2．A\n\n【知识点】农业区位因素\n\n【解析】【点评】社会经济因素的影响\n\n开源与节流。\n\n1．泉州的原因，B 正确。\n\n2．提高收益，A 正确。\n\n3．【答案】（1）有利条件。\n\n【知识点】可持续发展\n\n【解析】（1）从地形分析。"), hasAnswers: true })];
    assignPdfSourceRoles(pages);
    const entries = pages.flatMap(page => wordSourceEntries(page.blocks, page.sourceRoles, page.sourceQuestionNumbers));
    const line = (start: string) => entries.find(entry => entry.text.startsWith(start));
    expect(line("1．原因")).toMatchObject({ role: "body", questionNumber: "1" });
    expect(line("2．作用")).toMatchObject({ role: "body", questionNumber: "2" });
    expect(line("答案解析部分")?.role).toBe("heading");
    expect(entries.filter(entry => entry.role === "answer" && /^\d\. [A-H]$/.test(entry.text)).map(entry => entry.questionNumber)).toEqual(["1", "2"]);
    // The knowledge point and the commentary explain the whole group; each restated line its own question.
    for (const start of ["【知识点】农业", "【解析】【点评】", "开源与节流"]) expect([line(start)?.role, line(start)?.questionNumber]).toEqual(["analysis", undefined]);
    expect(line("1．泉州")).toMatchObject({ role: "analysis", questionNumber: "1" });
    expect(line("2．提高")).toMatchObject({ role: "analysis", questionNumber: "2" });
    expect(line("3．阅读")).toMatchObject({ role: "body", questionNumber: "3" });
    expect(line("【答案】（1）")).toMatchObject({ role: "answer", questionNumber: "3" });
    expect(line("【知识点】可持续")).toMatchObject({ role: "analysis", questionNumber: "3" });
    expect(line("【解析】（1）")).toMatchObject({ role: "analysis", questionNumber: "3" });
  });
  it("keeps the original crop issue when rejecting an unchanged repair without recognizing the page again", async () => {
    const source = { ...transcript("1. 原题 [[figure_1]]"), figures: [{ id: "figure_1", crop: [100, 100, 200, 200] as [number, number, number, number], alt: "原图" }] };
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(source));
    vi.mocked(assertPdfTranscriptFigures).mockRejectedValueOnce(new Error("实际题图核对：顶点D被截断"));
    vi.mocked(repairPdfTranscriptFigures).mockRejectedValueOnce(new Error("题图修复没有改变当前裁片"))
      .mockImplementationOnce(async (_credentials, transcript) => transcript);
    const result = (await prepare([unit(1)]))!;
    expect(result.failure).toBe("");
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    expect(repairPdfTranscriptFigures).toHaveBeenCalledTimes(2);
    expect(vi.mocked(repairPdfTranscriptFigures).mock.calls[1][3]).toContain("顶点D被截断");
    expect(vi.mocked(repairPdfTranscriptFigures).mock.calls[1][3]).toContain("题图修复没有改变");
  });
  it("retries malformed audit responses without changing a source crop", async () => {
    const source = { ...transcript("1. 原题 [[figure_1]]"), figures: [{ id: "figure_1", crop: [100, 100, 200, 200] as [number, number, number, number], alt: "原图" }] };
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(source));
    vi.mocked(assertPdfTranscriptFigures).mockRejectedValueOnce(new Error("子图标注核对没有提供完整的实际文字。"));
    const result = (await prepare([unit(1)]))!;
    expect(result.failure).toBe("");
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    expect(assertPdfTranscriptFigures).toHaveBeenCalledTimes(2);
    expect(repairPdfTranscriptFigures).not.toHaveBeenCalled();
  });
  it("keeps the page when a figure's check never gives a usable reply, and points out that figure", async () => {
    const source = { ...transcript("1. 原题 [[figure_1]]\n2. 又一题 [[figure_2]]"), figures: [100, 400].map((top, index) => ({ id: `figure_${index + 1}`, crop: [100, top, 200, 200] as [number, number, number, number], alt: "原图" })) };
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(source));
    vi.mocked(assertPdfTranscriptFigures).mockImplementation(async (_credentials, transcript, unit, _signal, _observe, audited) => {
      if (!audited?.has(`settled:${unit.id}:figure_2`)) throw new UncheckedFiguresError(["figure_2"]);
      return transcript;
    });
    const result = (await prepare([unit(1)]))!;
    expect(result).toMatchObject({ failure: "", failedUnits: [] });
    expect(result.input.units[0].blocks.map(wordSourceText).join(" ")).toContain("又一题");
    expect(result.input.units[0].figureDoubts).toMatchObject([{ assetId: "page_1_figure_2" }]);
    // Asked about twice, then passed over; neither read nor cropped again.
    expect(assertPdfTranscriptFigures).toHaveBeenCalledTimes(3);
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    expect(repairPdfTranscriptFigures).not.toHaveBeenCalled();
    expect(recognitionDoubtConcerns(result.input)).toEqual([expect.stringContaining("题图没有核对完，请对照原稿看看")]);
  });
  it("keeps the page when time for its figures is up, whatever was left to repair or check", async () => {
    const source = { ...transcript("1. 原题 [[figure_1]]\n2. 又一题 [[figure_2]]"), figures: [100, 400].map((top, index) => ({ id: `figure_${index + 1}`, crop: [100, top, 200, 200] as [number, number, number, number], alt: "原图" })) };
    const cut = new Error("实际题图核对：figure_1: 裁框 top 边穿过原稿的深色笔画，可能切断数字/标签或带入相邻文字残笔；请对照原图将边界移到空白处，保留完整图形和刻度。");
    const clock = vi.spyOn(Date, "now");
    const run = async (...found: Error[]) => {
      await rm(cacheDirectory, { recursive: true, force: true });
      await mkdir(cacheDirectory);
      vi.mocked(runImportAgent).mockReset().mockResolvedValue(JSON.stringify(source));
      vi.mocked(repairPdfTranscriptFigures).mockReset().mockImplementation(async (_credentials, transcript) => transcript);
      let now = 1_000_000, checks = 0;
      clock.mockImplementation(() => now);
      vi.mocked(assertPdfTranscriptFigures).mockReset().mockImplementation(async (_credentials, transcript) => {
        const error = found[checks++];
        // The last of these checks ends after the time is up.
        if (checks === found.length) now += 80_000;
        if (error) throw error;
        return transcript;
      });
      const result = (await preparePdfReferences({ input: { sourcePath: "test.pdf", sourceHash: "source-hash", page: importAppearance().page, units: [unit(1)], warnings: [] },
        cacheDirectory, credentials: { model: "test", provider: "deepseek", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal, progress: () => {}, cachedOnly: false }))!;
      return { failure: result.failure, doubts: (result.input.units[0].figureDoubts ?? []).map(doubt => doubt.assetId), checks, text: result.input.units[0].blocks.map(wordSourceText).join(" ") };
    };
    try {
      // Cut again after its repair, it keeps its crop, with nothing left to repair: that was taken for a page that cannot be read.
      expect(await run(cut, cut)).toMatchObject({ failure: "", doubts: ["page_1_figure_1", "page_1_figure_2"], checks: 2, text: expect.stringContaining("又一题") });
      // A reply of no use names no figure: neither has passed.
      expect(await run(new Error("子图标注核对没有提供完整的实际文字。"))).toMatchObject({ failure: "", doubts: ["page_1_figure_1", "page_1_figure_2"], checks: 1 });
    } finally { clock.mockRestore(); }
  });
  it("points out the line of a text correction that couldn't be made", async () => {
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("1. 移走一根小棒，使算式成立。\n2. 求周长。")));
    vi.mocked(checkPdfTranscriptText).mockImplementationOnce(async (_credentials, transcript, _unit, _signal, _observe, _details, unsettled) => { unsettled?.("2. 求周长。"); return transcript; });
    const result = (await prepare([unit(1)]))!, [page] = result.input.units;
    expect(result.failedUnits).toEqual([]);
    expect(page.textDoubts).toEqual([{ ref: page.blocks[1].attrs.id, issue: "2. 求周长。", unsettled: true }]);
    expect(recognitionDoubtConcerns(result.input)).toEqual([expect.stringContaining("“2. 求周长。”可能识别得不准，请核对")]);
    expect((await prepare([unit(1)], true))!.input.units[0].textDoubts).toEqual(page.textDoubts);
  });
  it.each([["one page is turned away", 1, ["page_1"]], ["the service keeps turning pages away", 9, ["page_1", "page_2", "page_3", "page_4"]]])("on the last run, when %s for coming too soon, keeps only what couldn't be read as images", async (_name, times, failed) => {
    let left = times as number, asked = 0;
    vi.mocked(runImportAgent).mockImplementation(async () => {
      asked++;
      if (left-- > 0) throw new Error("429: Throttling.BurstRate");
      return JSON.stringify(transcript("1. 原文保留"));
    });
    // One page at a time, so it is clear which request was turned away.
    const units = [1, 2, 3, 4].map(unit);
    const result = (await preparePdfReferences({ input: { sourcePath: "test.pdf", sourceHash: "source-hash", page: importAppearance().page, units, warnings: [], deliverUnfinished: true },
      cacheDirectory, credentials: { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal, progress: () => {} } as any))!;
    if (times === 1) expect(result.failedUnits).toHaveLength(failed.length);
    else expect([...result.failedUnits].sort()).toEqual(failed);
    expect(asked).toBeLessThanOrEqual(4);
    expect(result.failure).toContain("限制了请求速度");
  });
  it("does not check figures round after round when the model itself is unavailable", async () => {
    const source = { ...transcript("1. 原题 [[figure_1]]"), figures: [{ id: "figure_1", crop: [100, 100, 200, 200] as [number, number, number, number], alt: "原图" }] };
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(source));
    vi.mocked(assertPdfTranscriptFigures).mockRejectedValue(new Error('402: {"message":"Insufficient Balance"}'));
    const result = (await prepare([unit(1)]))!;
    expect(assertPdfTranscriptFigures).toHaveBeenCalledTimes(1);
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    expect(result.failure).toContain("余额");
  });
  it("recognizes combined image choices again instead of recropping the same combined figure", async () => {
    const source = { ...transcript("1. 选图 [[figure_1]]"), figures: [{ id: "figure_1", crop: [100, 100, 200, 200] as [number, number, number, number], alt: "选项表格" }] };
    const split = { ...source, markdown: "1. 选图\nA. [[figure_1]]\nB. [[figure_2]]", figures: [
      { ...source.figures[0], optionLabel: "A", crop: [100, 100, 90, 200] as [number, number, number, number] },
      { ...source.figures[0], id: "figure_2", optionLabel: "B", crop: [210, 100, 90, 200] as [number, number, number, number] }
    ] };
    vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify(source)).mockResolvedValueOnce(JSON.stringify(split));
    vi.mocked(assertPdfTranscriptFigures).mockRejectedValueOnce(new Error("图形选项未拆分：figure_1 包含选项 A、B"));
    const result = (await prepare([unit(1)]))!;
    expect(result.failure).toBe("");
    expect(runImportAgent).toHaveBeenCalledTimes(2);
    expect(repairPdfTranscriptFigures).not.toHaveBeenCalled();
    expect(result.input.units[0].images).toHaveLength(3);
    expect(result.input.units[0].blocks.map(wordSourceText).join(" ")).toContain("B.");
  });
  it("repairs invalid page recognition against the original before falling back to a draft", async () => {
    const invalid = { ...transcript("1. 原题"), figures: [{ id: "figure_1", crop: [100, 100, 200, 200], questionNumber: "1", alt: "原题图" }] };
    vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify(invalid)).mockResolvedValueOnce(JSON.stringify({ ...invalid, markdown: "1. 原题 [[figure_1]]" }));
    const result = (await prepare([unit(1)]))!;
    expect(result.failure).toBe("");
    expect(result.input.units[0].blocks.map(wordSourceText).join(" ")).toContain("page_1_figure_1");
    expect(JSON.parse(vi.mocked(runImportAgent).mock.calls[1][1]).repair.error).toContain("标记缺失");
    expect(vi.mocked(runImportAgent).mock.calls[1][2][0].id).toBe("page_1");
    expect((await prepare([unit(1)], true))!.cachedUnits).toBe(1);
    expect(runImportAgent).toHaveBeenCalledTimes(2);
  });

  it("bounds repair attempts and preserves every source page when recognition remains invalid", async () => {
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify({ ...transcript("原文"), figures: [{ id: "figure_1", crop: [100, 100, 200, 200] }] }));
    const result = (await prepare([unit(1)]))!;
    expect(result.failure).toContain("已保留原稿");
    expect(result.input.units[0].images.some(image => image.dataUrl === unit(1).images[0].dataUrl)).toBe(true);
    // Three attempts, then the page is read once more from the start before it is kept as an image.
    expect(runImportAgent).toHaveBeenCalledTimes(6);
    expect(await prepare([unit(1)], true)).toBeUndefined();
  });
  it("retains the complete source page when repeated crop repairs cannot pass visual checks", async () => {
    const original = unit(1), before = structuredClone(original);
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify({ ...transcript("1. 原题 [[figure_1]]"),
      figures: [{ id: "figure_1", crop: [100, 100, 200, 200], alt: "原图" }] }));
    vi.mocked(assertPdfTranscriptFigures).mockRejectedValue(new Error("实际题图核对：图外标注仍有遗漏"));
    vi.mocked(repairPdfTranscriptFigures).mockImplementation(async (_credentials, transcript) => transcript);
    const result = (await prepare([original]))!;
    expect(result.failure).toContain("已保留原稿");
    expect(result.input.units[0].images.find(image => image.id.endsWith("unconverted_source"))?.dataUrl).toBe(original.images[0].dataUrl);
    expect(result.input.warnings.join(" ")).toContain("图外标注仍有遗漏");
    // Reading the page again would crop the same drawing again.
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    expect(original).toEqual(before);
    expect(await prepare([original], true)).toBeUndefined();
  });
  it("keeps a figure that fails its check after four repairs as cropped, for the teacher, without reading the page again", async () => {
    const source = { ...transcript("17. 如图 [[figure_1]]\n18. 如图 [[figure_2]]"), figures: [
      { id: "figure_1", crop: [100, 100, 200, 200] as [number, number, number, number], alt: "第17题图", questionNumber: "17" },
      { id: "figure_2", crop: [300, 100, 200, 200] as [number, number, number, number], alt: "第18题图", questionNumber: "18" }] };
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(source));
    // Two drawings printed interlocked: figure_1 is never found right; figure_2 passes after its first repair.
    let figure2Repaired = false;
    vi.mocked(assertPdfTranscriptFigures).mockImplementation(async (_credentials, transcript, unit, _signal, _observe, audited) => {
      const open = [
        ...audited?.has(`settled:${unit.id}:figure_1`) ? [] : ["figure_1: 右下边缘混入邻题第18题的 B' 标注"],
        ...figure2Repaired ? [] : ["figure_2: 左边缘混入第17题图的 G"]];
      if (open.length) throw new Error(`实际题图核对：${open.join("；")}`);
      return transcript;
    });
    vi.mocked(repairPdfTranscriptFigures).mockImplementation(async (_credentials, transcript, _unit, reason) => {
      if (reason.includes("figure_2")) figure2Repaired = true;
      return transcript;
    });
    const messages: string[] = [];
    const result = (await prepare([unit(1)], false, undefined, false, event => event.message && messages.push(event.message)))!;
    expect(result.failure).toBe("");
    expect(messages.filter(message => message.startsWith("正在修第"))).toEqual(["正在修第 17、18 题的图（第 1 次）", "正在修第 17 题的图（第 2 次）", "正在修第 17 题的图（第 3 次）", "正在修第 17 题的图（第 4 次）"]);
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    expect(repairPdfTranscriptFigures).toHaveBeenCalledTimes(4);
    expect(vi.mocked(repairPdfTranscriptFigures).mock.calls.filter(call => call[3].includes("figure_2"))).toHaveLength(1);
    expect(result.input.units[0].blocks.map(wordSourceText).join(" ")).toContain("page_1_figure_1");
    expect(result.input.units[0].figureDoubts).toEqual([{ assetId: "page_1_figure_1", issue: "右下边缘混入邻题第18题的 B' 标注" }]);
    expect(result.input.warnings.join(" ")).toContain("第1页有 1 张题图没有通过核对");
    // Continuing the conversion takes the page from its cache, the doubt with it.
    const cached = (await prepare([unit(1)], true))!;
    expect(cached.cachedUnits).toBe(1);
    expect(cached.input.units[0].figureDoubts).toEqual(result.input.units[0].figureDoubts);
  });
  describe("a page read with fewer blanks than its text layer", () => {
    const printed = "∴∠C=__________（等式的基本事实）";
    const page: ImportUnit = { ...unit(1), pdfText: { candidate: false, reason: "公式较多", blocks: [], omittedMargins: [], lines: [{ ref: "l1", text: printed, box: [80, 300, 400, 20] }] } };
    const filled = transcript("24. 如图，完成证明。\n\n$\\therefore \\angle C = \\angle B$ (等式的基本事实)");
    it("is read once more against the page with the lines named", async () => {
      vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify(filled)).mockResolvedValueOnce(JSON.stringify(transcript("24. 如图，完成证明。\n\n$\\therefore \\angle C =$__________ (等式的基本事实)")));
      const result = (await prepare([page]))!;
      expect(runImportAgent).toHaveBeenCalledTimes(2);
      expect(JSON.parse(vi.mocked(runImportAgent).mock.calls[1][1]).repair.error).toContain(`“${printed}”`);
      expect(result.failure).toBe("");
      expect(result.input.units[0].textDoubts).toBeUndefined();
    });
    it("keeps a reading still short of them and points the teacher to the line", async () => {
      vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(filled));
      const result = (await prepare([page]))!;
      expect(runImportAgent).toHaveBeenCalledTimes(2);
      expect(result.failure).toBe("");
      expect(result.input.units[0].textDoubts).toEqual([{ ref: "page_1_source_2", issue: printed }]);
      expect(result.input.warnings.join(" ")).toContain("第1页有 1 行的填空横线与原稿文字层对不上");
      expect((await prepare([page], true))!.input.units[0].textDoubts).toEqual(result.input.units[0].textDoubts);
    });
  });
  describe("a page read with a digit its text layer has otherwise", () => {
    const text = "1. 小明有 3 本书和 4 支笔\n2. 小红有 5 本书和 6 支笔\n3. 小刚有 7 本书和 8 支笔\n4. 小丽有 9 本书和 2 支笔", page: ImportUnit = { ...unit(1), text };
    const wrong = transcript("1. 小明有 3 本书和 4 支笔\n\n2. 小红有 5 本书和 6 支笔\n\n3. 小刚有 7 本书和 3 支笔\n\n4. 小丽有 9 本书和 2 支笔");
    it("is read once more with the question named", async () => {
      vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify(wrong)).mockResolvedValueOnce(JSON.stringify(transcript(wrong.markdown.replace("和 3 支笔", "和 8 支笔"))));
      const result = (await prepare([page]))!;
      expect(runImportAgent).toHaveBeenCalledTimes(2);
      expect(JSON.parse(vi.mocked(runImportAgent).mock.calls[1][1]).repair.error).toContain("第 3 题少了“8”，多了“3”");
      expect(result.input.units[0].textDoubts).toBeUndefined();
    });
    it("keeps a reading that still has it and points the teacher to the question", async () => {
      vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(wrong));
      const result = (await prepare([page]))!;
      expect(runImportAgent).toHaveBeenCalledTimes(2);
      expect(result.failure).toBe("");
      const [doubt] = result.input.units[0].textDoubts!;
      expect(doubt.note).toBe("第 3 题的数字可能识别错了，请对照原稿检查");
      expect(wordSourceText(result.input.units[0].blocks.find(block => block.attrs.id === doubt.ref)!)).toContain("小刚有 7 本书和 3 支笔");
    });
  });
  it("points to a formula that has taken in the words after it", async () => {
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("1. 反应如下：\n\n$$a < 0。受温度影响，______。\n= b$$\n\n2. 后文")));
    const result = (await prepare([unit(1)]))!, formula = result.input.units[0].blocks.find(block => block.type === "blockMath")!;
    expect(result.input.units[0].textDoubts).toContainEqual({ ref: formula.attrs.id, issue: "a < 0。受温度影响，______。\n= b", note: "这里的公式可能带进了正文，请对照原稿修改" });
  });
  it("uses the whole text of a page without figures though its reply leaves out the part that lists them", async () => {
    // Written anew with thought, such a page came back with a printed character changed to the one expected there.
    vi.mocked(runImportAgent).mockResolvedValue("阅读下面的文字。\n\n" + "秋天好像才刚开始，向北塑去，是一片连绵的山岭。".repeat(5));
    const result = (await prepare([unit(1)]))!;
    expect(runImportAgent).toHaveBeenCalledOnce();
    expect(result.failure).toBe("");
    expect(importText({ content: result.input.units[0].blocks })).toContain("向北塑去");
  });
  it("points to where the page read in halves differs from its reading, without changing it", async () => {
    vi.mocked(readPageHalves).mockClear();
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("1. 提出了自己的文化纲领、目标、政策，引领文化建设不断取得新成就。")));
    vi.mocked(readPageHalves).mockResolvedValueOnce(["1. 提出了自己的文化纲领、目标和政策，引领文化建设", "引领文化建设不断取得新成就。"]);
    const result = (await prepare([unit(1)]))!, [first] = result.input.units[0].blocks;
    expect(readPageHalves).toHaveBeenCalledOnce();
    expect(importText({ content: result.input.units[0].blocks })).toContain("目标、政策");
    expect(result.input.units[0].textDoubts).toContainEqual({ ref: first.attrs.id, issue: "文化纲领目标政策引领文化", note: "“文化纲领目标政策引领文化”也可能是“文化纲领目标和政策引领文化”，请对照原稿核对" });
  });
  it("has a page corrected that the model began to write over and over, instead of starting it again", async () => {
    vi.mocked(runImportAgent).mockRejectedValueOnce(new RunawayReplyError("■·", "1. 引物序列如下" + "■·".repeat(400)))
      .mockResolvedValueOnce(JSON.stringify(transcript("1. 引物序列如下")));
    const result = (await prepare([unit(1)]))!;
    expect(result.failure).toBe("");
    expect(runImportAgent).toHaveBeenCalledTimes(2);
    const { repair } = JSON.parse(vi.mocked(runImportAgent).mock.calls[1][1] as string);
    expect(repair.error).toContain("反复输出");
    expect(repair.previous).toBe("1. 引物序列如下");
    expect(vi.mocked(runImportAgent).mock.calls[1][6]).toBe("transcribe-repair");
  });
  it("says where the page's check would change characters the halves do not have so, and asks it with the halves", async () => {
    vi.mocked(readPageHalves).mockClear().mockResolvedValueOnce(["1. 向北塑去，是一片山岭。"]);
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("1. 向北塑去，是一片山岭。")));
    vi.mocked(checkPdfTranscriptText).mockImplementationOnce(async (_credentials, transcript, _unit, _signal, _observe, _render, unsettled, halves) => {
      expect(await halves!()).toEqual(["1. 向北塑去，是一片山岭。"]);
      unsettled!("1. 向北塑去，是一片山岭。", "“向北塑去”也可能是“向北望去”，请对照原稿核对");
      return transcript;
    });
    const result = (await prepare([unit(1)]))!, [first] = result.input.units[0].blocks;
    expect(result.input.units[0].textDoubts).toContainEqual({ ref: first.attrs.id, issue: "1. 向北塑去，是一片山岭。", note: "“向北塑去”也可能是“向北望去”，请对照原稿核对" });
    expect(result.input.warnings.join("")).not.toContain("没能应用");
  });
  it("asks DeepSeek for a page's correction without thought, and only the second time with a little", async () => {
    const deepSeek = (units: ImportUnit[]) => preparePdfReferences({ input: { sourcePath: "test.pdf", sourceHash: "source-hash", page: importAppearance().page, units, warnings: [] },
      cacheDirectory, credentials: { model: "deepseek-flash", baseUrl: "https://api.deepseek.com/v1", apiKey: "test-only" }, signal: new AbortController().signal, progress: () => {}, cachedOnly: false });
    vi.mocked(runImportAgent).mockReset().mockRejectedValueOnce(new RunawayReplyError("■·", "1. 序列" + "■·".repeat(400))).mockResolvedValueOnce(JSON.stringify(transcript("1. 序列")));
    await deepSeek([unit(1)]);
    expect(vi.mocked(runImportAgent).mock.calls.map(call => (call[0] as { reasoningEffort?: string }).reasoningEffort)).toEqual([undefined, undefined]);
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce("{").mockResolvedValueOnce("{").mockResolvedValueOnce(JSON.stringify(transcript("2. 正文")));
    await deepSeek([unit(2)]);
    expect(vi.mocked(runImportAgent).mock.calls.map(call => (call[0] as { reasoningEffort?: string }).reasoningEffort)).toEqual([undefined, undefined, "low"]);
  });
  it("reads no halves of a page OCR read", async () => {
    vi.mocked(readPageHalves).mockClear();
    ocr.recognize.mockResolvedValue(ocrPage("1. 提出了自己的文化纲领、目标和政策。"));
    await prepare([unit(1)], false, undefined, true);
    expect(readPageHalves).not.toHaveBeenCalled();
  });
  it("leaves out a lone 答案 read in from a page's mark, so the question after it keeps its stem", () => {
    vi.mocked(runImportAgent).mockReset();
    const pages = [unit(1), unit(2)];
    pages[0].blocks = ["9. 题干九（ ）", "【答案】A", "10. 题干十（ ）", "【答案】D", "所以 a = 3.", "答案"].map((text, at) => ({ type: "paragraph", attrs: { id: `a${at}` }, content: [{ type: "text", text }] })) as any;
    pages[1].blocks = ["11. 函数的最小值为（ ）", "A. 甲", "【答案】D"].map((text, at) => ({ type: "paragraph", attrs: { id: `b${at}` }, content: [{ type: "text", text }] })) as any;
    assignPdfSourceRoles(pages);
    expect(pages.flatMap(page => page.blocks).map(block => wordSourceText(block))).not.toContain("答案");
    expect(pages[1].blocks.map(block => wordSourceText(block))).toContain("11. 函数的最小值为（ ）");
  });
  it("asks once more for digits drawn in matchsticks that were written down as text, then points to them", async () => {
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("例1 移走一根小棒，使算式成立.\n（1）$13Z$ 拿走一根小棒变成 $15Z$，就能得到等式.")));
    const result = (await prepare([unit(1)]))!;
    const reads = vi.mocked(runImportAgent).mock.calls.filter(call => ["transcribe", "transcribe-repair"].includes(String(call[6])));
    expect(reads).toHaveLength(2);
    expect(JSON.parse(String(reads[1][1])).repair.error).toContain("火柴棒、小棒等摆成或画成的数字");
    const [, second] = result.input.units[0].blocks;
    expect(result.input.units[0].textDoubts).toEqual([{ ref: second.attrs.id, issue: "（1）$13Z$ 拿走一根小棒变成 $15Z$，就能得到等式.", note: "这里可能是火柴棒等摆成的数字，被写成了文字，请对照原稿检查" }]);
  });

  it("takes the reading that crops the drawn digits, and keeps the first when the further try fails", async () => {
    const drawn = JSON.stringify(transcript("例1 移走一根小棒，使算式成立.\n（1）$13Z$ 拿走一根小棒变成 $15Z$，就能得到等式."));
    vi.mocked(runImportAgent).mockResolvedValueOnce(drawn).mockResolvedValueOnce(JSON.stringify({ ...transcript("例1 移走一根小棒，使算式成立.\n（1）[[figure_1]] 拿走一根小棒变成 [[figure_2]]，就能得到等式."),
      figures: [{ id: "figure_1", crop: [100, 100, 200, 140], alt: "火柴棒算式" }, { id: "figure_2", crop: [300, 100, 400, 140], alt: "火柴棒数字" }] }));
    let result = (await prepare([unit(1)]))!;
    expect(importText({ content: result.input.units[0].blocks })).not.toContain("13Z");
    expect(result.input.units[0].textDoubts).toBeUndefined();

    // The further try is no attempt of the page's: a reply that fails leaves the first reading, not a page kept as a picture.
    await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory, { recursive: true });
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce(drawn).mockResolvedValue("不是转录");
    result = (await prepare([unit(1)]))!;
    expect(result.failure).toBe("");
    expect(importText({ content: result.input.units[0].blocks })).toContain("13Z");
    expect(result.input.units[0].textDoubts?.[0].note).toBe("这里可能是火柴棒等摆成的数字，被写成了文字，请对照原稿检查");
  });

  it("leaves out a distributor's mark the model copies, and points to a structure it wrote as a line of letters", async () => {
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("1. 写出以 $\\ce{CH3-C(=O)-CH3}$ 为原料的合成路线。\n\n答案是减缓吸氧腐蚀 来源：某某资料公众号")));
    const result = (await prepare([unit(1)]))!, [first] = result.input.units[0].blocks, words = importText({ content: result.input.units[0].blocks });
    expect(words).not.toContain("公众号");
    expect(words).toContain("减缓吸氧腐蚀");
    expect(result.input.units[0].textDoubts).toEqual([{ ref: first.attrs.id, issue: "\\ce{CH3-C(=O)-CH3}", note: "这里的结构式可能没有识别对，请对照原稿检查" }]);
  });
  it("reads a page once more for a line it left out, then points the teacher to the paragraph after it", async () => {
    const title = "哈尔滨市第六十九中学校2025--2026学年度（下）学期";
    const page: ImportUnit = { ...unit(1), pdfText: { candidate: false, reason: "公式较多", blocks: [], omittedMargins: [], lines: [
      { ref: "l1", text: title, box: [80, 80, 700, 20] }, { ref: "l2", text: "七年级期中测试数学学科试题", box: [300, 120, 400, 20] }, { ref: "l3", text: "1. 36 的平方根是（ ）", box: [80, 300, 400, 20] }] } };
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("## 七年级期中测试数学学科试题\n\n1. 36 的平方根是（ ）")));
    const result = (await prepare([page]))!;
    expect(runImportAgent).toHaveBeenCalledTimes(2);
    expect(JSON.parse(vi.mocked(runImportAgent).mock.calls[1][1]).repair.error).toContain(`漏掉了这些行，须按原图补回原位：“${title}”`);
    expect(result.input.units[0].textDoubts).toEqual([{ ref: "page_1_source_1", issue: title, missing: true }]);
    expect(result.input.warnings.join(" ")).toContain("第1页有 1 行原稿文字没有识别出来");
  });
  describe("a page that has used its model calls", () => {
    const source = { ...transcript("5. 如图 [[figure_1]]"), figures: [{ id: "figure_1", crop: [100, 100, 200, 200] as [number, number, number, number], alt: "第5题图", questionNumber: "5" }] };
    // Each check stands for that many model calls; one figure allows the page 30 + 10.
    const checksCosting = (calls: number, reason: string) => vi.mocked(assertPdfTranscriptFigures).mockImplementation(async (_credentials, _transcript, _unit, _signal, observe) => {
      for (let index = 0; index < calls; index++) observe?.({ stage: "audit-figures", model: "test", input: 0, output: 0, cacheRead: 0, totalTokens: 0 });
      throw new Error(reason);
    });
    it("stops repairing and keeps the figure for the teacher", async () => {
      vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(source));
      checksCosting(20, "实际题图核对：figure_1: 左边缘截断了标注");
      vi.mocked(repairPdfTranscriptFigures).mockImplementation(async (_credentials, transcript) => transcript);
      const result = (await prepare([unit(1)]))!;
      expect(result.failure).toBe("");
      expect(repairPdfTranscriptFigures).toHaveBeenCalledTimes(1);
      expect(result.input.units[0].figureDoubts).toEqual([{ assetId: "page_1_figure_1", issue: "左边缘截断了标注" }]);
    });
    it("does not read the page again", async () => {
      vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(source));
      checksCosting(40, "题图归属不符：figure_1 不属于第 5 题");
      const result = (await prepare([unit(1)]))!;
      expect(result.failure).toContain("已保留原稿");
      expect(runImportAgent).toHaveBeenCalledTimes(1);
    });
  });
  it("preserves printed numbers, inline math, emphasis, blanks and separate source lines", () => {
    const result = pdfTranscriptReferences(unit(1), transcript("1. **原题** $\\frac{1}{2}$\n3. <u>不要改题号</u> ____46____\nA. 甲 B. 乙 C. 丙 D. 丁"));
    expect(result.blocks.map(wordSourceText).join("\n")).toContain("3. 不要改题号 ____46____");
    expect(result.blocks).toHaveLength(6);
    expect(JSON.stringify(result.blocks)).toContain('"latex":"\\\\frac{1}{2}"');
    expect((result.blocks[0] as any).content[1]).toMatchObject({ text: "原题", marks: [{ type: "bold" }] });
    expect(JSON.stringify(result.blocks)).toContain('"type":"underline"');
    expect(new Set(result.blocks.map(block => block.attrs.id)).size).toBe(result.blocks.length);
  });

  it("binds printed blank numbers beside words instead of requiring recognition edits to add spaces", () => {
    const result = pdfTranscriptReferences(unit(1), transcript("Many people50________(they) built it.\nNow people53________(use) it.\nIt was built in 2024________."));
    expect(result.blocks.map(wordSourceText)).toEqual(["Many people ____50____(they) built it.", "Now people ____53____(use) it.", "It was built in 2024________."]);
    const cached = { ...unit(1), blocks: [{ type: "paragraph" as const, attrs: { id: "cached_line" }, content: [
      { type: "text" as const, text: "Many people50" }, { type: "blank" as const, attrs: { id: "cached_blank", widthPt: 60 } }
    ] }] };
    assignPdfSourceRoles([cached]);
    expect(wordSourceText(cached.blocks[0])).toBe("Many people ____50____");
  });

  it("imports simple aligned transcript titles without printing HTML markup", () => {
    const result = pdfTranscriptReferences(unit(1), transcript('<div align="center"><strong>Notice</strong></div>\n\n<p align="right">Yours,<br>Lee $x^2$</p>'));
    expect(result.blocks.map(wordSourceText)).toEqual(["Notice", "Yours,", "Lee $x^2$"]);
    expect(result.blocks.map(block => (block.attrs as any).textAlign)).toEqual(["center", "right", "right"]);
    expect((result.blocks[0] as any).content[0].marks).toEqual([{ type: "bold" }]);
    expect(() => pdfTranscriptReferences(unit(1), transcript('<table><tr><td>原文</td></tr></table>'))).toThrow("HTML 排版");
    expect(() => pdfTranscriptReferences(unit(1), transcript('<div>原文<div>另一段</div></div>'))).toThrow("HTML 排版");
  });

  it("omits a Markdown table's empty header placeholder but keeps real headers and empty answer cells", () => {
    const tables = pdfTranscriptReferences(unit(1), transcript("| | |\n| --- | --- |\n| Name | Notes |\n| | |\n\n| $x$ | |\n| --- | --- |\n| 1 | 2 |")).blocks.filter(block => block.type === "table");
    expect(tables).toHaveLength(2);
    expect(tables[0].content).toHaveLength(2);
    expect(importText(tables[0].content[0])).toContain("Name");
    expect(importText(tables[0].content[1]).trim()).toBe("");
    expect(tables[1].content).toHaveLength(2);
    expect(importText(tables[1].content[0])).toContain("x");
  });

  it("keeps editable tables and positioned figures, with unique IDs on every page", () => {
    const source = { ...transcript("1. 如图 [[figure_1]]\n\n| 条件 | 结果 |\n| --- | --- |\n| $x$ | $x^2$ |"),
      figures: [{ id: "figure_1", crop: [10, 10, 200, 100] as [number, number, number, number], alt: "题图" }] };
    const a = pdfTranscriptReferences(unit(1), source), b = pdfTranscriptReferences(unit(2), source);
    expect(a.blocks.some(block => block.type === "table")).toBe(true);
    expect(importText({ content: a.blocks })).toContain("x^2");
    expect(JSON.stringify(a.blocks)).toContain('"assetId":"page_1_figure_1"');
    expect(a.images[1].dataUrl).toBe("data:image/png;base64,Y3JvcA==");
    expect(b.images[1].id).toBe("page_2_figure_1");
  });

  it("binds dotted blank numbers after sentence punctuation without duplicating their answer lines", () => {
    const source = "Our room.26.________Start here.\n27.________Another paragraph.\nIn good conditions.28. ________Continue.\nIt was 3.14____ or 2024.____.";
    const result = pdfTranscriptReferences(unit(1), transcript(source));
    expect(result.blocks.map(wordSourceText)).toEqual(["Our room. ____26____Start here.", "27.________Another paragraph.", "In good conditions. ____28____Continue.", "It was 3.14________ or 2024.________."]);
    expect(wordSourceEntries(result.blocks)[1].questionNumber).toBe("27");
    const cached = { ...unit(1), blocks: [{ type: "paragraph" as const, attrs: { id: "cached" }, content: [
      { type: "text" as const, text: "Our room.26." }, { type: "blank" as const, attrs: { id: "blank", widthPt: 60 } }, { type: "text" as const, text: "Start here." }
    ] }] };
    assignPdfSourceRoles([cached]);
    expect(wordSourceText(cached.blocks[0])).toBe("Our room. ____26____Start here.");
    expect(cached.blocks[0].attrs.id).toBe("cached");
  });

  it("retains native underlined wording on visual pages and reuses it without recognizing the page again", async () => {
    const source = unit(1);
    source.pdfText = { candidate: false, reason: "页面还有表格", lines: [], omittedMargins: [], blocks: [{ type: "paragraph", attrs: { id: "native" }, content: [
      { type: "text", text: "A short " }, { type: "text", text: "list poem", marks: [{ type: "underline" }] }, { type: "text", text: " has a theme." }
    ] }] };
    const original = structuredClone(source);
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("A short **list poem** has a theme.")));
    const first = (await prepare([source]))!;
    const words = (first.input.units[0].blocks[0] as any).content.filter((node: any) => node.marks?.some((mark: any) => mark.type === "underline"));
    expect(words.map((node: any) => node.text).join("")).toBe("listpoem");
    expect(words.every((node: any) => node.marks.some((mark: any) => mark.type === "bold"))).toBe(true);
    const cached = (await prepare([source], true))!;
    expect(cached.cachedUnits).toBe(1);
    expect(cached.input.units[0].blocks).toEqual(first.input.units[0].blocks);
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    expect(source).toEqual(original);
  });

  it("freezes native and recognized pages and inherits answer roles across page boundaries", async () => {
    const a = unit(1);
    a.pdfText = { candidate: true, reason: "原生文字", blocks: [{ type: "heading", attrs: { id: "pdf_1_title", level: 2 }, content: [{ type: "text", text: "参考答案" }] }], lines: [], omittedMargins: [] };
    vi.mocked(checkPdfNativeText).mockImplementation(async (_credentials, source) => ({ useNative: source.page === 1, reason: "已核对" }));
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("1–3 ABC")));
    const result = (await prepare([a, unit(2)]))!;
    expect(result.units.map(item => item.recognition)).toEqual(["native-text", "visual"]);
    expect(result.input.units[1].blocks.map(wordSourceText)).toEqual(["1. A", "2. B", "3. C"]);
    expect(Object.values(result.input.units[1].sourceRoles!)).toEqual(["answer", "answer", "answer"]);
    expect(result.input.units.every(item => item.nativeReferences)).toBe(true);
    expect((await prepare([a, unit(2)], true))!.cachedUnits).toBe(2);
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    expect(checkPdfNativeText).toHaveBeenCalledTimes(2);
  });

  it("prepares continued diagrams without requiring their question number on the same page", async () => {
    vi.mocked(runImportAgent).mockImplementation(async (_credentials, prompt) => JSON.stringify(JSON.parse(prompt).page === 1
      ? transcript("21. 跨页题干 $a-b$")
      : { ...transcript("续页条件\n[[figure_1]]\n22. 下一题"), figures: [{ id: "figure_1", crop: [100, 100, 100, 100], questionNumber: "21", alt: "续页图" }] }));
    const result = (await prepare([unit(1), unit(2)]))!;
    expect(result.failure).toBe("");
    const continued = result.input.units[1];
    expect(continued.blocks.map(wordSourceText)).toEqual(["续页条件", "[图片 page_2_figure_1]", "22. 下一题"]);
    expect(continued.sourceQuestionNumbers![continued.blocks[1].attrs.id]).toBe("21");
    expect(continued.images.map(image => image.id)).toEqual(["page_2", "page_2_figure_1"]);
    expect((await prepare([unit(1), unit(2)]))!.cachedUnits).toBe(2);
    expect(runImportAgent).toHaveBeenCalledTimes(2);
  });

  it("reads a failed page once more before keeping it as an image", async () => {
    let failures = 0;
    vi.mocked(runImportAgent).mockImplementation(async () => {
      if (!failures++) throw new Error("识别响应不完整");
      return JSON.stringify(transcript("1. 原题"));
    });
    const result = (await prepare([unit(1)]))!;
    expect(result.failure).toBe("");
    expect(importText({ content: result.input.units[0].blocks })).toContain("原题");
    expect(JSON.parse(await readFile(path.join(cacheDirectory, "page-failure-page_1-1.json"), "utf8")).error).toContain("识别响应不完整");
  });

  it("preserves failed pages and reuses successful pages when continuing", async () => {
    let failures = 0;
    vi.mocked(runImportAgent).mockImplementation(async (_credentials, prompt) => {
      if (JSON.parse(prompt).page === 1) return JSON.stringify(transcript("1. 原题 $a-b$"));
      if (failures++ < 2) throw new Error("识别响应不完整");
      return JSON.stringify(transcript("2. 后一页内容"));
    });
    const result = (await prepare([unit(1), unit(2)]))!;
    expect(result.failure).toContain("第2页");
    expect(JSON.stringify(result.input.units[1].blocks)).toContain("unconverted_source");
    expect((await readdir(cacheDirectory)).filter(name => name.endsWith("-references.json"))).toHaveLength(1);
    const continued = (await prepare([unit(1), unit(2)]))!;
    expect(continued.failure).toBe("");
    expect(continued.cachedUnits).toBe(1);
    expect(importText({ content: continued.input.units[0].blocks })).toContain("a-b");
    expect(runImportAgent).toHaveBeenCalledTimes(4);
  });

  it("recognizes visual pages with the OCR model instead of the conversion model", async () => {
    ocr.recognize.mockResolvedValue(ocrPage("1. 如图，计算 $ x+1 $"));
    const progress = vi.fn();
    const result = (await prepare([unit(1)], false, undefined, true, progress))!;
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ message: "正在用百度智能云 PaddleOCR-VL 识别第1页" }));
    expect(runImportAgent).not.toHaveBeenCalled();
    expect(ocr.recognize).toHaveBeenCalledWith("cGFnZQ==", "page_1.png", expect.anything());
    expect(importText({ content: result.input.units[0].blocks })).toContain("计算");
    expect(result.input.units[0].images.map(image => image.id)).toEqual(["page_1", "page_1_figure_1"]);
    // The record names the service that read the page, also when the page is read back from the cache.
    expect(result.units[0]).toMatchObject({ recognition: "visual", recognitionReason: expect.stringContaining("OCR"), ocr: "百度智能云 PaddleOCR-VL" });
    progress.mockClear();
    const cached = (await prepare([unit(1)], true, undefined, true, progress))!;
    expect(progress).not.toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("正在用") }));
    expect(cached.cachedUnits).toBe(1);
    expect(cached.units[0].ocr).toBe("百度智能云 PaddleOCR-VL");
    expect(ocr.recognize).toHaveBeenCalledOnce();
  });

  it("falls back to the conversion model when OCR fails, and stops using OCR after an account problem", async () => {
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("2. 由转换模型识别")));
    ocr.recognize.mockRejectedValueOnce(new BaiduOcrError("百度智能云识别超时。"));
    const progress = vi.fn();
    const single = (await prepare([unit(1)], false, undefined, true, progress))!;
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ message: "正在用转换模型识别第1页" }));
    expect(single.failure).toBe("");
    expect(importText({ content: single.input.units[0].blocks })).toContain("由转换模型识别");
    expect(single.input.warnings).toContain("第1页的 OCR 识别未完成（百度智能云识别超时。），已改用转换模型识别。");
    expect(single.units[0].ocr).toBeUndefined();
    expect(single.units[0].ocrFallback).toBe(true);

    await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
    ocr.recognize.mockReset().mockRejectedValue(new BaiduOcrError("API Key 不正确，请从百度智能云的应用列表重新复制。", true));
    const pages = [unit(1), unit(2), unit(3), unit(4)];
    const result = (await prepare(pages, false, undefined, true))!;
    expect(result.failure).toBe("");
    expect(result.input.warnings.filter(warning => warning.startsWith("OCR 模型不可用"))).toHaveLength(1);
    expect(result.units.every(unit => unit.ocrFallback)).toBe(true);
    // Pages already sent in parallel may still fail; later pages skip OCR.
    expect(ocr.recognize.mock.calls.length).toBeLessThan(pages.length);
    expect(runImportAgent).toHaveBeenCalledTimes(1 + pages.length);
  });

  it("goes on with another OCR from the page on which the balance of the first ran out, where one is given", async () => {
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("2. 由转换模型识别")));
    ocr.recognize.mockReset().mockRejectedValueOnce(new BaiduOcrError("百度智能云账户余额不足，请充值后继续。", true)).mockResolvedValue(ocrPage("1. 如图，计算 $ x+1 $"));
    const nextOcr = vi.fn(async () => ({ ocr: { provider: "baidu-paddleocr-vl" as const, credentials: { apiKey: "school-key", secretKey: "school-secret" } } }));
    const pages = [unit(1), unit(2), unit(3)];
    const switched = (await preparePdfReferences({
      input: { sourcePath: "test.pdf", sourceHash: "source-hash", page: importAppearance().page, units: pages, warnings: [] },
      cacheDirectory, credentials: { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal, progress: () => {},
      ocr: { provider: "baidu-paddleocr-vl", credentials: { apiKey: "ocr-key", secretKey: "ocr-secret" } }, nextOcr
    }))!;
    // The page it ran out on is read again by the other OCR, and so is every other page; the conversion model reads none.
    expect(nextOcr).toHaveBeenCalledOnce();
    expect(ocr.recognize).toHaveBeenCalledTimes(1 + pages.length);
    expect(runImportAgent).not.toHaveBeenCalled();
    expect(switched.units.map(item => item.ocr)).toEqual(["百度智能云 PaddleOCR-VL", "百度智能云 PaddleOCR-VL", "百度智能云 PaddleOCR-VL"]);
    expect(switched.input.warnings.filter(warning => warning.includes("起改用"))).toEqual([expect.stringMatching(/^百度智能云 PaddleOCR-VL 不可用（百度智能云账户余额不足，请充值后继续。），第\d页起改用百度智能云 PaddleOCR-VL 识别。$/)]);

    // A Key that is wrong is no balance: the conversion model reads the rest, as with no other OCR.
    await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
    nextOcr.mockClear();
    ocr.recognize.mockReset().mockRejectedValue(new BaiduOcrError("API Key 不正确，请从百度智能云的应用列表重新复制。", true));
    const refused = (await preparePdfReferences({
      input: { sourcePath: "test.pdf", sourceHash: "source-hash", page: importAppearance().page, units: [unit(1), unit(2)], warnings: [] },
      cacheDirectory, credentials: { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal, progress: () => {},
      ocr: { provider: "baidu-paddleocr-vl", credentials: { apiKey: "ocr-key", secretKey: "ocr-secret" } }, nextOcr
    }))!;
    expect(nextOcr).not.toHaveBeenCalled();
    expect(refused.input.warnings.filter(warning => warning.startsWith("OCR 模型不可用"))).toHaveLength(1);
    expect(refused.units.every(item => item.ocr === undefined)).toBe(true);
  });

  it("has the conversion model correct an OCR reading that fails a check instead of reading the page again", async () => {
    ocr.recognize.mockResolvedValue(ocrPage("1. 如图，计算 $ x+1 $"));
    vi.mocked(assertPdfTranscriptFigures).mockRejectedValueOnce(new Error("图注重复转录：从正面看（figure_1）"));
    vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify(transcript("1. 如图，计算 $x+1$")));
    const result = (await prepare([unit(1)], false, undefined, true))!;
    expect(runImportAgent).toHaveBeenCalledOnce();
    const call = vi.mocked(runImportAgent).mock.calls[0];
    expect(call[6]).toBe("transcribe-repair");
    const { repair } = JSON.parse(call[1] as string);
    expect(repair.error).toBe("图注重复转录：从正面看（figure_1）");
    // The OCR reading in the model's own format: figure crops as [left, top, right, bottom].
    expect(parseTranscript(repair.previous, unit(1))).toMatchObject({ markdown: "1. 如图，计算 $ x+1 $\n\n[[figure_1]]", figures: [{ id: "figure_1", crop: [100, 140, 200, 100] }] });
    expect(importText({ content: result.input.units[0].blocks })).toContain("计算");
    expect(result.input.warnings.join("")).not.toContain("OCR 识别未完成");
    expect(result.units[0].recognitionReason).toContain("转换模型对照原页修正");
    expect(result.units[0].ocr).toBe("百度智能云 PaddleOCR-VL");
    expect(result.units[0].ocrFallback).toBeUndefined();
  });

  it("leaves out a page with nothing printed between its running header and page number, without asking the model", async () => {
    const furniture: OcrReference = { ...ocrPage(""), unitId: "page_2", layouts: [{ id: "h", type: "header", box: [350, 30, 600, 30], text: "八年级寒假 大鹏一日同风起 扶摇直上九万里" },
      { id: "n", type: "number", box: [900, 950, 40, 30], text: "3" }] };
    ocr.recognize.mockImplementation(async (_image: string, name: string) => name === "page_2.png" ? furniture : ocrPage("1. 如图，计算 $ x+1 $"));
    const result = (await prepare([unit(1), unit(2)], false, undefined, true))!;
    expect(runImportAgent).not.toHaveBeenCalled();
    expect(result.failure).toBe("");
    expect(result.failedUnits).toEqual([]);
    expect(importText({ content: result.input.units[0].blocks })).toContain("计算");
    expect(result.input.units[1].blocks).toEqual([]);
    expect(result.input.units[1].images.map(image => image.id)).toEqual(["page_2"]);
    expect(result.units[1].ocr).toBe("百度智能云 PaddleOCR-VL");
    // Continuing takes the blank page from the cache, as any page read.
    const cached = (await prepare([unit(1), unit(2)], true, undefined, true))!;
    expect(cached.cachedUnits).toBe(2);
    expect(cached.input.units[1].blocks).toEqual([]);
    expect(ocr.recognize).toHaveBeenCalledTimes(2);

    // Print between the header and the page number that OCR did not read is no blank page: the model reads it.
    await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
    vi.mocked(uncoveredPageInk).mockReturnValue(30);
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("1. 页中间的一道题")));
    try {
      const unread = (await prepare([unit(1), unit(2)], false, undefined, true))!;
      expect(runImportAgent).toHaveBeenCalled();
      expect(importText({ content: unread.input.units[1].blocks })).toContain("页中间的一道题");
    } finally { vi.mocked(uncoveredPageInk).mockReturnValue(0); }

    // Something OCR saw in the page's middle and left out, such as words down its side, is no blank page either.
    await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
    vi.mocked(runImportAgent).mockClear();
    furniture.layouts.push({ id: "s", type: "aside_text", box: [20, 300, 30, 400], text: "密封线内不要答题" });
    const aside = (await prepare([unit(1), unit(2)], false, undefined, true))!;
    expect(runImportAgent).toHaveBeenCalled();
    expect(importText({ content: aside.input.units[1].blocks })).toContain("页中间的一道题");
  });

  it("puts a figure found to be the question's own above the choices without reading the page again", async () => {
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify({ ...transcript("2. 说法正确的是\nA. 甲\nB. 乙\nC. 丙\nD. 丁 [[figure_1]]"),
      figures: [{ id: "figure_1", crop: [100, 100, 200, 200], alt: "第2题图", questionNumber: "2" }] }));
    vi.mocked(assertPdfTranscriptFigures).mockRejectedValueOnce(new Error("题图归属不符：原稿该图属于题干或解析，当前却归入D 选项。（figure_1）"));
    const result = (await prepare([unit(1)]))!, blocks = result.input.units[0].blocks.map(block => JSON.stringify(block));
    expect(runImportAgent).toHaveBeenCalledOnce();
    expect(assertPdfTranscriptFigures).toHaveBeenCalledTimes(2);
    expect(blocks.findIndex(block => block.includes("page_1_figure_1"))).toBeLessThan(blocks.findIndex(block => block.includes("甲")));
    expect(result.input.units[0].figureDoubts).toBeUndefined();
  });

  it("repairs what was found in the crops along with whose a figure is, without checking them again to find it", async () => {
    const figures = [1, 2].map(index => ({ id: `figure_${index}`, crop: [100, index * 300, 200, 200] as [number, number, number, number], alt: "题图", questionNumber: String(index + 1) }));
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify({ ...transcript("2. 说法正确的是\nA. 甲\nB. 乙\nC. 丙\nD. 丁 [[figure_1]]\n3. 如图 [[figure_2]]\n图2"), figures }));
    vi.mocked(assertPdfTranscriptFigures).mockImplementationOnce(async (_credentials, transcript) => {
      throw new FigureFindingsError("题图归属不符：原稿该图属于题干或解析，当前却归入D 选项。（figure_1）", { ...transcript, markdown: transcript.markdown.replace("\n图2", "") },
        "实际题图核对：figure_1: 实际裁片仍包含独立选项前缀 D，文档已提供选项编号，须裁去该前缀并保留完整图形。；figure_2: 右边框缺失");
    });
    vi.mocked(repairPdfTranscriptFigures).mockImplementation(async (_credentials, transcript) => transcript);
    const result = (await prepare([unit(1)]))!;
    expect(repairPdfTranscriptFigures).toHaveBeenCalledOnce();
    // A choice's letter is no finding about a drawing that is the question's own.
    expect(vi.mocked(repairPdfTranscriptFigures).mock.calls[0][3]).toBe("实际题图核对：figure_2: 右边框缺失");
    expect(assertPdfTranscriptFigures).toHaveBeenCalledTimes(2);
    expect(importText({ content: result.input.units[0].blocks })).not.toContain("图2");
    expect(result.input.units[0].figureDoubts).toBeUndefined();
  });

  it("remembers which crops are as they were read, until a repair moves them", async () => {
    const figures = [1, 2].map(index => ({ id: `figure_${index}`, crop: [100, index * 300, 200, 200] as [number, number, number, number], alt: "题图" })), read: string[][] = [];
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify({ ...transcript("2. 如图 [[figure_1]]\n3. 如图 [[figure_2]]"), figures }));
    vi.mocked(assertPdfTranscriptFigures).mockImplementation(async (_credentials, transcript, _unit, _signal, _observe, audited) => {
      read.push([...audited!].filter(key => key.startsWith("read:")));
      if (read.length === 1) throw new Error("实际题图核对：figure_2: 右边框缺失");
      return transcript;
    });
    vi.mocked(repairPdfTranscriptFigures).mockImplementation(async (_credentials, transcript) => ({ ...transcript, figures: transcript.figures.map(figure => figure.id === "figure_2" ? { ...figure, crop: [100, 600, 260, 200] } : figure) }));
    expect((await prepare([unit(1)]))!.failure).toBe("");
    expect(read).toEqual([["read:page_1:figure_1", "read:page_1:figure_2"], ["read:page_1:figure_1"]]);
  });

  it("tries once to tell figures given one crop apart, and again only when that helped or did not come through", async () => {
    const crowd = (ids: number[]) => new Error(`实际题图核对：${ids.map(id => `figure_${id}: 裁框与 另外几张图几乎重合，但它在正文中有自己的位置，不是重复引用：按这个标记在原稿中实际所指的图重新裁取，不要合并`).join("；")}`);
    const figures = [1, 2, 3, 4, 5].map(index => ({ id: `figure_${index}`, crop: [100, 100, 200, 200] as [number, number, number, number], alt: "算式" }));
    /** The rounds' findings in turn, and what the repairs come to. */
    const run = async (rounds: number[][], repairs: (Error | undefined)[] = []) => {
      await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
      vi.mocked(runImportAgent).mockReset().mockResolvedValue(JSON.stringify({ ...transcript("1. 算式 [[figure_1]][[figure_2]]\n2. [[figure_3]][[figure_4]]\n3. [[figure_5]]"), figures }));
      vi.mocked(assertPdfTranscriptFigures).mockReset().mockImplementation(async (_credentials, transcript, unit, _signal, _observe, audited) => {
        const open = (rounds.length > 1 ? rounds.shift()! : rounds[0]).filter(id => !audited?.has(`settled:${unit.id}:figure_${id}`));
        if (open.length) throw crowd(open);
        return transcript;
      });
      vi.mocked(repairPdfTranscriptFigures).mockReset().mockImplementation(async (_credentials, transcript) => { const failed = repairs.shift(); if (failed) throw failed; return transcript; });
      const result = (await prepare([unit(1)]))!;
      return [vi.mocked(repairPdfTranscriptFigures).mock.calls.length, result.input.units[0].figureDoubts?.length ?? 0];
    };
    expect(await run([[1, 2, 3]])).toEqual([1, 3]);
    expect(await run([[1, 2, 3, 4, 5], [1, 2, 3], []])).toEqual([2, 0]);
    expect(await run([[1, 2, 3], []], [new Error("Connection error.: write EPIPE")])).toEqual([2, 0]);
    expect(await run([[1, 2, 3]], [new Error("裁图修复没有及时得到结果。"), new Error("裁图修复没有及时得到结果。")])).toEqual([2, 3]);
  });

  it("reads a page the model read once more for a figure's place, then keeps the crop for the teacher and says why it was read again", async () => {
    const issue = "题图归属不符：原稿该图属于 A 选项，当前却归入题干或解析。";
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify({ ...transcript("5. 如图 [[figure_1]]"),
      figures: [{ id: "figure_1", crop: [100, 100, 200, 200], alt: "第5题图", questionNumber: "5" }] }));
    vi.mocked(assertPdfTranscriptFigures).mockRejectedValueOnce(new Error(`${issue}（figure_1）`)).mockRejectedValueOnce(new Error(`${issue}（figure_1）`));
    const result = (await prepare([unit(1)]))!;
    expect(result.failure).toBe("");
    expect(runImportAgent).toHaveBeenCalledTimes(2);
    expect(result.input.units[0].figureDoubts).toEqual([{ assetId: "page_1_figure_1", issue }]);
    const kept = (await readdir(cacheDirectory)).filter(name => name.startsWith("page-repair-page_1-"));
    expect(kept).toHaveLength(1);
    expect(JSON.parse(await readFile(path.join(cacheDirectory, kept[0]), "utf8"))).toEqual({ error: `${issue}（figure_1）` });
  });

  it("keeps OCR's words and points to a figure that may be another's or no figure, which is no reason to write the page anew", async () => {
    // Written anew for one such figure, a page came back with formulas made up for the structures drawn on it.
    const type = "图文类型不符：实际裁片只有文字、公式、表格或空白，没有题图。（figure_1）", owner = "题图归属不符：原稿该图属于 A 选项，当前却归入题干或解析。（figure_1）";
    for (const issue of [type, owner]) {
      await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
      vi.mocked(runImportAgent).mockReset(); vi.mocked(assertPdfTranscriptFigures).mockClear();
      ocr.recognize.mockResolvedValue(ocrPage("1. 如图，计算 $ x+1 $"));
      vi.mocked(assertPdfTranscriptFigures).mockRejectedValueOnce(new Error(issue));
      const result = (await prepare([unit(1)], false, undefined, true))!;
      expect(runImportAgent).not.toHaveBeenCalled();
      expect(assertPdfTranscriptFigures).toHaveBeenCalledTimes(2);
      expect(importText({ content: result.input.units[0].blocks })).toContain("计算");
      expect(result.input.units[0].images.map(image => image.id)).toEqual(["page_1", "page_1_figure_1"]);
      expect(result.input.units[0].figureDoubts).toEqual([{ assetId: "page_1_figure_1", issue: issue.replace("（figure_1）", "") }]);
      expect(result.units[0].recognitionReason).not.toContain("转换模型对照原页修正");
    }
    // Found again and again, it ends.
    await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
    vi.mocked(assertPdfTranscriptFigures).mockClear().mockRejectedValueOnce(new Error(type)).mockRejectedValueOnce(new Error(type));
    expect((await prepare([unit(1)], false, undefined, true))!.input.units[0].figureDoubts).toHaveLength(1);
    expect(assertPdfTranscriptFigures).toHaveBeenCalledTimes(2);
    // Choices cropped as one need other words, so such a page still goes to the model with all that was found.
    await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
    const both = `${owner}；图形选项未拆分：裁片包含独立选项 A、B。（figure_1）`;
    vi.mocked(assertPdfTranscriptFigures).mockRejectedValueOnce(new Error(both));
    vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify(transcript("1. 如图，计算 $x+1$")));
    await prepare([unit(1)], false, undefined, true);
    expect(JSON.parse(vi.mocked(runImportAgent).mock.calls[0][1] as string).repair.error).toBe(both);
  });

  it("reads a page again when OCR stops partway down it, and gives it to the conversion model when it stops again", async () => {
    ocr.recognize.mockResolvedValue(ocrPage("1. 如图，计算 $ x+1 $"));
    vi.mocked(uncoveredPageInk).mockReturnValueOnce(300).mockReturnValueOnce(0);
    const reread = (await prepare([unit(1)], false, undefined, true))!;
    expect(ocr.recognize).toHaveBeenCalledTimes(2);
    expect(runImportAgent).not.toHaveBeenCalled();
    expect(importText({ content: reread.input.units[0].blocks })).toContain("计算");

    await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
    ocr.recognize.mockClear();
    vi.mocked(uncoveredPageInk).mockReturnValueOnce(300).mockReturnValueOnce(250);
    vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("1. 由转换模型识别")));
    const fallback = (await prepare([unit(1)], false, undefined, true))!;
    expect(ocr.recognize).toHaveBeenCalledTimes(2);
    expect(importText({ content: fallback.input.units[0].blocks })).toContain("由转换模型识别");
    expect(fallback.input.warnings.join("")).toContain("OCR 漏读了页面上约 25% 高度的内容");
  });

  describe("by what is printed on the page", () => {
    const size = { width: 1000, height: 1000 }, block = (text: string, box: number[]) => ({ id: text, type: "text", box, text });
    const reading = (...layouts: object[]) => ({ ...ocrPage(""), layouts }) as unknown as OcrReference;
    /** Type along the line at the top, and nothing below it. */
    const shapes = Array.from({ length: 24 }, (_, at) => ({ x: 105 + at * 12, y: 104, width: 10, height: 10, ink: 60 }));
    const line = block("1. 计算下面各题。", [100, 100, 600, 20]), made = [1, 2, 3].map(at => block(`【${at + 13}题答案】`, [100, 700 + at * 60, 90, 18]));
    beforeEach(() => { ocr.recognize.mockReset(); printed.ink.mockReturnValue({ size, shapes, type: 10, pixels: Buffer.alloc(0) }); });
    afterEach(() => { printed.ink.mockReset(); printed.drawn.mockReset().mockReturnValue([]); });

    it("reads a page again when words have no place on it, and gives it to the conversion model when they have none again", async () => {
      ocr.recognize.mockResolvedValueOnce(reading(line, ...made)).mockResolvedValueOnce(reading(line));
      const reread = (await prepare([unit(1)], false, undefined, true))!;
      expect(ocr.recognize).toHaveBeenCalledTimes(2);
      expect(runImportAgent).not.toHaveBeenCalled();
      expect(importText({ content: reread.input.units[0].blocks })).toContain("计算下面各题");
      expect(importText({ content: reread.input.units[0].blocks })).not.toContain("题答案");

      await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
      ocr.recognize.mockReset().mockResolvedValue(reading(line, ...made));
      vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("1. 由转换模型识别")));
      const fallback = (await prepare([unit(1)], false, undefined, true))!;
      expect(ocr.recognize).toHaveBeenCalledTimes(2);
      expect(importText({ content: fallback.input.units[0].blocks })).toContain("由转换模型识别");
      expect(fallback.input.warnings.join("")).toContain("OCR 识别结果中有 3 处文字在原稿上没有对应的位置");
    });

    it("puts in a chart OCR says nothing of twice, where the page's words are all read", async () => {
      const line2 = block("A. 数量最多的是灌丛。", [100, 400, 600, 20]), covers = (boxes: number[][]) => boxes.some(([x, y, width, height]) => x <= 140 && y <= 200 && x + width >= 400 && y + height >= 340);
      const chart = [{ x: 140, y: 200, width: 3, height: 140, ink: 400 }, { x: 140, y: 338, width: 260, height: 3, ink: 700 }, { x: 240, y: 230, width: 30, height: 108, ink: 3000 }];
      vi.mocked(uncoveredPageInk).mockImplementation((_page, boxes) => covers(boxes) ? 0 : 140);
      try {
        ocr.recognize.mockResolvedValue(reading(line, line2));
        printed.ink.mockReturnValue({ size, shapes: [...shapes, ...chart], type: 10, pixels: Buffer.alloc(0) });
        const whole = (await prepare([unit(1)], false, undefined, true))!;
        expect(runImportAgent).not.toHaveBeenCalled();
        expect(whole.input.units[0].blocks.map(wordSourceText)).toEqual(["1. 计算下面各题。", "[图片 page_1_figure_1]", "A. 数量最多的是灌丛。"]);

        // Words are left out as well: the model reads the page.
        await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
        printed.ink.mockReturnValue({ size, shapes, type: 10, pixels: Buffer.alloc(0) });
        vi.mocked(runImportAgent).mockResolvedValue(JSON.stringify(transcript("1. 由转换模型识别")));
        expect(importText({ content: (await prepare([unit(1)], false, undefined, true))!.input.units[0].blocks })).toContain("由转换模型识别");
      } finally { vi.mocked(uncoveredPageInk).mockReset().mockReturnValue(0); }
    });

    it("keeps a reading with one or two blocks a little off, and one of a page with hardly any print", async () => {
      ocr.recognize.mockResolvedValue(reading(line, ...made.slice(1)));
      await prepare([unit(1)], false, undefined, true);
      expect(ocr.recognize).toHaveBeenCalledTimes(1);
      await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
      printed.ink.mockReturnValue({ size, shapes: shapes.slice(0, 5), type: 10, pixels: Buffer.alloc(0) });
      ocr.recognize.mockClear().mockResolvedValue(reading(line, ...made));
      await prepare([unit(1)], false, undefined, true);
      expect(ocr.recognize).toHaveBeenCalledTimes(1);
    });

    it("points out a scan's line with drawings that cannot be put in their places, and looks for none on other pages", async () => {
      ocr.recognize.mockResolvedValue(reading(line));
      printed.drawn.mockReturnValue([{ x: 200, y: 100, width: 60, height: 60 }, { x: 400, y: 100, width: 60, height: 60 }]);
      const tall = reading(block("1. 写出以某物为原料的路线。", [100, 90, 600, 80]));
      ocr.recognize.mockResolvedValue(tall);
      const scan = (await prepare([{ ...unit(1), scanned: true }], false, undefined, true))!;
      expect(scan.input.units[0].textDoubts).toEqual([expect.objectContaining({ ref: scan.input.units[0].blocks[0].attrs.id, note: expect.stringContaining("画在文字中的图") })]);
      await rm(cacheDirectory, { recursive: true, force: true }); await mkdir(cacheDirectory);
      printed.drawn.mockClear();
      const other = (await prepare([unit(1)], false, undefined, true))!;
      expect(printed.drawn).not.toHaveBeenCalled();
      expect(other.input.units[0].textDoubts ?? []).toEqual([]);
    });
  });

  it("does not recognize again during proofreading, keeps pages as images without the model, and propagates cancellation and storage failures", async () => {
    expect(await prepare([unit(1)], true)).toBeUndefined();
    expect(runImportAgent).not.toHaveBeenCalled();
    vi.mocked(runImportAgent).mockRejectedValueOnce(new Error("HTTP 401 unauthorized"));
    const withoutModel = await prepare([unit(1), unit(2)]);
    expect(withoutModel).toMatchObject({ failure: "模型的 Key 无法使用，进度已保存" });
    expect(withoutModel!.failedUnits).toHaveLength(2);
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    vi.mocked(runImportAgent).mockRejectedValueOnce(Object.assign(new Error("disk full"), { code: "ENOSPC" }));
    await expect(prepare([unit(3)])).rejects.toThrow("disk full");
    const controller = new AbortController(); controller.abort(new Error("停止转换"));
    await expect(prepare([unit(1)], false, controller.signal)).rejects.toThrow("停止转换");
  });

  it("bounds concurrent page preparation and restores source order before assigning roles", async () => {
    const pending = new Map<number, () => void>();
    vi.mocked(checkPdfNativeText).mockImplementation(async (_credentials, source) => {
      await new Promise<void>(resolve => pending.set(source.page!, resolve));
      return { useNative: true, reason: "已核对" };
    });
    const sources = Array.from({ length: 11 }, (_, index) => index + 1).map(page => ({ ...unit(page), pdfText: { candidate: true, reason: "文字可用", lines: [], omittedMargins: [],
      blocks: [{ type: "paragraph" as const, attrs: { id: `p${page}` }, content: [{ type: "text" as const, text: page === 1 ? "参考答案" : `${page - 1}. A` }] }] } }));
    const running = prepare(sources);
    await vi.waitFor(() => expect(pending.size).toBe(10));
    expect(pending.has(11)).toBe(false);
    pending.get(6)!();
    await vi.waitFor(() => expect(pending.has(11)).toBe(true));
    for (const page of [11, 10, 9, 8, 7, 5, 4, 3, 2, 1]) pending.get(page)!();
    const result = (await running)!;
    expect(result.input.units.map(source => source.id)).toEqual(sources.map(source => source.id));
    expect(result.input.units.slice(1).map(source => Object.values(source.sourceRoles!))).toEqual(Array.from({ length: 10 }, () => ["answer"]));
    expect(result.units.map(report => report.id)).toEqual(result.input.units.map(source => source.id));
  });

  it("ends source ownership at a printed subsection rather than assigning matching items to the preceding question", () => {
    const sources = [pdfTranscriptReferences(unit(1), transcript("25. Last reading question.\n第三节 信息匹配\nA. A writer.\n____31____ A reader's needs."))];
    const last = sources[0].blocks.at(-1)!;
    // Run the same whole-source role pass used after page preparation.
    assignPdfSourceRoles(sources);
    expect(sources[0].sourceQuestionNumbers?.[last.attrs.id]).toBeUndefined();
  });

  it("recognizes printed question numbers after full-width and nonbreaking answer-bracket spaces", () => {
    const sources = [pdfTranscriptReferences(unit(1), transcript("23. Previous question.\n（　　）24. Next question.\nA. An option.\n（\u00a0）25. Final question."))];
    assignPdfSourceRoles(sources);
    expect(sources[0].blocks.map(block => sources[0].sourceQuestionNumbers![block.attrs.id])).toEqual(["23", "24", "24", "25"]);
    expect(wordSourceText(sources[0].blocks[1])).toBe("（　　）24. Next question.");
  });
});
it("reads lines quoted as framed as a table of one cell, its title a bold line", () => {
  const prepared = pdfTranscriptReferences(unit(1), transcript("一、知识梳理\n\n> ## 方法总结\n> 先找等量关系，\n>\n> 再列方程。\n\n1. 解方程 $x+1=2$。"));
  expect(prepared.blocks.map(block => block.type)).toEqual(["paragraph", "table", "paragraph"]);
  const cell = (prepared.blocks[1] as any).content[0].content[0];
  expect(cell.content.map(wordSourceText)).toEqual(["方法总结", "先找等量关系，", "再列方程。"]);
  expect(cell.content[0].content[0].marks).toEqual([{ type: "bold" }]);
  // Lines of one paragraph in the frame are a paragraph each, as outside it.
  const lines = (pdfTranscriptReferences(unit(1), transcript("> ① 季节\n> ② 球类")).blocks[0] as any).content[0].content[0].content;
  expect(lines.map(wordSourceText)).toEqual(["① 季节", "② 球类"]);
  // A frame written both ways, as a table of one cell with its lines quoted, loses the marks.
  const both = (pdfTranscriptReferences(unit(1), transcript("|  |\n|---|\n| > ① 季节<br>> ② 球类 |")).blocks[0] as any).content[0].content[0].content;
  expect(both.map(wordSourceText)).toEqual(["① 季节", "② 球类"]);
  // A title framed on its own is a line of the page.
  expect(pdfTranscriptReferences(unit(1), transcript("> **二、例题精讲**\n\n例1 观察图形。")).blocks.map(block => block.type)).toEqual(["paragraph", "paragraph"]);
  // A table's cell that only opens with a sign keeps it.
  const kept = pdfTranscriptReferences(unit(1), transcript("|x|y|\n|---|---|\n|> 0|增|")).blocks[0] as any;
  expect(wordSourceText(kept)).toContain("> 0");
});
