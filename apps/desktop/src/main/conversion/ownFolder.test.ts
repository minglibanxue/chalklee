import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";
import { importAppearance } from "../../shared/conversion/importDocument";
import { packOwnFolder, writeOwnFolder } from "./ownFolder";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=", "base64");
const MB = 1024 * 1024;
let folder: string;
beforeEach(async () => { folder = await mkdtemp(path.join(tmpdir(), "chalklee-own-folder-")); });
afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

/** A document as a model writing it by hand might: no IDs below the question, no version, dates or appearance. */
const handWritten = {
  metadata: { title: "" },
  content: { type: "doc", content: [
    { type: "question", attrs: { id: "q1", number: { mode: "fixed", label: "1" } }, content: [
      { type: "questionStem", content: [
        { type: "paragraph", content: [{ type: "text", text: "如图，" }, { type: "text", text: "AB", marks: [{ type: "italic" }] }, { type: "mathInline", attrs: { latex: "\\angle 1=40^\\circ" } }] },
        { type: "image", attrs: { assetId: "fig_1", widthPt: 100, heightPt: 80 } }] },
      { type: "optionGroup", content: [
        { type: "option", attrs: { label: "A" }, content: [{ type: "paragraph", content: [{ type: "text", text: "甲" }] }] },
        { type: "option", attrs: { label: "B" }, content: [{ type: "paragraph", content: [{ type: "text", text: "乙" }] }] }] }] }] }
};

describe("a document delivered as a folder", () => {
  it("is packed into the .chalklee it stands for, with what bookkeeping alone decides filled in", async () => {
    await writeFile(path.join(folder, "document.json"), JSON.stringify(handWritten));
    await mkdir(path.join(folder, "assets", "pages"), { recursive: true });
    await writeFile(path.join(folder, "assets", "fig_1.png"), PNG);
    // A picture no longer referred to stays out; so do the system's hidden files.
    await writeFile(path.join(folder, "assets", "pages", "page_1.png"), PNG);
    await writeFile(path.join(folder, "assets", ".DS_Store"), "x");
    const packed = await packOwnFolder(folder, 200 * MB, "期中测试");
    const archive = await readChalkLeeArchive(packed.bytes);
    expect(archive.document.metadata.title).toBe("期中测试");
    expect(archive.manifest.assets.map(asset => asset.id)).toEqual(["fig_1"]);
    const ids: string[] = [];
    const visit = (node: any) => { if (node.attrs?.id) ids.push(node.attrs.id); node.content?.forEach(visit); };
    visit(archive.document.content);
    expect(ids.length).toBe(new Set(ids).size);
    expect(ids).toContain("q1");
    expect(ids.length).toBe(9);
    // The same folder packs to the same revision; a changed picture does not.
    expect((await packOwnFolder(folder, 200 * MB, "期中测试")).revision).toBe(packed.revision);
    await writeFile(path.join(folder, "assets", "fig_1.png"), Buffer.concat([PNG, Buffer.from([0])]));
    expect((await packOwnFolder(folder, 200 * MB, "期中测试")).revision).not.toBe(packed.revision);
  });

  it("says which picture is missing or named twice, and what a picture's file name means", async () => {
    await writeFile(path.join(folder, "document.json"), JSON.stringify(handWritten));
    await expect(packOwnFolder(folder, 200 * MB, "卷")).rejects.toThrow(/fig_1[\s\S]*文件名去掉扩展名就是 assetId/);
    await mkdir(path.join(folder, "assets"));
    await writeFile(path.join(folder, "assets", "fig_1.png"), PNG);
    await writeFile(path.join(folder, "assets", "fig_1.jpg"), PNG);
    await expect(packOwnFolder(folder, 200 * MB, "卷")).rejects.toThrow("两张图片都叫“fig_1”");
    await rm(path.join(folder, "assets", "fig_1.jpg"));
    await writeFile(path.join(folder, "document.json"), "{ not json");
    await expect(packOwnFolder(folder, 200 * MB, "卷")).rejects.toThrow("不是有效的 JSON");
  });

  it("writes a .chalklee out as a folder that packs back to the same document", async () => {
    const document: ChalkLeeDocument = {
      schemaVersion: "chalklee/0.3", id: "document_start", metadata: { title: "底稿", createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z" },
      appearance: importAppearance(),
      content: { type: "doc", content: [
        { type: "heading", attrs: { id: "node_7f3a", level: 2 }, content: [{ type: "text", text: "一、选择题" }] },
        { type: "paragraph", attrs: { id: "node_91c2" }, content: [{ type: "text", text: "1．下列各数中，" }, { type: "image", attrs: { id: "node_0d4e", assetId: "page 1/formula", widthPt: 30.004166, heightPt: 12 } } as any] }] },
      provenance: { method: "import", sources: [{ id: "original", type: "pdf", fileName: "卷.pdf" }], anchors: [{ nodeId: "node_91c2", sourceId: "original", locator: { kind: "pdf", page: 1, box: [80.12345, 120, 600, 40] } }] }
    } as ChalkLeeDocument;
    const bytes = await createChalkLeeArchive(document, [{ id: "page 1/formula", path: "assets/formula.png", mediaType: "image/png", data: PNG }]);
    await writeOwnFolder(folder, bytes, new Map([["page 1/formula", "formulas"]]));
    // A picture's ID that is no file name is given one, and the document refers to it by that; it goes in its group's folder.
    expect(await readdir(path.join(folder, "assets", "formulas"))).toEqual(["page_1_formula.png"]);
    const text = await readFile(path.join(folder, "document.json"), "utf8");
    expect(text).toContain('"assetId":"page_1_formula"');
    // Each paragraph on a line of its own, to be found by searching.
    expect(text.split("\n").some(line => line.trim().startsWith('{"type":"paragraph"') && line.includes("下列各数中"))).toBe(true);
    const archive = await readChalkLeeArchive((await packOwnFolder(folder, 200 * MB, "卷")).bytes);
    expect(archive.document.metadata.title).toBe("底稿");
    // Short IDs by kind, the anchors following them; sizes to a hundredth.
    expect(archive.document.content).toEqual(JSON.parse(JSON.stringify(document.content).replace("page 1/formula", "page_1_formula")
      .replace("node_7f3a", "h1").replace("node_91c2", "p1").replace("node_0d4e", "img1").replace("30.004166", "30")));
    expect(archive.document.provenance?.anchors).toEqual([{ nodeId: "p1", sourceId: "original", locator: { kind: "pdf", page: 1, box: [80.12, 120, 600, 40] } }]);
    expect(archive.document.appearance).toEqual((await readChalkLeeArchive(bytes)).document.appearance);
  });
});
