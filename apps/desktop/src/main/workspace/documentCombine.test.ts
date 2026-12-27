import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PDFDocument, PDFName, StandardFonts } from "@cantoo/pdf-lib";
import { createChalkLeeArchive, readChalkLeeArchive } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { WorkspaceFileOperations } from "./fileOperations";
import { pdfIsEncrypted } from "./pdfCombine";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function setup() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-combine-")));
  roots.push(root);
  return { root, operations: new WorkspaceFileOperations({ trash: async () => undefined }) };
}

/** A PDF whose pages say which file and page they are, sized apart so pages can be told from each other. */
async function pdf(file: string, label: string, pages: number, encrypt = false) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= pages; page++) document.addPage([300 + page, 400]).drawText(`${label} ${page}`, { x: 20, y: 300, font, size: 18 });
  if (encrypt) await document.encrypt({ userPassword: "", ownerPassword: "owner", permissions: { printing: "highResolution" } });
  await writeFile(file, await document.save());
}

async function pageWidths(file: string) {
  const document = await PDFDocument.load(await readFile(file));
  return document.getPages().map(page => page.getWidth());
}

describe("merging and splitting PDFs", () => {
  it("merges PDFs in the order chosen, bookmarks each file, and leaves the files as they were", async () => {
    const { root, operations } = await setup();
    await mkdir(path.join(root, "卷"));
    await pdf(path.join(root, "卷", "试卷.pdf"), "paper", 2);
    await pdf(path.join(root, "答案.pdf"), "answer", 1);
    const before = await readFile(path.join(root, "答案.pdf"));
    const result = await operations.merge(root, [path.join(root, "卷", "试卷.pdf"), path.join(root, "答案.pdf")], "期中（含答案）");
    expect(result.created).toEqual([path.join(root, "卷", "期中（含答案）.pdf")]);
    expect(await pageWidths(result.targetPath!)).toEqual([301, 302, 301]);
    const merged = await PDFDocument.load(await readFile(result.targetPath!));
    expect(merged.getTitle()).toBe("期中（含答案）");
    expect(merged.catalog.get(PDFName.of("Outlines"))).toBeDefined();
    expect(await readFile(path.join(root, "答案.pdf"))).toEqual(before);
  });

  it("never replaces a file of the same name", async () => {
    const { root, operations } = await setup();
    await pdf(path.join(root, "a.pdf"), "a", 1);
    await pdf(path.join(root, "b.pdf"), "b", 1);
    await writeFile(path.join(root, "合并.pdf"), "keep");
    const result = await operations.merge(root, [path.join(root, "a.pdf"), path.join(root, "b.pdf")], "合并.pdf");
    expect(path.basename(result.targetPath!)).toBe("合并 副本.pdf");
    expect(await readFile(path.join(root, "合并.pdf"), "utf8")).toBe("keep");
  });

  it("splits a PDF into the pages of each part, keeping the original", async () => {
    const { root, operations } = await setup();
    const book = path.join(root, "合集.pdf");
    await pdf(book, "book", 5);
    const result = await operations.split(root, book, [{ name: "第一份", pages: [1, 2] }, { name: "第三份", pages: [5] }]);
    expect(result.created.map(file => path.basename(file))).toEqual(["第一份.pdf", "第三份.pdf"]);
    expect(await pageWidths(result.created[0])).toEqual([301, 302]);
    expect(await pageWidths(result.created[1])).toEqual([305]);
    expect(await pageWidths(book)).toHaveLength(5);
    await expect(operations.split(root, book, [{ name: "超出", pages: [6] }])).rejects.toThrow("共 5 页");
  });

  it("takes pages from a PDF that only restricts editing, and writes them readable", async () => {
    const { root, operations } = await setup();
    const locked = path.join(root, "答案.pdf");
    await pdf(locked, "locked", 2, true);
    expect(pdfIsEncrypted(await readFile(locked))).toBe(true);
    const result = await operations.split(root, locked, [{ name: "第二页", pages: [2] }]);
    const written = await readFile(result.targetPath!);
    expect(pdfIsEncrypted(written)).toBe(false);
    expect(await pageWidths(result.targetPath!)).toEqual([302]);
  });

  it("goes by the newest revision: a plain save over an encrypted one is read as plain", () => {
    const older = "%PDF-1.7\n1 0 obj<</Type/XRef/Encrypt 9 0 R/Size 3>>stream\nx\nendstream\nendobj\n";
    const offset = older.length;
    const newer = `xref\n0 1\n0000000000 65535 f \ntrailer\n<</Size 3/Root 2 0 R/Prev 9>>\nstartxref\n${offset}\n%%EOF`;
    expect(pdfIsEncrypted(new TextEncoder().encode(older + newer))).toBe(false);
    const encrypted = `xref\n0 1\n0000000000 65535 f \ntrailer\n<</Size 3/Root 2 0 R/Encrypt 9 0 R>>\nstartxref\n${offset}\n%%EOF`;
    expect(pdfIsEncrypted(new TextEncoder().encode(older + encrypted))).toBe(true);
  });

  it("reads the current cross-reference dictionary within a view of a binary PDF", () => {
    const prefix = Buffer.alloc(8192, 0xff);
    prefix.write("%PDF-1.7\n");
    const input = (entry: string) => {
      const tail = Buffer.from(`1 0 obj<</Type/XRef/EncryptMetadata false${entry}>>stream\n/Encrypt\nendstream\nendobj\nstartxref\n${prefix.length}\n%%EOF`);
      const packed = Buffer.concat([Buffer.from("padding"), prefix, tail, Buffer.from("startxref\n0")]);
      return packed.subarray(7, 7 + prefix.length + tail.length);
    };
    expect(pdfIsEncrypted(input(""))).toBe(false);
    expect(pdfIsEncrypted(input("/Encrypt 3 0 R"))).toBe(true);
  });
});

