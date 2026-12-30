import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentOptions } from "@earendil-works/pi-agent-core";
import { readChalkLeeArchive } from "@chalklee/format";
import { importAppearance, importText } from "../../shared/conversion/importDocument";
import { conversionStoppedByService, conversionUnfinished } from "../../shared/conversion/tasks";
import type { PreparedImport } from "../../shared/conversion/types";

let exercise: (options: AgentOptions, prompt: string) => Promise<void>;
let renderIssues: string[] = [], renders = 0;
let lastChecked: Uint8Array | undefined;
let onCheck: (() => void) | undefined;
const image = { getSize: () => ({ width: 1000, height: 1000 }), toBitmap: () => new Uint8Array(4000000).fill(255), crop: () => image,
  resize: () => image, toDataURL: () => "data:image/png;base64,aW1hZ2U=", toPNG: () => Buffer.from("image") };
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => image, createFromBuffer: () => image, createFromBitmap: () => image } }));
vi.mock("../settings/ai", () => ({ getAiCredentials: vi.fn() }));
vi.mock("./model", () => ({ IMPORT_PROMPT_VERSION: "legacy", importReviewModel: vi.fn(() => ({})), importReviewStream: () => undefined,
  reportImportCall: vi.fn(), importCallReporter: () => () => {}, runImportAgent: vi.fn() }));
vi.mock("./pdfNativeText", () => ({ checkPdfNativeText: vi.fn() }));
// Source-pixel corrections are tested independently; these tests exercise
// reference assembly with a fixed transcription and count its model calls.
vi.mock("./pdfTextFidelity", async importOriginal => ({ ...await importOriginal<typeof import("./pdfTextFidelity")>(),
  checkPdfTranscriptText: async (_credentials: unknown, transcript: unknown) => transcript }));
vi.mock("./tagging", () => ({ tagConvertedQuestions: async () => null, placeConversionTags: async () => {} }));
vi.mock("./previewHost", () => ({ ImportPreviewHost: class {
  async render() { renders++; return { pdf: Buffer.from("%PDF-test"), pageCount: 1, audit: { expected: {}, actual: {}, issues: [...renderIssues] } }; }
  async check(bytes: Uint8Array) {
    lastChecked = bytes; renders++; onCheck?.();
    return { pageCount: renders, audit: { expected: {}, actual: {}, issues: [...renderIssues] } };
  }
  async pages() { return { count: 1, images: [{ page: 1, dataUrl: "data:image/png;base64,aW1hZ2U=" }] }; }
  close() {}
} }));
vi.mock("@earendil-works/pi-agent-core", () => ({ Agent: class {
  state = { messages: [] }; constructor(private options: AgentOptions) {}
  subscribe() {} abort() {}
  async prompt(prompt: string) { await exercise(this.options, prompt); }
} }));
import { runImportAgent } from "./model";
import { getAiCredentials } from "../settings/ai";
import { checkPdfNativeText } from "./pdfNativeText";
import { importSingleDocument } from "./documentImport";
import { makeDocument } from "./replyBlocks";
import { wordSourceEntries } from "../../shared/conversion/wordSource";
import { assessAutonomousDraft, compileAutonomousDraft, newAutonomousDraft } from "./autonomous/state";
import { proofreadAutonomousDocument } from "./autonomous/run";
import { draftWithReferences } from "./referenceAgent";
import { collectSourceRefs as collectRefs } from "./referenceDraft";
import { BOOK_PAGES } from "./bookStructure";
import { assignPdfSourceRoles } from "./pdfReferenceSource";

const call = (options: AgentOptions, name: string, args: unknown = {}) => options.initialState!.tools!.find(tool => tool.name === name)!.execute("call", args) as Promise<any>;
const content = (result: any) => JSON.parse(result.content[0].text);
const next = (options: AgentOptions) => options.finishTurn!({} as any);
/**
 * The model's replies: the first organizes the paper, each later one repairs what was sent back; one given as a function
 * answers every request from its prompt. The prompts it was given.
 */
