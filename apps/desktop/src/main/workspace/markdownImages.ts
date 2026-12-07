import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { imageMediaType, localImagePaths, markdownImageSources, MARKDOWN_IMAGE_MAX_BYTES } from "../../shared/markdown/localImages";
import { readMarkdownSource } from "../../shared/markdown/source";
import { isIgnoredName } from "./treeEntries";

const MAX_IMAGES = 300;
const MAX_TOTAL_BYTES = 150 * 1024 * 1024;

export interface MarkdownImageBytes { data: ArrayBuffer; mediaType: string }

/** The workspace and the folder of a note inside it, which the note's picture addresses start from. */
async function noteFolder(root: string, markdownFile: string) {
  if (!/\.(md|markdown)$/i.test(markdownFile)) throw new Error("只有 Markdown 能读取它引用的图片。");
  const canonicalRoot = await realpath(root), canonical = await realpath(markdownFile);
  const inside = path.relative(canonicalRoot, canonical);
  if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) throw new Error("Markdown 不在当前工作区中。");
  return { canonicalRoot, folder: path.dirname(canonical) };
}

/**
 * The picture file an address names: a regular file inside the workspace and outside its hidden folders, which
 * hold ChalkLee's own data. Anything else is no picture of the note's, however the address is written.
 */
async function imageFile(canonicalRoot: string, folder: string, src: string): Promise<{ file: string; size: number } | null> {
  for (const candidate of localImagePaths(src)) {
    try {
      const canonical = await realpath(path.resolve(folder, candidate));
      const inside = path.relative(canonicalRoot, canonical);
      if (!inside || inside.startsWith("..") || path.isAbsolute(inside) || inside.split(path.sep).some(isIgnoredName)) continue;
      const stats = await lstat(canonical);
      if (stats.isFile() && stats.size > 0 && stats.size <= MARKDOWN_IMAGE_MAX_BYTES) return { file: canonical, size: stats.size };
    } catch { /* Not there under this reading of the address. */ }
  }
  return null;
}

async function readImage(file: string): Promise<{ bytes: Uint8Array; mediaType: string } | null> {
  const buffer = await readFile(file);
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const mediaType = imageMediaType(bytes, file);
  return mediaType ? { bytes, mediaType } : null;
}

/** One picture a note in the workspace shows from its folder, for the editor; null when there is none to show. */
export async function readMarkdownImage(root: string, markdownFile: string, src: string): Promise<MarkdownImageBytes | null> {
  const { canonicalRoot, folder } = await noteFolder(root, markdownFile);
  const found = await imageFile(canonicalRoot, folder, src);
  const image = found && await readImage(found.file);
  if (!image) return null;
  return { data: image.bytes.buffer.slice(image.bytes.byteOffset, image.bytes.byteOffset + image.bytes.byteLength) as ArrayBuffer, mediaType: image.mediaType };
}

/**
 * The pictures a Markdown original shows from its folder, keyed by their addresses as the conversion reads them,
 * so the conversion worker gets them with the original and never reads the disk itself.
 */
export async function readMarkdownImages(root: string, sourceFile: string, source: Uint8Array): Promise<Record<string, Uint8Array>> {
  let text: string;
  try { text = readMarkdownSource(source); } catch { return {}; }
  const { canonicalRoot, folder } = await noteFolder(root, sourceFile);
  const images: Record<string, Uint8Array> = {}, byFile = new Map<string, Uint8Array | null>();
  let count = 0, total = 0;
  for (const src of markdownImageSources(text)) {
    if (count >= MAX_IMAGES) break;
    if (!localImagePaths(src).length) continue;
    const found = await imageFile(canonicalRoot, folder, src);
    if (!found) continue;
    let bytes = byFile.get(found.file);
    if (bytes === undefined) {
      bytes = total + found.size <= MAX_TOTAL_BYTES ? (await readImage(found.file).catch(() => null))?.bytes ?? null : null;
      byFile.set(found.file, bytes);
      if (bytes) total += bytes.byteLength;
    }
    if (bytes) { images[src] = bytes; count++; }
  }
  return images;
}
