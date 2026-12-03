import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readChalkLeeArchive } from "@chalklee/format";

vi.mock("electron", () => ({ nativeImage: { createFromDataURL: vi.fn() } }));
vi.mock("../settings/ai", () => ({ getAiCredentials: vi.fn(async () => { throw new Error("converting by rules asks no model"); }) }));

const { importAppearance, importText } = await import("../../shared/conversion/importDocument");
const { compileMarkerRules, markerRuleFromExample } = await import("../../shared/conversion/markerRules");
const { prepareStructuredImport } = await import("../../shared/conversion/prepareWord");
const { parseMarkdownDocument } = await import("../../shared/markdown/document");
const { importDocumentByRules } = await import("./ruleImport");

let root = "";
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ""; });

describe("converting by rules", () => {
  it("turns the teacher's markers into questions and saves the document beside the original, without a model", async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-rules-")));
    const text = "# 第一课\n\n例1．计算 3+5。\n\nA. 8\n\nB. 9\n\n【点拨】先算个位。\n\n例2．计算 7+8。\n\n【点拨】凑十。\n";
    const bytes = new TextEncoder().encode(text), sourcePath = path.join(root, "讲义.md");
    await writeFile(sourcePath, bytes);
    const splitRules = compileMarkerRules({ version: 1, rules: [markerRuleFromExample("question", "例1．")!, markerRuleFromExample("analysis", "【点拨】")!] });
    const signal = new AbortController().signal;
    const input = await prepareStructuredImport({ sourcePath, sourceHash: createHash("sha256").update(bytes).digest("hex"), page: importAppearance().page, units: [], warnings: [], splitRules },
      parseMarkdownDocument(bytes.buffer as ArrayBuffer, signal), signal, async () => null);
    const result = await importDocumentByRules(root, input, signal, () => {});
    expect(path.dirname(result.file.path)).toBe(root);
    expect(result.record.conversion).toMatchObject({ strategy: "rules-v1", status: "converted", calls: [] });
    expect((await readdir(root)).sort()).toEqual([".chalklee", "讲义.chalklee", "讲义.md"]);
    const { document } = await readChalkLeeArchive(new Uint8Array(await readFile(result.file.path)));
    const questions = document.content.content.filter(block => block.type === "question") as any[];
    expect(questions).toHaveLength(2);
    expect(questions[0].content.find((part: any) => part.type === "optionGroup").content).toHaveLength(2);
    expect(importText(questions[1].content.find((part: any) => part.type === "questionAnalysis"))).toContain("凑十");
  });

  it("reads a question whose number the rules miss as one without a number, and leaves an analysis by option alone", async () => {
    const convert = async (lines: string[]) => {
      root && await rm(root, { recursive: true, force: true });
      root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-rules-")));
      const bytes = new TextEncoder().encode(lines.join("\n\n") + "\n"), sourcePath = path.join(root, "练习.md");
      await writeFile(sourcePath, bytes);
      const signal = new AbortController().signal;
      const input = await prepareStructuredImport({ sourcePath, sourceHash: createHash("sha256").update(bytes).digest("hex"), page: importAppearance().page, units: [], warnings: [],
        splitRules: compileMarkerRules({ version: 1, rules: [] }) }, parseMarkdownDocument(bytes.buffer as ArrayBuffer, signal), signal, async () => null);
      const { document } = await readChalkLeeArchive(new Uint8Array(await readFile((await importDocumentByRules(root, input, signal, () => {})).file.path)));
      return document.content.content.map((block: any) => block.type !== "question" ? block.type : [block.attrs.number.label ?? block.attrs.number.mode,
        ...block.content.map((part: any) => part.type === "optionGroup" ? part.content.map((option: any) => option.attrs.label).join("") : `${part.type}:${importText(part)}`)]);
    };
    // "（1）" is a subquestion's number in most papers, so no rule takes it; its options would pile into question 1.
    expect(await convert(["1. 甲题（  ）", "A．一", "B．二", "C．三", "D．四", "（1）乙题（  ）", "A．甲", "B．乙", "C．丙", "D．丁"]))
      .toEqual([["1", "questionStem:甲题（  ）", "ABCD"], ["none", "questionStem:（1）乙题（  ）", "ABCD"]]);
    // After an answer, the lines up to the next number were taken for that answer.
    expect(await convert(["1. 甲题（  ）", "A．一", "B．二", "【答案】A", "2：乙题（  ）", "A．甲", "B．乙", "【答案】B"]))
      .toEqual([["1", "questionStem:甲题（  ）", "AB", "questionAnswer:A"], ["none", "questionStem:2：乙题（  ）", "AB", "questionAnswer:B"]]);
    expect(await convert(["1. 甲题（  ）", "A．一 B．二 C．三 D．四", "（2）乙题（  ）", "A．甲 B．乙 C．丙 D．丁", "【答案】B"]))
      .toEqual([["1", "questionStem:甲题（  ） A．一 B．二 C．三 D．四"], ["none", "questionStem:（2）乙题（  ） A．甲 B．乙 C．丙 D．丁", "questionAnswer:B"]]);
    const [first] = await convert(["1. 下列函数中是一次函数的是（  ）", "A．y=x²", "B．y=2x+1", "【答案】B", "【解析】本题考查一次函数。", "逐项分析如下：", "A．不是；", "B．是。", "2. 乙题（  ）", "A．甲", "B．乙"]);
    expect(first.at(-1)).toBe("questionAnalysis:本题考查一次函数。 逐项分析如下： A．不是； B．是。");
  });
});
