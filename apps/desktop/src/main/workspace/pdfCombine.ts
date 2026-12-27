import { PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFRef } from "@cantoo/pdf-lib";

/** Search a view of the trailer without decoding a book's binary streams into a JS string. */
function hasEncryptionEntry(bytes: Buffer): boolean {
  const key = "/Encrypt";
  for (let at = bytes.indexOf(key); at >= 0; at = bytes.indexOf(key, at + key.length)) {
    const end = at + key.length;
    if (end === bytes.length || !/\w/.test(String.fromCharCode(bytes[end]))) return true;
  }
  return false;
}

/**
 * Whether the revision a reader sees is encrypted. PDF readers go by the newest trailer; some files keep an older,
 * encrypted revision under a newer plain one, and decrypting those would garble them.
 */
export function pdfIsEncrypted(bytes: Uint8Array): boolean {
  const pdf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = pdf.lastIndexOf("startxref");
  if (at < 0) return hasEncryptionEntry(pdf);
  const offset = Number(pdf.toString("latin1", at + 9, at + 40).match(/\d+/)?.[0]);
  if (!Number.isFinite(offset) || offset >= pdf.length) return hasEncryptionEntry(pdf.subarray(Math.max(0, pdf.lastIndexOf("trailer"))));
  if (/^\s*xref\b/.test(pdf.toString("latin1", offset, offset + 64))) {
    const trailer = pdf.indexOf("trailer", offset);
    if (trailer < 0) return false;
    const end = pdf.indexOf("startxref", trailer);
    return hasEncryptionEntry(pdf.subarray(trailer, end < 0 ? undefined : end));
  }
  // A cross-reference stream: its dictionary runs up to the stream keyword.
  const stream = pdf.indexOf("stream", offset);
  return hasEncryptionEntry(pdf.subarray(offset, stream < 0 ? offset + 4096 : stream));
}

/** Opens a PDF to take pages from; one that needs a password to open cannot be read. */
export async function loadPdf(bytes: Uint8Array, name: string): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, pdfIsEncrypted(bytes) ? { password: "", updateMetadata: false } : { ignoreEncryption: true, updateMetadata: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/password/i.test(message)) throw new Error(`《${name}》设置了打开密码，请先在其他软件中去掉密码。`);
    throw new Error(`《${name}》无法读取：${message}`);
  }
}

function created(title: string) {
  return PDFDocument.create({ updateMetadata: false }).then(document => {
    document.setTitle(title);
    document.setCreator("ChalkLee");
    document.setProducer("ChalkLee");
    const now = new Date();
    document.setCreationDate(now);
    document.setModificationDate(now);
    return document;
  });
}

/**
 * Bookmarks at the first page of each part, named after it, so a merged PDF can be found through and split again
 * where its files met.
 */
function addBookmarks(document: PDFDocument, marks: ReadonlyArray<{ title: string; page: PDFRef }>) {
  if (!marks.length) return;
  const context = document.context;
  const outlinesRef = context.nextRef();
  const refs = marks.map(() => context.nextRef());
  marks.forEach((mark, index) => {
    const item = context.obj({ Title: PDFHexString.fromText(mark.title), Parent: outlinesRef, Dest: [mark.page, PDFName.of("Fit")] });
    if (index > 0) item.set(PDFName.of("Prev"), refs[index - 1]);
    if (index < refs.length - 1) item.set(PDFName.of("Next"), refs[index + 1]);
    context.assign(refs[index], item);
  });
  context.assign(outlinesRef, context.obj({ Type: "Outlines", First: refs[0], Last: refs.at(-1)!, Count: PDFNumber.of(refs.length) }));
  document.catalog.set(PDFName.of("Outlines"), outlinesRef);
}

/** Pages of several PDFs in order, each file bookmarked where it starts. Pages are copied as they are. */
export async function mergePdfFiles(files: ReadonlyArray<{ name: string; title: string; bytes: Uint8Array }>, title: string): Promise<Uint8Array> {
  const merged = await created(title);
  const marks: Array<{ title: string; page: PDFRef }> = [];
  for (const file of files) {
    const source = await loadPdf(file.bytes, file.name);
    const pages = await merged.copyPages(source, source.getPageIndices());
    if (!pages.length) continue;
    pages.forEach(page => merged.addPage(page));
    marks.push({ title: file.title, page: pages[0].ref });
  }
  if (!merged.getPageCount()) throw new Error("所选 PDF 中没有页面。");
  if (files.length > 1) addBookmarks(merged, marks);
  return merged.save();
}

/** One PDF per part, each with the given pages (1-based, in the order given). */
export async function splitPdfFile(file: { name: string; bytes: Uint8Array }, parts: ReadonlyArray<{ title: string; pages: readonly number[] }>): Promise<Uint8Array[]> {
  const source = await loadPdf(file.bytes, file.name);
  const count = source.getPageCount();
  const results: Uint8Array[] = [];
  for (const part of parts) {
    if (!part.pages.length || part.pages.some(page => !Number.isInteger(page) || page < 1 || page > count)) throw new Error(`《${file.name}》共 ${count} 页，“${part.title}”的页码不在其中。`);
    const document = await created(part.title);
    (await document.copyPages(source, part.pages.map(page => page - 1))).forEach(page => document.addPage(page));
    results.push(await document.save());
  }
  return results;
}
