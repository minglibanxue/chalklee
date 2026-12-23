import type { Binary } from "./binary";
import type { StyleReader } from "./styleReader";
import type { WordAsset } from "../model";
import { bitmap } from "../docImages";
import { metafileBitmap } from "./metafileBitmap";
import { emfSvg } from "../emf";

/** Some image resources wrap a single opaque, uncropped DIB in an EMF.
 * Only unwrap the simple full-source STRETCHBLT form, with no prior or
 * subsequent painting and no source-space transform. */
function bitmapResource(data: Binary, start: number, size: number) {
  const end = start + size;
  let p = start;
  for (const kind of [1, 17, 11, 9]) {
    if (p + 8 > end || data.int(p) !== kind) return;
    const length = data.int(p + 4);
    if (length < 8 || length > end - p) return;
    p += length;
  }
  if (p + 160 > end || data.int(p) !== 77 || data.int(p + 40) !== 0xcc0020 ||
      data.int(p + 44) || data.int(p + 48) || data.float(p + 52) !== 1 || data.float(p + 64) !== 1 ||
      data.int(p + 56) || data.int(p + 60) || data.int(p + 68) || data.int(p + 72) || data.int(p + 80)) return;
  const length = data.int(p + 4), width = data.int(p + 100), height = data.int(p + 104);
  if (width < 1 || height < 1 || width * height > 4194304 || length !== 160 + width * height * 4 ||
      p + length + 8 > end || data.int(p + length) !== 14 || data.int(p + length + 4) !== end - p - length) return;
  if (data.int(p + 148) !== 0xff0000 || data.int(p + 152) !== 0xff00 || data.int(p + 156) !== 0xff) return;
  if (data.int(p + 84) !== 108 || data.int(p + 88) !== 52 || data.int(p + 92) !== 160 || data.int(p + 96) !== length - 160 ||
      data.int(p + 108) !== 40 || data.int(p + 112) !== width || data.int(p + 116) !== height ||
      data.int(p + 120) !== 0x200001 || data.int(p + 124) !== 3 || data.int(p + 140) !== 0) return;
  return bitmap(data.bytes(p + 108, length - 108));
}

/** A bitmap pasted through a metafile can be carried by STRETCHDIBITS
 * with a negative window height. Its destination must span the logical
 * window in the same direction, with no clipping or other artwork. */
function stretchDib(data: Binary, start: number, size: number) {
  const end = start + size;
  let w = 0, h = 0, p = start, pixels = 0, bytes = 0;
  while (p + 8 <= end) {
    const type = data.int(p), n = data.int(p + 4);
    if (n < 8 || n > end - p) return;
    if (type === 9 && n === 16) {
      w = data.int(p + 8);
      h = data.int(p + 12);
    } else if (type === 10 && n === 16) {
      if (data.int(p + 8) || data.int(p + 12)) return;
    } else if (type === 81) {
      if (pixels || w <= 0 || !h || n < 120 || data.int(p + 24) || data.int(p + 28) ||
          data.int(p + 32) || data.int(p + 36) || data.int(p + 48) !== 80 || data.int(p + 52) !== 40 ||
          data.int(p + 56) !== 120 || data.int(p + 60) !== n - 120 || data.int(p + 64) ||
          data.int(p + 68) !== 0xcc0020 || data.int(p + 72) !== w || data.int(p + 76) !== h) return;
      pixels = p + 80;
      bytes = n - 80;
      const width = data.int(p + 40), height = data.int(p + 44), depth = data.word(pixels + 14);
      if (width < 1 || height < 1 || width * height > 4194304 || data.int(pixels) !== 40 ||
          data.int(pixels + 4) !== width || data.int(pixels + 8) !== height || data.word(pixels + 12) !== 1 ||
          (depth !== 24 && depth !== 32) || data.int(pixels + 16) || data.int(pixels + 32) ||
          Math.ceil(width * depth / 32) * 4 * height !== bytes - 40) return;
    } else if (type === 14) {
      if (p + n === end && pixels) return bitmap(data.bytes(pixels, bytes));
      return;
    } else if (type === 75 && n === 16 && !data.int(p + 8) && data.int(p + 12) === 5) {
      // Reset an empty clip region.
    } else if (![1, 11, 17, 21, 37, 48, 70].includes(type)) return;
    p += n;
  }
}

export type IndexedPicture = WordAsset & { descent?: number };

/** Indexed image resources precede the style tables. Never display the pool as a gallery:
 * a resource can belong to a master, an unused style, or several different pictures. */
export function pictures(data: Binary, until: number, pool?: { end: number }) {
  const images = new Map<number, IndexedPicture>();
  const tail = data.legacyPages ? 0 : 4;
  const prefix = data.extendedPictures ? 58 : 10;
  for (let p = prefix; p + 12 < until; p++) {
    if (data.byte(p) !== 137 && data.byte(p) !== 255 && data.byte(p) !== 71 && data.byte(p) !== 1) continue;
    const size = data.int(p - 4);
    if (size < 20 || size > 16 * 1024 * 1024 || p + size > until) continue;
    const asset = pictureResource(data, p, size);
    if (asset) {
      const descent = tail && p + size + tail <= until ? data.int(p + size) : 0;
      images.set(data.word(p - prefix), descent > 0 ? { ...asset, descent } : asset);
      if (pool && p + size + tail <= until) pool.end = p + size + tail;
    }
    if (asset || (size >= 88 && data.int(p) === 1 && data.int(p + 40) === 0x464d4520 && data.int(p + 48) === size)) p += size - 1;
  }
  return images;
}

export function readPictures(reader: StyleReader) {
  const images = new Map<number, IndexedPicture>();
  reader.list(key => {
    // The extended descriptor stores kind, format ID, dimensions,
    // and 24 bytes of resource metadata before the byte count.
    reader.take(reader.data.extendedPictures ? 52 : 4);
    const size = reader.int(), p = reader.take(size);
    const asset = pictureResource(reader.data, p, size);
    // The descent belongs to the indexed picture, in paper units
    // before any scaling applied by the segment that displays it.
    const descent = reader.data.legacyPages ? 0 : reader.int();
    if (asset) images.set(key, descent > 0 ? { ...asset, descent } : asset);
  });
  return images;
}

function pictureResource(data: Binary, p: number, size: number): WordAsset | undefined {
  if (size < 20 || size > 16 * 1024 * 1024) return;
  // The resource length can include a padding byte after the PNG.
  // Keep the declared stride but pass only the image to the decoder.
  const pngEnd = (end: number) => data.int(end - 8) === 0x444e4549 && (data.int(end - 4) >>> 0) === 0x826042ae;
  const png = data.int(p) === 0x474e5089 && data.int(p + 4) === 0x0a1a0a0d
    ? pngEnd(p + size) ? size : pngEnd(p + size - 1) ? size - 1 : 0 : 0;
  const gif = data.int(p) === 0x38464947 && data.byte(p + 5) === 97 && data.byte(p + size - 1) === 59;
  const jpg = data.word(p) === 0xd8ff && data.word(p + size - 2) === 0xd9ff;
  if (size >= 88 && data.int(p) === 1 && data.int(p + 40) === 0x464d4520 && data.int(p + 48) === size) {
    const picture = bitmapResource(data, p, size) ?? stretchDib(data, p, size) ?? metafileBitmap(data, p, size);
    if (picture) return picture;
    const bytes = emfSvg(data.bytes(p, size));
    if (bytes) return { bytes, mime: "image/svg+xml" };
  }
  if (png || jpg || gif) return { bytes: data.bytes(p, png || size), mime: png ? "image/png" : gif ? "image/gif" : "image/jpeg" };
}
