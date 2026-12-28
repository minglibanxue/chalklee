import { describe, expect, it, vi } from "vitest";
import type { ImportUnit } from "../../shared/conversion/types";
import type { ImportTranscript } from "./transcript";
vi.mock("./model", () => ({ runImportAgent: vi.fn() }));
vi.mock("./cropImage", () => ({ cropImportImage: vi.fn(() => "data:image/png;base64,Y3JvcA==") }));
vi.mock("./audit", async importOriginal => ({ ...await importOriginal<typeof import("./audit")>(), auditImportContent: vi.fn().mockResolvedValue([]) }));
vi.mock("./crop", async importOriginal => ({ ...await importOriginal<typeof import("./crop")>(), importCropRect: vi.fn(() => ({ image: { toBitmap: () => new Uint8Array() }, rect: { x: 100, y: 100, width: 200, height: 100 }, size: { width: 1000, height: 1400 } })), cutCropEdges: vi.fn(() => []), cropContextBitmap: vi.fn(() => ({ dataUrl: "data:image/png;base64,Y29udGV4dA==", rect: { x: 76, y: 76, width: 248, height: 148 } })), trimCropTextSides: vi.fn(() => undefined) }));
import { cutCropEdges, importCropRect, trimCropTextSides } from "./crop";
import { runImportAgent } from "./model";
import { auditImportContent } from "./audit";
import { applyPdfFigureCheck, applyPdfFigureRepair, assertPdfTranscriptFigures, FigureFindingsError, ownPictureKey, passedFigureKey, readCropKey, settledFigureKey, withoutCombinedChoices, withoutRepeatedPictures, bodyTextSides, checkPdfTranscriptFigures, embeddedPdfImage, groupAdjacentPdfFigures, inspectPdfTranscriptFigures, missingPdfFigureReferences, repairPdfTranscriptFigures, uncoveredPdfFigureCandidates, strayMarkFigureIssue, printedAwayFromCrop } from "./pdfFigureFidelity";

const unit: ImportUnit = { id: "page_2", label: "第2页", page: 2, blocks: [], images: [] };
const original: ImportTranscript = { markdown: "18. 如图，求三角形的面积。\n条件为 $a=3$。\n19. 如图1，求抛物线的顶点。", figures: [], uncertainties: [], warnings: [] };

