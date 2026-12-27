import { OPS, type PDFPageProxy } from "pdfjs-dist";
import type { ImportImage } from "../../../shared/conversion/types";

export type PdfMatrix = [number, number, number, number, number, number];
export const multiplyMatrix = (a: PdfMatrix, b: PdfMatrix): PdfMatrix => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

export async function extractPdfFigures(page: PDFPageProxy, pageNumber: number, signal?: AbortSignal): Promise<ImportImage[]> {
  const operations = await page.getOperatorList();
  const viewport = page.getViewport({ scale: 1 });
  const images: ImportImage[] = [];
  let transform: PdfMatrix = [1, 0, 0, 1, 0, 0];
  const stack: PdfMatrix[] = [];
  for (let index = 0; index < operations.fnArray.length; index++) {
    signal?.throwIfAborted();
    const op = operations.fnArray[index];
    const args = operations.argsArray[index];
    if (op === OPS.save) stack.push([...transform]);
    else if (op === OPS.restore) transform = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (op === OPS.transform) transform = multiplyMatrix(transform, args as PdfMatrix);
    else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) {
      const screen = multiplyMatrix(viewport.transform as PdfMatrix, transform);
      const points = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [screen[0] * x + screen[2] * y + screen[4], screen[1] * x + screen[3] * y + screen[5]]);
      const left = Math.min(...points.map(p => p[0]));
      const top = Math.min(...points.map(p => p[1]));
      const widthPt = Math.max(...points.map(p => p[0])) - left;
      const heightPt = Math.max(...points.map(p => p[1])) - top;
      if (widthPt < 12 || heightPt < 12 || widthPt * heightPt > viewport.width * viewport.height * .65) continue;
      // PDF objects can sit outside the visible page or be clipped by its
      // crop box. Their raw bitmap is not an independent visible figure;
      // retain the rendered page for recognition instead of invalid bounds.
      if (left < 0 || top < 0 || left + widthPt > viewport.width || top + heightPt > viewport.height) continue;
      try {
        // getOperatorList can allocate new image objects independently of the
        // display render. Their decoding may still be in flight when it returns.
        const raw = op === OPS.paintInlineImageXObject ? args[0] : await new Promise<any>((resolve, reject) => {
          const objects = String(args[0]).startsWith("g_") ? page.commonObjs : page.objs;
          const finish = (error?: Error, value?: unknown) => {
            clearTimeout(timeout);
            signal?.removeEventListener("abort", abort);
            if (error) reject(error); else resolve(value);
          };
          const abort = () => finish(new Error("已取消图像提取"));
          const timeout = setTimeout(() => finish(new Error("图像解码超时")), 10000);
          signal?.addEventListener("abort", abort, { once: true });
          if (signal?.aborted) { abort(); return; }
          objects.get(args[0], (value: unknown) => finish(undefined, value));
        });
        if (!raw || raw.width < 8 || raw.height < 8) continue;
        const canvas = document.createElement("canvas");
        canvas.width = raw.width; canvas.height = raw.height;
        const context = canvas.getContext("2d")!;
        if (raw.bitmap) {
          context.drawImage(raw.bitmap, 0, 0);
          if (leavesNoMark(canvas, context)) { canvas.width = canvas.height = 1; continue; }
        }
        else {
          const rgba = context.createImageData(raw.width, raw.height);
          if (raw.data?.length === rgba.data.length) rgba.data.set(raw.data);
          else if (raw.data?.length === raw.width * raw.height * 3) {
            for (let p = 0; p < raw.width * raw.height; p++) {
              rgba.data[p * 4] = raw.data[p * 3]; rgba.data[p * 4 + 1] = raw.data[p * 3 + 1]; rgba.data[p * 4 + 2] = raw.data[p * 3 + 2]; rgba.data[p * 4 + 3] = 255;
            }
          } else continue;
          if (blankPixels(rgba.data)) { canvas.width = canvas.height = 1; continue; }
          context.putImageData(rgba, 0, 0);
        }
        const dataUrl = canvas.toDataURL("image/png");
        if (!images.some(image => image.dataUrl === dataUrl)) images.push({
          id: `pdf_image_${pageNumber}_${images.length + 1}`, dataUrl, widthPt, heightPt,
          pageBounds: [left / viewport.width * 1000, top / viewport.height * 1000, widthPt / viewport.width * 1000, heightPt / viewport.height * 1000]
        });
        canvas.width = canvas.height = 1;
      } catch { /* The page image remains available when a PDF image cannot be decoded separately. */ }
    }
  }
  // Scanned PDFs often store a full page as several horizontal/tiled bitmap strips whose individual areas stay
  // below 65% of the page. When extracted bitmaps together cover most of the page as a tiled scan, none of them
  // is an isolated illustration; drop them so recognition crops real drawings from the rendered page instead.
  if (isTiledPageScan(images)) return [];
  return images;
}

/** Whether these pixels (RGBA) leave the paper white: a watermark set wholly transparent, a blank patch. */
function blankPixels(pixels: Uint8ClampedArray): boolean {
  for (let at = 0; at < pixels.length; at += 4) {
    if (pixels[at + 3] * (255 - Math.min(pixels[at], pixels[at + 1], pixels[at + 2])) > 255 * 4) return false;
  }
  return true;
}

/** Nothing of such a picture is seen, and the words it lies over are no part of it. A small copy settles most of them. */
function leavesNoMark(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D): boolean {
  const small = document.createElement("canvas");
  small.width = Math.min(64, canvas.width); small.height = Math.min(64, canvas.height);
  const copy = small.getContext("2d")!;
  copy.drawImage(canvas, 0, 0, small.width, small.height);
  return blankPixels(copy.getImageData(0, 0, small.width, small.height).data) && blankPixels(context.getImageData(0, 0, canvas.width, canvas.height).data);
}

/** Whether extracted PDF image objects tile most of the page like scanner strips rather than separate drawings. */
export function isTiledPageScan(images: readonly Pick<ImportImage, "pageBounds">[]): boolean {
  if (images.length < 2) return false;
  const boxes = images.flatMap(image => image.pageBounds ? [image.pageBounds] : []);
  if (boxes.length < 2) return false;
  const totalArea = boxes.reduce((sum, box) => sum + box[2] * box[3], 0);
  if (totalArea < 600_000) return false;
  // Require low pairwise overlap so genuine overlapping vector/bitmap layers are not confused with scan tiles.
  let overlapArea = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const ox = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
      const oy = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
      overlapArea += ox * oy;
    }
  }
  return overlapArea < totalArea * 0.15;
}
