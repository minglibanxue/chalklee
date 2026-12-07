import type { WordDocument } from "@chalklee/word";

/** A picture read from disk, or why its path could not be read. */
export type LocalImageResult = { mediaType: string; bytes: Uint8Array } | { error: string };

/** Reads one picture a Markdown file names by path. Size, format and workspace limits live with the reader. */
export type ReadLocalImage = (path: string) => Promise<LocalImageResult>;

/** Pictures one document reads: a paper's worth of figures, not an image folder. */
export const LOCAL_IMAGE_LIMIT = 60;
const PARALLEL_READS = 4;

export interface LocalImageFailure { path: string; reason: string }
export interface ResolvedLocalImages { read: number; failures: LocalImageFailure[] }

/**
 * A picture written as a path — `图片/第3题.png`, `./figure-1.svg` — rather than as a web address, whose bytes
 * arrive over the network, or as inline `data:`. Windows drive letters count as paths too.
 */
export function isLocalPicturePath(src: string): boolean {
  const text = src.trim();
  return Boolean(text) && !/^(?:data|https?|file|blob):/i.test(text);
}

/** Pictures the reader kept as paths and whose bytes are still missing. */
export function writtenPath(src: string): string {
  // Markdown writes a link as a URL: `图片/第3题.png` arrives as `%E5%9B%BE...`, and a space as `%20`. The teacher
  // wrote a path, so the path is what is kept and reported.
  const text = src.trim().replace(/^<|>$/g, "");
  try { return decodeURIComponent(text); } catch { return text; }
}
/** Pictures the reader kept as paths and whose bytes are still missing. */
export function pendingLocalImages(document: WordDocument): { asset: number; path: string }[] {
  const pending: { asset: number; path: string }[] = [];
  for (const [asset, entry] of document.assets.entries()) if (entry.local && !entry.bytes.length) pending.push({ asset, path: entry.local });
  return pending;
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error("已停止转换。"));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new Error("已停止转换。"));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      value => { signal.removeEventListener("abort", abort); resolve(value); },
      error => { signal.removeEventListener("abort", abort); reject(error); }
    );
  });
}

/**
 * Read every picture written as a path, in place, so the rest of the conversion sees ordinary assets. A picture that
 * cannot be read keeps its path, which the importer prints as text: the document still opens, and the teacher can see
 * which picture is missing and where it was expected.
 */
export async function resolveLocalImages(
  document: WordDocument,
  readImage: ReadLocalImage,
  signal: AbortSignal,
  options: { limit?: number } = {}
): Promise<ResolvedLocalImages> {
  const limit = options.limit ?? LOCAL_IMAGE_LIMIT;
  const pending = pendingLocalImages(document);
  const failures: LocalImageFailure[] = [];
  const queue = pending.slice(0, limit);
  for (const over of pending.slice(limit)) failures.push({ path: over.path, reason: `单篇最多读取 ${limit} 张本地图片` });
  let read = 0, next = 0;
  const load = async () => {
    for (;;) {
      signal.throwIfAborted();
      const item = queue[next++];
      if (!item) return;
      let result: LocalImageResult;
      try { result = await abortable(readImage(item.path), signal); }
      catch (error) {
        signal.throwIfAborted();
        result = { error: error instanceof Error ? error.message : "本地图片读取失败。" };
      }
      signal.throwIfAborted();
      if ("error" in result) { failures.push({ path: item.path, reason: result.error }); continue; }
      if (!result.bytes.length) { failures.push({ path: item.path, reason: "本地图片没有内容" }); continue; }
      document.assets[item.asset] = { bytes: result.bytes, mime: result.mediaType, local: item.path };
      read++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_READS, queue.length) }, load));
  return { read, failures };
}

/** What the teacher reads about pictures that stayed paths. */
export function localImageWarnings(failures: LocalImageFailure[]): string[] {
  if (!failures.length) return [];
  const first = failures[0];
  return [`有 ${failures.length} 张本地图片未能读入，已按原路径保留为图片说明，请对照原稿补充。${failures.length === 1 ? `（${first.path}：${first.reason}）` : ""}`];
}
