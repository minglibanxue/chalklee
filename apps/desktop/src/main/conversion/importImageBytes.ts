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
