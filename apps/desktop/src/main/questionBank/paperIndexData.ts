import type { Worker } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { openChalkLeeArchiveForReading } from "@chalklee/format";
import { documentNote } from "../../shared/document/note";
import { extractKnowledgeEntries } from "../../shared/questionBank/knowledge";
import { figuresWithoutHeight, imageFileAspect } from "../../shared/questionBank/paperSize";
import { extractQuestionBankEntries } from "../../shared/questionBank/search";
import { mayHoldKnowledge } from "./knowledgeAi";
import { inspectWorkspaceDocument } from "../workspace/files";

type AspectCache = ReadonlyMap<string, number | null>;
type PaperLocation = { path: string; relativePath: string; documentTitle: string };
export type IndexJob = { bytes: Uint8Array<ArrayBuffer>; location: PaperLocation };

/** Only these entries, never the parsed document or its images, belong to the search index. */
export async function paperIndexData({ bytes, location }: IndexJob, known: AspectCache | ((hashes: string[]) => Promise<AspectCache>), current = () => true) {
  const archive = await openChalkLeeArchiveForReading(bytes);
  if (!current()) return;
  const { document, manifest } = archive;
  const assetHashes = new Map(manifest.assets.map(asset => [asset.id, asset.sha256]));
  const assetAspects = new Map<string, number>();
  const added = new Map<string, number | null>();
  const cache = typeof known === "function" ? await known([...assetHashes.values()]) : known;
  for (const id of figuresWithoutHeight(document.content.content as never)) {
    const sha256 = assetHashes.get(id);
    if (!sha256) continue;
    if (!cache.has(sha256) && !added.has(sha256)) {
      const aspect = await archive.readAsset(id).then(imageFileAspect, () => null);
      if (!current()) return;
      added.set(sha256, aspect);
    }
    const aspect = cache.get(sha256) ?? added.get(sha256);
    if (aspect) assetAspects.set(id, aspect);
  }
  const entries = extractQuestionBankEntries(document, { ...location, assetHashes, assetAspects });
  const knowledge = extractKnowledgeEntries(document, location);
  const knowledgeState = document.metadata.knowledgeMarked === true ? "marked" as const
    : knowledge.length || mayHoldKnowledge(document) ? "open" as const : undefined;
  return { entries, knowledge, knowledgeState, added, note: documentNote(document.metadata.note) ?? undefined };
}

type PaperData = Awaited<ReturnType<typeof paperIndexData>>;
export type PaperMessage = { hashes: string[] } | { result: PaperData } | { failed: true };

/** A large archive's heap can outlive indexing for many seconds. Run one
 * large read at a time and release that heap before taking the next job. */
export class PaperReader {
  private ready = Promise.resolve();

  constructor(private readonly create: (job: IndexJob) => Worker) {}

  read(root: string, location: PaperLocation, aspects: AspectCache, current: () => boolean) {
    const next = this.ready.then(async () => {
      if (!current()) return;
      // The path may have been replaced while waiting for another large paper.
      const { canonicalFile } = await inspectWorkspaceDocument(root, location.path);
      const bytes = await readFile(canonicalFile);
      if (!current()) return;
      try { return await this.extract({ bytes, location }, aspects); }
      catch {
        // Retry with the ordinary reader on worker or transport failure.
        if (!current()) return;
        const file = await inspectWorkspaceDocument(root, location.path);
        return paperIndexData({ bytes: await readFile(file.canonicalFile), location }, aspects, current);
      }
    });
    this.ready = next.then(() => {}, () => {});
    return next;
  }

  private async extract(job: IndexJob, aspects: AspectCache) {
    const worker = this.create(job);
    try {
      return await new Promise<PaperData>((resolve, reject) => {
        worker.on("message", (message: PaperMessage) => {
          if ("hashes" in message) {
            const known = new Map<string, number | null>();
            for (const hash of message.hashes) if (aspects.has(hash)) known.set(hash, aspects.get(hash)!);
            try { worker.postMessage(known); } catch (error) { reject(error); }
          } else if ("result" in message) resolve(message.result);
          else reject(new Error("Unable to index paper"));
        });
        worker.once("error", reject);
        worker.once("exit", code => reject(new Error(`Paper worker exited before replying (${code})`)));
      });
    } finally { await worker.terminate(); }
  }
}
