import { chalkLeeSvgText, type ChalkLeeArchiveAssetInput } from "@chalklee/format";
import type { ImportImage } from "../../shared/conversion/types";

/**
 * The bytes of a paper's picture, decoded once. A paper is put together again on every write and every check, one fragment
 * at a time, and each fragment may use any of its pictures: decoding them all for each fragment took longer the more
 * fragments and the more pictures there were, and a paper with several answer files has many of both. Never changed in place.
 */
const decoded = new WeakMap<ImportImage, { dataUrl: string; bytes: Buffer }>();
export function importImageBytes(image: ImportImage): Buffer {
  const known = decoded.get(image);
  if (known && known.dataUrl === image.dataUrl) return known.bytes;
  const bytes = Buffer.from(image.dataUrl.slice(image.dataUrl.indexOf(",") + 1), "base64");
  decoded.set(image, { dataUrl: image.dataUrl, bytes });
  return bytes;
}

const drawings = new WeakMap<ImportImage, { svg: string; data: Buffer }>();

/** Keep the exact vector source, including its original labels, even after an individual copy is edited. */
export function importImageAsset(image: ImportImage): ChalkLeeArchiveAssetInput {
  const { id, sourceSvg: svg } = image;
  if (!svg) return { id, path: `assets/${id}.png`, mediaType: "image/png", data: importImageBytes(image) };
  let drawing = drawings.get(image);
  if (!drawing || drawing.svg !== svg) {
    const text = chalkLeeSvgText(svg);
    if (!text.length) throw new Error("原稿图中文字无法读取，请检查图片。");
    drawing = { svg, data: Buffer.from(svg) };
    drawings.set(image, drawing);
  }
  return { id, path: `assets/${id}.svg`, mediaType: "image/svg+xml", data: drawing.data };
}
