import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";
import { importAppearance } from "../../shared/conversion/importDocument";
import { packOwnFolder, writeOwnFolder, type Cutter, type CutRequest } from "./ownFolder";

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

  it("tells a picture's kind from its bytes when its file is called something else", async () => {
    await writeFile(path.join(folder, "document.json"), JSON.stringify(handWritten));
    await mkdir(path.join(folder, "assets"));
    await writeFile(path.join(folder, "assets", "fig_1.jpg"), PNG);
    const archive = await readChalkLeeArchive((await packOwnFolder(folder, 200 * MB, "卷")).bytes);
    expect(archive.manifest.assets).toEqual([expect.objectContaining({ id: "fig_1", path: "assets/fig_1.jpg", mediaType: "image/png" })]);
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
    // Never over a folder that is there: what is in it stays as it was.
    await writeFile(path.join(folder, "note.txt"), "mine");
    await expect(writeOwnFolder(folder, bytes)).rejects.toThrow();
    expect(await readdir(folder)).toEqual(["note.txt"]);
    folder = path.join(folder, "start");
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
    folder = path.dirname(folder);
  });

  it("cuts the pictures it names by their place in the original, one picture for one place", async () => {
    const write = (content: unknown[]) => writeFile(path.join(folder, "document.json"), JSON.stringify({ content }));
    await write([
      { type: "paragraph", content: [{ type: "text", text: "如图" }] },
      { type: "image", page: 2, crop: [100, 200, 300, 150], alt: "第1题图" },
      { type: "image", attrs: { id: "again" }, page: 2, crop: [100, 200, 300, 150], widthPt: 50 }]);
    const asked: CutRequest[][] = [];
    const cutWith = (data: Uint8Array): Cutter => async requests => { asked.push(requests); return requests.map(() => ({ data, mediaType: "image/png", widthPt: 180, heightPt: 90, box: [98, 199, 304, 152], fitted: true })); };
    const packed = await packOwnFolder(folder, 200 * MB, "卷", cutWith(PNG));
    expect(asked).toEqual([[{ page: 2, crop: [100, 200, 300, 150] }, { page: 2, crop: [100, 200, 300, 150] }]]);
    const archive = await readChalkLeeArchive(packed.bytes);
    const images = archive.document.content.content.filter(node => node.type === "image") as any[];
    expect(images[0]).toEqual({ type: "image", attrs: { id: expect.any(String), assetId: expect.stringMatching(/^cut_p2_/), widthPt: 180, heightPt: 90, alt: "第1题图" } });
    expect(images[1].attrs).toMatchObject({ id: "again", assetId: images[0].attrs.assetId, widthPt: 50, heightPt: 25 });
    expect(archive.manifest.assets).toEqual([expect.objectContaining({ id: images[0].attrs.assetId, path: `assets/cut/${images[0].attrs.assetId}.png` })]);
    expect(packed.cuts).toEqual([{ nodeId: images[0].attrs.id, page: 2, crop: [100, 200, 300, 150], box: [98, 199, 304, 152], fitted: true }, expect.objectContaining({ nodeId: "again" })]);
    // How sharply a picture is drawn when cut makes no other revision of the folder.
    expect((await packOwnFolder(folder, 200 * MB, "卷", cutWith(Buffer.concat([PNG, Buffer.from([0])])))).revision).toBe(packed.revision);
    // Only a PDF has pages to cut from; a box is in the page's thousandths.
    await expect(packOwnFolder(folder, 200 * MB, "卷")).rejects.toThrow("只有 PDF 原稿");
    await write([{ type: "image", page: 2, crop: [900, 0, 200, 100] }]);
    await expect(packOwnFolder(folder, 200 * MB, "卷", cutWith(PNG))).rejects.toThrow("超出了页面");
    await write([{ type: "image", page: 0, crop: [0, 0, 200, 100] }]);
    await expect(packOwnFolder(folder, 200 * MB, "卷", cutWith(PNG))).rejects.toThrow("page");
  });

  it("draws a cut picture in proportion with the document's text when its page is printed in larger type", async () => {
    await writeFile(path.join(folder, "document.json"), JSON.stringify({ appearance: { body: { fontSizePt: 11 } }, content: [
      { type: "image", page: 1, crop: [100, 200, 300, 150] },
      { type: "image", page: 1, crop: [100, 500, 300, 150], widthPt: 150 }] }));
    const cut: Cutter = async requests => requests.map(() => ({ data: PNG, mediaType: "image/png", widthPt: 180, heightPt: 90, box: [100, 200, 300, 150], fitted: false, printedBodyPt: 20 }));
    const images = (await readChalkLeeArchive((await packOwnFolder(folder, 200 * MB, "卷", cut)).bytes)).document.content.content as any[];
    // Text set at 11 pt from 20 pt type: 0.55 of its size on paper. A width the document gives stays.
    expect(images.map(image => [image.attrs.widthPt, image.attrs.heightPt])).toEqual([[99, 49.5], [150, 75]]);
  });
});
