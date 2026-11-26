import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { AgentWorkspaceService } from "../workspace";
import { listDocumentVersions } from "../../workspace/versions";
import { CHALKLEE_TOOLS, toolArguments } from "./catalog";
import type { ToolHost } from "./toolKit";

const saved = vi.hoisted(() => ({ requirements: "" }));
vi.mock("electron", () => ({ nativeImage: {} }));
vi.mock("../../settings/ai", () => ({
  conversionRequirements: async () => saved.requirements,
  setConversionRequirements: async (text: string) => { saved.requirements = text.trim(); },
  getAiCredentials: async () => { throw new Error("还没有模型"); }
}));

const tool = CHALKLEE_TOOLS.find(item => item.name === "conversion_requirements")!;
let root: string, host: ToolHost;
const run = async (args: Record<string, unknown>) => (await tool.execute(toolArguments(tool, args), host)).value as Record<string, any>;
const paperText = async () => ((await readChalkLeeArchive(await readFile(path.join(root, "期中.chalklee")))).document.content.content as any[])
  .map(node => node.content.map((child: any) => child.type === "text" ? child.text : `$${child.attrs.latex}$`).join("")).join("\n");

beforeEach(async () => {
  saved.requirements = "";
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-requirements-tool-")));
  const document = createEmptyChalkLeeDocument("期中");
  document.content.content = [
    { type: "paragraph", attrs: { id: "p1" }, content: [{ type: "text", text: "已知a=3,求b。" }] },
    { type: "paragraph", attrs: { id: "p2" }, content: [{ type: "text", text: "Read the passage, then answer." }] }
  ];
  await writeFile(path.join(root, "期中.chalklee"), await createChalkLeeArchive(document));
  host = { surface: "mcp", root, documents: new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: vi.fn() }) };
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("conversion requirements tool", () => {
  it("lets an agent fill answers the paper lacks, marked as written by AI", async () => {
    saved.requirements = "补上答案";
    const document = createEmptyChalkLeeDocument("练习");
    document.content.content = [{ type: "question", attrs: { id: "q1", kind: "choice", number: { mode: "auto" } }, content: [
      { type: "questionStem", attrs: { id: "q1_stem" }, content: [{ type: "paragraph", attrs: { id: "q1_p" }, content: [{ type: "text", text: "1+1=?" }] }] }
    ] }];
    await writeFile(path.join(root, "练习.chalklee"), await createChalkLeeArchive(document));
    const guide = await run({ path: "练习.chalklee" });
    expect(guide.unanswered).toEqual([{ items: [{ id: "q1", number: "1", needs: ["answer", "analysis"], text: "1+1=?" }] }]);
    const result = await run({ path: "练习.chalklee", expectedRevision: guide.revision, plan: { fillAnswers: { analysis: false } }, answers: [{ id: "q1", answer: "2" }] });
    expect(result).toMatchObject({ changed: 0, answered: 1 });
    const question = ((await readChalkLeeArchive(await readFile(path.join(root, "练习.chalklee")))).document.content.content as any[])[0];
    expect(question.content[1]).toMatchObject({ type: "questionAnswer", attrs: { origin: "ai" } });
  });

  it("reads and saves the requirements, as in settings", async () => {
    expect(await run({})).toEqual({ requirements: "" });
    expect(await run({ requirements: "句号用“．”\n" })).toEqual({ requirements: "句号用“．”", saved: true });
    expect(await run({})).toEqual({ requirements: "句号用“．”" });
  });

  it("asks for requirements before tidying", async () => {
    await expect(run({ path: "期中.chalklee" })).rejects.toThrow("还没有转换要求");
  });

  it("lets an agent without a model in ChalkLee read the guide, then checks what it sends", async () => {
    saved.requirements = "中文标点用全角，句号用“．”；数学信息写成行内公式；补上答案";
    const guide = await run({ path: "期中.chalklee" });
    expect(guide).toMatchObject({ requirements: saved.requirements, paragraphs: [{ id: "p1", text: "已知a=3,求b。" }, { id: "p2", text: "Read the passage, then answer." }] });
    expect(guide.guide).toContain("notDone");

    const result = await run({
      path: "期中.chalklee", expectedRevision: guide.revision,
      plan: { fullWidthPunctuation: true, replacements: [{ find: "。", replace: "．" }], notDone: [{ requirement: "补上答案", reason: "转换只保留原稿内容" }] },
      edits: [{ id: "p1", before: "a=3", after: "$a=3$" }, { id: "p1", before: "求b", after: "求c" }]
    });
    expect(result).toMatchObject({ changed: 3, rejected: 1, notDone: [{ requirement: "补上答案", reason: "转换只保留原稿内容" }] });
    expect(await paperText()).toBe("已知$a=3$，求b．\nRead the passage, then answer.");
    // The paper as it was stays a version.
    const current = new Uint8Array(await readFile(path.join(root, "期中.chalklee")));
    expect((await listDocumentVersions(root, path.join(root, "期中.chalklee"), current)).versions).toHaveLength(1);
    // A reply read from an older revision is not applied to newer content.
    await expect(run({ path: "期中.chalklee", expectedRevision: guide.revision, plan: { fullWidthPunctuation: true } })).rejects.toThrow("文档版本已变化");
  });
});
