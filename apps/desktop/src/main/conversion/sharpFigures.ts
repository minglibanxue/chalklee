import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { ChalkLeeArchiveAssetInput } from "@chalklee/format";
import type { ImportImage, ImportUnit, PreparedImport } from "../../shared/conversion/types";
import type { PdfFigureRegion } from "../../shared/conversion/tasks";
import { cropEraseMarks, eraseCropInk, importCropRect, inkComponentsAt, maskCropPrefix, type PixelPoint, type PixelRect } from "./crop";
import { nativeImage } from "electron";
import type { ImportBox } from "./transcript";

/**
 * A conversion reads, transcribes and crops a PDF from page images of about 144 DPI, which is enough for a
 * model but blurs a figure on paper. Every crop of a page image is remembered by its bytes, so that when the
 * document is saved each figure can be drawn again from the PDF at print resolution, wherever in the
 * conversion it was cut, and however often a draft is compiled before then.
 */
/** `erase` marks, pixel by pixel of `rect`, the strokes of other figures taken out of the crop. */
type CroppedFrom = { unitId: string; pageImage: string; rect: PixelRect; prefix?: PixelRect; erase?: Uint8Array };
const croppedFrom = new Map<string, CroppedFrom>();
export type CropPlace = [string, CroppedFrom];
const REMEMBERED = 5000;
const pageImageKeys = new WeakMap<ImportImage, string>();

