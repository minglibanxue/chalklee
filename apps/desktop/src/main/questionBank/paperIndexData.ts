import type { Worker } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { openChalkLeeArchiveForReading } from "@chalklee/format";
import { documentNote } from "../../shared/document/note";
import { extractKnowledgeEntries } from "../../shared/questionBank/knowledge";
import { figuresWithoutHeight, imageFileAspect } from "../../shared/questionBank/paperSize";
import { extractQuestionBankEntries } from "../../shared/questionBank/search";
import { mayHoldKnowledge } from "./knowledgeAi";
import type { CachedSearchData } from "./packedQuestions";
import { inspectWorkspaceDocument } from "../workspace/files";

type AspectCache = ReadonlyMap<string, number | null>;
type PaperLocation = { path: string; relativePath: string; documentTitle: string };
export type IndexJob = { bytes: Uint8Array<ArrayBuffer>; location: PaperLocation; batch?: boolean };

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
    : knowledge.some(entry => !entry.kind) || mayHoldKnowledge(document) ? "open" as const : undefined;
  // The question each copied node came from, whether or not its source still sits at the recorded path.
  const questionOrigins: Record<string, string> = {};
  for (const anchor of document.provenance?.anchors ?? []) {
    if (anchor.locator.kind === "chalklee" && anchor.locator.nodeId && anchor.nodeId) questionOrigins[anchor.nodeId] = anchor.locator.nodeId;
  }
  const composed = document.metadata.paperKind === "composed";
  const created = Date.parse(document.metadata.createdAt ?? "");
  return {
    entries, knowledge, knowledgeState, added, note: documentNote(document.metadata.note) ?? undefined,
    paperId: document.id,
    ...(composed ? { composed: true, composedAt: Number.isFinite(created) ? created : undefined } : {}),
    ...(Object.keys(questionOrigins).length ? { questionOrigins } : {})
  };
}

export type PaperData = NonNullable<Awaited<ReturnType<typeof paperIndexData>>> & {
  packed?: { pages: string[]; searchData: CachedSearchData };
};
export type PaperMessage = { hashes: string[] } | { result: PaperData } | { failed: true };

/** A large archive's heap can outlive indexing for many seconds. Run one
 * large read at a time and release that heap before taking the next job. */
export class PaperReader {
  private ready = Promise.resolve();

  private worker?: Worker;
  private remaining = 0;

  constructor(private readonly create: (job: IndexJob) => Worker, private readonly batch = false) {}

  // Opening a large workspace should leave search with compact records only.
  // Share startup across small papers in this scan, never across workspaces.
  forScan() { return new PaperReader(this.create, true); }

  async close() {
    const worker = this.worker;
    this.worker = undefined;
    if (worker) await worker.terminate();
  }

  read(root: string, location: PaperLocation, aspects: AspectCache, current: () => boolean): Promise<PaperData | undefined> {
    const next = this.ready.then(async () => {
      if (!current()) return;
      // The path may have been replaced while waiting for another large paper.
      const { canonicalFile } = await inspectWorkspaceDocument(root, location.path);
      const fileBytes = await readFile(canonicalFile);
      const bytes = fileBytes.byteLength === fileBytes.buffer.byteLength ? fileBytes : new Uint8Array(fileBytes);
      if (!current()) return;
      try { return await this.extract({ bytes, location, batch: this.batch }, aspects); }
      catch {
        await this.close();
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
    const reuse = this.worker;
    const worker = reuse ?? this.create(job);
    if (!reuse) {
      this.worker = worker;
      this.remaining = this.batch ? 64 : 1;
      const release = () => { if (this.worker === worker) this.worker = undefined; };
      worker.once("error", release);
      worker.once("exit", release);
    }
    let reply!: (message: PaperMessage) => void;
    let failed!: (error: Error) => void;
    let exited!: (code: number) => void;
    try {
      const data = await new Promise<PaperData>((resolve, reject) => {
        reply = message => {
          if ("hashes" in message) {
            const known = new Map<string, number | null>();
            for (const hash of message.hashes) if (aspects.has(hash)) known.set(hash, aspects.get(hash)!);
            try { worker.postMessage(known); } catch (error) { reject(error); }
          } else if ("result" in message) resolve(message.result);
          else reject(new Error("Unable to index paper"));
        };
        failed = reject;
        exited = code => reject(new Error(`Paper worker exited before replying (${code})`));
        worker.on("message", reply);
        worker.once("error", failed);
        worker.once("exit", exited);
        if (reuse) worker.postMessage(job, [job.bytes.buffer]);
      });
      if (--this.remaining === 0) await this.close();
      return data;
    } finally {
      worker.off("message", reply);
      worker.off("error", failed);
      worker.off("exit", exited);
    }
  }
}
