import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeQuestionNode } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { agentQuestionInventory } from "../../shared/agent/editing";
import { undoTagEdit } from "../agent/tools/questionTags";
import { AgentWorkspaceService } from "../agent/workspace";
import { listDocumentVersions } from "../workspace/versions";
import { readWorkspaceTaggingPreferences, updateWorkspaceTaggingPreferences, writeWorkspaceTagTree } from "./questionIndex";
import { backfillTags } from "./tagBackfill";

const ask = vi.hoisted(() => vi.fn());
vi.mock("../conversion/model", () => ({ runImportAgent: ask }));
vi.mock("electron", () => ({ nativeImage: {} }));

const course = "初中数学";
const credentials = { model: "m", baseUrl: "https://example.test", apiKey: "dummy" };
const question = (id: string, tags: string[]): ChalkLeeQuestionNode => ({
  type: "question", attrs: { id, number: { mode: "auto" }, tags, difficulty: "easy" },
  content: [{ type: "questionStem", attrs: { id: id + "s" }, content: [{ type: "paragraph", attrs: { id: id + "p" }, content: [{ type: "text", text: "计算平方根" }] }] }]
});
let root: string, documents: AgentWorkspaceService;
const paper = (name: string) => ({ file: path.join(root, name + ".chalklee"), ids: ["a", "b"] });
const tags = async (name: string) => agentQuestionInventory((await readChalkLeeArchive(await readFile(paper(name).file))).document).map(q => q.node.attrs.tags);
const run = (names: string[], signal = new AbortController().signal) =>
  backfillTags(root, course, ["book"], names.map(paper), documents, credentials, signal);
// A request calls the questions it asks about q1, q2…: here only the one without a chosen tag, so the rest name none of them.
const reply = JSON.stringify({ tags: { q1: ["1.1 实数", "数轴", "我的专题", "随意编的标签"], q2: ["1.1 实数"], c: ["1.1 实数"] }, difficulty: { q1: "hard" } });

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-retag-")));
  documents = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: vi.fn() });
  await writeWorkspaceTagTree(root, { groups: [{ id: "m", name: course, children: [
    { id: "book", name: "人教版 七年级上册", children: ["1.1 实数"] },
    { id: "k", name: "知识点", children: ["数轴"] },
    { id: "t", name: "专题", children: ["我的专题"] }
  ] }], tags: [] });
  for (const name of ["七年级数学一", "七年级数学二", "八年级物理", "未识别"]) {
    const doc = createEmptyChalkLeeDocument(name);
    doc.content.content = [question("a", ["旧标签"]), question("b", ["1.1 实数"]), question("c", ["已移出"])];
    await writeFile(paper(name).file, await createChalkLeeArchive(doc));
  }
  ask.mockReset().mockResolvedValue(reply);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("adding classifications to existing papers", () => {
  it("saves choices per workspace, keeps other subjects and clears a choice on undo", async () => {
    await Promise.all([
      updateWorkspaceTaggingPreferences(root, { addPresets: ["book"], choices: { 初中数学: { book: false } } }),
      updateWorkspaceTaggingPreferences(root, { choices: { 初中物理: { $loose: true } } })
    ]);
    expect((await readWorkspaceTaggingPreferences(root)).choices).toEqual({ 初中数学: { book: false }, 初中物理: { $loose: true } });
    await expect(run(["七年级数学一"])).rejects.toThrow("分类");
    await updateWorkspaceTaggingPreferences(root, { choices: { 初中数学: {} }, removePresets: ["book"] });
    expect(await readWorkspaceTaggingPreferences(root)).toEqual({ onlyExisting: false, presets: [], choices: { 初中物理: { $loose: true } } });
  });
  it("persists a workspace's explicit supplement choice independently of group edits and other workspaces", async () => {
    const other = await mkdtemp(path.join(root, "other-"));
    await updateWorkspaceTaggingPreferences(root, { supplementKnowledge: true });
    await updateWorkspaceTaggingPreferences(root, { choices: { 初中数学: { book: false } } });
    await updateWorkspaceTaggingPreferences(other, { supplementKnowledge: false });
    expect(await readWorkspaceTaggingPreferences(root)).toMatchObject({ supplementKnowledge: true, choices: { 初中数学: { book: false } } });
    expect(await readWorkspaceTaggingPreferences(other)).toMatchObject({ supplementKnowledge: false });
  });
  it("allows deleted knowledge groups again on explicit opt-in, keeping existing group exclusions", async () => {
    await updateWorkspaceTaggingPreferences(root, { choices: { 初中数学: { $knowledge: false }, 初中物理: { $knowledge: false, group: false } } });
    await updateWorkspaceTaggingPreferences(root, { supplementKnowledge: false });
    expect((await readWorkspaceTaggingPreferences(root)).choices?.初中物理.$knowledge).toBe(false);
    const restored = await updateWorkspaceTaggingPreferences(root, { supplementKnowledge: true });
    expect(restored.choices).toEqual({ 初中数学: { $knowledge: false }, 初中物理: { group: false } });
  });
  it("asks only for missing selected tags, leaves other subjects and removed questions alone, and undoes across papers", async () => {
    const result = await run(["七年级数学一", "八年级物理", "未识别", "七年级数学二"]);
    expect(result).toMatchObject({ tagged: 2, skippedPapers: 1, stopped: false });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(JSON.parse(ask.mock.calls[0][1]).questions.map((item: { id: string }) => item.id)).toEqual(["q1"]);
    expect(await tags("七年级数学一")).toEqual([["旧标签", "1.1 实数"], ["1.1 实数"], ["已移出"]]);
    const file = paper("七年级数学一").file;
    const bytes = await readFile(file);
    expect((await listDocumentVersions(root, file, bytes)).versions.length).toBeGreaterThan(0);
    expect(agentQuestionInventory((await readChalkLeeArchive(bytes)).document)[0].node.attrs.difficulty).toBe("easy");
    await documents.updateQuestions(paper("七年级数学二").file, undefined, [{ questionId: "a", patch: { attrs: { tags: ["手动修改"] } } }]);
    const host = { surface: "assistant" as const, documents, root };
    await expect(undoTagEdit(host, "last", "backfill")).rejects.toThrow("找不到");
    const undone = await undoTagEdit(host, result.undoId!, "backfill");
    expect(undone.restored).toBe(1);
    expect(undone.kept).toHaveLength(1);
    expect((await tags("七年级数学一"))[0]).toEqual(["旧标签"]);
    expect((await tags("七年级数学二"))[0]).toEqual(["手动修改"]);
  });
  it("stops on a revision conflict and keeps a usable undo for the completed papers", async () => {
    ask.mockResolvedValueOnce(reply).mockImplementationOnce(async () => {
      await documents.updateQuestions(paper("七年级数学二").file, undefined, [{ questionId: "a", patch: { attrs: { tags: ["新标签"] } } }]);
      return reply;
    });
    const result = await run(["七年级数学一", "七年级数学二"]);
    expect(result.tagged).toBe(1);
    expect(result.problem).toContain("版本");
    expect((await tags("七年级数学二"))[0]).toEqual(["新标签"]);
    expect((await undoTagEdit({ surface: "assistant", documents, root }, result.undoId!)).restored).toBe(1);
  });
  it("does not save a reply that came after stopping", async () => {
    const controller = new AbortController();
    ask.mockImplementationOnce(async () => { controller.abort(); return reply; });
    expect(await run(["七年级数学一"], controller.signal)).toMatchObject({ tagged: 0, stopped: true });
    expect((await tags("七年级数学一"))[0]).toEqual(["旧标签"]);
  });
});
