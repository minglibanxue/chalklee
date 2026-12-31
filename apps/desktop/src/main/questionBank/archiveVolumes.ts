import type { ChalkLeeDocument, ChalkLeeManifest } from "@chalklee/format";

export const ARCHIVE_MAX_QUESTIONS = 200;
export const ARCHIVE_TARGET_BYTES = 32 * 1024 * 1024;

type Asset = { id: string; sha256?: string; data: { byteLength: number } };
type Footprint = { questions: number; bytes: number; pictures: Map<string, number> };
export type ArchiveItem = Footprint & { source: string };

/** A group is one library entry. Do not count its subquestions again. */
function countQuestions(node: unknown): number {
  const block = node as { type?: string; content?: unknown[] } | null;
  if (block?.type === "question" || block?.type === "questionGroup") return 1;
  return Array.isArray(block?.content) ? block.content.reduce<number>((sum, child) => sum + countQuestions(child), 0) : 0;
}

/** Use uncompressed size. Copied pictures are shared by hash, newly inserted ones by asset id. */
export function archiveItem(node: unknown, assets: readonly Asset[] = [], source = ""): ArchiveItem {
  const pictures = new Map<string, number>();
  const byId = new Map(assets.map(asset => [asset.id, asset]));
  const json = JSON.stringify(node, (key, value) => {
    if (key === "assetId") {
      const asset = byId.get(value);
      if (asset) pictures.set(asset.sha256 || asset.id, asset.data.byteLength);
    }
    return value;
  });
  return { source, questions: countQuestions(node), bytes: Buffer.byteLength(json), pictures };
}

function fit(items: readonly ArchiveItem[], start: number, end: number, current?: Footprint) {
  let questions = current?.questions ?? 0, bytes = current?.bytes ?? 0;
  const known = new Set(current?.pictures.keys());
  for (const size of current?.pictures.values() ?? []) bytes += size;
  for (let i = start; i < end; i++) {
    const item = items[i];
    questions += item.questions;
    bytes += item.bytes;
    for (const [key, size] of item.pictures) {
      if (!known.has(key)) { bytes += size; known.add(key); }
    }
    if (questions > ARCHIVE_MAX_QUESTIONS || bytes > ARCHIVE_TARGET_BYTES) return i;
  }
  return end;
}

/** Exclusive end of the next write. Returning start means the current volume should be left alone. */
export function archiveVolumeEnd(document: ChalkLeeDocument, manifest: Pick<ChalkLeeManifest, "assets">, items: readonly ArchiveItem[], start: number) {
  const current = {
    questions: countQuestions(document.content),
    bytes: Buffer.byteLength(JSON.stringify(document)),
    pictures: new Map(manifest.assets.map(asset => [asset.sha256 || asset.id, asset.byteLength]))
  };
  const end = fit(items, start, items.length, current);
  // A single very large entry gets a volume of its own, including its answers and pictures.
  if (end === start) return !current.questions && !current.pictures.size && current.bytes < ARCHIVE_TARGET_BYTES ? start + 1 : start;
  if (end === items.length || items[end - 1].source !== items[end].source) return end;
  // Move the whole paper to the next volume if that avoids cutting it in two. A large paper can span volumes.
  let first = end - 1;
  while (first > start && items[first - 1].source === items[end].source) first--;
  if (first === start && !current.questions && !current.pictures.size) return end;
  let last = end + 1;
  while (last < items.length && items[last].source === items[end].source) last++;
  return fit(items, first, last) === last ? first : end;
}

// Manual actions and AI tools can use separate document services in the same workspace.
const pending = new Map<string, Promise<void>>();
export async function queueArchiveWrite<T>(root: string, write: () => Promise<T>): Promise<T> {
  const next = (pending.get(root) ?? Promise.resolve()).then(write);
  const settled = next.then(() => undefined, () => undefined);
  pending.set(root, settled);
  try { return await next; }
  finally { if (pending.get(root) === settled) pending.delete(root); }
}
