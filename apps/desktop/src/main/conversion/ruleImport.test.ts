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
});