describe("PDF figure completeness", () => {
  it("removes a repeated inset only while preserving its complete enclosing drawing", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source: ImportTranscript = { ...original, markdown: "19. 原题\n[[figure_1]]\n文字\n[[figure_2]]", figures: [
      { id: "figure_1", crop: [100, 200, 700, 300], alt: "完整三联图" }, { id: "figure_2", crop: [400, 200, 400, 300], alt: "后两幅图" }
    ] };
    await expect(assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal)).rejects.toThrow("重复引用");
    expect(() => applyPdfFigureRepair(source, page, '{"updates":[{"id":"figure_1","duplicateOf":"figure_2"}]}')).toThrow("保留完整大图");
    const result = applyPdfFigureRepair(source, page, '{"updates":[{"id":"figure_2","duplicateOf":"figure_1"}]}');
    expect(result.figures).toEqual([source.figures[0]]);
    expect(result.markdown).toBe("19. 原题\n[[figure_1]]\n文字\n");
  });
  it("asks again only about a figure whose check gave no usable reply", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "16. 据图回答。\n[[figure_1]]\n17. 据图回答。\n[[figure_2]]", figures: [
      { id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "统计图" }, { id: "figure_2", crop: [100, 400, 200, 100] as [number, number, number, number], alt: "地图" }] };
    const audited = new Set<string>(), credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" };
    vi.mocked(auditImportContent).mockImplementationOnce(async (_credentials, _kind, input) => { input.unchecked?.("figure_2"); return []; });
    await expect(assertPdfTranscriptFigures(credentials, source, page, new AbortController().signal, undefined, audited)).rejects.toMatchObject({ figureIds: ["figure_2"] });
    vi.mocked(auditImportContent).mockResolvedValueOnce([]);
    await assertPdfTranscriptFigures(credentials, source, page, new AbortController().signal, undefined, audited);
    expect(vi.mocked(auditImportContent).mock.calls.at(-1)![2]).toMatchObject({ ids: ["figure_2"] });
  });
  it("removes only an adjacent caption confirmed inside the crop without re-recognizing the page", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "16. 据图1回答。\n[[figure_1]]\n\n图 1\n说明：这是原稿正文。\n图2", figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "统计图" }] };
    vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason: "图注重复转录：图1", duplicateCaptions: ["图1"] }]);
    const result = await assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal);
    expect(result.markdown).toBe("16. 据图1回答。\n[[figure_1]]\n\n\n说明：这是原稿正文。\n图2");
    expect(result.figures).toEqual(source.figures);
    expect(source.markdown).toContain("\n图 1\n");
  });
  it("removes the line beside a figure that the check only quotes as repeated, and no other", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" };
    const check = (markdown: string, reason: string) => {
      vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason }]);
      return assertPdfTranscriptFigures(credentials, { ...original, markdown, figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "曲线图" }] }, page, new AbortController().signal);
    };
    const repeated = "图注重复转录：裁片底部可见“乙”，与正文中[[figure_1]]后的“乙”重复；";
    expect((await check("变化如图乙所示。\n[[figure_1]]\n\n乙\n①写出反应。", repeated)).markdown).toBe("变化如图乙所示。\n[[figure_1]]\n\n\n①写出反应。");
    // Not beside the figure, more than the quoted words, or a choice: nothing is taken out.
    await expect(check("乙\n变化如图所示。\n[[figure_1]]\n①写出反应。", repeated)).rejects.toThrow(/^图注重复转录：/);
    await expect(check("变化如图所示。\n[[figure_1]]\n乙是产物。", repeated)).rejects.toThrow(/^图注重复转录：/);
    await expect(check("变化如图所示。\n[[figure_1]]\nA.", "图注重复转录：裁片可见“A.”，与正文重复")).rejects.toThrow(/^图注重复转录：/);
  });
  it("checks a figure again whose repeated caption came off in a check another figure failed", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "16. 据图1回答。\n[[figure_1]]\n图1\n17. 据图回答。\n说明。\n说明。\n说明。\n说明。\n[[figure_2]]", figures: [
      { id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "统计图" }, { id: "figure_2", crop: [100, 400, 200, 100] as [number, number, number, number], alt: "地图" }] };
    const audited = new Set<string>(), credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" };
    vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason: "图注重复转录：图1", duplicateCaptions: ["图1"] }, { id: "figure_2", reason: "图例被截断" }]);
    await expect(assertPdfTranscriptFigures(credentials, source, page, new AbortController().signal, undefined, audited)).rejects.toThrow("figure_2");
    // The failed check's result, without the caption, was dropped; the caption is still there and figure_1 is looked at again.
    vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason: "图注重复转录：图1", duplicateCaptions: ["图1"] }]);
    const result = await assertPdfTranscriptFigures(credentials, source, page, new AbortController().signal, undefined, audited);
    expect(vi.mocked(auditImportContent).mock.calls.at(-1)![2]).toMatchObject({ ids: ["figure_1", "figure_2"] });
    expect(result.markdown).not.toContain("图1\n");
    // Its result is what the next check sees, which then has nothing left to ask about either figure.
    await assertPdfTranscriptFigures(credentials, result, page, new AbortController().signal, undefined, audited);
    expect(vi.mocked(auditImportContent).mock.calls.at(-1)![2]).toMatchObject({ ids: [] });
  });
  it("tells what was found in the crops apart from whose a figure is, with the captions found repeated taken off", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "5. 如图。\n[[figure_1]]\n图1\n6. 如图。\n[[figure_2]]\n7. 如图。\n[[figure_3]]", figures: [100, 300, 500].map((top, index) => (
      { id: `figure_${index + 1}`, crop: [100, top, 200, 100] as [number, number, number, number], alt: "题图" })) };
    const credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" };
    vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason: "图注重复转录：图1", duplicateCaptions: ["图1"] },
      { id: "figure_2", reason: "题图归属不符：原稿该图属于题干或解析，当前却归入 A 选项。" }, { id: "figure_2", reason: "右边框缺失" }, { id: "figure_3", reason: "图例被截断" }]);
    const error = await assertPdfTranscriptFigures(credentials, source, page, new AbortController().signal).then(() => undefined, error => error);
    expect(error).toBeInstanceOf(FigureFindingsError);
    expect(error).toMatchObject({ message: "题图归属不符：原稿该图属于题干或解析，当前却归入 A 选项。（figure_2）", crops: "实际题图核对：figure_2: 右边框缺失；figure_3: 图例被截断" });
    expect(error.transcript.markdown).not.toContain("图1");
  });
  it("asks nothing about a crop as the OCR read it that has nothing cut, beside it or of the page's words in it", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source: ImportTranscript = { ...original, markdown: "5. 如图。\n[[figure_1]]", wordBoxes: [[100, 50, 300, 15]], figures: [{ id: "figure_1", crop: [100, 100, 200, 100], alt: "题图" }] };
    const read = readCropKey(unit.id, "figure_1"), asked = async (transcript: ImportTranscript, ...keys: string[]) => {
      const audited = new Set(keys);
      vi.mocked(auditImportContent).mockClear().mockResolvedValue([]);
      await assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, transcript, page, new AbortController().signal, undefined, audited);
      expect(audited.has(passedFigureKey(unit.id, "figure_1"))).toBe(true);
      return vi.mocked(auditImportContent).mock.calls.at(-1)?.[2].ids ?? [];
    };
    expect(await asked(source, read)).toEqual([]);
    // Drawn or moved by a model, or on a page no OCR has read.
    expect(await asked(source)).toEqual(["figure_1"]);
    expect(await asked({ ...source, wordBoxes: undefined }, read)).toEqual(["figure_1"]);
    // A caption is small beside its figure, but is a line of its own on the page as well.
    expect(await asked({ ...source, wordBoxes: [[180, 185, 40, 12]] }, read)).toEqual(["figure_1"]);
    // Which choice it is has only been read from its line.
    expect(await asked({ ...source, figures: [{ ...source.figures[0], optionLabel: "A" }] }, read)).toEqual(["figure_1"]);
  });
  it("lets a quick look pass a repaired crop, but not where only thinking it over had found the drawing cut", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" };
    /** Whether the check after a repair may be a quick look, by what the check before it had found. */
    const quickAfter = async (reason: string, cut: ("right" | "bottom")[] = []) => {
      const audited = new Set<string>(), source: ImportTranscript = { ...original, markdown: "5. 如图。\n[[figure_1]]", wordBoxes: [], figures: [{ id: "figure_1", crop: [100, 100, 200, 100], alt: "题图" }] };
      vi.mocked(cutCropEdges).mockReturnValue(cut);
      vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason }]);
      await expect(assertPdfTranscriptFigures(credentials, source, page, new AbortController().signal, undefined, audited)).rejects.toThrow(reason);
      vi.mocked(cutCropEdges).mockReset().mockReturnValue([]);
      await assertPdfTranscriptFigures(credentials, { ...source, figures: [{ ...source.figures[0], crop: [100, 100, 220, 100] }] }, page, new AbortController().signal, undefined, audited);
      return vi.mocked(auditImportContent).mock.calls.at(-1)![2].clear!("figure_1");
    };
    expect(await quickAfter("实际裁片混入图外正文：2. 下一题。缩回对应边缘以去掉正文，完整保留图形、单位及图内说明。")).toBe(true);
    expect(await quickAfter("裁片底边混入下一题题干一行，图形完整")).toBe(true);
    expect(await quickAfter("裁片右边缘的“指针”只显示“指”，“针”被截断", ["right"])).toBe(true);
    expect(await quickAfter("裁片右边缘箭头后的省略号未包含")).toBe(false);
    expect(await quickAfter("左边缘有一条竖线，是相邻图的边框")).toBe(false);
  });
  it("goes on checking a page's other figures past those left to the teacher with one crop", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const figure = (id: string, left: number) => ({ id, crop: [left, 300, 120, 40] as [number, number, number, number], alt: "算式" });
    const source: ImportTranscript = { ...original, markdown: "(1) [[figure_1]] 变成 [[figure_2]]\n[[figure_3]]\n[[figure_4]]", figures: [figure("figure_1", 200), figure("figure_2", 201), figure("figure_3", 200), figure("figure_4", 700)] };
    const audited = new Set(["figure_1", "figure_2", "figure_3"].map(id => settledFigureKey(unit.id, id)));
    vi.mocked(auditImportContent).mockResolvedValueOnce([]);
    await assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal, undefined, audited);
    expect(vi.mocked(auditImportContent).mock.calls.at(-1)![2].ids).toEqual(["figure_4"]);
  });
  it("leaves out a crop of a question's choices together once each choice has its own", () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const choice = (label: string, index: number) => ({ id: `figure_${index + 1}`, crop: [225 + index * 140, 537, 110, 78] as [number, number, number, number], alt: `${label} 选项图`, questionNumber: "1", optionLabel: label });
    const row = { id: "figure_8", crop: [193, 528, 628, 130] as [number, number, number, number], alt: "四个选项的图", questionNumber: "1" };
    const source: ImportTranscript = { ...original, markdown: "1. 成分为硅酸盐的是\n[[figure_8]]\nA. [[figure_1]] 泥活字\nB. [[figure_2]] 木活字\nC. [[figure_3]] 铜活字\nD. [[figure_4]] 铅活字\n2. 下一题", figures: [...["A", "B", "C", "D"].map(choice), row] };
    const result = withoutCombinedChoices(source, page);
    expect(result.figures.map(figure => figure.id)).toEqual(["figure_1", "figure_2", "figure_3", "figure_4"]);
    expect(result.markdown).toBe(source.markdown.replace("[[figure_8]]", ""));
    // The paper's instructions are numbered as its questions are, and the choices may be read as a table.
    const table = { ...source, markdown: "1. 答卷前填写姓名。\n2. 保持答题卡清洁。\n\n1. 成分为硅酸盐的是\n\n[[figure_8]]\n\n|  |  |  |  |\n| --- | --- | --- | --- |\n| A. [[figure_1]] 泥活字 | B. [[figure_2]] 木活字 | C. [[figure_3]] 铜活字 | D. [[figure_4]] 铅活字 |\n\n2. 下一题" };
    expect(withoutCombinedChoices(table, page).figures).toHaveLength(4);
    // A choice whose drawing only the whole row holds, a figure of another question, and a drawing of the question's own beside its choices keep it.
    const without = { ...source, markdown: source.markdown.replace("[[figure_4]] ", ""), figures: source.figures.filter(figure => figure.id !== "figure_4") };
    expect(withoutCombinedChoices(without, page)).toBe(without);
    const others = { ...source, figures: source.figures.map(figure => figure === row ? { ...row, questionNumber: "2" } : figure) };
    expect(withoutCombinedChoices(others, page)).toBe(others);
    const size = { width: 1000, height: 1000 }, pixels = new Uint8Array(size.width * size.height * 4).fill(255);
    const box = (left: number, top: number, side: number) => { for (let y = top; y < top + side; y++) for (let x = left; x < left + side; x++) pixels.fill(0, (y * size.width + x) * 4, (y * size.width + x) * 4 + 3); };
    const crops = vi.mocked(importCropRect).getMockImplementation()!;
    vi.mocked(importCropRect).mockImplementation((_url, [x, y, width, height]) => ({ image: { toBitmap: () => pixels }, rect: { x, y, width, height }, size }) as never);
    try {
      box(240, 550, 40); box(300, 630, 12);
      expect(withoutCombinedChoices(source, page).figures).toHaveLength(4);
      box(500, 622, 30);
      expect(withoutCombinedChoices(source, page)).toBe(source);
    } finally { vi.mocked(importCropRect).mockImplementation(crops); }
  });
  it("leaves out a crop of pictures the PDF has itself, unless it shows something more", () => {
    const line = (text: string, box: [number, number, number, number]) => ({ ref: text, text, box });
    const page = (...lines: ReturnType<typeof line>[]): ImportUnit => ({ ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }],
      pdfText: { candidate: true, reason: "", blocks: [], omittedMargins: [], lines: [line("(a) 空间本底", [240, 740, 120, 12]), ...lines] } });
    const figure = (id: string, crop: [number, number, number, number]) => ({ id, crop, alt: "地图" });
    const source: ImportTranscript = { ...original, markdown: "| [[figure_2]] | [[figure_3]] |\n| --- | --- |\n| (a)空间本底 | (b)人流通勤 |\n[[figure_4]] [[figure_5]]\n5. 最高值城市是",
      figures: [figure("figure_2", [120, 460, 375, 270]), figure("figure_3", [510, 460, 375, 270]), figure("figure_4", [111, 446, 408, 320]), figure("figure_5", [502, 446, 400, 300])] };
    const own = (id: string) => ["figure_2", "figure_3"].includes(id), ids = (transcript: ImportTranscript) => transcript.figures.map(figure => figure.id);
    const result = withoutRepeatedPictures(source, page(), own);
    expect(ids(result)).toEqual(["figure_2", "figure_3"]);
    expect(result.markdown).not.toMatch(/figure_[45]/);
    // Words the page does not have otherwise are only in the crop.
    expect(ids(withoutRepeatedPictures(source, page(line("注：1－采空区", [130, 745, 80, 10])), own))).toEqual(["figure_2", "figure_3", "figure_4"]);
    // Two crops of a reading are told apart by looking at the page, and a page without its words read cannot say.
    expect(withoutRepeatedPictures(source, page(), () => false)).toBe(source);
    expect(withoutRepeatedPictures(source, { ...page(), pdfText: undefined }, own)).toBe(source);
  });
  it("finds a crop on the same place as a picture of the PDF, which is not checked itself", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const figure = (id: string, left: number) => ({ id, crop: [left, 300, 220, 140] as [number, number, number, number], alt: "地图" });
    const source: ImportTranscript = { ...original, markdown: "[[figure_1]]\n5. 如图\n[[figure_2]]", figures: [figure("figure_1", 200), figure("figure_2", 201)] };
    const audited = new Set([settledFigureKey(unit.id, "figure_1"), ownPictureKey(unit.id, "figure_1")]);
    const check = () => assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal, undefined, audited);
    await expect(check()).rejects.toThrow("figure_1 与 figure_2 重复引用");
    // Once left to the teacher, it is not found again.
    audited.add(settledFigureKey(unit.id, "figure_2"));
    await expect(check()).resolves.toMatchObject({ figures: source.figures });
  });
  it("removes a figure's number read away from the figure when the crop shows it", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "3. 天气过程是\n[[figure_1]]\nA.\n4. 变化是\nA.\n图 2\n图 3 示意天津。", figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "气象图" }] };
    vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason: "图注重复转录：图2", duplicateCaptions: ["图2"] }]);
    const result = await assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal);
    expect(result.markdown).toBe("3. 天气过程是\n[[figure_1]]\nA.\n4. 变化是\nA.\n\n图 3 示意天津。");
  });
  it("takes a row of small pieces read one by one, as a legend's symbols, for one drawing spanning the row", () => {
    const piece = (id: string, left: number) => ({ id, crop: [left, 351, 50, 24] as [number, number, number, number], alt: `图例${id}` });
    const source: ImportTranscript = { ...original, markdown: "17. 阅读图文资料。\n[[figure_1]]\n[[figure_8]][[figure_9]][[figure_2]][[figure_3]]\n注：1－采空区", figures: [
      { id: "figure_1", crop: [126, 228, 766, 117], alt: "剖面图" }, piece("figure_8", 120), piece("figure_9", 180), piece("figure_2", 516), piece("figure_3", 576)] };
    const result = groupAdjacentPdfFigures(source, unit);
    expect(result.figures.map(figure => figure.id)).toEqual(["figure_1", "figure_8"]);
    // The crop spans the row, so the symbols reading passed over between 180 and 516 come back.
    expect(result.figures[1].crop).toEqual([120, 351, 506, 24]);
    expect(result.markdown).toBe("17. 阅读图文资料。\n[[figure_1]]\n[[figure_8]]\n注：1－采空区");
    // Two pieces, or pieces with words between them, stay as they are.
    expect(groupAdjacentPdfFigures({ ...source, markdown: "[[figure_8]][[figure_9]]\n说明", figures: source.figures.slice(1, 3) }, unit).figures).toHaveLength(2);
    expect(groupAdjacentPdfFigures({ ...source, markdown: "[[figure_8]] 甲 [[figure_9]] 乙 [[figure_2]]", figures: source.figures.slice(1, 4) }, unit).figures).toHaveLength(3);
  });
  it("keeps a recovered option drawing inside its original option", () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "1. 如图选择。\nA. \nB. 其他\n2. 下一题" };
    const result = applyPdfFigureCheck(source, page, JSON.stringify({ figures: [{ ref: "scope_1", crop: [100, 200, 300, 300], alt: "选项图", questionNumber: "1", optionLabel: "A" }] }));
    expect(result.figures[0].optionLabel).toBe("A");
    expect(result.markdown).toMatch(/A\.\s*\[\[figure_1\]\]\s*B\./);
  });
  it("limits a local repair to the affected drawing and nearby alternative crops", async () => {
    const page = { ...unit, images: [
      { id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 },
      ...[["rejected", [100, 100, 200, 100]], ["nearby", [95, 95, 210, 110]], ["unrelated", [600, 700, 200, 100]]].map(([id, pageBounds]) => ({ id: id as string, dataUrl: "data:image/png;base64,Y3JvcA==", widthPt: 100, heightPt: 100, pageBounds: pageBounds as [number, number, number, number] }))
    ] };
    const source: ImportTranscript = { ...original, markdown: "18. 如图\n[[figure_1]]\n19. 如图\n[[figure_2]]", figures: [
      { id: "figure_1", crop: [100, 100, 200, 100], alt: "待修复" }, { id: "figure_2", crop: [600, 700, 200, 100], alt: "已通过" }
    ] };
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce('{"updates":[{"id":"figure_1","assetId":"nearby"}]}');
    const result = await repairPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, "figure_1 左侧切字", new AbortController().signal);
    expect(result.figures[0].assetId).toBe("nearby");
    expect(result.figures[1]).toEqual(source.figures[1]);
    const sent = vi.mocked(runImportAgent).mock.calls[0];
    expect(JSON.parse(sent[1]).candidates.map((candidate: any) => candidate.id)).toEqual(["nearby"]);
    expect(sent[2].map(image => image.id)).not.toContain("current_figure_2");
  });
  it("reads which sides of a crop hold body text only when that is all the check found", () => {
    const body = "实际裁片混入图外正文：心；上；距。缩回对应边缘以去掉正文，完整保留图形、单位及图内说明。";
    const edges = "裁框 left、top 边穿过原稿的深色笔画，可能切断数字/标签或带入相邻文字残笔；请对照原图将边界移到空白处，保留完整图形和刻度。";
    expect(bodyTextSides(`左边缘混入原稿题干正文的黑色文字笔画残片（约左上、左中、左下三处），应裁除；；${body}；${edges}`)).toEqual(["left"]);
    expect(bodyTextSides(`裁片左侧边缘上部至下部混入题干正文残字，应排除；半圆与坐标轴图形本身未见明显截断；${body}`)).toEqual(["left"]);
    expect(bodyTextSides(`裁片底部约 y=480–505 像素处完整混入正文行“(1)求抛物线的解析式；”；${body}`)).toEqual(["bottom"]);
    // A cut drawing or a missing label needs the crop to grow, which is the repair's to judge; so does text with no side named.
    expect(bodyTextSides(`左边缘混入题干正文行末字；右边缘水平虚线延伸至边框即截断，原稿中的N点未包含在裁片内；${body}`)).toEqual([]);
    expect(bodyTextSides(body)).toEqual([]);
    expect(bodyTextSides(edges)).toEqual([]);
  });
  it("trims body text at a named side without a reply, once for each figure", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source: ImportTranscript = { ...original, markdown: "18. 如图\n[[figure_1]]", figures: [{ id: "figure_1", crop: [100, 100, 200, 100], alt: "原图" }] };
    const reason = "实际题图核对：figure_1: 左边缘混入题干正文残字，应裁除；figure_1: 实际裁片混入图外正文：值；域。缩回对应边缘以去掉正文，完整保留图形、单位及图内说明。";
    const tried = new Set<string>();
    vi.mocked(runImportAgent).mockReset().mockResolvedValue('{"updates":[{"id":"figure_1","crop":[90,100,310,200]}]}');
    vi.mocked(trimCropTextSides).mockReturnValue({ x: 130, y: 100, width: 170, height: 100 });
    const trimmed = await repairPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, reason, new AbortController().signal, undefined, tried);
    expect(runImportAgent).not.toHaveBeenCalled();
    expect(vi.mocked(trimCropTextSides).mock.calls[0][3]).toEqual(["left"]);
    expect(trimmed.figures[0].crop).toEqual([130, 1000 / 14, 170, 1000 / 14]);
    // The same finding after the trim goes to the repair reply.
    await repairPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, trimmed, page, reason, new AbortController().signal, undefined, tried);
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    vi.mocked(trimCropTextSides).mockReset().mockReturnValue(undefined);
  });
  it("repairs several figures at once, each in its own reply, and keeps the repairs that apply", async () => {
    const page = { ...unit, images: [
      { id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 },
      { id: "wider", dataUrl: "data:image/png;base64,Y3JvcA==", widthPt: 100, heightPt: 100, pageBounds: [95, 95, 210, 110] as [number, number, number, number] }
    ] };
    const source: ImportTranscript = { ...original, markdown: "18. 如图\n[[figure_1]]\n19. 如图\n[[figure_2]]", figures: [
      { id: "figure_1", crop: [100, 100, 200, 100], alt: "第一张" }, { id: "figure_2", crop: [600, 700, 200, 100], alt: "第二张" }
    ] };
    vi.mocked(runImportAgent).mockReset().mockImplementation(async (_credentials, prompt) => JSON.parse(prompt).reason.includes("figure_1")
      // A reply touches only its own figure; the other figure's update is not taken from it.
      ? '{"updates":[{"id":"figure_1","assetId":"wider"},{"id":"figure_2","crop":[0,0,10,10]}]}'
      : '{"updates":[{"id":"figure_2","assetId":"unknown"}]}');
    const reason = "实际题图核对：figure_1: 左侧切字；figure_2: 实际裁片混入图外正文：如图；所示。缩回对应边缘";
    const result = await repairPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, reason, new AbortController().signal);
    expect(vi.mocked(runImportAgent).mock.calls.map(call => JSON.parse(call[1]).reason)).toEqual(["实际题图核对：figure_1: 左侧切字", "实际题图核对：figure_2: 实际裁片混入图外正文：如图；所示。缩回对应边缘"]);
    expect(result.figures[0].assetId).toBe("wider");
    expect(result.figures[1]).toEqual(source.figures[1]);
    vi.mocked(runImportAgent).mockReset().mockResolvedValue('{"updates":[]}');
    await expect(repairPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, reason, new AbortController().signal))
      .rejects.toThrow(/^figure_1: 上次裁图修复未能应用：.*；figure_2: 上次裁图修复未能应用：/);
  });
  it("rejects nonadjacent duplicate source regions and only merges a verified duplicate at its chosen placement", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source: ImportTranscript = { ...original, markdown: "16. 解析\n[[figure_1]]\n17. 下一题解析\n[[figure_2]]\n[[figure_3]]", figures: [
      { id: "figure_1", crop: [650, 640, 210, 130], questionNumber: "16", alt: "重复裁图" },
      { id: "figure_2", crop: [650, 643, 195, 127], questionNumber: "17", alt: "正确位置的图" },
      { id: "figure_3", crop: [100, 300, 195, 127], questionNumber: "17", alt: "另一张原图" }
    ] };
    await expect(assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal)).rejects.toThrow("重复引用");
    const result = applyPdfFigureRepair(source, page, JSON.stringify({ updates: [{ id: "figure_1", duplicateOf: "figure_2" }] }));
    expect(result.figures.map(figure => figure.id)).toEqual(["figure_2", "figure_3"]);
    expect(result.markdown).toBe(source.markdown.replace("[[figure_1]]", ""));
    expect(source.figures).toHaveLength(3);
    expect(() => applyPdfFigureRepair(source, page, JSON.stringify({ updates: [{ id: "figure_1", duplicateOf: "figure_3" }] }))).toThrow("不能删除独立题图");
  });
  it("has figures given one crop in different lines cropped again each, never merged away", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    // A matchstick solution read without OCR: a drawing in each line, all given about the same crop.
    const source: ImportTranscript = { ...original, markdown: "(1) [[figure_1]] 拿走一根小棒，变成 [[figure_2]]，可以得到：\n[[figure_3]]\n或者将 [[figure_4]] 添上一根", figures: [
      { id: "figure_1", crop: [200, 300, 120, 40], alt: "火柴棒算式" }, { id: "figure_2", crop: [201, 300, 119, 40], alt: "火柴棒数字" },
      { id: "figure_3", crop: [200, 301, 120, 39], alt: "火柴棒算式" }, { id: "figure_4", crop: [700, 600, 100, 40], alt: "另一处" }
    ] };
    const check = assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal);
    await expect(check).rejects.toThrow(/^实际题图核对：figure_1: 裁框与 figure_2、figure_3几乎重合，但它在正文中有自己的位置，不是重复引用/);
    await expect(check).rejects.not.toThrow("重复引用了原稿同一位置");
    expect(() => applyPdfFigureRepair(source, page, JSON.stringify({ updates: [{ id: "figure_2", duplicateOf: "figure_1" }] }))).toThrow("不是重复引用，不能合并");
    // They are cropped again in one reply that sees them all.
    const reason = await check.then(() => "", (error: Error) => error.message);
    vi.mocked(runImportAgent).mockReset().mockResolvedValue(JSON.stringify({ updates: [{ id: "figure_2", crop: [330, 300, 450, 340] }, { id: "figure_3", crop: [200, 360, 320, 400] }] }));
    const repaired = await repairPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, reason, new AbortController().signal);
    expect(runImportAgent).toHaveBeenCalledOnce();
    expect(repaired.figures.map(figure => figure.crop)).toEqual([[200, 300, 120, 40], [330, 300, 120, 40], [200, 360, 120, 40], [700, 600, 100, 40]]);
  });

  it("checks a second independent drawing even when the same question already has one", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 },
      { id: "antenna", dataUrl: "data:image/png;base64,YQ==", widthPt: 100, heightPt: 100, pageBounds: [100, 200, 100, 100] as [number, number, number, number] },
      { id: "circuit", dataUrl: "data:image/png;base64,Yg==", widthPt: 100, heightPt: 100, pageBounds: [300, 200, 100, 100] as [number, number, number, number] }] };
    const source = { ...original, markdown: "13. 如图所示。\n[[figure_1]]\n(1) 求电容。", figures: [{ id: "figure_1", assetId: "antenna", alt: "天线", questionNumber: "13" }] };
    expect(uncoveredPdfFigureCandidates(source, page).map(image => image.id)).toEqual(["circuit"]);
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce(JSON.stringify({ checks: [{ id: "circuit", containsFigure: true }] }))
      .mockResolvedValueOnce(JSON.stringify({ figures: [], candidateChecks: [{ id: "circuit", containsMissingFigure: false, reason: "同题已有图", ref: "line_2", alt: "电路", questionNumber: "13" }] }))
      .mockResolvedValueOnce(JSON.stringify({ checks: [{ id: "figure_2", containsFigure: true }] }));
    const result = await checkPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal);
    expect(result.figures).toHaveLength(2);
    expect(result.figures[1]).toMatchObject({ crop: [300, 200, 100, 100], questionNumber: "13" });
    expect(result.markdown.indexOf("[[figure_2]]")).toBeLessThan(result.markdown.indexOf("(1)"));
    expect(source.figures).toHaveLength(1);
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce(JSON.stringify({ checks: [{ id: "circuit", containsFigure: true }] })).mockResolvedValue('{"figures":[]}');
    await expect(checkPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal)).rejects.toThrow("候选未逐张核对");
    expect(runImportAgent).toHaveBeenCalledTimes(4);
  });
  it("asks nothing about a scan OCR has placed whole, unless a question speaks of a figure it has not got", async () => {
    const page = { ...unit, page: 2, scanned: true, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, wordBoxes: [number, number, number, number][] = [[80, 60, 800, 40]];
    vi.mocked(runImportAgent).mockReset().mockResolvedValue('{"figures":[]}');
    const plain = { markdown: "7. 计算下列各题。", figures: [], uncertainties: [], warnings: [], wordBoxes };
    expect(await checkPdfTranscriptFigures(credentials, plain, page, new AbortController().signal)).toBe(plain);
    expect(runImportAgent).not.toHaveBeenCalled();
    await checkPdfTranscriptFigures(credentials, { ...plain, markdown: "7. 如图，求阴影部分的面积。" }, page, new AbortController().signal);
    expect(runImportAgent).toHaveBeenCalledOnce();
  });

  it("gives options drawn in a table's empty cells the picture in each cell, once and without asking", async () => {
    const at = (id: string, pageBounds: [number, number, number, number]) => ({ id, dataUrl: "data:image/png;base64,YQ==", widthPt: 80, heightPt: 60, pageBounds });
    const cells = [206, 345, 492, 635].map((left, index) => at(`pdf_grid_1_1_row_1_column_${index + 1}`, [left, 537, 135, 78]));
    const page = { ...unit, scanned: true, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }, ...cells,
      at("pdf_candidate_1_1", [197, 530, 620, 125]), at("pdf_candidate_1_2", [225, 546, 91, 61]), at("pdf_candidate_1_3", [518, 544, 85, 63])] };
    const source: ImportTranscript = { ...original, markdown: "1. 下列“活字”字坯的主要成分为硅酸盐的是\n\n|  |  |  |  |\n| --- | --- | --- | --- |\n| A. 泥活字 | B. 木活字 | C. 铜活字 | D. 铅活字 |\n\n2. 下列化学用语正确的是", figures: [], wordBoxes: [[80, 60, 800, 40]] };
    expect(uncoveredPdfFigureCandidates(source, page).map(image => image.id)).toEqual(cells.map(cell => cell.id));
    vi.mocked(runImportAgent).mockReset().mockResolvedValue('{"figures":[]}');
    const credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" };
    const result = await checkPdfTranscriptFigures(credentials, source, page, new AbortController().signal);
    expect(runImportAgent).not.toHaveBeenCalled();
    expect(result.figures.map(figure => [figure.crop?.[0], figure.questionNumber, figure.optionLabel])).toEqual([[206, "1", "A"], [345, "1", "B"], [492, "1", "C"], [635, "1", "D"]]);
    expect(result.markdown.indexOf("[[figure_")).toBeLessThan(result.markdown.indexOf("2. 下列"));
    // With a cell fewer drawn than read, which is whose is for the model to say.
    expect(await checkPdfTranscriptFigures(credentials, source, { ...page, images: page.images.filter(image => image.id !== cells[1].id) }, new AbortController().signal).catch(() => "asked")).toBe("asked");
  });

  it("gives every box as corners and asks for candidate decisions only when there are candidates", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, figures: [{ id: "figure_1", crop: [441, 764, 94, 53] as [number, number, number, number], alt: "三角形", questionNumber: "18" }], markdown: `${original.markdown}\n[[figure_1]]` };
    const credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" };
    vi.mocked(runImportAgent).mockReset().mockResolvedValue('{"figures":[]}');
    expect(await checkPdfTranscriptFigures(credentials, source, page, new AbortController().signal)).toBe(source);
    const [, input, , , prompt] = vi.mocked(runImportAgent).mock.calls[0];
    expect(JSON.parse(input).existingFigures).toEqual([{ id: "figure_1", crop: [441, 764, 535, 817], alt: "三角形", questionNumber: "18" }]);
    expect(JSON.parse(input)).not.toHaveProperty("candidates");
    expect(prompt).not.toContain("candidateChecks");

    const candidate = { id: "table", dataUrl: "data:image/png;base64,YQ==", widthPt: 100, heightPt: 100, pageBounds: [100, 200, 100, 50] as [number, number, number, number] };
    vi.mocked(runImportAgent).mockReset().mockResolvedValue(JSON.stringify({ figures: [], checks: [{ id: "table", containsFigure: false }], candidateChecks: [{ id: "table", containsMissingFigure: false }] }));
    await checkPdfTranscriptFigures(credentials, source, { ...page, images: [...page.images, candidate] }, new AbortController().signal);
    const call = vi.mocked(runImportAgent).mock.calls.find(call => call[4]?.includes("candidateChecks"))!;
    expect(JSON.parse(call[1]).candidates).toEqual([expect.objectContaining({ id: "table", crop: [100, 200, 200, 250] })]);
  });
  it("recovers only missing candidate checks without losing accepted decisions or source text", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 },
      ...["table", "formula"].map((id, index) => ({ id, dataUrl: "data:image/png;base64,YQ==", widthPt: 100, heightPt: 100, pageBounds: [100 + index * 200, 200, 100, 100] as [number, number, number, number] }))] };
    vi.mocked(runImportAgent).mockReset()
      .mockResolvedValueOnce(JSON.stringify({ figures: [], candidateChecks: [{ id: "table", containsMissingFigure: false }] }))
      .mockResolvedValueOnce("invalid json")
      .mockResolvedValueOnce(JSON.stringify({ candidateChecks: [{ id: "formula", containsMissingFigure: false }] }));
    const result = await checkPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, original, page, new AbortController().signal);
    expect(result).toBe(original);
    expect(runImportAgent).toHaveBeenCalledTimes(3);
    for (const call of vi.mocked(runImportAgent).mock.calls.slice(1)) {
      expect(JSON.parse(call[1]).candidates.map((image: any) => image.id)).toEqual(["formula"]);
      expect(call[2].map(image => image.id)).toEqual([unit.id, "formula"]);
    }
  });
  it("asks for separate table cells when option columns cut a shared ruled frame", async () => {
    const size = { width: 800, height: 600 }, pixels = new Uint8Array(size.width * size.height * 4).fill(255);
    const ink = (x: number, y: number) => pixels.fill(0, (y * size.width + x) * 4, (y * size.width + x) * 4 + 3);
    for (const y of [100, 200, 300]) for (let x = 100; x <= 700; x++) ink(x, y);
    for (const x of [100, 250, 400, 550, 700]) for (let y = 100; y <= 300; y++) ink(x, y);
    const figures = ["A", "B"].map((optionLabel, index) => ({ id: `figure_${index + 1}`, optionLabel, questionNumber: "1", alt: "两行图形", crop: [120 + index * 150, 90, 120, 220] as [number, number, number, number] }));
    for (const figure of figures) vi.mocked(importCropRect).mockReturnValueOnce({ image: { toBitmap: () => pixels } as any, size, rect: { x: figure.crop[0], y: 90, width: 120, height: 220 } });
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    await expect(assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, { ...original, figures }, page, new AbortController().signal)).rejects.toThrow("每个单元格");
  });
  it("retains the full drawing bounds when only an isolated printed option prefix needs removal", () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "1. 选图\nA. [[figure_1]]", figures: [{ id: "figure_1", questionNumber: "1", optionLabel: "A", crop: [100, 100, 300, 200] as [number, number, number, number], alt: "坐标图" }] };
    const result = applyPdfFigureRepair(source, page, JSON.stringify({ updates: [{ id: "figure_1", prefixMask: [105, 120, 125, 140] }] }));
    expect(result.figures[0]).toMatchObject({ crop: source.figures[0].crop, prefixMask: [105, 120, 20, 20] });
    expect(result.markdown).toBe(source.markdown);
    expect(source.figures[0]).not.toHaveProperty("prefixMask");
    // Re-cropped later: the mask stays while the letter is still at the crop's edge, and goes once the crop has left it.
    const taller = applyPdfFigureRepair(result, page, JSON.stringify({ updates: [{ id: "figure_1", crop: [100, 100, 400, 320] }] }));
    expect(taller.figures[0]).toMatchObject({ crop: [100, 100, 300, 220], prefixMask: [105, 120, 20, 20] });
    const moved = applyPdfFigureRepair(result, page, JSON.stringify({ updates: [{ id: "figure_1", crop: [150, 100, 400, 300] }] }));
    expect(moved.figures[0].crop).toEqual([150, 100, 250, 200]); expect(moved.figures[0]).not.toHaveProperty("prefixMask");
    expect(() => applyPdfFigureRepair({ ...source, figures: source.figures.map(({ optionLabel, ...figure }) => figure) }, page, JSON.stringify({ updates: [{ id: "figure_1", prefixMask: [105, 120, 125, 140] }] }))).toThrow("只有图形选项");
  });
  it.each(["图形选项未拆分：包含 A、B、C、D", "图注重复转录：人物名称已在图内，图后不应重复"])("rejects figure placement requiring transcription changes: %s", reason => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "1. 选图 [[figure_1]]", figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "表格" }] };
    vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason }]);
    return expect(assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal)).rejects.toThrow(reason);
  });
  it("keeps adjacent aligned panels of one question together while preserving text and other questions", () => {
    const source: ImportTranscript = { ...original, markdown: "1. 原题\n[[figure_1]]\n\n[[figure_2]]\n后文\n2. 下一题\n[[figure_3]]", figures: [
      { id: "figure_1", questionNumber: "1", crop: [100, 200, 250, 150], alt: "甲图" },
      { id: "figure_2", questionNumber: "1", crop: [400, 180, 250, 190], alt: "乙图" },
      { id: "figure_3", questionNumber: "2", crop: [700, 200, 200, 150], alt: "下一题图" }
    ] };
    const result = groupAdjacentPdfFigures(source, unit);
    expect(result.figures).toHaveLength(2);
    expect(result.figures[0]).toMatchObject({ crop: [100, 180, 550, 190], alt: "甲图、乙图", questionNumber: "1" });
    expect(result.markdown.replace(/\[\[figure_\d+\]\]/g, "")).toBe(source.markdown.replace(/\[\[figure_\d+\]\]/g, ""));
    expect(groupAdjacentPdfFigures({ ...source, figures: source.figures.map(figure => ({ ...figure, optionLabel: "A" as const })) }, unit).figures).toHaveLength(3);
    expect(groupAdjacentPdfFigures({ ...source, markdown: source.markdown.replace("\n\n[[figure_2]]", "\n独立正文\n[[figure_2]]") }, unit).figures).toHaveLength(3);
    expect(source.figures).toHaveLength(3);
  });
  it("coalesces repaired duplicate continuation figures without removing separate placements", () => {
    const source = { ...original, markdown: "[[figure_1]]\n[[figure_2]]\n4. 下一题", figures: [
      { id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "续页图" },
      { id: "figure_2", crop: [101, 100, 200, 100] as [number, number, number, number], alt: "续页候选" }
    ] };
    const result = groupAdjacentPdfFigures(source, unit);
    expect(result.figures).toHaveLength(1);
    expect(result.figures[0].crop).toEqual([100, 100, 201, 100]);
    expect(result.markdown).toBe("[[figure_1]]\n\n4. 下一题");
    // A continuation's printed owner can be absent while a second detection
    // guesses a different number; identical adjacent pixels are still one image.
    expect(groupAdjacentPdfFigures({ ...source, figures: [source.figures[0], { ...source.figures[1], questionNumber: "6" }] }, unit).figures).toHaveLength(1);
    expect(groupAdjacentPdfFigures({ ...source, markdown: source.markdown.replace("\n[[figure_2]]", "\n独立题干\n[[figure_2]]") }, unit).figures).toHaveLength(2);
    expect(groupAdjacentPdfFigures({ ...source, figures: [source.figures[0], { ...source.figures[1], crop: [350, 100, 200, 100] }] }, unit).figures).toHaveLength(2);
    expect(source.figures).toHaveLength(2);
  });
  it("repairs against marked source context with exact page pixels without saving the inspection overlay", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "1. 原题 [[figure_1]]", figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "原图" }] };
    vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify({ updates: [{ id: "figure_1", pixelCrop: [90, 140, 310, 280] }] }));
    const result = await repairPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, "右边切字", new AbortController().signal);
    expect(result.figures[0].crop).toEqual([90, 100, 220, 100]);
    expect(result.markdown).toBe(source.markdown);
    expect(result.figures[0].assetId).toBeUndefined();
    const call = vi.mocked(runImportAgent).mock.calls.at(-1)!;
    expect(JSON.parse(call[1]).cropContexts[0]).toMatchObject({ figureId: "figure_1", pagePixelSize: { width: 1000, height: 1400 }, contextPixelRect: { x: 76, y: 76 } });
    expect(call[2].some(image => image.id === "context_figure_1")).toBe(true);
    expect(page.images).toHaveLength(1);
    expect(() => applyPdfFigureRepair(source, page, JSON.stringify({ updates: [{ id: "figure_1", pixelCrop: [-1, 140, 310, 280] }] }))).toThrow("超出原稿");
  });
  it("crops selected source components precisely without an adjacent option prefix", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "1. 原题\nA. [[figure_1]]", figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "选项图", questionNumber: "1", optionLabel: "A" }] };
    const pixels = new Uint8Array(1000 * 1400 * 4).fill(255);
    const ink = (x: number, y: number) => pixels.fill(0, (y * 1000 + x) * 4, (y * 1000 + x) * 4 + 3);
    for (let x = 150; x <= 280; x++) { ink(x, 110); ink(x, 190); }
    for (let y = 110; y <= 190; y++) { ink(150, y); ink(280, y); }
    for (let y = 140; y < 155; y++) ink(110, y);
    vi.mocked(importCropRect).mockReturnValueOnce({ image: { toBitmap: () => pixels } as any, rect: { x: 100, y: 100, width: 200, height: 100 }, size: { width: 1000, height: 1400 } });
    vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify({ updates: [{ id: "figure_1", componentIds: [1] }] }));
    const result = await repairPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, "裁片包含独立选项前缀", new AbortController().signal);
    expect(result.figures[0].crop?.[0]).toBe(146);
    expect(result.figures[0].crop?.[2]).toBe(139);
    expect(result.markdown).toBe(source.markdown);
    expect(source.figures[0].crop).toEqual([100, 100, 200, 100]);
  });
  it("erases the strokes of a neighbor printed into the crop when the repair names them, never most of the figure", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "17. 如图\n[[figure_1]]", figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "第17题图", questionNumber: "17" }] };
    const pixels = new Uint8Array(1000 * 1400 * 4).fill(255);
    const ink = (x: number, y: number) => pixels.fill(0, (y * 1000 + x) * 4, (y * 1000 + x) * 4 + 3);
    // The figure, and the next figure's label and line printed into its crop.
    for (let x = 150; x <= 280; x++) { ink(x, 110); ink(x, 190); }
    for (let y = 110; y <= 190; y++) { ink(150, y); ink(280, y); }
    for (let y = 150; y < 157; y++) for (let x = 285; x < 291; x++) ink(x, y);
    for (let y = 170; y <= 260; y++) ink(295, y);
    const fallback = vi.mocked(importCropRect).getMockImplementation()!;
    vi.mocked(importCropRect).mockImplementation(() => ({ image: { toBitmap: () => pixels } as any, rect: { x: 100, y: 100, width: 200, height: 100 }, size: { width: 1000, height: 1400 } }));
    try {
      const credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, reason = "实际题图核对：figure_1: 右边缘混入邻题第18题的 B' 标注及斜线";
      vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify({ updates: [{ id: "figure_1", eraseComponentIds: [2, 3] }] }));
      const result = await repairPdfTranscriptFigures(credentials, source, page, reason, new AbortController().signal);
      // The strokes are kept as one pixel of each, found again on the page wherever the crop goes.
      expect(result.figures[0]).toMatchObject({ crop: [100, 100, 200, 100], eraseInk: [[295, 170], [285, 150]] });
      const sent = JSON.parse(vi.mocked(runImportAgent).mock.calls.at(-1)![1]);
      expect(sent.cropContexts[0].components.map((component: { inkPixels: number }) => component.inkPixels)).toEqual([420, 91, 42]);
      expect(JSON.stringify(sent)).not.toContain("seed");
      vi.mocked(runImportAgent).mockResolvedValueOnce(JSON.stringify({ updates: [{ id: "figure_1", eraseComponentIds: [1] }] }));
      await expect(repairPdfTranscriptFigures(credentials, source, page, reason, new AbortController().signal)).rejects.toThrow("大部分");
    } finally { vi.mocked(importCropRect).mockImplementation(fallback); }
  });
  it("checks each crop against its own erasures, including a stroke crossing adjacent figures", () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const size = { width: 120, height: 60 }, pixels = new Uint8Array(size.width * size.height * 4).fill(255);
    for (let x = 15; x < 105; x++) pixels.fill(0, (30 * size.width + x) * 4, (30 * size.width + x) * 4 + 3);
    const source: ImportTranscript = { ...original, figures: [
      { id: "left", alt: "左图", crop: [10, 10, 30, 40] },
      { id: "middle", alt: "中图", crop: [45, 10, 30, 40], eraseInk: [[55, 30]] },
      { id: "right", alt: "右图", crop: [80, 10, 30, 40] }
    ] };
    const previous = vi.mocked(importCropRect).getMockImplementation()!;
    vi.mocked(importCropRect).mockImplementation((_url, [x, y, width, height]) => ({ image: { toBitmap: () => pixels }, rect: { x, y, width, height }, size }) as never);
    try {
      expect(inspectPdfTranscriptFigures(source, page).map(issue => issue.id)).toEqual(["left", "right"]);
      expect(inspectPdfTranscriptFigures({ ...source, figures: [...source.figures].reverse() }, page).map(issue => issue.id)).toEqual(["right", "left"]);
    } finally { vi.mocked(importCropRect).mockImplementation(previous); }
  });
  it("tells the check which crops had a neighbor's strokes erased, without the page pixels", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, markdown: "17. 如图\n[[figure_1]]", figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "第17题图", eraseInk: [[295, 170]] as [number, number][] }] };
    vi.mocked(auditImportContent).mockClear();
    await assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal);
    const checked = (vi.mocked(auditImportContent).mock.calls.at(-1)![2].context as { figures: Record<string, unknown>[] }).figures[0];
    expect(checked).toMatchObject({ id: "figure_1", erasedStrokes: true });
    expect(checked.eraseInk).toBeUndefined();
  });
  it("rejects a crop crossing source strokes even when a model would approve its clipped labels", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "坐标图" }] };
    vi.mocked(cutCropEdges).mockReturnValueOnce(["left"]);
    await expect(assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal)).rejects.toThrow("left 边穿过原稿的深色笔画");
  });
  it("asks once to move an edge crossing strokes, then accepts a crop the audit finds complete", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "坐标图" }] };
    const audited = new Set<string>(), credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" };
    vi.mocked(cutCropEdges).mockReturnValue(["bottom"]);
    try {
      await expect(assertPdfTranscriptFigures(credentials, source, page, new AbortController().signal, undefined, audited)).rejects.toThrow("bottom 边穿过原稿的深色笔画");
      const moved = { ...source, figures: [{ ...source.figures[0], crop: [100, 100, 200, 96] as [number, number, number, number] }] };
      await expect(assertPdfTranscriptFigures(credentials, moved, page, new AbortController().signal, undefined, audited)).resolves.toMatchObject({ figures: moved.figures });
    } finally { vi.mocked(cutCropEdges).mockReset().mockReturnValue([]); }
  });
  it("reports a wrong content type before wasting repairs on its clipped borders", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = { ...original, figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "原图" }] };
    vi.mocked(cutCropEdges).mockReturnValueOnce(["left"]);
    vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason: "图文类型不符：这是表格" }]);
    await expect(assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal)).rejects.toThrow(/^图文类型不符/);
  });
  it("tells the pixel check which figures are image objects of the original PDF", async () => {
    const image = (id: string, pageBounds: [number, number, number, number]) => ({ id, dataUrl: "data:image/png;base64,Y3JvcA==", widthPt: 100, heightPt: 40, pageBounds });
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }, image("pdf_image_12_3", [100, 300, 400, 60]), image("pdf_candidate_12_1", [100, 500, 300, 40])] };
    const box = (crop: number[]) => ({ id: "figure_1", alt: "反应式", crop: crop as [number, number, number, number] });
    expect(embeddedPdfImage({ id: "figure_1", alt: "反应式", assetId: "pdf_image_12_3" }, page)).toBe(true);
    expect(embeddedPdfImage(box([90, 290, 420, 80]), page)).toBe(true);
    expect(embeddedPdfImage(box([90, 290, 420, 300]), page)).toBe(false);
    expect(embeddedPdfImage(box([200, 300, 300, 60]), page)).toBe(false);
    expect(embeddedPdfImage({ id: "figure_1", alt: "文字", assetId: "pdf_candidate_12_1" }, page)).toBe(false);
    vi.mocked(auditImportContent).mockClear().mockResolvedValueOnce([]);
    await assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, { ...original, figures: [box([90, 290, 420, 80])] }, page, new AbortController().signal);
    expect(vi.mocked(auditImportContent).mock.calls[0][2].context).toMatchObject({ figures: [{ id: "figure_1", embedded: true }] });
  });
  it("checks an unmentioned reading illustration and inserts it after the corresponding source paragraph", async () => {
    const page = { ...unit, page: 1, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }, { id: "candidate", dataUrl: "data:image/png;base64,Y3JvcA==", widthPt: 100, heightPt: 100 }] };
    const source = { ...original, markdown: "Read the story.\n\nA fox lived in a forest.\n\n1. A. fox B. dog" };
    vi.mocked(runImportAgent).mockReset().mockResolvedValueOnce(JSON.stringify({ figures: [{ ref: "line_3", crop: [600, 100, 800, 300], alt: "狐狸插画" }] }))
      .mockResolvedValueOnce('{"checks":[{"id":"figure_1","containsFigure":true}]}');
    const result = await checkPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal);
    expect(result.figures).toHaveLength(1);
    expect(result.markdown.indexOf("[[figure_1]]")).toBeGreaterThan(result.markdown.indexOf("forest."));
    expect(result.markdown.indexOf("[[figure_1]]")).toBeLessThan(result.markdown.indexOf("1. A."));
    expect(result.markdown.replace(/\n\[\[figure_1\]\]\n/, "")).toBe(source.markdown);
  });
  it("accepts an omitted empty repair list while still validating every changed crop", () => {
    const source = { ...original, markdown: "18. 原题。\n[[figure_1]]", figures: [{ id: "figure_1", crop: [10, 10, 100, 100] as [number, number, number, number], alt: "原图" }] };
    const result = applyPdfFigureRepair(source, unit, JSON.stringify({ updates: [{ id: "figure_1", crop: [100, 200, 400, 300] }] }));
    expect(result.figures[0].crop).toEqual([100, 200, 300, 100]);
    expect(result.markdown).toBe(source.markdown);
    const added = applyPdfFigureRepair(source, unit, JSON.stringify({ additions: [{ afterRef: "line_2", crop: [500, 200, 700, 300], alt: "另一图" }] }));
    expect(added.figures).toHaveLength(2);
    expect(() => applyPdfFigureRepair(source, unit, '{"updates":{}}')).toThrow("不完整");
    expect(() => applyPdfFigureRepair(source, unit, '{}')).toThrow("不完整");
  });
  it("rejects reselecting the same incomplete figure instead of spending another audit on unchanged pixels", () => {
    const source = { ...original, markdown: "18. 原题。\n[[figure_1]]", figures: [{ id: "figure_1", crop: [100, 200, 300, 100] as [number, number, number, number], alt: "原图" }] };
    expect(() => applyPdfFigureRepair(source, unit, JSON.stringify({ updates: [{ id: "figure_1", crop: [100, 200, 400, 300] }], additions: [] }))).toThrow("没有改变当前裁片");
    const candidate = { ...source, figures: [{ id: "figure_1", assetId: "candidate", alt: "原图" }] };
    expect(() => applyPdfFigureRepair(candidate, unit, JSON.stringify({ updates: [{ id: "figure_1", assetId: "candidate" }], additions: [] }))).toThrow("没有改变当前裁片");
  });
  it("does not duplicate an existing drawing to satisfy a reference from the preceding question", () => {
    const source = { ...original, markdown: "18. 如图，续题。\n19. 新题。\n[[figure_1]]", figures: [{ id: "figure_1", crop: [90, 280, 354, 210] as [number, number, number, number], alt: "新题配图", questionNumber: "19" }] };
    const result = applyPdfFigureCheck(source, unit, JSON.stringify({ figures: [{ ref: "scope_1", crop: [100, 275, 550, 500], alt: "新题配图", questionNumber: "19" }] }));
    expect(result.figures).toHaveLength(1);
    expect(result.markdown).toBe(source.markdown);
  });
  it("repairs only figure pixels and inserts a missing figure at a fixed source line", () => {
    const source = { ...original, markdown: "18. 如图，求 $x^2$。\n[[figure_1]]\n解析中的配图：\n19. 下一题。", figures: [{ id: "figure_1", crop: [10, 10, 100, 100] as [number, number, number, number], alt: "原图" }] };
    const result = applyPdfFigureRepair(source, unit, JSON.stringify({ updates: [{ id: "figure_1", crop: [100, 200, 300, 400] }], additions: [{ afterRef: "line_3", crop: [400, 200, 600, 400], alt: "解析图" }] }));
    expect(result.figures[0].crop).toEqual([100, 200, 200, 200]);
    expect(result.markdown.replace(/\n\[\[figure_2\]\]\n/, "")).toBe(source.markdown);
    expect(result.markdown.indexOf("[[figure_2]]")).toBeLessThan(result.markdown.indexOf("19."));
    expect(source.figures[0].crop).toEqual([10, 10, 100, 100]);
    expect(() => applyPdfFigureRepair(source, unit, '{"updates":[],"additions":[{"afterRef":"missing","crop":[1,2,3,4],"alt":"图"}]}')).toThrow("原文位置");
  });
  it("rejects a clipped option in the focused pixel audit", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const transcript = { ...original, figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "选项图", optionLabel: "A" }] };
    vi.mocked(runImportAgent).mockReset();
    vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason: "右侧边线被截断" }]);
    await expect(assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, transcript, page, new AbortController().signal)).rejects.toThrow("右侧边线被截断");
    expect(vi.mocked(auditImportContent).mock.calls[0][2].images.map(image => image.id)).toEqual(["figure_1", "source_figure_1"]);
  });
  it("reuses only successful checks of unchanged pixels and source context during crop repair", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source: ImportTranscript = { ...original, figures: [1, 2].map(index => ({ id: `figure_${index}`, crop: [index * 100, 100, 80, 100], alt: "原图" })) };
    vi.mocked(runImportAgent).mockReset().mockResolvedValue(JSON.stringify({ checks: source.figures.map(figure => ({ id: figure.id, valid: true, reason: "", optionLabels: [] })), missing: [] }));
    vi.mocked(auditImportContent).mockClear().mockResolvedValueOnce([{ id: "figure_2", reason: "右边缺少单位" }]);
    const credentials = { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, checked = new Set<string>(), signal = new AbortController().signal;
    await expect(assertPdfTranscriptFigures(credentials, source, page, signal, undefined, checked)).rejects.toThrow("缺少单位");
    source.figures[1].crop![2] += 10;
    await assertPdfTranscriptFigures(credentials, source, page, signal, undefined, checked);
    expect(vi.mocked(auditImportContent).mock.calls.at(-1)![2].ids).toEqual(["figure_2"]);
    source.figures[0].optionLabel = "A";
    await assertPdfTranscriptFigures(credentials, source, page, signal, undefined, checked);
    expect(vi.mocked(auditImportContent).mock.calls.at(-1)![2].ids).toEqual(["figure_1"]);
    page.images[0].dataUrl = "data:image/png;base64,Y2hhbmdlZA==";
    await assertPdfTranscriptFigures(credentials, source, page, signal, undefined, checked);
    expect(vi.mocked(auditImportContent).mock.calls.at(-1)![2].ids).toEqual(["figure_1", "figure_2"]);
    vi.mocked(auditImportContent).mockClear();
  });
  it("rejects valid rectangles when actual crop pixels or source figures are incomplete", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const transcript = { ...original, figures: [{ id: "figure_1", crop: [100, 100, 200, 100] as [number, number, number, number], alt: "坐标图" }] };
    vi.mocked(runImportAgent).mockReset();
    vi.mocked(auditImportContent).mockResolvedValueOnce([{ id: "figure_1", reason: "实际裁片只有题干文字" }]);
    await expect(assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, transcript, page, new AbortController().signal)).rejects.toThrow("实际裁片只有题干文字");
    expect(runImportAgent).not.toHaveBeenCalled();
  });
  it("rejects a proposed crop containing only stem text when the real figure is on another page", async () => {
    vi.mocked(runImportAgent).mockReset()
      .mockResolvedValueOnce(JSON.stringify({ figures: [{ ref: "scope_1", crop: [100, 700, 800, 900], alt: "图", questionNumber: "18" }] }))
      .mockResolvedValueOnce('{"checks":[{"id":"figure_1","containsFigure":false}]}');
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const result = await checkPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, original, page, new AbortController().signal);
    expect(result).toEqual(original);
    expect(vi.mocked(runImportAgent).mock.calls[1][2][0].dataUrl).toBe("data:image/png;base64,Y3JvcA==");
    expect(vi.mocked(runImportAgent).mock.calls[1][1]).not.toContain("三角形");
  });
  it("checks each numbered question independently and leaves ordinary prose alone", () => {
    expect(missingPdfFigureReferences(original.markdown)).toHaveLength(2);
    expect(missingPdfFigureReferences(original.markdown.replace("条件为", "[[figure_1]]\n条件为"))).toEqual(["19. 如图1，求抛物线的顶点。"]);
    expect(missingPdfFigureReferences("1. 求数值。\n2. Read the passage.")).toEqual([]);
  });
  it("preserves a leading continuation drawing without inventing its question number", () => {
    const result = applyPdfFigureCheck(original, unit, JSON.stringify({ figures: [{ ref: "page_start", crop: [100, 50, 400, 200], alt: "续页坐标图" }] }));
    expect(result.markdown.trimStart()).toMatch(/^\[\[figure_1\]\]/);
    expect(result.figures[0].questionNumber).toBeUndefined();
    expect(result.markdown).toContain(original.markdown);
  });
  it("adds source crops without rewriting formulas or losing existing figures", () => {
    const source = { ...original, markdown: "17. 已有图。\n[[figure_1]]\n" + original.markdown,
      figures: [{ id: "figure_1", crop: [10, 20, 100, 100] as [number, number, number, number], alt: "已有图", questionNumber: "17" }] };
    const before = structuredClone(source);
    const result = applyPdfFigureCheck(source, unit, JSON.stringify({ figures: [
      { ref: "scope_1", crop: [100, 100, 300, 200], alt: "三角形", questionNumber: "18" },
      { ref: "scope_2", crop: [100, 500, 800, 700], alt: "抛物线", questionNumber: "19" }
    ] }));
    expect(result.figures).toHaveLength(3);
    expect(result.figures[1].crop).toEqual([100, 100, 200, 100]);
    expect(result.markdown).toContain("$a=3$");
    expect(missingPdfFigureReferences(result.markdown)).toEqual([]);
    expect(source).toEqual(before);
  });
  it("accepts an absent figure on a continuation page and rejects unsafe additions", () => {
    expect(applyPdfFigureCheck(original, unit, '{"figures":[]}')).toEqual(original);
    for (const figure of [
      { ref: "unknown_scope", crop: [10, 20, 100, 200], alt: "图" },
      { ref: "scope_1", crop: [100, 100, 50, 200], alt: "图" }
    ]) expect(() => applyPdfFigureCheck(original, unit, JSON.stringify({ figures: [figure] }))).toThrow();
  });
  it("downgrades a misclassified duplicate-caption error on an answer line with blanks to a normal crop defect", async () => {
    const page = { ...unit, images: [{ id: unit.id, dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 }] };
    const source = {
      ...original,
      markdown: "年龄最大的标①。\n[[figure_1]]\n小红( ) 小兰( ) 小丽( )",
      figures: [{ id: "figure_1", crop: [100, 100, 300, 150] as [number, number, number, number], alt: "三人对话图" }]
    };
    vi.mocked(auditImportContent).mockResolvedValueOnce([{
      id: "figure_1",
      reason: "图注重复转录：小红( ) 小兰( ) 小丽( )；该行在裁片底边完整可见"
    }]);
    // Must throw as an ordinary crop defect ("实际题图核对：") rather than a fatal "图注重复转录：" full-page retry.
    await expect(assertPdfTranscriptFigures({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, source, page, new AbortController().signal))
      .rejects.toThrow(/^实际题图核对：figure_1: 实际裁片混入图外正文：/);
  });
});

