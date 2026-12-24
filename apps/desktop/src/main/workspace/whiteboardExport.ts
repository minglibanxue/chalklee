import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { BrowserWindow, dialog } from "electron";
import type { WhiteboardExportPdfRequest, WhiteboardExportPngRequest, WhiteboardExportResult } from "../../shared/whiteboard/types";
import { assertNotChalkLeeOriginal } from "./pdfExport";

async function writeFileAtomically(filePath: string, bytes: Uint8Array): Promise<void> {
  const temporary = `${filePath}.${randomUUID()}.next`;
  await writeFile(temporary, bytes, { flag: "wx" });
  try {
    await rename(temporary, filePath);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

function assertNotInternalFolder(destination: string): void {
  if (path.resolve(destination).split(path.sep).includes(".chalklee")) {
    throw new Error("不能导出到应用内部文件夹，请选择其他位置。");
  }
}

export async function exportWhiteboardPngFile(
  parentWindow: BrowserWindow,
  sourcePath: string,
  request: WhiteboardExportPngRequest
): Promise<WhiteboardExportResult> {
  const pngBytes = request.png instanceof ArrayBuffer ? new Uint8Array(request.png) : null;
  if (!pngBytes || pngBytes.byteLength < 8) throw new Error("板书图片内容无效，请重试。");

  const defaultPath = path.join(path.dirname(sourcePath), request.suggestedName.endsWith(".png") ? request.suggestedName : `${request.suggestedName}.png`);
  const saveResult = await dialog.showSaveDialog(parentWindow, {
    title: "导出当前页板书为图片",
    buttonLabel: "导出 PNG",
    defaultPath,
    filters: [{ name: "PNG 图片", extensions: ["png"] }],
    properties: ["createDirectory", "showOverwriteConfirmation"]
  });
  if (saveResult.canceled || !saveResult.filePath) return { canceled: true };

  const destination = /\.png$/i.test(saveResult.filePath) ? saveResult.filePath : `${saveResult.filePath}.png`;
  assertNotInternalFolder(destination);
  await assertNotChalkLeeOriginal(sourcePath, destination);
  await writeFileAtomically(destination, pngBytes);
  return { canceled: false, filePath: destination, byteLength: pngBytes.byteLength };
}

export async function exportWhiteboardPdfFile(
  parentWindow: BrowserWindow,
  sourcePath: string,
  request: WhiteboardExportPdfRequest
): Promise<WhiteboardExportResult> {
  const pages = whiteboardPdfPages(request);
  const defaultPath = path.join(path.dirname(sourcePath), request.suggestedName.endsWith(".pdf") ? request.suggestedName : `${request.suggestedName}.pdf`);
  const saveResult = await dialog.showSaveDialog(parentWindow, {
    title: "导出本题板书为 PDF",
    buttonLabel: "导出 PDF",
    defaultPath,
    filters: [{ name: "PDF 文档", extensions: ["pdf"] }],
    properties: ["createDirectory", "showOverwriteConfirmation"]
  });
  if (saveResult.canceled || !saveResult.filePath) return { canceled: true };

  const destination = /\.pdf$/i.test(saveResult.filePath) ? saveResult.filePath : `${saveResult.filePath}.pdf`;
  assertNotInternalFolder(destination);
  await assertNotChalkLeeOriginal(sourcePath, destination);
  const pdf = await renderWhiteboardPdf(pages, path.basename(destination, path.extname(destination)));
  await assertNotChalkLeeOriginal(sourcePath, destination);
  await writeFileAtomically(destination, pdf);
  return { canceled: false, filePath: destination, byteLength: pdf.byteLength };
}

type WhiteboardPdfPage = { dataUrl: string; width: number; height: number };

function whiteboardPdfPages(request: WhiteboardExportPdfRequest): WhiteboardPdfPage[] {
  if (!Array.isArray(request?.pages) || !request.pages.length) throw new Error("没有可导出的板书页。");
  return request.pages.map(page => {
    const bytes = page.png instanceof ArrayBuffer ? new Uint8Array(page.png) : null;
    if (!bytes || bytes.byteLength < 8) throw new Error("板书页面图像无效，请重试。");
    return {
      dataUrl: `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`,
      width: Math.max(1, Number(page.width) || 1280),
      height: Math.max(1, Number(page.height) || 720)
    };
  });
}

/** The pages of a question's whiteboard as one PDF, for a browser on another device to download. */
export async function whiteboardPdf(request: WhiteboardExportPdfRequest): Promise<Buffer> {
  return renderWhiteboardPdf(whiteboardPdfPages(request), String(request.suggestedName ?? "").replace(/\.pdf$/i, ""));
}

/** The longest side of a page, in inches. */
const PDF_PAGE_SIDE = 20;

async function renderWhiteboardPdf(pages: WhiteboardPdfPage[], title: string): Promise<Buffer> {
  const first = pages[0];
  // Each page has the size of its own picture.
  const styles = pages.map(({ width, height }, index) => {
    const scale = Math.min(1 / 96, PDF_PAGE_SIDE / Math.max(width, height)), size = [width * scale, height * scale].map(side => `${side.toFixed(3)}in`);
    return `@page p${index} { size: ${size.join(" ")}; margin: 0; }\n.p${index} { page: p${index}; width: ${size[0]}; height: ${size[1]}; }`;
  });
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
${styles.join("\n")}
html, body { margin: 0; padding: 0; background: #fff; }
.wb-pdf-page { break-after: page; overflow: hidden; }
.wb-pdf-page:last-child { break-after: auto; }
.wb-pdf-page img { width: 100%; height: 100%; display: block; }
</style></head><body>${pages.map((_, index) => `<div class="wb-pdf-page p${index}"><img></div>`).join("")}</body></html>`;

  const win = new BrowserWindow({
    show: false,
    width: Math.min(4000, Math.round(first.width)),
    height: Math.min(4000, Math.round(first.height)),
    webPreferences: { offscreen: true, sandbox: true }
  });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    // Without a title the file would be named after the page's address.
    await win.webContents.executeJavaScript(`document.title = ${JSON.stringify(title || "板书")}`);
    // The pictures come after the page: an address with them in it is too long to be opened.
    for (const [index, page] of pages.entries()) {
      await win.webContents.executeJavaScript(`(async image => { image.src = ${JSON.stringify(page.dataUrl)}; await image.decode(); })(document.images[${index}])`);
    }
    const pdf = await win.webContents.printToPDF({
      preferCSSPageSize: true,
      printBackground: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 }
    });
    if (pdf.byteLength < 5 || pdf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("PDF 生成结果无效，请重试。");
    }
    return pdf;
  } finally {
    win.destroy();
  }
}
