import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";

const runImportAgent = vi.hoisted(() => vi.fn());
vi.mock("./model", () => ({ runImportAgent, IMPORT_PROMPT_VERSION: "test", PDF_IMPORT_SYSTEM_PROMPT: "pdf" }));
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: vi.fn() } }));

const { REQUIREMENT_PLAN_PROMPT } = await import("./requirements");
const { saveImportDocument } = await import("./documentImport");
const { makeDocument } = await import("./replyBlocks");
const { listDocumentVersions, readDocumentVersion } = await import("../workspace/versions");

const REQUIREMENTS = "①中文语境下的标点符号均为全角，句号用“．”代替；②所有数学信息以行内公式的形式出现；③补上答案";
const plan = {
  replacements: [{ find: "。", replace: "．" }], fullWidthPunctuation: true, instructions: "数字和单位写成行内公式",
  notDone: [{ requirement: "补上答案", reason: "转换只保留原稿内容，可以转换后让 ChalkLee AI 另外做。" }]
};
const edits = { edits: [
  { id: "q1_p", before: "长为5cm", after: "长为 $5\\ \\mathrm{cm}$ " },
  { id: "q1_p", before: "求面积", after: "求周长" }
] };
const credentials = { baseUrl: "https://example.test", model: "m", apiKey: "k", requirements: REQUIREMENTS };
const conversion = { strategy: "autonomous-v1" as const, status: "converted" as const, structureModel: "m", calls: [], cachedUnits: 0 };
const stemText = (document: ChalkLeeDocument) => ((document.content.content as any[])[0].content[0].content[0].content as any[])
  .map(node => node.type === "text" ? node.text : `$${node.attrs.latex}$`).join("");

let root: string;
afterEach(async () => { runImportAgent.mockReset(); if (root) await rm(root, { recursive: true, force: true }); });

async function convert(credentialsUsed: Record<string, unknown> = credentials, status: "converted" | "draft" = "converted") {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-requirements-")));
  const sourcePath = path.join(root, "几何.pdf");
  await writeFile(sourcePath, "%PDF-1.4");
  const input = { sourcePath, sourceHash: "a".repeat(64), page: createEmptyChalkLeeDocument("").appearance.page, units: [], warnings: [] } as any;
  const document = makeDocument("几何", input, "几何.pdf");
  document.content.content = [{
    type: "question", attrs: { id: "q1", kind: "free-response", number: { mode: "auto" } },
    content: [{ type: "questionStem", attrs: { id: "q1_stem" }, content: [{ type: "paragraph", attrs: { id: "q1_p" }, content: [{ type: "text", text: "已知线段长为5cm,求面积。" }] }] }]
  }] as ChalkLeeDocument["content"]["content"];
  const result = await saveImportDocument({ root, input, credentials: credentialsUsed as any, title: "几何", sourceName: "几何.pdf" }, document, [], [],
    { ...conversion, status }, new AbortController().signal, () => {});
  const delivered = new Uint8Array(await readFile(result.file.path));
  return { result, delivered, document: (await readChalkLeeArchive(delivered)).document };
}

describe("tidying a conversion by the teacher's requirements", () => {
  it("changes only the form of the delivered copy and keeps the paper before as a version", async () => {
    runImportAgent.mockImplementation(async (_credentials, _input, _images, _signal, prompt) => JSON.stringify(prompt === REQUIREMENT_PLAN_PROMPT ? plan : edits));
    const { result, delivered, document } = await convert();

    expect(stemText(document)).toBe("已知线段长为$5\\ \\mathrm{cm}$，求面积．");
    // The first conversion, which later proofreading compares against, stays as converted.
    const initial = (await readChalkLeeArchive(await readFile(path.join(root, ".chalklee", "history", document.id, "initial.chalklee")))).document;
    expect(stemText(initial)).toBe("已知线段长为5cm,求面积。");
    expect(result.record.conversion?.requirements).toEqual({ changed: 3, notDone: plan.notDone, rejected: 1 });

    const history = await listDocumentVersions(root, result.file.path, delivered);
    const before = history.versions.find(version => version.label === "按转换要求整理前")!;
    expect(before).toBeDefined();
    expect(stemText((await readChalkLeeArchive(await readDocumentVersion(root, document.id, before.id))).document)).toBe("已知线段长为5cm,求面积。");
  });

  it("writes the answers asked for, marked as ChalkLee AI's, on the delivered copy only", async () => {
    runImportAgent.mockImplementation(async (_credentials, input, _images, _signal, prompt) => prompt === REQUIREMENT_PLAN_PROMPT
      ? JSON.stringify({ fillAnswers: { analysis: false }, layout: { fontSizePt: 12 } })
      : JSON.stringify({ answers: JSON.parse(input).questions.flatMap((unit: any) => unit.items.map((item: any) => ({ id: item.id, answer: "$S=5$" }))) }));
    const { result, document } = await convert({ ...credentials, requirements: "补上答案，正文小四" });
    const answer = ((document.content.content as any[])[0].content as any[]).find(part => part.type === "questionAnswer");
    expect(answer.attrs.origin).toBe("ai");
    expect(answer.content[0].content).toEqual([{ type: "mathInline", attrs: { latex: "S=5" } }]);
    expect(document.appearance.body.fontSizePt).toBe(12);
    expect(result.record.conversion?.requirements).toMatchObject({ changed: 1, answered: 1 });
    const initial = (await readChalkLeeArchive(await readFile(path.join(root, ".chalklee", "history", document.id, "initial.chalklee")))).document;
    expect(JSON.stringify(initial)).not.toContain("questionAnswer");
  });

  it("delivers the paper as converted when the requirements cannot be read", async () => {
    runImportAgent.mockRejectedValue(new Error("模型连接失败"));
    // Other requirements than above, which this model has not read yet.
    const { result, delivered, document } = await convert({ ...credentials, requirements: "句号用“．”" });
    expect(stemText(document)).toBe("已知线段长为5cm,求面积。");
    expect(result.record.conversion?.requirements).toBeUndefined();
    expect((await listDocumentVersions(root, result.file.path, delivered)).versions).toEqual([]);
  });

  it("leaves unfinished conversions and teachers without requirements alone", async () => {
    await convert({ ...credentials, requirements: undefined });
    await convert(credentials, "draft");
    // Types and difficulty are judged all the same; nothing is tidied.
    expect(runImportAgent.mock.calls.filter(call => call[6] !== "tagging")).toEqual([]);
  });
});
