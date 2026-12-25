import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";
import { AgentWorkspaceService } from "./workspace";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { extractKnowledgeEntries } from "../../shared/questionBank/knowledge";
import type { QuestionContentNode } from "../../shared/questionBank/contentEdit";

const text = (value: string) => ({ type: "text", text: value });
const paragraph = (id: string, value: string) => ({ type: "paragraph", attrs: { id }, content: [text(value)] });
const heading = (id: string, value: string, knowledge?: Record<string, unknown>) => ({ type: "heading", attrs: { id, level: 2, ...(knowledge ? { knowledge } : {}) }, content: [text(value)] });

let root: string, service: AgentWorkspaceService;
const fileOf = (name: string) => path.join(root, `${name}.chalklee`);
async function write(name: string, content: unknown[]) {
  const document: ChalkLeeDocument = createEmptyChalkLeeDocument(name);
  document.content.content = content as ChalkLeeDocument["content"]["content"];
  document.metadata.knowledgeMarked = true;
  await writeFile(fileOf(name), await createChalkLeeArchive(document));
}
const savedDocument = async (name: string) => (await readChalkLeeArchive(await readFile(fileOf(name)))).document;
const words = async (name: string) => (await savedDocument(name)).content.content.map(node => ((node as QuestionContentNode).content ?? []).map(child => child.text ?? "").join(""));
const copyOf = (name: string, knowledgeId: string) => ({ path: fileOf(name), relativePath: `${name}.chalklee`, knowledgeId });

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-knowledge-content-")));
  service = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: vi.fn(), version: { reason: "edit" } });
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("editing a piece of knowledge from the library", () => {
  it("keeps separate column layouts when a card edit is saved to two papers and undone", async () => {
    const run = (id: string, count: number) => ({
      type: "box", attrs: { id: `run_${id}`, kind: "分栏", columns: { count }, label: "" },
      content: [paragraph(`before_${id}`, "导入"), { ...paragraph(id, "分母不能是零。"), attrs: { id, knowledge: { title: "分母", lastBlockId: id } } }, paragraph(`after_${id}`, "练习")]
    });
    await write("甲", [run("p", 2)]);
    await write("乙", [run("c", 3)]);
    const copies = [copyOf("甲", "p"), copyOf("乙", "c")];
    const loaded = await service.readKnowledgeForEdit(fileOf("甲"), "p", copies);
    expect(loaded.nodes.map(node => node.attrs?.id)).toEqual(["p"]);
    const after = [paragraph("p", "分母不等于零。")];
    const result = await service.saveKnowledgeContent({ path: fileOf("甲"), knowledgeId: "p", key: loaded.key, after }, copies);
    expect(result.changes).toHaveLength(2);
    for (const [name, id, count] of [["甲", "p", 2], ["乙", "c", 3]] as const) {
      const expected = run(id, count);
      expected.content[1].content = after[0].content;
      expect((await savedDocument(name)).content.content).toEqual([expected]);
    }
    for (const change of result.changes) expect((await service.restoreKnowledgeContent(change)).kept).toBe(false);
    expect((await savedDocument("甲")).content.content).toEqual([run("p", 2)]);
    expect((await savedDocument("乙")).content.content).toEqual([run("c", 3)]);
  });

  it("saves it to its document and to a copy that reads the same, keeping the copy's ids, and undoes both", async () => {
    await write("甲", [heading("k", "一、知识要点", { lastBlockId: "p", title: "整除" }), paragraph("p", "能被 2 整除的数叫偶数。"), paragraph("after", "练习")]);
    await write("乙", [heading("c", "一、知识要点", { lastBlockId: "cp", title: "整除" }), paragraph("cp", "能被 2 整除的数叫偶数。")]);
    const copies = [copyOf("甲", "k"), copyOf("乙", "c")];
    const loaded = await service.readKnowledgeForEdit(fileOf("甲"), "k", copies);
    expect(loaded.syncPapers).toBe(2);
    expect(loaded.nodes.map(node => node.content?.[0]?.text)).toEqual(["整除", "能被 2 整除的数叫偶数。"]);
    const after = structuredClone(loaded.nodes);
    after[1].content = [text("能被 2 整除的整数叫偶数。")];
    const result = await service.saveKnowledgeContent({ path: fileOf("甲"), knowledgeId: "k", key: loaded.key, after }, copies);
    expect(result).toMatchObject({ different: [], failed: [], error: null, knowledgeId: "k" });
    expect(result.changes).toHaveLength(2);
    // Its heading keeps its own words under the name it was given; the block after it is left alone.
    expect(await words("甲")).toEqual(["一、知识要点", "能被 2 整除的整数叫偶数。", "练习"]);
    expect(await words("乙")).toEqual(["一、知识要点", "能被 2 整除的整数叫偶数。"]);
    expect((await savedDocument("乙")).content.content.map(node => node.attrs?.id)).toEqual(["c", "cp"]);
    expect(extractKnowledgeEntries(await savedDocument("甲"), { path: fileOf("甲"), relativePath: "甲.chalklee", documentTitle: "甲" })[0]).toMatchObject({ knowledgeId: "k", title: "整除" });

    for (const change of [...result.changes].reverse()) expect((await service.restoreKnowledgeContent(change)).kept).toBe(false);
    expect(await words("甲")).toEqual(["一、知识要点", "能被 2 整除的数叫偶数。", "练习"]);
    expect(await words("乙")).toEqual(["一、知识要点", "能被 2 整除的数叫偶数。"]);
  });

  it("keeps source links and the knowledge range when moving a figure out of its paragraph", async () => {
    const document = createEmptyChalkLeeDocument("讲解");
    const asset = { id: "figure", path: "assets/figure.png", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) };
    const attrs = { id: "picture", assetId: asset.id, widthPt: 100 };
    document.metadata.knowledgeMarked = true;
    document.content.content = [
      heading("k", "考点", { lastBlockId: "line" }), paragraph("p", "讲解"),
      { type: "paragraph", attrs: { id: "line" }, content: [{ type: "imageInline", attrs }] }
    ] as ChalkLeeDocument["content"]["content"];
    const source = { nodeId: "line", sourceId: "pdf", locator: { kind: "pdf" as const, page: 1 } };
    document.provenance = { method: "import", sources: [{ id: "pdf", type: "pdf", fileName: "lesson.pdf" }], anchors: [source] };
    const bytes = await createChalkLeeArchive(document, [asset]);
    await writeFile(fileOf("甲"), bytes);
    await writeFile(fileOf("乙"), bytes);
    const loaded = await service.readKnowledgeForEdit(fileOf("甲"), "k");
    const after = [loaded.nodes[0], { type: "image", attrs: { ...attrs, layout: "wrap-left" } }, loaded.nodes[1]];
    const result = await service.saveKnowledgeContent({ path: fileOf("甲"), knowledgeId: "k", key: loaded.key, after }, [copyOf("乙", "k")]);
    expect(result.changes).toHaveLength(1);
    expect((await readFile(fileOf("乙"))).equals(bytes)).toBe(true);
    const saved = await savedDocument("甲");
    expect(saved.provenance?.anchors).toEqual([{ ...source, nodeId: "picture" }]);
    expect(saved.content.content[0]).toMatchObject({ attrs: { knowledge: { lastBlockId: "p" } } });
    expect(await service.restoreKnowledgeContent(result.changes[0])).toMatchObject({ saved: true, kept: false });
    const restored = await savedDocument("甲");
    expect(restored.provenance).toEqual(document.provenance);
    expect(restored.content).toEqual(document.content);
  });

  it("writes nothing when the piece was changed somewhere else after it was opened", async () => {
    await write("甲", [heading("k", "考点", { lastBlockId: "p" }), paragraph("p", "原来的讲解。")]);
    const loaded = await service.readKnowledgeForEdit(fileOf("甲"), "k");
    await write("甲", [heading("k", "考点", { lastBlockId: "p" }), paragraph("p", "别人改过的讲解。")]);
    const before = await readFile(fileOf("甲"));
    const after = structuredClone(loaded.nodes);
    after[1].content = [text("我的修改。")];
    await expect(service.saveKnowledgeContent({ path: fileOf("甲"), knowledgeId: "k", key: loaded.key, after }, [])).rejects.toThrow("已在别处修改");
    expect((await readFile(fileOf("甲"))).equals(before)).toBe(true);
  });

  it("keeps a later change when undoing", async () => {
    await write("甲", [heading("k", "考点", { lastBlockId: "p" }), paragraph("p", "原来的讲解。")]);
    const loaded = await service.readKnowledgeForEdit(fileOf("甲"), "k");
    const after = structuredClone(loaded.nodes);
    after[1].content = [text("第一次修改。")];
    const [change] = (await service.saveKnowledgeContent({ path: fileOf("甲"), knowledgeId: "k", key: loaded.key, after }, [])).changes;
    const again = await service.readKnowledgeForEdit(fileOf("甲"), "k");
    const later = structuredClone(again.nodes);
    later[1].content = [text("第二次修改。")];
    await service.saveKnowledgeContent({ path: fileOf("甲"), knowledgeId: "k", key: again.key, after: later }, []);
    expect((await service.restoreKnowledgeContent(change)).kept).toBe(true);
    expect(await words("甲")).toEqual(["考点", "第二次修改。"]);
  });
});
