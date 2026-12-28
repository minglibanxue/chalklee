import { nativeImage } from "electron";
import { createHash } from "node:crypto";
import type { ChalkLeeArchiveAssetInput } from "@chalklee/format";
import { imageMediaType } from "../../shared/markdown/localImages";

/** A picture's pixels, four bytes each with alpha last, and the same picture as a JPEG of a given quality. */
export type PictureReader = (png: Uint8Array) => { pixels: Uint8Array; jpeg(quality: number): Uint8Array } | null;

const readWithElectron: PictureReader = png => {
  const image = nativeImage.createFromBuffer(Buffer.from(png));
  return image.isEmpty() ? null : { pixels: image.toBitmap(), jpeg: quality => image.toJPEG(quality) };
};

/** On paper a JPEG of this quality looks as the PNG does. */
const QUALITY = 90;
/** A JPEG takes the place of the PNG only when it needs at most this share of the bytes. */
const AT_MOST = 0.7;
/** A picture of at most this many colours is a drawing, and stays PNG with its edges sharp. */
const DRAWING_COLOURS = 128;
/**
 * One of at most this many can be a drawing with smooth edges or a scan in greys. The specks of a scan take a PNG more
 * than three times the bytes of its JPEG; a clean drawing takes less.
 */
const GREY_COLOURS = 256, AT_MOST_GREY = 1 / 3;

// A draft and its delivery often contain the same drawings. Keep only the
// fingerprints of successfully inspected PNGs, never their decoded pixels.
const keptPngs = new Set<string>();
const MAX_KEPT_PNGS = 4096;

/** A submission's preview can outlive the worker that inspected its pictures.
 * Carry only the bounded set of successful decisions into a new worker. */
export function keptPngHashes(): string[] {
  return [...keptPngs];
}

export function restoreKeptPngs(hashes: readonly string[]) {
  for (const hash of hashes) rememberPng(hash);
}

function rememberPng(key: string) {
  if (keptPngs.has(key)) return;
  if (keptPngs.size >= MAX_KEPT_PNGS) keptPngs.delete(keptPngs.values().next().value!);
  keptPngs.add(key);
}

function compactPng(png: Uint8Array) {
  const key = createHash("sha256").update(png).digest("hex");
  if (keptPngs.has(key)) return null;
  const jpeg = smallerJpeg(png, readWithElectron);
  if (jpeg === null) rememberPng(key);
  return jpeg;
}

/**
 * A conversion keeps its figures and pages as PNG, as they are cut from page images. A scan or a photograph as PNG
 * takes several times the bytes of a JPEG that looks the same, so those are kept as JPEG: pictures with more colours
 * than a drawing, no transparency, and a JPEG clearly smaller. What a picture holds is read from its bytes, as a PNG can
 * be named as a JPEG. The rest stay as they are. A picture keeps its ID, so whatever refers to it is unchanged. One that
 * cannot be read stays PNG: a smaller file never holds back a delivery.
 */
export async function compactConvertedPictures(assets: readonly ChalkLeeArchiveAssetInput[], signal?: AbortSignal, read?: PictureReader): Promise<ChalkLeeArchiveAssetInput[]> {
  const paths = new Set(assets.map(asset => asset.path)), compacted: ChalkLeeArchiveAssetInput[] = [];
  const compact = read ? (png: Uint8Array) => smallerJpeg(png, read) : compactPng;
  for (const asset of assets) {
    signal?.throwIfAborted();
    const path = asset.path.replace(/\.png$/i, ".jpg"), free = path === asset.path ? /\.jpe?g$/i.test(path) : !paths.has(path);
    const data = free && imageMediaType(asset.data) === "image/png" ? compact(asset.data) : null;
    if (data) paths.add(path);
    compacted.push(data ? { ...asset, path, mediaType: "image/jpeg", data } : asset);
    // Each picture takes a moment; the window answers in between.
    await new Promise(resolve => setImmediate(resolve));
  }
  return compacted;
}

// A failed decode or encode can succeed on a later pass.
function smallerJpeg(png: Uint8Array, read: PictureReader): Uint8Array | null | undefined {
  let picture: ReturnType<PictureReader>;
  try { picture = read(png); } catch { return; }
  if (!picture) return;
  const { pixels } = picture, colours = new Set<number>();
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] !== 255) return null;
    if (colours.size <= GREY_COLOURS) colours.add((pixels[index] << 16) | (pixels[index + 1] << 8) | pixels[index + 2]);
  }
  if (colours.size <= DRAWING_COLOURS) return null;
  let jpeg: Uint8Array;
  try { jpeg = picture.jpeg(QUALITY); } catch { return; }
  if (!jpeg.byteLength) return;
  return jpeg.byteLength <= png.byteLength * (colours.size <= GREY_COLOURS ? AT_MOST_GREY : AT_MOST) ? new Uint8Array(jpeg) : null;
}
