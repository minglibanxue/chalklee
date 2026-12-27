import { BrowserWindow, nativeImage } from "electron";
import { createChalkLeeArchive, type ChalkLeeArchive } from "@chalklee/format";
import { createChalkLeeDocx, type DocxLaidOut, type DocxExportOptions } from "../../shared/document/docxExport";
import { createChalkLeeWsd } from "../../shared/document/wsdExport";
import { chalkLeeWordDefaultsDocument } from "../../shared/document/bodyFonts";
import { startsChalkLeeColumn } from "../../shared/document/columnStart";
import { ImportPreviewHost } from "../conversion/previewHost";

let defaultFonts: { latin?: string; chinese?: string } = {};

/**
 * This computer's default document faces, as the window reports them: they live in its storage, and Word exported
 * without it (ChalkLee AI, external AI) takes them as the toolbar's export does.
 */
export function setDocxDefaultFonts(value: unknown) {
  const fonts = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const face = (name: unknown) => typeof name === "string" && name.trim() && name.length <= 80 ? name.trim() : undefined;
  defaultFonts = { latin: face(fonts.latin), chinese: face(fonts.chinese) };
}

/**
 * Pictures go into Word as they are stored when Word reads them, JPEG photos and scans staying JPEG, so the document
 * is no larger than it has to be; other pictures and drawings become PNG, which every Word version opens.
 */
export async function renderChalkLeeDocx(archive: ChalkLeeArchive, options: DocxExportOptions): Promise<Uint8Array> {
  const { appearance, content } = archive.document;
  const asks = appearance.tableOfContents || (appearance.page.columnCount ?? 1) > 1 && content.content.some(startsChalkLeeColumn);
  const laidOut = asks ? await layOut(archive, options) : {};
  return renderEditable(archive, options, (document, view, readImage) => createChalkLeeDocx(document, view, readImage, laidOut));
}

/**
 * The pages the contents lists and the columns breaks go on by, laid out as this paper prints. Word fills in its own pages
 * when it updates the contents, so a paper too long to lay out in time goes without them.
 */
async function layOut(archive: ChalkLeeArchive, options: DocxExportOptions): Promise<DocxLaidOut> {
  try {
    const bytes = await createChalkLeeArchive(archive.document, archive.manifest.assets.map(asset => ({ ...asset, data: archive.assets[asset.id] })));
    return await new ImportPreviewHost().wordLayout(bytes, AbortSignal.timeout(30_000), { ...options, pages: undefined });
  } catch (error) {
    console.warn("[docx] 卷面未能排出，目录页码由 Word 更新目录时填写", error);
    return {};
  }
}

export async function renderChalkLeeWsd(archive: ChalkLeeArchive, options: DocxExportOptions): Promise<Uint8Array> {
  return renderEditable(archive, options, createChalkLeeWsd);
}

async function renderEditable(archive: ChalkLeeArchive, options: DocxExportOptions, create: typeof createChalkLeeWsd) {
  let host: BrowserWindow | undefined;
  let blank: Promise<void> | undefined;
  // The parts the document did not choose itself take this computer's defaults; already applied, they stay as they are.
  const withDefaults = { ...archive, document: chalkLeeWordDefaultsDocument(archive.document, defaultFonts.latin, defaultFonts.chinese) };
  try {
    return await create(withDefaults, options, async (data, mediaType) => {
      if (mediaType === "image/svg+xml") {
        // One blank page draws every picture. Pictures side by side are drawn together, and loading the page again for
        // each would abort the load before it.
        host ??= new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
        blank ??= host.loadURL('data:text/html,<meta http-equiv="Content-Security-Policy" content="default-src %27none%27; img-src data:">');
        await blank;
        const url = `data:image/svg+xml;base64,${Buffer.from(data).toString("base64")}`;
        const result = await host.webContents.executeJavaScript(`(async () => {
          const image = new Image(); image.src = ${JSON.stringify(url)}; await image.decode();
          const width = image.naturalWidth || 300, height = image.naturalHeight || 150;
          const scale = Math.min(2, 4096 / Math.max(width, height));
          const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
          canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
          return { data: canvas.toDataURL('image/png').split(',')[1], width, height };
        })()`, true) as { data: string; width: number; height: number };
        return { data: new Uint8Array(Buffer.from(result.data, "base64")), mediaType: "image/png", width: result.width, height: result.height };
      }
      const image = nativeImage.createFromBuffer(Buffer.from(data));
      if (image.isEmpty()) throw new Error("这份文档中有无法导出的图片，请替换后重试。");
      // By the bytes themselves: a picture's recorded type may not be what it holds.
      const kind = data[0] === 0xff && data[1] === 0xd8 ? "image/jpeg" : data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47 ? "image/png" : undefined;
      if (kind) return { data, mediaType: kind, ...image.getSize() };
      return { data: new Uint8Array(image.toPNG()), mediaType: "image/png", ...image.getSize() };
    });
  } finally { host?.destroy(); }
}