describe("stray marks left after a figure repair", () => {
  it("tells a speck or a bracket's arc at the edge from a figure cut off or missing its labels", () => {
    expect(strayMarkFigureIssue("裁片右上边缘约x=95–108处混入小问“（1）”的左括号黑色残笔，应裁掉；卡通狗本体完整")).toBe(true);
    expect(strayMarkFigureIssue("实际裁片混入图外正文：（1）。缩回对应边缘以去掉正文，完整保留图形、单位及图内说明。")).toBe(true);
    expect(strayMarkFigureIssue("裁框 top、left 边穿过原稿的深色笔画，可能切断数字/标签或带入相邻文字残笔；请对照原图将边界移到空白处，保留完整图形和刻度。")).toBe(true);
    expect(strayMarkFigureIssue("裁片右边缘仅到第4列圆圈，第5列两个圆圈未裁入，图形右侧被截断")).toBe(false);
    expect(strayMarkFigureIssue("原稿周边实际可见的子图标注 (2) 未出现在实际裁片中，须保留这些标注。")).toBe(false);
    expect(strayMarkFigureIssue("实际裁片混入图外正文：2. 一共有几只小鸟？。缩回对应边缘以去掉正文，完整保留图形、单位及图内说明。")).toBe(false);
    expect(strayMarkFigureIssue("裁片顶部残留上方表格的黑色笔画；表格最右侧竖框线在裁片右边缘缺失")).toBe(false);
  });
});

describe("text the text layer places", () => {
  const lines = [{ text: "第 5 题图    第 6 题图", box: [100, 292, 400, 12] }, { text: "19．如图，则∠BGF=", box: [60, 330, 500, 14] }];
  it("tells a caption printed under the crop from one the crop reaches", () => {
    expect(printedAwayFromCrop(lines, [281, 172, 162, 96], "第6题图")).toBe(true);
    expect(printedAwayFromCrop(lines, [281, 172, 162, 124], "第6题图")).toBe(false);
    expect(printedAwayFromCrop(lines, [281, 172, 162, 96], "则∠BGF=")).toBe(true);
  });
  it("cannot tell without a line holding the text", () => {
    expect(printedAwayFromCrop(lines, [281, 172, 162, 96], "第7题图")).toBe(false);
    expect(printedAwayFromCrop([], [281, 172, 162, 96], "第6题图")).toBe(false);
  });
});