/** Keep where figures were cut, each as the latest: those cut again here, or cut where the pixels of a page are read. */
export function rememberCropPlaces(places: readonly CropPlace[]) {
  for (const [key, place] of places) {
    croppedFrom.delete(key);
    croppedFrom.set(key, place);
    if (croppedFrom.size > REMEMBERED) croppedFrom.delete(croppedFrom.keys().next().value!);
  }
}
/** What was cut since last asked, for keeping elsewhere; it is no longer kept here. */
export function takeCropPlaces(): CropPlace[] {
  const places = [...croppedFrom];
  croppedFrom.clear();
  return places;
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const pageImageKey = (image: ImportImage) => {
  let key = pageImageKeys.get(image);
  if (!key) { key = sha256(image.dataUrl); pageImageKeys.set(image, key); }
  return key;
};

/** Cut a figure out of one of a unit's images; a cut from a PDF page image can later be drawn again sharper.
 * `eraseBoxes` whiten whole areas of the page inside the crop, such as a speech bubble's tail beside a drawing. */
export function cropImportFigure(unit: Pick<ImportUnit, "id" | "page"> | undefined, image: ImportImage, box: ImportBox, prefixMask?: ImportBox, eraseInk?: PixelPoint[], eraseBoxes?: ImportBox[]) {
  const { image: source, size, rect } = importCropRect(image.dataUrl, box);
  const prefix = prefixMask ? importCropRect(image.dataUrl, prefixMask).rect : undefined;
  let erase = eraseInk?.length ? cropEraseMarks(inkComponentsAt(source.toBitmap(), size, eraseInk), size, rect) : undefined;
  if (eraseBoxes?.length) {
    erase ??= new Uint8Array(rect.width * rect.height);
    for (const area of eraseBoxes) {
      const { rect: at } = importCropRect(image.dataUrl, area);
      for (let y = Math.max(at.y, rect.y); y < Math.min(at.y + at.height, rect.y + rect.height); y++)
        erase.fill(1, (y - rect.y) * rect.width + Math.max(at.x, rect.x) - rect.x, (y - rect.y) * rect.width + Math.min(at.x + at.width, rect.x + rect.width) - rect.x);
    }
  }
  let cropped = prefix ? maskCropPrefix(source.crop(rect), rect, prefix) : source.crop(rect);
  if (erase) cropped = eraseCropInk(cropped, rect, erase);
  const dataUrl = cropped.toDataURL(), png = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  const place: CropPlace | undefined = unit?.page && image.id === unit.id
    ? [sha256(png), { unitId: unit.id, pageImage: pageImageKey(image), rect, ...(prefix ? { prefix } : {}), ...(erase ? { erase } : {}) }] : undefined;
  if (place) rememberCropPlaces([place]);
  return { png, dataUrl, size, rect, place };
}

export type PdfFigureRenderer = (source: Uint8Array, regions: PdfFigureRegion[], signal: AbortSignal) => Promise<(string | null)[]>;
let renderer: PdfFigureRenderer | undefined;
/** Set once the app has a renderer to draw PDF pages; without one, figures keep their page-image pixels. */
export function setPdfFigureRenderer(next: PdfFigureRenderer | undefined) { renderer = next; }

const RENDER_TIMEOUT_MS = 60000;

type PdfSources = Pick<PreparedImport, "sourcePath" | "sourceHash" | "sourceSnapshotPath" | "joined">;
/**
 * The file a unit's page was read from and its number there: the file this conversion read, which is where the original
 * was found even if it has moved since it was queued, or the answer file converted with it, whose pages were numbered
 * on from the paper's.
 */
export function pdfPageSource(input: PdfSources, page: number): { path: string; hash: string; page: number } {
  for (const entry of input.joined ?? []) {
    if (entry.firstPage && entry.pageCount && page >= entry.firstPage && page < entry.firstPage + entry.pageCount)
      return { path: entry.sourceSnapshotPath ?? entry.sourcePath, hash: entry.sourceHash, page: page - entry.firstPage + 1 };
  }
  return { path: input.sourceSnapshotPath ?? input.sourcePath, hash: input.sourceHash, page };
}

/** Read small printed glyphs from the PDF at print resolution, using the same
 * coordinate mapping as figure export. Failed renders retain reviewed pixels. */
export async function renderPdfTextDetails(input: PdfSources, unit: ImportUnit, boxes: ImportBox[], signal: AbortSignal) {
  const page = unit.images.find(image => image.id === unit.id);
  if (!renderer || !page || !unit.page || !boxes.length) return [];
  try {
    const where = pdfPageSource(input, unit.page);
    const source = await readFile(where.path);
    if (sha256(source) !== where.hash) return [];
    return await renderer(source, boxes.map(box => ({ page: where.page, rect: importCropRect(page.dataUrl, box).rect, ...(unit.sourceRegion ? { sourceRegion: unit.sourceRegion } : {}) })), AbortSignal.any([signal, AbortSignal.timeout(RENDER_TIMEOUT_MS)]));
  } catch {
    signal.throwIfAborted();
    return [];
  }
}

/**
 * The same assets, with each figure cropped from a page image of this PDF drawn again from the PDF at print
 * resolution. Its size on paper stays the same. Anything uncertain or failing keeps the original pixels:
 * a sharper figure is never a reason to hold back or alter a delivery.
 */
export async function sharpenPdfFigures(input: PreparedImport, assets: ChalkLeeArchiveAssetInput[], readSource: () => Promise<Uint8Array>, signal: AbortSignal, render = renderer): Promise<ChalkLeeArchiveAssetInput[]> {
  if (!render || !/\.pdf$/i.test(input.sourcePath)) return assets;
  // Verifying cached crops can decode a whole book of PNGs on the main thread.
  // Give the windows a turn between short batches, including while restoring masks.
  let nextYield = performance.now() + 12;
  const pause = async () => {
    await new Promise<void>(resolve => setImmediate(resolve));
    signal.throwIfAborted();
    nextYield = performance.now() + 12;
  };
  signal.throwIfAborted();
  const pages = new Map<string, { page: number; key: string; sourceRegion?: [number, number, number, number] }>();
  for (const unit of input.units) {
    if (performance.now() >= nextYield) await pause();
    const image = unit.page ? unit.images.find(image => image.id === unit.id) : undefined;
    if (image) pages.set(unit.id, { page: unit.page!, key: pageImageKey(image), ...(unit.sourceRegion ? { sourceRegion: unit.sourceRegion } : {}) });
  }
  const targets: { index: number; region: PdfFigureRegion; prefix?: PixelRect; erase?: Uint8Array }[] = [];
  for (const [index, asset] of assets.entries()) {
    if (performance.now() >= nextYield) await pause();
    if (asset.mediaType !== "image/png") continue;
    const assetHash = sha256(asset.data);
    let from = croppedFrom.get(assetHash);
    // The same picture cropped from another PDF (the paper converted twice) is located on that one's pages, not these.
    const here = (value: typeof from) => !!value && pages.get(value.unitId)?.key === value.pageImage;
    if (!here(from)) {
      from = undefined;
      // Recognition caches outlive the in-memory crop registry. Restore a
      // location only when both the saved asset and an exact source-page crop
      // have the same bytes; changed assets must keep their existing pixels.
      for (const unit of input.units) {
        const page = unit.page && unit.images.find(image => image.id === unit.id);
        const image = unit.images.find(image => image.id === asset.id && image.id !== unit.id);
        if (!page || !image?.pageBounds) continue;
        try {
          if (sha256(Buffer.from(image.dataUrl.slice(image.dataUrl.indexOf(",") + 1), "base64")) !== assetHash) continue;
          const crop = cropImportFigure(unit, page, image.pageBounds, image.prefixMask, image.eraseInk);
          if (sha256(crop.png) === assetHash) from = croppedFrom.get(assetHash);
        } catch { /* Invalid cached locations cannot change the saved figure. */ }
        if (from) break;
      }
    }
    const page = from && pages.get(from.unitId);
    if (from && page && page.key === from.pageImage) targets.push({ index, region: { page: page.page, rect: from.rect, ...(page.sourceRegion ? { sourceRegion: page.sourceRegion } : {}) }, ...(from.prefix ? { prefix: from.prefix } : {}), ...(from.erase ? { erase: from.erase } : {}) });
  }
  if (!targets.length) return assets;
  // Drawn from each file its pages were read from: the paper, and the answer file converted with it.
  const figures: (string | null)[] = targets.map(() => null);
  const files = new Map<string, { hash: string; read: () => Promise<Uint8Array>; orders: number[]; regions: PdfFigureRegion[] }>();
  targets.forEach((target, order) => {
    const where = pdfPageSource(input, target.region.page), main = where.path === (input.sourceSnapshotPath ?? input.sourcePath);
    const file = files.get(where.path) ?? { hash: where.hash, read: main ? readSource : async () => new Uint8Array(await readFile(where.path)), orders: [], regions: [] };
    files.set(where.path, file);
    file.orders.push(order); file.regions.push({ ...target.region, page: where.page });
  });
  for (const file of files.values()) {
    try {
      const source = await file.read();
      if (sha256(source) !== file.hash) continue;
      const drawn = await render(source, file.regions, AbortSignal.any([signal, AbortSignal.timeout(RENDER_TIMEOUT_MS)]));
      file.orders.forEach((order, index) => { figures[order] = drawn[index] ?? null; });
    } catch (error) {
      signal.throwIfAborted();
      console.warn("[import] 题图未能按原稿重新渲染，保留原来的图", error instanceof Error ? error.message : error);
    }
  }
  if (!figures.some(figure => typeof figure === "string")) return assets;
  const sharpened = [...assets];
  for (const [order, { index, region, prefix, erase }] of targets.entries()) {
    if (performance.now() >= nextYield) await pause();
    const figure = figures[order];
    const match = typeof figure === "string" && figure.match(/^data:image\/png;base64,([a-zA-Z0-9+/=]+)$/);
    if (match) {
      try {
        let sharp = prefix || erase ? nativeImage.createFromDataURL(figure!) : undefined;
        if (sharp && prefix) sharp = maskCropPrefix(sharp, region.rect, prefix);
        if (sharp && erase) sharp = eraseCropInk(sharp, region.rect, erase);
        const data = sharp ? sharp.toPNG() : Buffer.from(match[1], "base64");
        sharpened[index] = { ...assets[index], data };
      } catch { /* Keep the reviewed pixels if the sharper crop cannot retain its mask. */ }
    }
  }
  return sharpened;
}
