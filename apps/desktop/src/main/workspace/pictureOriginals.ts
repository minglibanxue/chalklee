import { createHash, randomUUID } from "node:crypto";
import { access, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PictureOriginal } from "../../shared/recognize/pictureQuestions";
import { workspaceStorageDirectory } from "./storage";

/**
 * Pictures whose questions were recognized, so a question can be checked against the one it came from. A picture is the
 * same file its document's versions keep, under `.chalklee/history/<documentId>/blobs/`; the list beside the versions
 * says which questions came out of it, and holds the file for a month where the versions are thinned sooner.
 */
interface StoredPicture extends PictureOriginal { recognizedAt: number; mediaType: "image/png" | "image/jpeg"; blob: string }

export const PICTURE_ORIGINAL_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
const LIST = "pictures.json", DOCUMENT_ID = /^[\w-]{1,100}$/, BLOB = /^[\da-f]{64}$/;

const history = async (root: string, documentId: string, parts: string[], create: boolean) => {
  if (!DOCUMENT_ID.test(documentId)) throw new Error("文档标识无效。");
  return workspaceStorageDirectory(root, ["history", documentId, ...parts], create);
};

async function readList(directory: string): Promise<StoredPicture[]> {
  try {
    const value = JSON.parse(await readFile(path.join(directory, LIST), "utf8"));
    return Array.isArray(value) ? value.filter(item => typeof item?.id === "string" && BLOB.test(item.blob) && Array.isArray(item.blocks) && typeof item.recognizedAt === "number") : [];
  } catch { return []; }
}

/** The files of a document's history that its recognized pictures still need; `directory` is that history. */
export async function pictureOriginalBlobs(directory: string, now = Date.now()): Promise<string[]> {
  return (await readList(directory)).filter(item => now - item.recognizedAt < PICTURE_ORIGINAL_KEPT_MS).map(item => item.blob);
}

const available = (directory: string, blob: string) => access(path.join(directory, "blobs", blob)).then(() => true, () => false);

// Two pictures of one paper can be done at the same moment; the list is changed by one at a time.
const writing = new Map<string, Promise<unknown>>();

/** Remembers that `blocks` were read from this picture. */
export async function keepPictureOriginal(root: string, documentId: string, picture: { data: Uint8Array; mediaType: "image/png" | "image/jpeg"; blocks: string[] }, now = Date.now()): Promise<PictureOriginal> {
  const directory = await history(root, documentId, [], true), blobs = await history(root, documentId, ["blobs"], true);
  const blob = createHash("sha256").update(picture.data).digest("hex");
  const entry: StoredPicture = { id: `picture_${randomUUID()}`, blocks: picture.blocks, recognizedAt: now, mediaType: picture.mediaType, blob };
  const task = (writing.get(directory) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const kept: StoredPicture[] = [];
    // One past its month stays listed for as long as a version keeps its picture.
    for (const item of await readList(directory)) if (now - item.recognizedAt < PICTURE_ORIGINAL_KEPT_MS || await available(directory, item.blob)) kept.push(item);
    const file = path.join(directory, LIST), next = `${file}.${randomUUID()}.next`;
    // Listed first: a history being thinned now leaves the picture alone.
    await writeFile(next, JSON.stringify([...kept, entry]), { mode: 0o600 });
    await rename(next, file);
    await writeFile(path.join(blobs, blob), picture.data, { flag: "wx", mode: 0o600 }).catch(error => { if (error.code !== "EEXIST") throw error; });
  });
  writing.set(directory, task);
  try { await task; } finally { if (writing.get(directory) === task) writing.delete(directory); }
  return { id: entry.id, blocks: entry.blocks };
}

/** The recognized pictures of a document that can still be shown, the latest last. */
export async function listPictureOriginals(root: string, documentId: string): Promise<PictureOriginal[]> {
  const directory = await history(root, documentId, [], false).catch(() => null);
  if (!directory) return [];
  const found: PictureOriginal[] = [];
  for (const { id, blocks, blob } of await readList(directory)) if (await available(directory, blob)) found.push({ id, blocks });
  return found;
}

export async function readPictureOriginal(root: string, documentId: string, id: string): Promise<string | null> {
  const directory = await history(root, documentId, [], false).catch(() => null);
  const entry = directory ? (await readList(directory)).find(item => item.id === id) : undefined;
  const data = entry ? await readFile(path.join(directory!, "blobs", entry.blob)).catch(() => null) : null;
  return data ? `data:${entry!.mediaType === "image/jpeg" ? "image/jpeg" : "image/png"};base64,${data.toString("base64")}` : null;
}