const planned = (...replies: (unknown[] | ((prompt: string) => unknown[]))[]) => {
  const recognize = vi.mocked(runImportAgent).getMockImplementation()!, prompts: string[] = [];
  let at = 0;
  vi.mocked(runImportAgent).mockImplementation(async (...args) => {
    if (args[6] !== "reference-plan" && args[6] !== "reference-plan-repair") return recognize(...args);
    prompts.push(String(args[1]));
    const reply = typeof replies[0] === "function" ? replies[0] : replies[at++];
    return JSON.stringify({ fragments: typeof reply === "function" ? reply(String(args[1])) : reply ?? [] });
  });
  return prompts;
};
const convert = (paper: PreparedImport = input) => importSingleDocument(root, paper, new AbortController().signal, () => {});
let root: string, input: PreparedImport;
beforeEach(async () => {
  vi.mocked(getAiCredentials).mockReset().mockResolvedValue({ model: "test", baseUrl: "https://example.invalid/v1", apiKey: "test-only" });
  root = await mkdtemp(path.join(tmpdir(), "chalklee-reference-import-"));
  const source = Buffer.from("immutable PDF");
  const sourcePath = path.join(root, "test.pdf"); await writeFile(sourcePath, source);
  input = { sourcePath, sourceHash: createHash("sha256").update(source).digest("hex"), page: importAppearance().page, warnings: [],
    units: [1, 2].map(page => ({ id: `page_${page}`, page, label: `第${page}页`, blocks: [], images: [{ id: `page_${page}`, dataUrl: image.toDataURL(), widthPt: 600, heightPt: 800 }] })) };
  input.units[0].pdfText = { candidate: true, reason: "原生文字", lines: [], omittedMargins: [], blocks: [
    { type: "heading", attrs: { id: "pdf_title", level: 2 }, content: [{ type: "text", text: "一、解答题" }] },
    { type: "paragraph", attrs: { id: "pdf_stem" }, content: [{ type: "text", text: "1. 已知 " }, { type: "mathInline", attrs: { latex: "a-b" } }] }
  ] };
  vi.mocked(checkPdfNativeText).mockReset().mockImplementation(async (_credentials, unit) => ({ useNative: unit.page === 1, reason: unit.page === 1 ? "原文完整" : "使用视觉识别" }));
  vi.mocked(runImportAgent).mockReset().mockImplementation(async (_credentials, _prompt, _images, _signal, _system, _observe, stage) => stage === "transcribe"
    ? JSON.stringify({ markdown: "续页条件 $x^2$。\n\n2. 原稿第二题。\n\n参考答案\n\n1. 结果为 $a-b$。", figures: [], uncertainties: [], warnings: [] })
    : stage === "reference-plan" ? '{"fragments":[],"corrections":[]}' : '{"status":"pass","issues":[]}');
  renders = 0; renderIssues = []; lastChecked = undefined; onCheck = undefined;
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const section = { key: "section", blocks: [
  { ref: "pdf_title" },
  { type: "question", number: "1", kind: "free-response", stem: [{ ref: "pdf_stem", stripPrefix: "1." }, { ref: "page_2_source_1", join: true }] },
  { type: "question", number: "2", kind: "free-response", stem: [{ ref: "page_2_source_2", stripPrefix: "2." }] },
  { ref: "page_2_source_3" },
  { type: "answerEntry", number: "1", answer: [{ ref: "page_2_source_4", stripPrefix: "1." }] }
] };

describe("shared reference conversion", () => {
  it("removes verified running titles without joining them to the proof or dropping the same words in the body", () => {
    const title = "代数专题练习册";
    const paragraph = (id: string, text: string) => ({ type: "paragraph" as const, attrs: { id }, content: [{ type: "text" as const, text }] });
    input.units = [1, 2, 3, 4, 5, 6].map(page => ({
      id: "p" + page, label: String(page), page, nativeReferences: true, images: [],
      blocks: [paragraph("h" + page, page === 1 ? "第一册" : title), paragraph("t" + page, "正文" + page)],
      sourceBoxes: page === 5 ? undefined : { ["h" + page]: [20, page === 6 ? 220 : 24, 230, 20] }
    }));
    const draft = { ...newAutonomousDraft(), fragments: input.units.map(({ id, page }, index) => ({
      key: id, order: index + 1, unitIds: [id], warnings: [], continuesPrevious: false,
      blocks: [{ ref: "h" + page }, { ref: "t" + page, ...(page === 3 ? { join: true } : {}) }]
    })) };
    const original = structuredClone(draft);
    const compile = () => compileAutonomousDraft(input, makeDocument("讲义", input, "test.pdf"), draft).document;
    const document = compile();
    expect(document.content.content.map(importText)).toEqual(["第一册", "正文1", "正文2", "正文3", "正文4", "正文5", title, "正文6"]);
    expect(document.provenance?.anchors?.find(anchor => anchor.nodeId === document.content.content[3].attrs.id)?.locator).toMatchObject({ page: 3 });
    expect(draft).toEqual(original);
    input.units[3].sourceBoxes = undefined;
    expect(importText(compile().content).split(title)).toHaveLength(6);
    input.units[0].blocks[0] = paragraph("h1", title);
    expect(compile().content.content.slice(-2).map(importText)).toEqual([title, "正文6"]);
  });

  it.each(["doc", "docx", "pdf", "markdown"])("combines a solved copy through the shared %s compiler while accounting for every source", extension => {
    const paragraph = (id: string, text: string, latex?: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }, ...(latex ? [{ type: "mathInline", attrs: { latex } }] : [])] });
    input.sourcePath = `paper.${extension}`;
    input.units = [{ id: "part_1", label: "试卷及解析", nativeReferences: true, images: [], blocks: [paragraph("original", "1. 计算 ", "x^2"), paragraph("repeated", "1. 计算 ", "x^2"), paragraph("answer", "【答案】原稿答案")], sourceRoles: { answer: "answer" }, sourceQuestionNumbers: { original: "1", repeated: "1", answer: "1" } }];
    const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [{ unitId: "part_1", fragmentKeys: ["paper"], questionNumbers: ["1"], note: "原题与解析版已核对" }], fragments: [{ key: "paper", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [
      { type: "question", number: "1", kind: "solution", stem: [{ ref: "original", stripPrefix: "1." }] },
      { type: "question", number: "1", kind: "solution", answerFor: "original", stem: [{ ref: "repeated", stripPrefix: "1." }], answer: [{ ref: "answer", stripPrefix: "【答案】" }] }
    ] }] };
    const compiled = compileAutonomousDraft(input, makeDocument("试卷", input, `original.${extension}`), draft);
    expect(compiled.summary).toMatchObject({ mainQuestions: ["1"], formulas: 1 });
    expect(compiled.answers).toMatchObject({ matched: 1, unmatched: 0 });
    expect(assessAutonomousDraft(input, draft, compiled)).toEqual([]);
    expect(importText(compiled.document.content)).toContain("原稿答案");
    const omitted = structuredClone(draft); omitted.fragments[0].blocks.pop();
    const incomplete = compileAutonomousDraft(input, makeDocument("试卷", input, `original.${extension}`), omitted);
    expect(assessAutonomousDraft(input, omitted, incomplete).join()).toContain("必须恰好引用一次");
  });
  it("leaves no space where a number was, and keeps a line to write on after one", () => {
    const text = (value: string, underlined = false): any => ({ type: "text", text: value, ...(underlined ? { marks: [{ type: "underline" }] } : {}) });
    const stem = (...content: any[]) => {
      input.units = [{ id: "part_1", label: "试卷", nativeReferences: true, images: [], blocks: [{ type: "paragraph", attrs: { id: "stem" }, content }] }];
      const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "paper", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [
        { type: "question", number: "1", kind: "free-response", stem: [{ ref: "stem", stripPrefix: "1." }] }] }] };
      return (compileAutonomousDraft(input, makeDocument("试卷", input, "original.pdf"), draft as any).document.content.content[0] as any).content[0].content[0].content;
    };
    expect(stem(text("1. \u3000下列"), text(" 各数"))).toMatchObject([{ text: "下列" }, { text: " 各数" }]);
    expect(stem(text("1."), text("  下列", false), text("各数"))[0].text).toBe("下列");
    expect(stem(text("1. "), { type: "mathInline", attrs: { latex: "x" } }).map((node: any) => node.type)).toEqual(["mathInline"]);
    expect(stem(text("1."), text("   ", true), text("是偶数"))[0]).toMatchObject({ text: "   ", marks: [{ type: "underline" }] });
  });
  it("starts a question with its words where its number is on a line of its own, but not with a figure's name or a choice", () => {
    const firstLines = (...lines: string[]) => {
      const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
      input.units = [{ id: "part_1", label: "试卷", nativeReferences: true, images: [], blocks: [paragraph("number", "8."), ...lines.map((text, index) => paragraph(`line_${index}`, text))] }];
      const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], fragments: [{ key: "paper", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [
        { type: "question", number: "8", kind: "free-response", stem: [{ ref: "number", stripPrefix: "8." }, ...lines.map((_, index) => ({ ref: `line_${index}` }))] }] }] };
      return (compileAutonomousDraft(input, makeDocument("试卷", input, "original.pdf"), draft as any).document.content.content[0] as any).content[0].content.map(importText);
    };
    expect(firstLines("舟行江上，请简要分析。", "第二段。")).toEqual(["舟行江上，请简要分析。", "第二段。"]);
    expect(firstLines("《九章算术》中有一道题。")).toEqual(["《九章算术》中有一道题。"]);
    expect(firstLines("图15-3", "第二段。")).toEqual(["", "图15-3", "第二段。"]);
    expect(firstLines("(A) 甲比乙大", "(B) 乙比甲大")).toEqual(["", "(A) 甲比乙大", "(B) 乙比甲大"]);
  });
  it.each([{ stripPrefix: "【解析】" }, {}])("starts the analysis with its content when 【解析】 is printed on its own line (%j)", label => {
    const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    input.sourcePath = "paper.docx";
    input.units = [{ id: "part_1", label: "试卷及解析", nativeReferences: true, images: [], blocks: [paragraph("stem", "1. 计算 1+1"), paragraph("answer", "【答案】2"), paragraph("label", "【解析】"), paragraph("detail", "因为 1+1=2，所以结果为 2。")],
      sourceRoles: { answer: "answer", label: "analysis", detail: "analysis" }, sourceQuestionNumbers: { stem: "1", answer: "1", label: "1", detail: "1" } }];
    const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [{ unitId: "part_1", fragmentKeys: ["paper"], questionNumbers: ["1"], note: "已核对" }], fragments: [{ key: "paper", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [
      { type: "question", number: "1", kind: "free-response", stem: [{ ref: "stem", stripPrefix: "1." }], answer: [{ ref: "answer", stripPrefix: "【答案】" }], analysis: [{ ref: "label", ...label }, { ref: "detail" }] }
    ] }] };
    const compiled = compileAutonomousDraft(input, makeDocument("试卷", input, "original.docx"), draft);
    const analysis = (compiled.document.content.content[0] as any).content.find((region: any) => region.type === "questionAnalysis");
    expect(analysis.content).toHaveLength(1);
    expect(importText(analysis)).toBe("因为 1+1=2，所以结果为 2。");
    expect(assessAutonomousDraft(input, draft, compiled)).toEqual([]);
  });
  it("does not deliver an answer booklet as loose answers without questions", () => {
    const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    input.sourcePath = "key.pdf";
    const numbers = ["1", "2", "3"];
    input.units = [{ id: "part_1", label: "答案", nativeReferences: true, images: [], blocks: numbers.flatMap(number => [paragraph(`n${number}`, `${number}.`), paragraph(`a${number}`, "【答案】A"), paragraph(`d${number}`, "【 详 解 】A 正确，故选 A。")]),
      sourceRoles: Object.fromEntries(numbers.flatMap(number => [[`a${number}`, "answer"], [`d${number}`, "analysis"]])), sourceQuestionNumbers: Object.fromEntries(numbers.flatMap(number => ["n", "a", "d"].map(kind => [`${kind}${number}`, number]))) } as any];
    const loose = numbers.flatMap(number => [{ ref: `n${number}` }, { type: "answerEntry", number, answer: [{ ref: `a${number}`, stripPrefix: "【答案】" }], analysis: [{ ref: `d${number}`, stripPrefix: "【 详 解 】" }] }]);
    const questions = numbers.map(number => ({ type: "question", number, kind: "choice", stem: [{ ref: `n${number}`, stripPrefix: `${number}.` }], answer: [{ ref: `a${number}`, stripPrefix: "【答案】" }], analysis: [{ ref: `d${number}`, stripPrefix: "【 详 解 】" }] }));
    for (const [blocks, blocked] of [[loose, true], [questions, false]] as const) {
      const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [{ unitId: "part_1", fragmentKeys: ["key"], questionNumbers: blocked ? [] : numbers, note: "已核对" }], fragments: [{ key: "key", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: blocks as any[] }] };
      const compiled = compileAutonomousDraft(input, makeDocument("答案", input, "original.pdf"), draft);
      const issues = assessAutonomousDraft(input, draft, compiled).join();
      if (blocked) expect(issues).toContain("整份文档没有建立任何题目，3 个答案无处关联");
      else expect(issues).not.toContain("没有建立任何题目");
    }
  });
  it("accepts bare answer and analysis labels left out or left outside, since they hold nothing", () => {
    const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    input.sourcePath = "paper.docx";
    input.units = [{ id: "part_1", label: "试卷", nativeReferences: true, images: [], blocks: [paragraph("q", "1. 选择正确的词。"), paragraph("label", "【答案】"), paragraph("a", "1. B"), paragraph("bare", "【解析】"), paragraph("intro", "【导语】本文讲述一个故事。")],
      sourceRoles: { q: "body" as const, label: "heading" as const, a: "answer" as const, bare: "analysis" as const, intro: "analysis" as const }, sourceQuestionNumbers: { q: "1", a: "1", bare: "1" } }];
    const draft = (labels: any[]) => ({ ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [{ unitId: "part_1", fragmentKeys: ["q"], questionNumbers: ["1"], note: "已核对" }], fragments: [{ key: "q", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [],
      blocks: [{ type: "question", number: "1", kind: "free-response", stem: [{ ref: "q", stripPrefix: "1." }], answer: [{ ref: "a", stripPrefix: "1." }], analysis: [{ ref: "intro", stripPrefix: "【导语】" }] }, ...labels] }] });
    for (const labels of [[{ ref: "label", omit: true }, { ref: "bare", omit: true }], [{ ref: "label" }, { ref: "bare" }]]) {
      const value = draft(labels);
      const compiled = compileAutonomousDraft(input, makeDocument("试卷", input, "paper.docx"), value);
      expect(assessAutonomousDraft(input, value, compiled)).toEqual([]);
      expect(importText(compiled.document.content)).not.toContain("【");
    }
  });
  it("keeps a paragraph marked to join when nothing in its region comes before it", () => {
    const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    input.sourcePath = "paper.docx";
    input.units = [{ id: "part_1", label: "试卷", nativeReferences: true, images: [], blocks: [paragraph("q", "1. 计算 1+1"), paragraph("tail", "的值。")], sourceQuestionNumbers: { q: "1", tail: "1" } }];
    const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [], fragments: [{ key: "q", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [],
      blocks: [{ type: "question", number: "1", kind: "free-response", stem: [{ ref: "q", stripPrefix: "1.", join: true }, { ref: "tail", join: true }] }] }] };
    const compiled = compileAutonomousDraft(input, makeDocument("试卷", input, "paper.docx"), draft);
    expect(importText(compiled.document.content).replace(/\s/g, "")).toBe("计算1+1的值。");
  });
  it("asks about a passage left outside the questions printed right after it", () => {
    const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    input.sourcePath = "paper.docx";
    input.units = [{ id: "part_1", label: "试卷", nativeReferences: true, images: [], blocks: [paragraph("p1", "A paralyzed patient can talk again."), paragraph("p2", "How does a BCI work?"),
      paragraph("p3", "There are two main types."), paragraph("q21", "21. What is a BCI?"), paragraph("q22", "22. Why is it useful?")], sourceQuestionNumbers: { q21: "21", q22: "22" } }];
    const draft = (blocks: any[]) => ({ ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [], fragments: [{ key: "c", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks }] });
    const questions = [{ type: "question", number: "21", kind: "free-response", stem: [{ ref: "q21", stripPrefix: "21." }] }, { type: "question", number: "22", kind: "free-response", stem: [{ ref: "q22", stripPrefix: "22." }] }];
    const issues = (value: any) => assessAutonomousDraft(input, value, compileAutonomousDraft(input, makeDocument("试卷", input, "paper.docx"), value)).join("\n");
    expect(issues(draft([{ ref: "p1" }, { ref: "p2" }, { ref: "p3" }, ...questions]))).toContain("第21–22题前有 3 段正文不在任何题目中");
    expect(issues(draft([{ type: "questionGroup", number: "", kind: "reading", material: [{ ref: "p1" }, { ref: "p2" }, { ref: "p3" }], questions }]))).not.toContain("不在任何题目中");
  });
  it("requires a labelled analysis line but only asks about an unmarked line that merely follows one", () => {
    const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    input.sourcePath = "paper.docx";
    // The next question's number was not recognised, so its stem carries on as analysis.
    input.units = [{ id: "part_1", label: "试卷及解析", nativeReferences: true, images: [], blocks: [paragraph("stem", "1. 计算 1+1"), paragraph("label", "解析：因为 1+1=2，"), paragraph("tail", "故结果为 2。"), paragraph("next", "(2) 若 x=2，求 x+1。")],
      sourceRoles: { label: "analysis", tail: "analysis", next: "analysis" }, sourceQuestionNumbers: { stem: "1", label: "1", tail: "1" } }];
    const draft = (analysis: string[], rest: string[]) => ({ ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [{ unitId: "part_1", fragmentKeys: ["paper"], questionNumbers: ["1"], note: "已核对" }], fragments: [{ key: "paper", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [
      { type: "question", number: "1", kind: "free-response", stem: [{ ref: "stem", stripPrefix: "1." }], ...(analysis.length ? { analysis: analysis.map(ref => ({ ref })) } : {}) }, ...rest.map(ref => ({ ref }))
    ] }] });
    const assess = (value: ReturnType<typeof draft>) => assessAutonomousDraft(input, value, compileAutonomousDraft(input, makeDocument("试卷", input, "original.docx"), value));
    const asked = assess(draft(["label", "tail"], ["next"]));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("next");
    expect(asked[0]).not.toContain("未通过");
    expect(assess(draft([], ["label", "tail", "next"])).join("\n")).toContain("答案结构校验未通过：label");
  });
  it("starts an option with its figure when the option letter is printed on its own line", () => {
    const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const figure = (id: string, assetId: string): any => ({ type: "image", attrs: { id, assetId, widthPt: 112, heightPt: 94 } });
    input.sourcePath = "paper.pdf";
    input.units = [{ id: "part_1", label: "第1页", nativeReferences: true, blocks: [paragraph("stem", "1. 下列示意图符合题意的是"), paragraph("a", "A．甲"), paragraph("b", "B．乙"), paragraph("c", "C．"), figure("c_figure", "pdf_image_1_1"), paragraph("d", "D．丁")],
      images: [{ id: "pdf_image_1_1", dataUrl: image.toDataURL(), widthPt: 112, heightPt: 94 }], sourceQuestionNumbers: { stem: "1" } }];
    const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [{ unitId: "part_1", fragmentKeys: ["paper"], questionNumbers: ["1"], note: "已核对" }], fragments: [{ key: "paper", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [
      { type: "question", number: "1", kind: "single-choice", stem: [{ ref: "stem", stripPrefix: "1." }], options: [
        { label: "A", content: [{ ref: "a", stripPrefix: "A．" }] }, { label: "B", content: [{ ref: "b", stripPrefix: "B．" }] },
        { label: "C", content: [{ ref: "c", stripPrefix: "C．" }, { ref: "c_figure" }] }, { label: "D", content: [{ ref: "d", stripPrefix: "D．" }] }
      ] }
    ] }] };
    const compiled = compileAutonomousDraft(input, makeDocument("试卷", input, "original.pdf"), draft);
    const options = (compiled.document.content.content[0] as any).content.find((region: any) => region.type === "optionGroup").content;
    expect(options[2].content).toEqual([expect.objectContaining({ type: "image", attrs: expect.objectContaining({ assetId: "pdf_image_1_1" }) })]);
    expect(importText(options[3])).toBe("丁");
  });
  it.each(["material", "outside", "wrapped", "wrapped with another cell"])("keeps a group's printed table inside the group (%s)", placement => {
    const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const cell = (id: string, text: string): any => ({ type: "tableCell", attrs: { id }, content: [paragraph(`${id}_p`, text)] });
    const grid = { type: "table", attrs: { id: "grid" }, content: [{ type: "tableRow", attrs: { id: "grid_r" }, content: [cell("grid_a", "习题1：计算 1+1"), cell("grid_b", "习题2：计算 2+2")] }] };
    input.sourcePath = "paper.docx";
    input.units = [{ id: "part_1", label: "试卷", nativeReferences: true, images: [], blocks: [paragraph("intro", "1. 老师展示两道习题："), grid as any, paragraph("first", "（1）指出习题1的错误；"), paragraph("second", "（2）写出习题2的正确解答．")], sourceQuestionNumbers: { intro: "1" } }];
    const table = placement === "wrapped" ? { type: "table", rows: [[[{ ref: "grid" }]]] } : placement === "wrapped with another cell" ? { type: "table", rows: [[[{ ref: "grid" }], [{ ref: "first" }]]] } : { ref: "grid" };
    const group = { type: "questionGroup", number: "1", kind: "composite", material: [{ ref: "intro", stripPrefix: "1." }, ...(placement === "outside" ? [] : [table])],
      questions: [{ type: "question", number: "(1)", kind: "free-response", stem: [{ ref: "first", stripPrefix: "（1）" }] }, { type: "question", number: "(2)", kind: "free-response", stem: [{ ref: "second", stripPrefix: "（2）" }] }] };
    const draft = { ...newAutonomousDraft(), seenUnits: ["part_1"], sourceChecks: [], fragments: [{ key: "paper", order: 1, unitIds: ["part_1"], continuesPrevious: false, warnings: [], blocks: [group, ...(placement === "outside" ? [table] : [])] }] };
    const compile = () => compileAutonomousDraft(input, makeDocument("试卷", input, "original.docx"), draft);
    // A one-cell wrapper is the table itself; anything else around a source table is still refused.
    if (placement === "wrapped with another cell") { expect(compile).toThrow('直接写 {"ref":"grid"}'); return; }
    if (placement === "wrapped") expect((compile().document.content.content[0] as any).content[0].content.map((node: any) => node.type)).toEqual(["paragraph", "table"]);
    const issues = assessAutonomousDraft(input, draft, compile()).join("\n");
    if (placement === "outside") expect(issues).toContain("grid（习题1：计算 1+1");
    else expect(issues).not.toContain("原稿顺序");
  });
  it.each(["numbered subquestions", "an invalid nested child"])("keeps a cross-page problem's printed order and subquestions written before its stem (%s)", shape => {
    const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    input.sourcePath = "paper.docx";
    input.units = [
      { id: "part_1", label: "第3页", nativeReferences: true, images: [], blocks: [paragraph("intro", "16.（8分）甲、乙两部电影的评分如下："), paragraph("data", "电影甲的评分数据是：65，70，85")], sourceQuestionNumbers: { intro: "16", data: "16" } },
      { id: "part_2", label: "第4页", nativeReferences: true, images: [], blocks: [paragraph("lead", "根据以上信息，解答下列问题："), paragraph("first", "(1)求a的值；"), paragraph("second", "(2)哪部电影更受喜爱？")], sourceQuestionNumbers: { lead: "16", first: "16", second: "16" } }
    ];
    // Keys in alphabetical order put the subquestions (all on the later page) ahead of the stem.
    const problem = { kind: "question", number: "16", questions: shape === "numbered subquestions" ? [
      { kind: "fill-blank", number: "(1)", stem: [{ ref: "first", stripPrefix: "(1)" }] },
      { kind: "free-response", number: "(2)", stem: [{ ref: "second", stripPrefix: "(2)" }] }
    ] : [{ number: "16.1", stem: [{ ref: "first" }, { ref: "second" }] }], score: 8, stem: [{ ref: "intro", stripPrefix: "16." }, { ref: "data" }, { ref: "lead" }], type: "question" };
    const draft = { ...newAutonomousDraft(), seenUnits: ["part_1", "part_2"], sourceChecks: [], fragments: [{ key: "q16", order: 1, unitIds: ["part_2", "part_1"], continuesPrevious: false, warnings: [], blocks: [problem] }] };
    const compiled = compileAutonomousDraft(input, makeDocument("试卷", input, "original.docx"), draft);
    const group = compiled.document.content.content[0] as any;
    expect(group.type).toBe("questionGroup");
    expect(importText(group.content.find((region: any) => region.type === "questionMaterial"))).toMatch(/^（8分）甲、乙两部电影[\s\S]*65，70，85[\s\S]*根据以上信息/);
    const subquestions = group.content.find((region: any) => region.type === "subQuestionList").content;
    expect(subquestions.map((question: any) => importText(question))).toEqual(["求a的值；", "哪部电影更受喜爱？"]);
  });
  it("keeps a solved-copy association written beside the question and delivers one question", async () => {
    vi.mocked(runImportAgent).mockImplementation(async (_credentials, _prompt, _images, _signal, _system, _observe, stage) => stage === "transcribe"
      ? JSON.stringify({ markdown: "续页条件 $x^2$。\n\n# 期中练习解析\n\n1. 已知 $a - b$续页条件 $x^{2}$。\n\n【答案】结果为 $a-b$。", figures: [], uncertainties: [], warnings: [] })
      : '{"status":"pass","issues":[]}');
    planned([
      { key: "paper", blocks: [{ ref: "pdf_title" }, { type: "question", number: "1", kind: "free-response", stem: [{ ref: "pdf_stem", stripPrefix: "1." }, { ref: "page_2_source_1", join: true }] }] },
      // Under its own title the copy is joined through the model's association.
      { key: "solved", answerFor: "pdf_stem", blocks: [{ ref: "page_2_source_2", as: "heading", level: 1 }, { type: "question", number: "1", kind: "free-response", stem: [{ ref: "page_2_source_3", stripPrefix: "1." }], answer: [{ ref: "page_2_source_4", stripPrefix: "【答案】" }] }] }
    ]);
    const result = await convert();
    const document = (await readChalkLeeArchive(await readFile(result.file.path))).document;
    const questions = document.content.content.filter(node => node.type === "question");
    expect(questions).toHaveLength(1);
    expect(importText(questions[0])).toContain("结果为");
    expect(result.record.warnings.map(warning => warning.message).join()).not.toContain("两处均已保留");
  });
  it.each([{ join: true, splitLabel: false }, { join: "row", splitLabel: false }, { join: true, splitLabel: true }])("joins a source table without losing cells or rich content (%j)", async ({ join, splitLabel }) => {
    const table = (id: string, rows: string[][]): any => ({ type: "table", attrs: { id }, content: rows.map((row, r) => ({
      type: "tableRow", attrs: { id: `${id}_r${r}` }, content: row.map((text, c) => ({ type: "tableCell", attrs: { id: `${id}_${r}_${c}` },
        content: [{ type: "paragraph", attrs: { id: `${id}_p${r}_${c}` }, content: [{ type: "text", text, marks: [{ type: "bold" }] }] }] })) })) });
    input.units = [input.units[0]];
    input.units[0].pdfText!.blocks.push(table("table_first", [["项目", "数值"], [splitLabel ? "移动支付(mobile" : "mobile", "2"]]), table("table_next", [["payment)", splitLabel ? "" : "m"], ["结论", "原文"]]));
    planned([{ key: "paper", blocks: [{ ref: "pdf_title" }, { type: "question", number: "1", stem: [{ ref: "pdf_stem" }, { ref: "table_first" }, { ref: "table_next", join }] }] }]);
    const result = await convert();
    const document = (await readChalkLeeArchive(await readFile(result.file.path))).document;
    const tables: any[] = [];
    const visit = (node: any) => { if (node.type === "table") tables.push(node); node.content?.forEach(visit); };
    visit(document.content);
    expect(tables).toHaveLength(1);
    expect(tables[0].content).toHaveLength(join === "row" || splitLabel ? 3 : 4);
    expect(importText(tables[0]).replace(/\s+/g, " ")).toContain(splitLabel ? "移动支付(mobile payment) 2" : join === "row" ? "mobile payment) 2 m" : "mobile 2 payment) m");
    expect(importText(tables[0])).toContain("结论 原文");
    expect(tables[0].content[1].content[0].content[0].content[0].marks).toEqual([{ type: "bold" }]);
    expect(result.record.conversion?.status).toBe("converted");
  });
  it("keeps source writing rows and their PDF anchors where the model would leave them out", async () => {
    input.units[0].pdfText!.blocks.push({ type: "answerLines", attrs: { id: "writing" }, content: [
      { type: "answerLine", attrs: { id: "row1" } }, { type: "answerLine", attrs: { id: "row2" } }
    ] });
    const omitted = structuredClone(section);
    (omitted.blocks[1] as any).stem.push({ ref: "writing", omit: true });
    const prompts = planned([omitted]);
    const result = await convert();
    expect(prompts).toHaveLength(1);
    expect(result.record.conversion?.status, JSON.stringify(result.record.warnings)).toBe("converted");
    const document = (await readChalkLeeArchive(await readFile(result.file.path))).document;
    const rows: any[] = [];
    // The source's ruled rows, and no room it did not print.
    const visit = (node: any) => { if (node.type === "answerLine") rows.push(node); node.content?.forEach(visit); };
    visit(document.content);
    expect(rows).toHaveLength(2);
    expect(rows.every(row => document.provenance!.anchors!.some(anchor => anchor.nodeId === row.attrs.id))).toBe(true);
  });
  it("does not let the model wave through a misfiled answer, and delivers the paper with that question marked", async () => {
    vi.mocked(runImportAgent).mockImplementation(async (_credentials, _prompt, _images, _signal, _system, _observe, stage) => stage?.startsWith("transcribe")
      ? JSON.stringify({ markdown: "续页条件 $x^2$。\n\n2. 原稿第二题。\n\n参考答案\n\n1. 结果为 $a-b$。\n\n1. 补充解题过程。", figures: [], uncertainties: [], warnings: [] })
      : stage === "source-number-check" ? _prompt : '{"status":"pass","issues":[]}');
    const partial = structuredClone(section);
    partial.blocks.push({ type: "answerEntry", number: "1", answer: [{ ref: "page_2_source_5", stripPrefix: "1." }] } as any);
    // The repair writes it the same again.
    const prompts = planned([partial], [partial]);
    const result = await convert({ ...input, deliverUnfinished: true });
    expect(prompts[1]).toContain("已有答案或解析");
    expect(result.record.conversion?.status).toBe("converted");
    expect(result.record.conversion?.followUp?.questions).toContain("1");
    expect(importText((await readChalkLeeArchive(await readFile(result.file.path))).document.content)).toContain("补充解题过程");
  });
  it("attaches later answer details when the model acts on the warning", async () => {
    vi.mocked(runImportAgent).mockImplementation(async (_credentials, _prompt, _images, _signal, _system, _observe, stage) => stage?.startsWith("transcribe")
      ? JSON.stringify({ markdown: "续页条件 $x^2$。\n\n2. 原稿第二题。\n\n参考答案\n\n1. 结果为 $a-b$。\n\n1. 补充解题过程。", figures: [], uncertainties: [], warnings: [] })
      : stage === "source-number-check" ? _prompt : '{"status":"pass","issues":[]}');
    const partial = structuredClone(section), joined = structuredClone(section);
    partial.blocks.push({ type: "answerEntry", number: "1", answer: [{ ref: "page_2_source_5", stripPrefix: "1." }] } as any);
    (joined.blocks[1] as any).answer = [{ ref: "page_2_source_4", stripPrefix: "1." }, { ref: "page_2_source_5", stripPrefix: "1." }];
    joined.blocks = joined.blocks.filter(block => (block as any).type !== "answerEntry");
    const prompts = planned([partial], [joined]);
    const result = await convert();
    expect(prompts[1]).toContain("已有答案或解析");
    expect(result.record.conversion?.status, JSON.stringify(result.record.warnings)).toBe("converted");
    const text = importText((await readChalkLeeArchive(await readFile(result.file.path))).document.content);
    expect(text).toContain("补充解题过程");
    expect(text).not.toContain("待关联");
  });
  it("keeps one paper masthead after moving answers without failing content conservation", async () => {
    input.units[0].pdfText!.blocks.unshift(
      { type: "heading", attrs: { id: "pdf_paper", level: 1 }, content: [{ type: "text", text: "Sample paper" }] },
      { type: "paragraph", attrs: { id: "pdf_subject", textAlign: "center" }, content: [{ type: "text", text: "Grade 7" }] }
    );
    vi.mocked(runImportAgent).mockImplementation(async (_credentials, _prompt, _images, _signal, _system, _observe, stage) => stage === "transcribe"
      ? JSON.stringify({ markdown: "续页条件 $x^2$。\n\n2. 原稿第二题。\n\nSample paper\n\nGrade 7\n\n参考答案\n\n1. 结果为 $a-b$。", figures: [], uncertainties: [], warnings: [] })
      : '{"status":"pass","issues":[]}');
    planned([{ key: "paper", blocks: [
      { ref: "pdf_paper", as: "heading", level: 1 }, { ref: "pdf_subject", as: "paragraph", align: "center" },
      ...section.blocks.slice(0, -2),
      { ref: "page_2_source_3", as: "paragraph", align: "center" }, { ref: "page_2_source_4", as: "paragraph", align: "center" },
      { ref: "page_2_source_5", as: "heading", level: 2 },
      { type: "answerEntry", number: "1", answer: [{ ref: "page_2_source_6", stripPrefix: "1." }] }
    ] }]);
    const result = await convert();
    expect(result.record.conversion?.status, JSON.stringify(result.record.warnings)).toBe("converted");
    const text = importText((await readChalkLeeArchive(await readFile(result.file.path))).document.content);
    expect(text.match(/Sample paper/g)).toHaveLength(1);
    expect(text.match(/Grade 7/g)).toHaveLength(1);
    expect(text).toContain("原稿第二题");
    expect(text).toContain("结果为");
  });
  it("retains every printed material blank and creates its source-backed subquestion", async () => {
    input.units[0].pdfText!.blocks.push({ type: "paragraph", attrs: { id: "pdf_passage" }, content: [
      { type: "text", text: "A passage with 3.____ and 4.____." }
    ] });
    const partial = structuredClone(section);
    partial.blocks.push({ type: "questionGroup", number: "", kind: "grammar-fill", material: [{ ref: "pdf_passage" }], questions: [{ type: "question", number: "3", kind: "fill-blank", stem: [] }] } as any);
    planned([partial]);
    const result = await convert();
    expect(result.record.conversion?.status, JSON.stringify(result.record.warnings)).toBe("converted");
    expect(result.record.questionCount).toBe(4);
    const document = (await readChalkLeeArchive(await readFile(result.file.path))).document;
    const group = document.content.content.find(node => node.type === "questionGroup")!;
    const children = group.content!.find(node => node.type === "subQuestionList")!.content!;
    expect(children.map(node => node.type === "question" && node.attrs.number)).toEqual([{ mode: "fixed", label: "3" }, { mode: "fixed", label: "4" }]);
    expect(children.every(node => node.type === "question" && node.attrs.sourceBlankId)).toBe(true);
  });
  it("does not mistake a phone number before a labelled blank for another question", async () => {
    input.units[0].pdfText!.blocks.push({ type: "paragraph", attrs: { id: "pdf_passage" }, content: [
      { type: "text", text: "Get help or call 119. " }, { type: "blank", attrs: { id: "printed_blank", label: "3", widthPt: 60 } }
    ] });
    planned([{ key: "section", blocks: [...section.blocks, { type: "questionGroup", number: "", kind: "grammar-fill", material: [{ ref: "pdf_passage" }],
      questions: [{ type: "question", number: "3", kind: "fill-blank", stem: [] }] }] }]);
    const result = await convert();
    expect(result.record.conversion?.status).toBe("converted");
    expect(result.record.questionCount).toBe(3);
  });
  it.each([undefined, "high"] as const)("keeps the chosen reasoning setting for page preparation and reference assembly: %s", async reasoningEffort => {
    vi.mocked(getAiCredentials).mockResolvedValue({ model: "deepseek-flash", provider: "deepseek", baseUrl: "https://example.invalid/v1", apiKey: "test-only", reasoningEffort });
    planned([section]);
    await convert();
    expect(vi.mocked(runImportAgent).mock.calls.find(call => call[6] === "reference-plan")?.[0].reasoningEffort).toBe(reasoningEffort);
    expect(vi.mocked(checkPdfNativeText).mock.calls.every(([credentials]) => credentials.reasoningEffort === reasoningEffort)).toBe(true);
    expect(vi.mocked(runImportAgent).mock.calls.find(call => call[6] === "transcribe")?.[0].reasoningEffort).toBe(reasoningEffort);
  });
  it("makes an answer-key line written as prose its question's answer entry", async () => {
    const loose = structuredClone(section);
    loose.blocks[loose.blocks.length - 1] = { ref: "page_2_source_4" };
    planned([loose]);
    const result = await convert();
    expect(result.record.conversion).toMatchObject({ status: "converted", answers: { matched: 1 } });
    expect(importText((await readChalkLeeArchive(await readFile(result.file.path))).document.content)).not.toContain("1. 结果为");
  });

  it("requires bracketed matching items to become editable questions instead of ordinary paragraphs", async () => {
    input.units[0].pdfText!.blocks.unshift({ type: "paragraph", attrs: { id: "matching_item" }, content: [{ type: "text", text: "( ) 3. A learner needs a suitable activity." }] });
    const loose = structuredClone(section), matched = structuredClone(section);
    loose.blocks.push({ ref: "matching_item" } as any);
    matched.blocks.push({ type: "question", number: "3", kind: "fill-blank", stem: [{ ref: "matching_item", stripPrefix: "( ) 3." }] } as any);
    const prompts = planned([loose], [matched]);
    const result = await convert();
    expect(prompts[1]).toContain("第3题有作答括号");
    expect(result.record.questionCount, JSON.stringify(result.record.warnings)).toBe(3);
  });

  it("records only the page that stayed an image when the rest of the paper is delivered", async () => {
    vi.mocked(runImportAgent).mockImplementation(async (_credentials, _prompt, _images, _signal, _system, _observe, stage) => {
      if (stage?.startsWith("transcribe")) throw new Error("识别结果未通过校验");
      return '{"status":"pass","issues":[]}';
    });
    planned([{ key: "paper", blocks: [{ ref: "pdf_title" }, { type: "question", number: "1", stem: [{ ref: "pdf_stem", stripPrefix: "1." }] }] }]);
    const result = await convert();
    expect(result.record.conversion?.units?.map(unit => [unit.page, unit.status])).toEqual([[1, "converted"], [2, "source-preserved"]]);
    expect(conversionUnfinished({ status: "draft", result })).toMatchObject({ detail: "第 2 页没转好，其余已保存", usable: true });
    expect((await readChalkLeeArchive(await readFile(result.file.path))).document.provenance?.sources[0].coverage).toBe("partial");
  });

  it("retains completed questions when a failed page recovers, including after another failed attempt", async () => {
    vi.mocked(runImportAgent).mockRejectedValue(new Error("识别结果未通过校验"));
    const unfinished = await importSingleDocument(root, input, new AbortController().signal, () => {});
    expect(unfinished.record.conversion?.status).toBe("draft");
    expect((await importSingleDocument(root, input, new AbortController().signal, () => {})).record.conversion?.agent?.resumed).toBe(true);
    vi.mocked(runImportAgent).mockImplementation(async (_credentials, _prompt, _images, _signal, _system, _observe, stage) => stage === "transcribe"
      ? JSON.stringify({ markdown: "2. 第二题的完整原文。", figures: [], uncertainties: [], warnings: [] })
      : '{"status":"pass","issues":[],"figures":[]}');
    const recovered = await importSingleDocument(root, input, new AbortController().signal, () => {});
    expect(recovered.record.conversion, JSON.stringify(recovered.record.warnings)).toMatchObject({ status: "converted", cachedUnits: 1, agent: { resumed: true } });
    const text = importText((await readChalkLeeArchive(await readFile(recovered.file.path))).document.content);
    expect(text).toContain("第二题的完整原文");
    expect(text).toContain("a-b");
    expect(text).not.toContain("本页还没转好");
  });

  it("assembles mixed native/visual PDF pages by reference without overwriting source or existing files", async () => {
    await writeFile(path.join(root, "test.chalklee"), "existing document");
    // Words written instead of cited, and a paragraph cited again, add nothing: they are left out.
    const prompts = planned([{ key: "bad", blocks: [{ type: "question", number: "1", stem: ["改写原文"] }] }, section, { key: "duplicate", blocks: [{ ref: "pdf_stem" }] }]);
    const result = await convert();
    expect(prompts[0]).toMatch(/\[s\d+ 第2页/);
    expect(prompts[0]).not.toContain("page_2_source_1");
    expect(prompts[0]).toContain("1. 已知 $a-b$");
    expect(prompts).toHaveLength(1);
    const archive = await readChalkLeeArchive(await readFile(result.file.path));
    expect(importText(archive.document.content)).toContain("续页条件");
    expect(result.record.conversion).toMatchObject({ sourceReferences: true, status: "converted", answers: { matched: 1 }, agent: { previewPages: 1 } });
    expect(result.record.conversion?.proofread).toBeUndefined();
    expect(archive.document.provenance?.anchors?.map(anchor => anchor.locator.page)).toEqual(expect.arrayContaining([1, 2]));
    expect(await readFile(input.sourcePath, "utf8")).toBe("immutable PDF");
    expect(await readFile(path.join(root, "test.chalklee"), "utf8")).toBe("existing document");
    expect(renders).toBe(1);
    const repeated = await convert();
    expect(repeated.record.conversion).toMatchObject({ cachedUnits: 2, agent: { resumed: true } });
    expect(vi.mocked(runImportAgent).mock.calls.filter(call => call[6] === "transcribe")).toHaveLength(1);
  });

  it("delivers a complete first pass without starting the agent", async () => {
    const recognize = vi.mocked(runImportAgent).getMockImplementation()!;
    vi.mocked(runImportAgent).mockImplementation(async (...args) => args[6] === "reference-plan" ? JSON.stringify({ fragments: [section], corrections: [] }) : recognize(...args));
    const result = await importSingleDocument(root, input, new AbortController().signal, () => {});
    expect(result.record.conversion).toMatchObject({ status: "converted", answers: { matched: 1 }, agent: { rounds: 0 } });
    expect(importText((await readChalkLeeArchive(await readFile(result.file.path))).document.content)).toContain("续页条件");
    expect(renders).toBe(1);
    expect(vi.mocked(runImportAgent).mock.calls.filter(call => call[6] === "reference-plan")).toHaveLength(1);
  });

  const prepareMathPaper = async () => {
    input.sourcePath = path.join(root, "七年级数学.pdf");
    await writeFile(input.sourcePath, "immutable PDF");
    input.units[0].pdfText!.blocks[1] = { type: "paragraph", attrs: { id: "pdf_stem" }, content: [{ type: "text", text: "1. 已知 2x+1=3，求 x 的值。" }] };
    planned([section]);
  };

  it("checks the delivered formulas and records their page count when finishing changes a paper", async () => {
    await prepareMathPaper();
    const result = await convert();
    expect(result.record.conversion?.plainMath).toBeGreaterThan(0);
    expect(result.record.conversion?.agent?.previewPages).toBe(2);
    expect(Buffer.from(lastChecked!)).toEqual(await readFile(result.file.path));
  });

  it("does not save a copy when the teacher stops during the last layout check", async () => {
    await prepareMathPaper();
    const stop = new AbortController();
    onCheck = () => { if (renders === 2) stop.abort(); };
    await expect(importSingleDocument(root, input, stop.signal, () => {})).rejects.toMatchObject({ name: "AbortError" });
    expect(await readFile(input.sourcePath, "utf8")).toBe("immutable PDF");
    await expect(readFile(path.join(root, "七年级数学.chalklee"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("sends refused first-pass fragments back once with their reasons and delivers without the agent", async () => {
    const recognize = vi.mocked(runImportAgent).getMockImplementation()!;
    vi.mocked(runImportAgent).mockImplementation(async (...args) => args[6] === "reference-plan" ? JSON.stringify({
      fragments: [{ key: "title", blocks: [{ ref: "pdf_title" }] }, { key: "rest", blocks: [{ type: "question", number: "1", stem: ["改写原文"] }] }] })
      : args[6] === "reference-plan-repair" ? JSON.stringify({ fragments: [{ key: "rest", blocks: section.blocks.slice(1) }] }) : recognize(...args));
    const result = await importSingleDocument(root, input, new AbortController().signal, () => {});
    expect(result.record.conversion).toMatchObject({ status: "converted", answers: { matched: 1 }, agent: { rounds: 0 } });
    const repair = vi.mocked(runImportAgent).mock.calls.find(call => call[6] === "reference-plan-repair")!;
    expect(repair[1]).toMatch(/原因：.*引用原稿段落[\s\S]*"key":"rest"/);
    expect(repair[1]).toContain("已保存的片段（其中的 ref 已经使用）：title。其中 title 可以用原来的 key 输出改好的完整片段");
  });

  it("leaves out a first-pass fragment whose paragraphs are all placed already instead of sending it back", async () => {
    const recognize = vi.mocked(runImportAgent).getMockImplementation()!;
    vi.mocked(runImportAgent).mockImplementation(async (...args) => args[6] === "reference-plan"
      ? JSON.stringify({ fragments: [section, { key: "answers-again", blocks: [{ type: "answerEntry", number: "1", answer: [{ ref: "page_2_source_4", stripPrefix: "1." }] }] }] }) : recognize(...args));
    const result = await importSingleDocument(root, input, new AbortController().signal, () => {});
    expect(result.record.conversion).toMatchObject({ status: "converted", agent: { rounds: 0 } });
    expect(vi.mocked(runImportAgent).mock.calls.filter(call => call[6] === "reference-plan-repair")).toHaveLength(0);
  });

  it("organizes by rules what the repair could not place, and delivers without the agent", async () => {
    const recognize = vi.mocked(runImportAgent).getMockImplementation()!;
    const rewritten = { key: "rewritten", blocks: [{ type: "question", number: "1", stem: ["改写原文"] }] };
    vi.mocked(runImportAgent).mockImplementation(async (...args) => args[6] === "reference-plan" ? JSON.stringify({ fragments: [{ key: "title", blocks: [{ ref: "pdf_title" }] }, rewritten] })
      : args[6] === "reference-plan-repair" ? JSON.stringify({ fragments: [rewritten] }) : recognize(...args));
    const result = await importSingleDocument(root, input, new AbortController().signal, () => {});
    expect(result.record.conversion).toMatchObject({ status: "converted", answers: { matched: 1 }, agent: { rounds: 0 } });
    expect(result.record.conversion?.agent?.actions.map(action => [action.tool, action.ok])).toEqual([["plan", false], ["rules", true]]);
    const content = (await readChalkLeeArchive(await readFile(result.file.path))).document.content.content as any[];
    expect(content.filter(block => block.type === "question").map(block => block.attrs.number.label)).toEqual(["1", "2"]);
    expect(importText({ type: "doc", content } as any)).toMatch(/一、解答题[\s\S]*已知[\s\S]*续页条件[\s\S]*结果为[\s\S]*原稿第二题/);
  });

  it("delivers what the rules organized all the same when it does not show as it should", async () => {
    const recognize = vi.mocked(runImportAgent).getMockImplementation()!;
    const rewritten = { key: "rewritten", blocks: [{ type: "question", number: "1", stem: ["改写原文"] }] };
    vi.mocked(runImportAgent).mockImplementation(async (...args) => args[6] === "reference-plan" ? JSON.stringify({ fragments: [{ key: "title", blocks: [{ ref: "pdf_title" }] }, rewritten] })
      : args[6] === "reference-plan-repair" ? JSON.stringify({ fragments: [rewritten] }) : recognize(...args));
    renderIssues = ["实际编辑器中的公式内容或数量与 ChalkLee 不一致。"];
    const result = await importSingleDocument(root, input, new AbortController().signal, () => {});
    expect(result.record.warnings.map(notice => notice.message)).toContain(renderIssues[0]);
    expect(result.record.conversion).toMatchObject({ status: "converted", answers: { matched: 1 }, agent: { rounds: 0 } });
    expect(result.record.conversion?.agent?.actions.map(action => [action.tool, action.ok, action.args?.forced])).toEqual([["plan", false, undefined], ["rules", false, undefined], ["rules", false, true]]);
  });

  describe("organized in one way, for an original that is not a book", () => {
    const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const texts: Record<string, string> = { title: "七年级英语期中", passage: "Tom lives in a small town. Every morning he walks to school with his sister, and they talk about the books they read.", q1: "1. Where does Tom live?",
      q1a: "A. In a town.", q1b: "B. In a city.", q2: "2. How does Tom go to school?", q2a: "A. On foot.", q2b: "B. By bus." };
    // Made in each test: `input` is set before each one.
    const paper = () => ({ ...input, sourcePath: "paper.docx", units: [{ id: "part_1", label: "第1部分", nativeReferences: true, images: [], blocks: Object.entries(texts).map(([id, text]) => paragraph(id, text)),
      sourceRoles: Object.fromEntries(Object.keys(texts).map(id => [id, "body" as const])), sourceQuestionNumbers: { q1: "1", q1a: "1", q1b: "1", q2: "2", q2a: "2", q2b: "2" } as Record<string, string> }] });
    const run = (words: PreparedImport, actions: any[] = [], preview?: () => Promise<{ content: any[]; issues: string[] }>, questionsReady?: (draft: any) => void) => draftWithReferences({ input: words, template: makeDocument("试卷", words, "paper.docx"), draft: newAutonomousDraft(), actions, resumed: false,
      credentials: { model: "test", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, sourceName: "试卷", signal: new AbortController().signal, progress: () => {}, persist: async () => {}, preview, questionsReady });
    const stages = () => vi.mocked(runImportAgent).mock.calls.map(call => call[6]);
    // The paper organized whole, as the old way does.
    const whole = { fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }] }, { key: "passage", blocks: [{ ref: "passage" }] },
      ...[["q1", "q1a", "q1b"], ["q2", "q2a", "q2b"]].map(([stem, a, b], index) => ({ key: `q${index + 1}`, blocks: [{ type: "question", number: String(index + 1), kind: "choice", stem: [{ ref: stem, stripPrefix: `${index + 1}.` }],
        options: [{ label: "A", content: [{ ref: a, stripPrefix: "A." }] }, { label: "B", content: [{ ref: b, stripPrefix: "B." }] }] }] }))] };
    const questionsIn = (group: any): any[] => group.content.flatMap((region: any) => region.type === "subQuestionList" ? region.content : []);

    const reply = (plan: (prompt: string) => unknown, repair: (prompt: string) => unknown = () => ({ fragments: [] })) => {
      const recognize = vi.mocked(runImportAgent).getMockImplementation()!;
      vi.mocked(runImportAgent).mockImplementation(async (...args) => args[6] === "reference-plan" ? JSON.stringify(plan(args[1]))
        : args[6] === "reference-plan-repair" ? JSON.stringify(repair(args[1])) : recognize(...args));
    };
    const compiledOf = (words: PreparedImport, made: any) => compileAutonomousDraft(words, makeDocument("试卷", words, "paper.docx"), made).document.content.content as any[];

    it("writes the paper in shorthand from the rules' reading and delivers it without the agent", async () => {
      let shown = "";
      reply(prompt => { shown = prompt; return { fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }] },
        { key: "reading", blocks: [{ type: "questionGroup", number: "", kind: "reading", material: [{ refs: "passage~passage" }], questions: [{ rules: "R1~R2" }] }] }] }; });
      const words = paper(), result = await run(words);
      expect(shown).toContain("[q1 第1题 R1题干] 1. Where does Tom live?");
      expect(shown).toContain("[q2b R2选项B] B. By bus.");
      expect(result.failure).toBe("");
      expect(stages().filter(stage => String(stage).startsWith("reference"))).toEqual(["reference-plan"]);
      const compiled = compiledOf(words, result.draft);
      expect(compiled.map(block => block.type)).toEqual(["heading", "questionGroup"]);
      expect(questionsIn(compiled[1]).map(question => question.attrs.number.label)).toEqual(["1", "2"]);
    });

    it("has the questions the model wrote tagged while the paper is checked, not the rules' reading before", async () => {
      const told: string[] = [];
      let toldBeforePlan = true, toldBeforeCheck = false;
      reply(() => { toldBeforePlan = told.length > 0; return { fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }] },
        { key: "reading", blocks: [{ type: "questionGroup", number: "", kind: "reading", material: [{ ref: "passage" }], questions: [{ rules: "R1~R2" }] }] }] }; });
      const result = await run(paper(), [], async () => { toldBeforeCheck = told.length > 0; return { content: [], issues: [] }; },
        draft => told.push(...collectRefs(draft.fragments.flatMap((fragment: any) => fragment.blocks))));
      expect(result.failure).toBe("");
      expect(toldBeforePlan).toBe(false);
      expect(toldBeforeCheck).toBe(true);
      expect(told).toEqual(expect.arrayContaining(["passage", "q1", "q2b"]));
    });

    it("takes a paragraph cited as a block of its kind as the citation it means, with no repair", async () => {
      reply(() => ({ fragments: [{ key: "title", blocks: [{ type: "heading", ref: "title", level: 1, align: "center" }] },
        { key: "reading", blocks: [{ type: "questionGroup", number: "", kind: "reading", material: [{ type: "paragraph", ref: "passage" }], questions: [{ rules: "R1~R2" }] }] }] }));
      const words = paper(), result = await run(words);
      expect(result.failure).toBe("");
      expect(stages()).not.toContain("reference-plan-repair");
      const compiled = compiledOf(words, result.draft);
      expect(compiled.map(block => [block.type, block.attrs.level, block.attrs.textAlign])).toEqual([["heading", 1, "center"], ["questionGroup", undefined, undefined]]);
    });

    it("keeps a passage it left out where it was written, with no repair", async () => {
      reply(() => ({ fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }] },
        { key: "reading", blocks: [{ type: "questionGroup", number: "", kind: "reading", material: [{ ref: "passage", omit: true }], questions: [{ rules: "R1~R2" }] }] }] }));
      const words = paper(), result = await run(words);
      expect(result.failure).toBe("");
      expect(stages()).not.toContain("reference-plan-repair");
      expect(JSON.stringify(compiledOf(words, result.draft)[1].content[0])).toContain("Tom lives in a small town.");
    });

    it("asks once about a printed question set out as text, then keeps it and tells the teacher", async () => {
      const asText = { key: "notes", blocks: [{ ref: "q1" }, { ref: "q1a" }, { ref: "q1b" }] };
      const repairs: string[] = [];
      reply(() => ({ fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }] }, { key: "passage", blocks: [{ ref: "passage" }] }, asText, { key: "q2", blocks: [{ rules: "R2" }] }] }),
        prompt => { repairs.push(prompt); return { fragments: [asText] }; });
      const words = paper(), result = await run(words);
      expect(repairs).toHaveLength(1);
      expect(repairs[0]).toContain("程序按印的题号认出的 R1（第1题）在这里写成了正文");
      expect(result.failure).toBe("");
      expect(result.concerns.join("\n")).toContain("第1题写成了正文");
      expect(compiledOf(words, result.draft).filter(block => block.type === "question").map(block => block.attrs.number.label)).toEqual(["2"]);
    });

    it("lets the question that takes a line set out on its own have it, though the line was all of its fragment", async () => {
      reply(() => ({ fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }] }, { key: "intro", blocks: [{ ref: "passage" }] },
        { key: "reading", blocks: [{ type: "questionGroup", number: "", kind: "reading", material: [{ ref: "passage" }], questions: [{ rules: "R1~R2" }] }] }] }));
      const words = paper(), result = await run(words);
      expect(result.failure).toBe("");
      expect(stages()).not.toContain("reference-plan-repair");
      expect(result.draft.fragments.map(fragment => fragment.key)).toEqual(["title", "reading"]);
    });

    it("puts a question's printed first line, left out just before it, back at the start of its words", async () => {
      const lines: Record<string, string> = { title: "七年级数学练习", q1: "1. 计算下列各题（8 分）。", q1x: "(1) 3+4；", q1y: "(2) 5×6。", q2: "2. 解方程 x+1=3。" };
      const words = { ...paper(), units: [{ ...paper().units[0], blocks: Object.entries(lines).map(([id, text]) => paragraph(id, text)),
        sourceRoles: Object.fromEntries(Object.keys(lines).map(id => [id, "body" as const])), sourceQuestionNumbers: { q1: "1", q1x: "1", q1y: "1", q2: "2" } }] };
      reply(() => ({ fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }] },
        { key: "work", blocks: [{ type: "question", number: "1", kind: "free-response", stem: [{ ref: "q1x" }, { ref: "q1y" }] }, { type: "question", number: "2", kind: "free-response", stem: [{ ref: "q2", stripPrefix: "2." }] }] }] }));
      const actions: any[] = [], result = await run(words, actions);
      expect(result.failure).toBe("");
      // Put back by the program, not organized again by the rules.
      expect(actions.some(action => action.tool === "rules")).toBe(false);
      const compiled = compiledOf(words, result.draft);
      expect(compiled.filter(block => block.type === "paragraph")).toEqual([]);
      const first = compiled.find(block => block.attrs?.number?.label === "1");
      expect(JSON.stringify(first)).toContain("计算下列各题（8 分）。");
      expect(JSON.stringify(first)).not.toContain("1. 计算");
    });

    it("takes the answer filled in before a cloze question's number as its answer, the passage's later blanks its questions", async () => {
      const passage: any = { type: "paragraph", attrs: { id: "passage" }, content: [{ type: "text", text: "It was a " }, { type: "blank", attrs: { id: "blank_1", label: "1", widthPt: 60 } },
        { type: "text", text: " day, so we went out and " }, { type: "blank", attrs: { id: "blank_2", label: "2", widthPt: 60 } }, { type: "text", text: " songs on the way to the park." }] };
      // The original ends with question 1: the options of 2 are on a page it leaves out.
      const lines: Record<string, string> = { title: "完形填空", q1a: "(B) 1.A.rainy", q1b: "B.sunny", q1c: "C.snowy", q1d: "D.cloudy" };
      const words = { ...paper(), units: [{ ...paper().units[0], blocks: [paragraph("title", lines.title), passage, ...Object.entries(lines).slice(1).map(([id, text]) => paragraph(id, text))],
        sourceRoles: Object.fromEntries(["title", "passage", ...Object.keys(lines)].map(id => [id, "body" as const])), sourceQuestionNumbers: { q1a: "1", q1b: "1", q1c: "1", q1d: "1" } }] };
      reply(() => ({ fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 2 }] }, { key: "cloze", blocks: [{ type: "questionGroup", number: "", kind: "cloze", material: [{ ref: "passage" }],
        questions: [{ number: "1", kind: "choice", stem: [], options: ["a", "b", "c", "d"].map(letter => ({ label: letter.toUpperCase(), content: [{ ref: `q1${letter}`, stripPrefix: letter === "a" ? "(B) 1.A." : `${letter.toUpperCase()}.` }] })) }] }] }] }));
      const result = await run(words);
      expect(result.failure).toBe("");
      expect(stages()).not.toContain("reference-plan-repair");
      const questions = questionsIn(compiledOf(words, result.draft).find(block => block.type === "questionGroup"));
      expect(questions.map(question => question.attrs.number.label)).toEqual(["1", "2"]);
      const regions = Object.fromEntries(questions[0].content.map((region: any) => [region.type, importText(region)]));
      expect(regions).toMatchObject({ optionGroup: expect.stringMatching(/^rainy\s*sunny\s*snowy\s*cloudy$/), questionAnswer: "B" });
    });

    it("sends back a question left with nothing but its parts, which could not be saved, keeping the rest of its fragment", async () => {
      const lines: Record<string, string> = { title: "找规律填数", ex: "例 1 按规律在括号内填数。", ex1: "(1) 1，3，5，（ ）；", ex2: "(2) 2，4，6，（ ）。", q2: "2. 解方程 x+1=3。" };
      const words = { ...paper(), units: [{ ...paper().units[0], blocks: Object.entries(lines).map(([id, text]) => paragraph(id, text)),
        sourceRoles: Object.fromEntries(Object.keys(lines).map(id => [id, "body" as const])), sourceQuestionNumbers: { q2: "2" } }] };
      // The example's first line set out as a title, its question of the two parts alone; sent back, it takes the line.
      const example = (stem: string[]) => ({ type: "question", number: "例1", kind: "fill-blank", stem: stem.map(ref => ({ ref })) });
      let repair = "";
      reply(() => ({ fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }, { ref: "ex", as: "heading", level: 2 }] },
        { key: "work", blocks: [example(["ex1", "ex2"]), { type: "question", number: "2", kind: "free-response", stem: [{ ref: "q2", stripPrefix: "2." }] }] }] }),
      prompt => { repair = prompt; return { fragments: [{ key: "work-1", blocks: [example(["ex", "ex1", "ex2"])] }] }; });
      const actions: any[] = [], result = await run(words, actions);
      expect(repair).toContain("例1的题干是空的");
      expect(result.failure).toBe("");
      expect(actions.map(action => action.tool)).toEqual(["plan"]);
      const compiled = compiledOf(words, result.draft);
      // The example is of the first 题类, 例题, which numbers it 例1 as printed.
      expect(compiled.map(block => [block.type, block.attrs?.number?.label ?? block.attrs?.category ?? "", importText(block).slice(0, 8)])).toEqual([["heading", "", "找规律填数"], ["questionGroup", 2, "按规律在括号内填"], ["question", "2", "解方程 x+1="]]);
    });

    it("keeps a key the rules cannot give to its questions as printed, and delivers the paper with it pointed out", async () => {
      const lines: Record<string, string> = { title: "短文还原练习", q1: "1. Tom likes running. ____ He runs every day.", q2: "2. ____ It is good for us.",
        key: "答案解析部分", k1: "【答案】1．C；2．E", k2: "【解析】", k3: "【分析】文章大意：介绍了跑步的好处。" };
      const words = { ...input, sourcePath: "paper.docx", units: [{ id: "part_1", label: "第1部分", nativeReferences: true, images: [], blocks: Object.entries(lines).map(([id, text]) => paragraph(id, text)),
        sourceRoles: { title: "heading" as const, q1: "body" as const, q2: "body" as const, key: "heading" as const, k1: "answer" as const, k2: "analysis" as const, k3: "analysis" as const },
        sourceQuestionNumbers: { q1: "1", q2: "2" } }] };
      // The model leaves the key out twice; the rules read it as no question's.
      reply(() => ({ fragments: [{ key: "work", blocks: [{ ref: "title", as: "heading", level: 1 }, { type: "question", number: "1", kind: "fill-blank", stem: [{ ref: "q1", stripPrefix: "1." }] },
        { type: "question", number: "2", kind: "fill-blank", stem: [{ ref: "q2", stripPrefix: "2." }] }] }] }), () => ({ fragments: [] }));
      const result = await run(words);
      expect(result.failure).toBe("");
      const text = compiledOf(words, result.draft).map(block => importText(block)).join("\n");
      for (const line of ["【答案】1．C；2．E", "文章大意"]) expect(text).toContain(line);
    });

    it("gives a printed question written without its number the number the rules read", async () => {
      const lines: Record<string, string> = { title: "七年级数学练习", q1: "1. 计算下列各题（8 分）。", q1x: "(1) 3+4；", q1y: "(2) 5×6。", q2: "2. 解方程 x+1=3。" };
      const words = { ...paper(), units: [{ ...paper().units[0], blocks: Object.entries(lines).map(([id, text]) => paragraph(id, text)),
        sourceRoles: Object.fromEntries(Object.keys(lines).map(id => [id, "body" as const])), sourceQuestionNumbers: { q1: "1", q1x: "1", q1y: "1", q2: "2" } }] };
      reply(() => ({ fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }] },
        { key: "work", blocks: [{ type: "questionGroup", number: "", kind: "composite", material: [{ ref: "q1" }], questions: [{ number: "(1)", kind: "free-response", stem: [{ ref: "q1x", stripPrefix: "(1)" }] },
          { number: "(2)", kind: "free-response", stem: [{ ref: "q1y", stripPrefix: "(2)" }] }] }, { type: "question", number: "2", kind: "free-response", stem: [{ ref: "q2", stripPrefix: "2." }] }] }] }));
      const result = await run(words);
      expect(result.failure).toBe("");
      expect(result.concerns).toEqual([]);
      const group = compiledOf(words, result.draft).find(block => block.type === "questionGroup");
      expect(group.attrs.number).toEqual({ mode: "fixed", label: "1" });
      expect(JSON.stringify(group.content[0])).not.toContain("1. 计算");
    });

    it("separates a complete printed choice from the preceding analysis only when its number agrees", async () => {
      const lines = { q1: "1. 写出一个偶数。", s1: "解：例如四。", q2: "2 哪个是质数？", a: "A. 三", b: "B. 六", s2: "解：三是质数。" };
      const words = { ...input, sourcePath: "paper.docx", units: [{ id: "part_1", label: "正文", nativeReferences: true, images: [],
        blocks: Object.entries(lines).map(([id, text]) => paragraph(id, text)),
        sourceRoles: Object.fromEntries(Object.keys(lines).map(id => [id, "body" as const])) }] };
      const read = async (number: string) => {
        const fragments = [
          { key: "first", blocks: [{ type: "question", number: "1", kind: "free-response", stem: [{ ref: "q1" }],
            analysis: ["s1", "q2", "a", "b", "s2"].map(ref => ({ ref })) }] },
          { key: "second", blocks: [{ type: "question", number, kind: "choice", stem: [{ ref: "q2" }],
            options: [{ label: "A", content: [{ ref: "a" }] }, { label: "B", content: [{ ref: "b" }] }], analysis: [{ ref: "s2" }] }] }
        ];
        const result = await draftWithReferences({ input: words, template: makeDocument("试卷", words, "paper.docx"),
          draft: newAutonomousDraft(), actions: [], resumed: false, writer: { fragments, asked: true },
          credentials: { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, sourceName: "试卷",
          signal: new AbortController().signal, progress: () => {}, persist: async () => {} });
        return result.draft.fragments.map(fragment => collectRefs(fragment.blocks));
      };
      expect(await read("2")).toEqual([["q1", "s1"], ["q2", "a", "b", "s2"]]);
      expect(await read("3")).toEqual([["q1", "s1", "q2", "a", "b", "s2"]]);
    });

    it("keeps a saved fragment when writing it again would leave out one of its paragraphs", async () => {
      const repairs: string[] = [];
      reply(() => ({ fragments: whole.fragments.filter(fragment => fragment.key !== "passage") }), prompt => {
        repairs.push(prompt);
        // The passage taken into question 1, which loses its option B on the way.
        return { fragments: [{ key: "q1", blocks: [{ type: "questionGroup", number: "", kind: "reading", material: [{ ref: "passage" }], questions: [
          { type: "question", number: "1", kind: "choice", stem: [{ ref: "q1", stripPrefix: "1." }], options: [{ label: "A", content: [{ ref: "q1a", stripPrefix: "A." }] }] }] }] }] };
      });
      const words = paper(), result = await run(words);
      expect(repairs[0]).toMatch(/其中 (?:title、)?q1 可以用原来的 key 输出改好的完整片段/);
      expect(result.failure).toBe("");
      const compiled = compiledOf(words, result.draft);
      const first = compiled.find(block => block.type === "question" && block.attrs.number.label === "1");
      expect(importText(first)).toContain("In a city.");
      expect(importText({ type: "doc", content: compiled } as any)).toContain("Tom lives in a small town.");
    });

    it("has a question printed again in the solved copy, read a little differently, linked to the paper's in the repair", async () => {
      const lines: Record<string, string> = { title: "期中练习", source_1: "1. 计算 3+4 的值，并写出完整的计算过程和每一步的理由。", head: "参考答案与解析",
        source_5: "1. 计算 3十4 的值，并写出完整的计算过程和每一步的理由。", source_6: "【答案】7", source_7: "【解析】3+4=7。" };
      const words = { ...input, sourcePath: "paper.docx", units: [{ id: "part_1", label: "第1部分", nativeReferences: true, images: [], blocks: Object.entries(lines).map(([id, text]) => paragraph(id, text)),
        sourceRoles: { title: "body" as const, source_1: "body" as const, head: "heading" as const, source_5: "body" as const, source_6: "answer" as const, source_7: "analysis" as const },
        sourceQuestionNumbers: { source_1: "1", source_5: "1", source_6: "1", source_7: "1" } }] };
      const solved = (answerFor?: string) => ({ key: "solved", blocks: [{ ref: "head", as: "heading", level: 2 }, { type: "question", number: "1", kind: "free-response", ...(answerFor ? { answerFor } : {}),
        stem: [{ ref: "source_5", stripPrefix: "1." }], answer: [{ ref: "source_6", stripPrefix: "【答案】" }], analysis: [{ ref: "source_7", stripPrefix: "【解析】" }] }] });
      const repairs: string[] = [];
      reply(() => ({ fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }] },
        { key: "paper", blocks: [{ type: "question", number: "1", kind: "free-response", stem: [{ ref: "source_1", stripPrefix: "1." }] }] }, solved()] }),
      prompt => { repairs.push(prompt); return { fragments: [solved("source_1")] }; });
      const result = await run(words as any);
      expect(repairs[0]).toContain("（原题题干从 s2 起，解析版这道题从 s4 起）");
      expect(repairs[0]).toMatch(/其中 [^。]*solved[^。]* 可以用原来的 key 输出改好的完整片段/);
      expect(result.failure).toBe("");
      const questions = compiledOf(words as any, result.draft).filter(block => block.type === "question");
      expect(questions).toHaveLength(1);
      expect(importText(questions[0].content.find((region: any) => region.type === "questionAnswer"))).toBe("7");
    });

    it("gives each part the lines of the answer printed for it, the parts still in the question's words", async () => {
      const lines: Record<string, string> = { title: "期中练习", q15: "15. 解方程组。", p1: "(1) 写出第一步；", p2: "(2) 求出它的解。", head: "参考答案", a1: "15.⑴ 先消去 y；", a2: "⑵解得 x = 1，", a3: "所以 y = 2。" };
      const words = { ...input, sourcePath: "paper.docx", units: [{ id: "part_1", label: "第1部分", nativeReferences: true, images: [], blocks: Object.entries(lines).map(([id, text]) => paragraph(id, text)),
        sourceRoles: { title: "body" as const, q15: "body" as const, p1: "body" as const, p2: "body" as const, head: "heading" as const, a1: "answer" as const, a2: "answer" as const, a3: "answer" as const },
        sourceQuestionNumbers: { q15: "15", p1: "15", p2: "15", a1: "15", a2: "15", a3: "15" } }] };
      reply(() => ({ fragments: [{ key: "title", blocks: [{ ref: "title", as: "heading", level: 1 }] },
        { key: "q15", blocks: [{ type: "question", number: "15", kind: "free-response", stem: [{ ref: "q15", stripPrefix: "15." }, { ref: "p1" }, { ref: "p2" }] }] },
        { key: "answers", blocks: [{ ref: "head", as: "heading", level: 2 }, { type: "answerEntry", number: "15", answer: [{ ref: "a1", stripPrefix: "15." }, { ref: "a2" }, { ref: "a3" }] }] }] }));
      const result = await run(words as any);
      expect(result.failure).toBe("");
      expect(stages()).not.toContain("reference-plan-repair");
      const group = compiledOf(words as any, result.draft).find(block => block.attrs?.number?.label === "15");
      expect(group.type).toBe("questionGroup");
      expect(group.content.map((region: any) => region.type)).not.toContain("questionAnswer");
      expect(questionsIn(group).map(part => importText(part.content.find((region: any) => region.type === "questionAnswer")))).toEqual(["先消去 y；", "解得 x = 1， 所以 y = 2。"]);
    });

    it.each([["豆包 CLI 连接已断开，请在连接恢复后重试。", "豆包 CLI 连接已断开"],
      ["Unexpected provider failure", "豆包 CLI 没有返回转换结果"]])("keeps a rules-only copy out of the AI checkpoint after %s", async (error, reason) => {
      vi.mocked(getAiCredentials).mockResolvedValue({ model: "4", baseUrl: "cli:doubao-cli", apiKey: "test-only", cli: { provider: "doubao-cli" } });
      const original = { ...paper(), sourcePath: input.sourcePath };
      const ask = vi.mocked(runImportAgent).mockRejectedValue(new Error(error));
      const first = await convert(original);
      expect(conversionStoppedByService({ status: "completed", result: first })).toBe(true);
      expect(first.record.conversion?.followUp?.service).toBe(reason);
      const written = async () => importText((await readChalkLeeArchive(await readFile(first.file.path))).document.content);
      expect(await written()).toContain(texts.passage);
      expect(ask).toHaveBeenCalledTimes(1);
      ask.mockClear().mockResolvedValue(JSON.stringify(whole));
      const resumed = await convert({ ...original, into: first.file.path, retryOf: first.file.path });
      expect(resumed.file.path).toBe(first.file.path);
      expect(stages()).toContain("reference-plan");
      expect(resumed.record.conversion?.status).toBe("converted");
      expect(conversionStoppedByService({ status: "completed", result: resumed })).toBe(false);
      expect((await written()).split(texts.passage)).toHaveLength(2);
    });

    it("retains the answered fragments when the connection is lost during repair", async () => {
      reply(() => ({ fragments: whole.fragments.slice(0, 3) }), () => { throw new Error("豆包 CLI 连接已断开"); });
      const words = paper(), first = await run(words);
      expect(first.failure).toContain("连接恢复后");
      expect(first.draft.fragments.map(fragment => fragment.key)).toEqual(["title", "passage", "q1"]);
      vi.mocked(runImportAgent).mockClear().mockResolvedValue(JSON.stringify({ fragments: whole.fragments.slice(3) }));
      const resumed = await draftWithReferences({ input: words, template: makeDocument("试卷", words, "paper.docx"), draft: first.draft, actions: [], resumed: true,
        credentials: { model: "test", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, sourceName: "试卷", signal: new AbortController().signal, progress: () => {}, persist: async () => {} });
      expect(stages()).toEqual(["reference-plan-repair"]);
      expect(resumed.failure).toBe("");
      expect(resumed.draft.fragments.map(fragment => fragment.key)).toEqual(["title", "passage", "q1", "q2"]);
    });

    it("keeps the rules' organization as unfinished when nothing the model wrote can be used, and continues it without the agent", async () => {
      reply(() => ({ fragments: [] }), () => ({ fragments: [] }));
      const words = paper(), first = await run(words);
      expect(first.failure).toBe("题目还没整理完，进度已保存");
      expect(collectRefs(first.draft.fragments.flatMap(fragment => fragment.blocks)).sort()).toEqual(Object.keys(texts).sort());
      const plans = stages().filter(stage => stage === "reference-plan").length;
      const continued = await draftWithReferences({ input: words, template: makeDocument("试卷", words, "paper.docx"), draft: first.draft, actions: [], resumed: true,
        credentials: { model: "test", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, sourceName: "试卷", signal: new AbortController().signal, progress: () => {}, persist: async () => {} });
      expect(continued.failure).toBe("");
      expect(stages().filter(stage => stage === "reference-plan")).toHaveLength(plans);
    });

    it("points the teacher to a question the rules kept whole, its parts not divided", async () => {
      const paragraph = (id: string, text: string): any => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
      const words = { ...input, sourcePath: "paper.docx", units: [{ id: "part_1", label: "第1部分", nativeReferences: true, images: [],
        blocks: [paragraph("title", "期末练习"), paragraph("q1", "1. 已知 a=2。"), paragraph("p1", "⑴求 a+1；"), paragraph("p2", "⑵求 a+2。"), paragraph("q2", "2. 计算 3+4。")],
        sourceRoles: { title: "body" as const, q1: "body" as const, p1: "body" as const, p2: "body" as const, q2: "body" as const }, sourceQuestionNumbers: { q1: "1", p1: "1", p2: "1", q2: "2" } }] };
      // The model leaves both questions out, and its repair writes nothing more.
      reply(() => ({ fragments: [{ key: "title", blocks: [{ ref: "title" }] }] }));
      const run = await draftWithReferences({ input: words, template: makeDocument("试卷", words, "paper.docx"), draft: newAutonomousDraft(), actions: [], resumed: false,
        credentials: { model: "test", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, sourceName: "试卷", signal: new AbortController().signal, progress: () => {}, persist: async () => {} });
      expect(run.failure).toBe("");
      expect(run.draft.fragments.map(fragment => fragment.key)).toEqual(["title", "program_1_1", "program_2_4"]);
      expect(run.doubts).toEqual([{ number: "1", ref: "q1", reason: "小问没有分开，整道题写在了一起，请核对", whole: true }]);
      // A worked example's "解：" read the parts after it as the solution: the teacher is shown them as well.
      const solved = { ...words, units: [{ ...words.units[0], sourceRoles: { ...words.units[0].sourceRoles, p1: "analysis" as const, p2: "analysis" as const } }] };
      const again = await draftWithReferences({ input: solved, template: makeDocument("试卷", solved, "paper.docx"), draft: newAutonomousDraft(), actions: [], resumed: false,
        credentials: { model: "test", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, sourceName: "试卷", signal: new AbortController().signal, progress: () => {}, persist: async () => {} });
      expect(again.doubts).toEqual([{ number: "1", ref: "q1", reason: "解析里有小问编号，请核对小问是否写进了解析", whole: true }]);
    });
  });

  describe("a book organized in one way, its outline as the rules' reading", () => {
    // Three chapters of examples and exercises on the first page, and empty pages to make it a book.
    const lines = ["一", "二", "三"].flatMap(name => [`# 第${name}讲`, "# 二、例题精讲", `例1 第${name}讲三个苹果和两个梨一共有几个？`, `分析与解 第${name}讲三加二等于五。`,
      `例2 第${name}讲五个苹果吃了两个，还剩几个？`, `解 第${name}讲五减二等于三。`, `小结 第${name}讲学会了列式。`, "# 练习题", `1. 第${name}讲计算：`, `(1) 第${name}讲一加一；`, `(2) 第${name}讲一加二。`, `2. 第${name}讲二加二等于几？`, `3. 第${name}讲三加三等于几？`]);
    const bookInput = (): PreparedImport => {
      const units = Array.from({ length: BOOK_PAGES + 1 }, (_, page) => ({ id: `page_${page + 1}`, label: `第 ${page + 1} 页`, page: page + 1, text: "", images: [], nativeReferences: true,
        blocks: (page ? [] : lines).map((line, index) => ({ type: line.startsWith("#") ? "heading" : "paragraph", attrs: { id: `page_1_source_${index + 1}`, ...(line.startsWith("#") ? { level: 2 } : {}) },
          content: [{ type: "text", text: line.replace(/^#+\s*/, "") }] })) }));
      assignPdfSourceRoles(units as never);
      return { ...input, sourcePath: path.join(root, "book.pdf"), units } as unknown as PreparedImport;
    };
    const organize = (book: PreparedImport) => draftWithReferences({ input: book, template: makeDocument("教程", book, "book.pdf"), draft: newAutonomousDraft(), actions: [], resumed: false,
      credentials: { model: "test", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, sourceName: "教程", signal: new AbortController().signal, progress: () => {}, persist: async () => {} });
    const replies = (plan: (prompt: string) => unknown) => vi.mocked(runImportAgent).mockImplementation(async (...args) => args[6] === "reference-plan" ? JSON.stringify(plan(args[1]))
      : args[6] === "reference-plan-repair" ? '{"fragments":[]}' : args[6] === "book-remarks" ? '{"from":0}' : "");
    const questions = (book: PreparedImport, made: any) => (compileAutonomousDraft(book, makeDocument("教程", book, "book.pdf"), made).document.content.content as any[]).filter(block => block.type === "question" || block.type === "questionGroup");

    it("is shown the outline and may take all of it in shorthand", async () => {
      let shown = "";
      replies(prompt => { shown = prompt; const last = Math.max(...[...prompt.matchAll(/ R(\d+)/g)].map(match => Number(match[1]))); return { fragments: [{ key: "all", blocks: [{ rules: `R1~R${last}` }] }] }; });
      const book = bookInput(), run = await organize(book);
      expect(shown).toMatch(/\[s3 [^\]]*R\d+题干\] 例1 第一讲/);
      expect(shown).toMatch(/\[s4 [^\]]*R\d+解析\] 分析与解/);
      expect(run.failure).toBe("");
      // The first lecture's examples are numbered by 例题 as printed; the later ones, counted 例1 again, keep their labels.
      expect(questions(book, run.draft).map(question => [question.attrs.number.label ?? question.attrs.category, importText(question).slice(0, 5)])).toEqual(["一", "二", "三"].flatMap(name =>
        [[name === "一" ? 2 : "例1", `第${name}讲三个`], [name === "一" ? 2 : "例2", `第${name}讲五个`], ["1", `第${name}讲计算`], ["2", `第${name}讲二加`], ["3", `第${name}讲三加`]]));
      expect(questions(book, run.draft)[0].content.map((region: any) => region.type)).toEqual(["questionStem", "questionAnalysis"]);
    });

    it("asks once about an exercise of printed parts written as text, and has it laid out as the outline has it", async () => {
      // All but the third chapter's first exercise in shorthand; that one, “1. 计算：” and its parts, as text.
      const exercise3 = ["page_1_source_35", "page_1_source_36", "page_1_source_37"];
      replies(prompt => { const of = (ref: string) => Number(prompt.match(new RegExp(`\\[${ref.replace("page_1_source_", "s")} [^\\]]*?R(\\d+)`))![1]), last = Math.max(...[...prompt.matchAll(/ R(\d+)/g)].map(match => Number(match[1])));
        return { fragments: [{ key: "before", blocks: [{ rules: `R1~R${of(exercise3[0]) - 1}` }] }, { key: "text", blocks: exercise3.map(ref => ({ ref })) },
          { key: "after", blocks: [{ rules: `R${of(exercise3[0]) + 1}~R${last}` }] }] }; });
      const book = bookInput(), actions: any[] = [];
      const run = await draftWithReferences({ input: book, template: makeDocument("教程", book, "book.pdf"), draft: newAutonomousDraft(), actions, resumed: false,
        credentials: { model: "test", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, sourceName: "教程", signal: new AbortController().signal, progress: () => {}, persist: async () => {} });
      const repair = vi.mocked(runImportAgent).mock.calls.find(call => call[6] === "reference-plan-repair")?.[1] as string;
      expect(repair).toMatch(/R\d+（第1题）在这里写成了正文/);
      expect(run.failure).toBe("");
      expect(actions.map(action => action.tool)).toEqual(["plan", "rules"]);
      const third = questions(book, run.draft).filter(question => importText(question).includes("第三讲计算"));
      expect(third.map(question => question.content.map((region: any) => region.type))).toEqual([["questionMaterial", "subQuestionList"]]);
    });

    it("has what the model leaves laid out as the outline has it", async () => {
      // Only the first chapter's title and examples come back; the rest is left out, and the repair adds nothing.
      replies(prompt => { const of = (ref: string) => prompt.match(new RegExp(`\\[${ref.replace("page_1_source_", "s")} [^\\]]*?(R\\d+)`))![1];
        return { fragments: [{ key: "examples", blocks: [{ rules: `${of("page_1_source_1")}~${of("page_1_source_5")}` }] }] }; });
      const book = bookInput(), actions: any[] = [];
      const run = await draftWithReferences({ input: book, template: makeDocument("教程", book, "book.pdf"), draft: newAutonomousDraft(), actions, resumed: false,
        credentials: { model: "test", baseUrl: "https://example.invalid/v1", apiKey: "test-only" }, sourceName: "教程", signal: new AbortController().signal, progress: () => {}, persist: async () => {} });
      expect(run.failure).toBe("");
      expect(actions.map(action => [action.tool, action.ok])).toEqual([["plan", false], ["rules", true]]);
      // The outline ends an example at its closing remark, which the rules would read as more of its solution.
      const blocks = compileAutonomousDraft(book, makeDocument("教程", book, "book.pdf"), run.draft).document.content.content as any[];
      expect(blocks.filter(block => block.type === "paragraph").map(block => importText(block))).toEqual(["小结 第一讲学会了列式。", "小结 第二讲学会了列式。", "小结 第三讲学会了列式。"]);
      // The first lecture's examples are numbered by 例题 as printed; the later ones, counted 例1 again, keep their labels.
      expect(questions(book, run.draft).map(question => [question.attrs.number.label ?? question.attrs.category, importText(question).slice(0, 5)])).toEqual(["一", "二", "三"].flatMap(name =>
        [[name === "一" ? 2 : "例1", `第${name}讲三个`], [name === "一" ? 2 : "例2", `第${name}讲五个`], ["1", `第${name}讲计算`], ["2", `第${name}讲二加`], ["3", `第${name}讲三加`]]));
    });
  });

  it("keeps the rules' organization as unfinished when nothing the model wrote is usable, and continues it without asking or recognizing again", async () => {
    planned([{ key: "unknown", blocks: [{ ref: "page_9_source_1" }] }]);
    const unfinished = await convert();
    expect(unfinished.record.conversion?.status).toBe("draft");
    const preserved = await readChalkLeeArchive(await readFile(unfinished.file.path));
    expect(importText(preserved.document.content)).toContain("原稿第二题");
    const continued = await convert();
    expect(continued.record.conversion).toMatchObject({ status: "converted", agent: { resumed: true } });
    expect(vi.mocked(runImportAgent).mock.calls.filter(call => call[6] === "transcribe")).toHaveLength(1);
    // Continued from what was saved: the model is not asked to organize the paper again.
    expect(vi.mocked(runImportAgent).mock.calls.filter(call => call[6] === "reference-plan")).toHaveLength(1);
  });

  it("delivers the whole paper from the last run, and continuing replaces it in the same file", async () => {
    planned([{ key: "unknown", blocks: [{ ref: "page_9_source_1" }] }]);
    const delivered = await convert({ ...input, deliverUnfinished: true });
    expect(delivered.record.conversion?.status).toBe("converted");
    expect(delivered.record.conversion?.followUp).toBeDefined();
    expect(delivered.record.conversion?.units?.every(unit => unit.status === "converted")).toBe(true);
    const saved = await readChalkLeeArchive(await readFile(delivered.file.path));
    expect(saved.document.provenance!.sources[0].coverage).not.toBe("partial");
    expect(importText(saved.document.content)).toContain("原稿第二题");
    const continued = await convert({ ...input, retryOf: delivered.file.path, into: delivered.file.path, deliverUnfinished: true });
    expect(continued.file.path).toBe(delivered.file.path);
    expect(continued.record.conversion?.followUp).toBeUndefined();
    const text = importText((await readChalkLeeArchive(await readFile(continued.file.path))).document.content);
    expect(text.match(/原稿第二题/g)).toHaveLength(1);
  });

  it.each([["the balance", "402: insufficient balance", "模型余额或额度不足", false], ["the Key", "401 Unauthorized", "模型的 Key 无法使用", false],
    ["a dropped connection on the last run", "fetch failed", "连不上模型服务", true]] as const)("still delivers the paper when %s stops the model, and says why", async (_name, message, reason, last) => {
    vi.mocked(runImportAgent).mockRejectedValue(new Error(message));
    vi.mocked(checkPdfNativeText).mockRejectedValue(new Error(message));
    const result = await importSingleDocument(root, { ...input, ...(last ? { deliverUnfinished: true } : {}) }, new AbortController().signal, () => {});
    expect(result.record.conversion?.status).toBe("converted");
    expect(result.record.conversion?.followUp).toMatchObject({ service: reason, pages: [1, 2] });
    const saved = JSON.stringify((await readChalkLeeArchive(await readFile(result.file.path))).document.content);
    expect(saved).toContain("page_1");
    expect(saved).toContain("page_2");
  });

  it("saves PDF pages without asking Doubao for a plan after recognition lost the connection", async () => {
    const error = new Error("豆包 CLI 连接已断开，请在连接恢复后重试。");
    vi.mocked(runImportAgent).mockImplementation(async (...args) => {
      if (args[6] === "page-route") return '{"layout":"exam"}';
      throw error;
    });
    vi.mocked(checkPdfNativeText).mockRejectedValue(error);
    const result = await convert();
    expect(result.record.conversion?.followUp).toMatchObject({ service: "豆包 CLI 连接已断开", pages: [1, 2] });
    expect(vi.mocked(runImportAgent).mock.calls.map(call => call[6])).not.toContain("reference-plan");
  });

  it("waits for another run when the connection drops before the last one", async () => {
    vi.mocked(runImportAgent).mockImplementation(async (_credentials, _prompt, _images, _signal, _system, _observe, stage) => { if (stage?.startsWith("transcribe")) throw new Error("fetch failed"); return '{"status":"pass","issues":[]}'; });
    await expect(importSingleDocument(root, input, new AbortController().signal, () => {})).rejects.toThrow("fetch failed");
  });

  it("delivers a Word-style paper organized by the program when the model never answers", async () => {
    const paragraph = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] }) as any;
    const blocks = [paragraph("w1", "1. 下列正确的是（ ）"), paragraph("w2", "A. 甲"), paragraph("w3", "B. 乙"), paragraph("w4", "【答案】A"), paragraph("w5", "2. 求值____。"), paragraph("w6", "【答案】5")];
    const entries = wordSourceEntries(blocks);
    const word: PreparedImport = { ...input, sourcePath: input.sourcePath, units: [{ id: "part_1", label: "第 1 部分", images: [], nativeReferences: true, blocks,
      sourceRoles: Object.fromEntries(entries.map(entry => [entry.ref, entry.role])), sourceQuestionNumbers: Object.fromEntries(entries.flatMap(entry => entry.questionNumber ? [[entry.ref, entry.questionNumber]] : [])) }] as any };
    vi.mocked(runImportAgent).mockRejectedValue(new Error("402: insufficient balance"));
    const result = await importSingleDocument(root, word, new AbortController().signal, () => {});
    expect(result.record).toMatchObject({ questionCount: 2, conversion: { status: "converted", followUp: { service: "模型余额或额度不足", questions: ["1", "2"] } } });
  });

  it("organizes a long original from listings of the paragraphs around each part, none of them cut short", async () => {
    // Forty-one passages of some four thousand characters each: too long to list whole in every request.
    input.units[0].pdfText!.blocks.push({ type: "heading", attrs: { id: "reading_title", level: 2 }, content: [{ type: "text", text: "二、阅读材料" }] },
      ...Array.from({ length: 41 }, (_, index) => ({ type: "paragraph", attrs: { id: `passage_${index + 1}` },
        content: [{ type: "text", text: `材料${index + 1}：${"原稿内容".repeat(1000)}材料${index + 1}末尾` }] }) as any));
    // Each part is answered with the paragraphs it is given, as printed.
    const prompts = planned(prompt => {
      const [, from, to] = prompt.match(/你负责从 \[(\S+?)\] 到 \[(\S+?)\]/) ?? [], refs = [...prompt.matchAll(/^\[([^\s\]]+)/gm)].map(line => line[1]);
      return from ? [{ key: from, blocks: refs.slice(refs.indexOf(from), refs.indexOf(to) + 1).map(ref => ({ ref })) }] : [];
    });
    const result = await convert();
    expect(prompts.filter(prompt => prompt.includes("篇幅较长")).length).toBeGreaterThan(1);
    expect(prompts.every(prompt => prompt.includes("此处省略") && prompt.length < 80000)).toBe(true);
    for (let passage = 1; passage <= 41; passage++) expect(prompts.some(prompt => prompt.includes(`材料${passage}末尾`))).toBe(true);
    expect(result.record.conversion?.status).toBe("converted");
    expect(importText((await readChalkLeeArchive(await readFile(result.file.path))).document.content)).toContain("材料41末尾");
  });

  it("proofreads frozen PDF content as editable material and retains corrections across interrupted proofreading", async () => {
    planned([section]);
    const delivered = await convert();
    const source = { ...input, retryOf: delivered.file.path };
    exercise = async options => {
      await call(options, "read_source", { sources: [{ unitId: "page_1" }, { unitId: "page_2" }] }); next(options);
      const state = content(await call(options, "read_draft"));
      const fragments = content(await call(options, "read_draft", { keys: state.fragments.map((item: any) => item.key) })).contents;
      const target = fragments.find((item: any) => item.blocks[0].type === "question");
      expect(JSON.stringify(target.blocks)).not.toContain('"ref":');
      const patch = { key: target.key, path: ["blocks", 0, "content", 0, "content", 0, "content", 1, "attrs", "latex"], expected: "a-b", value: "a+b" };
      expect(content(await call(options, "write_fragments", { edits: [patch] })).error).toBeUndefined();
      throw new Error("校对暂时中断");
    };
    await expect(proofreadAutonomousDocument(root, source, new AbortController().signal, () => {})).rejects.toThrow("校对暂时中断");
    exercise = async options => {
      expect(importText(content(await call(options, "read_draft", { includeDocument: true })).document)).toContain("a+b");
      const state = content(await call(options, "read_draft"));
      for (const review of state.sourceReviews) { expect((await call(options, "review_source", { unitId: review.unitId })).isError).not.toBe(true); next(options); }
      await call(options, "preview_document", { pages: [1] }); next(options);
      expect(content(await call(options, "finish", { summary: "已对照原稿校对" })).completed).toBe(true);
    };
    const proofread = await proofreadAutonomousDocument(root, source, new AbortController().signal, () => {});
    expect(importText(proofread.document.content)).toContain("a+b");
    expect(proofread.record.conversion).toMatchObject({ sourceReferences: true, proofread: "done" });
    expect(vi.mocked(runImportAgent).mock.calls.filter(call => call[6] === "transcribe")).toHaveLength(1);
    expect(importText((await readChalkLeeArchive(await readFile(delivered.file.path))).document.content)).toContain("a-b");
  });
});