describe("merging and splitting ChalkLee files", () => {
  async function chalklee(file: string, title: string, stems: string[]) {
    const document = createEmptyChalkLeeDocument(title);
    document.content.content = stems.map((stem, index) => ({
      type: "question", attrs: { id: `${title}_${index}`, number: { mode: "auto" } },
      content: [{ type: "questionStem", attrs: { id: `${title}_${index}_stem` }, content: [{ type: "paragraph", attrs: { id: `${title}_${index}_p` }, content: [{ type: "text", text: stem }] }] }]
    })) as never;
    await writeFile(file, await createChalkLeeArchive(document));
  }

  it("merges ChalkLee into a new file beside the first, recording each source by its workspace path", async () => {
    const { root, operations } = await setup();
    await mkdir(path.join(root, "数学"));
    await chalklee(path.join(root, "数学", "周测一.chalklee"), "一", ["1+1"]);
    await chalklee(path.join(root, "周测二.chalklee"), "二", ["2+2"]);
    const result = await operations.merge(root, [path.join(root, "数学", "周测一.chalklee"), path.join(root, "周测二.chalklee")], "周测");
    expect(result.targetPath).toBe(path.join(root, "数学", "周测.chalklee"));
    const merged = await readChalkLeeArchive(await readFile(result.targetPath!));
    expect(merged.document.metadata.title).toBe("周测");
    expect(merged.document.provenance?.sources.map(source => source.relativePath)).toEqual(["数学/周测一.chalklee", "周测二.chalklee"]);
  });

  it("refuses to mix PDFs with ChalkLee, or to merge folders", async () => {
    const { root, operations } = await setup();
    await pdf(path.join(root, "a.pdf"), "a", 1);
    await chalklee(path.join(root, "b.chalklee"), "b", ["x"]);
    await mkdir(path.join(root, "文件夹"));
    await expect(operations.merge(root, [path.join(root, "a.pdf"), path.join(root, "b.chalklee")], "x")).rejects.toThrow("只能合并几份 PDF，或几份 ChalkLee");
    await expect(operations.merge(root, [path.join(root, "a.pdf"), path.join(root, "文件夹")], "x")).rejects.toThrow("不能合并文件夹");
    expect((await readdir(root)).sort()).toEqual(["a.pdf", "b.chalklee", "文件夹"]);
  });
});
