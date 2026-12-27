import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import type { ChalkLeeDocument } from "@chalklee/format";
import type { ImportResult, ImportUnit, PreparedImport } from "../../shared/conversion/types";
import { conversionStorageDirectory, openConversionStorage } from "./cacheStorage";

export interface ExternalSession {
  id: string; root: string; sourceName: string; sourceCopy: string; input: PreparedImport;
  template: ChalkLeeDocument; result?: ImportResult; agent?: string; stopped?: boolean;
  /** The file hash as last delivered; finishing again without changes returns that result. */
  deliveredRevision?: string;
  /** Why the converting AI kept each finding it checked against the original, by finding id. */
  keepReasons?: Record<string, string>;
  /** The starting document's folder, where the agent asked for it to be written; ChalkLee's own temporary folder otherwise. */
  startFolder?: string;
  /** Places of the starting document converting by rules was not sure of, each with the digest of its question as written. */
  unsure?: StartDoubt[];
  /** Whether a delivery was already sent back with what its checks found: the next is delivered, and what is left pointed out to the teacher. */
  sentBack?: boolean;
  /** The pages the starting document keeps as their picture, to be written out: still there at delivery, they are asked about. */
  keptPages?: { assetId: string; page: number }[];
  /** The starting document is ChalkLee AI's unfinished conversion, not what converting by rules makes of the original. */
  relay?: boolean;
  /** The digest of source.txt, the rules' reading a plan.json delivered is written over: there is one only where one was given. */
  planSource?: string;
  /** What the questions sent to be tagged were called, each with its node ID. */
  tagNames?: Record<string, string>;
}

/** A question of the starting document converting by rules was not sure of: delivered as it was written, it is pointed out once. */
export interface StartDoubt { id: string; nodeId: string; digest: string; question?: string; page?: number; text?: string; reason: string }

interface UnitsFile { count: number; bytes: number; sha256: string }
type Progress = (ExternalSession & { version: 1 }) | (Omit<ExternalSession, "input"> & {
  version: 2; input: Omit<PreparedImport, "units">; units: UnitsFile;
});
const savedUnits = new WeakMap<ExternalSession, UnitsFile>();

async function publish(file: string, content: string | AsyncIterable<Buffer>) {
  const temporary = path.join(path.dirname(file), `${randomUUID()}.next`);
  try {
    await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
}

/** The prepared pages do not change when reviewing, tagging or delivering. Write them once, one page
 * at a time, so a book of base64 pictures never needs to fit into a single JavaScript string. */
export async function storeExternalSession(session: ExternalSession) {
  const directory = await openConversionStorage(session.root, "external-imports", session.id);
  const file = path.join(directory, "units.jsonl");
  const { input: { units, ...input }, ...state } = session;
  let saved = savedUnits.get(session);
  const info = saved && await lstat(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!saved || !info?.isFile() || info.size !== saved.bytes || units.length !== saved.count) {
    const hash = createHash("sha256");
    let bytes = 0;
    async function* lines() {
      for (const unit of units) {
        const line = Buffer.from(JSON.stringify(unit) + "\n");
        hash.update(line);
        bytes += line.length;
        yield line;
      }
    }
    await publish(file, lines());
    saved = { count: units.length, bytes, sha256: hash.digest("hex") };
    savedUnits.set(session, saved);
  }
  const progress: Progress = { ...state, version: 2, input, units: saved };
  await publish(path.join(directory, "session.json"), JSON.stringify(progress));
}

/** Listing sessions only needs the small progress record, including after an app restart. */
export async function readExternalProgress(root: string, id: string) {
  if (!/^[\da-f-]{36}$/.test(id)) throw new Error("无效的转换会话 ID。");
  const directory = await conversionStorageDirectory(root, "external-imports", id);
  const file = path.join(directory, "session.json");
  if (!(await lstat(file)).isFile()) throw new Error("转换进度不能是符号链接。");
  const progress = JSON.parse(await readFile(file, "utf8")) as Progress;
  if ((progress.version !== 1 && progress.version !== 2) || progress.id !== id || progress.root !== root)
    throw new Error("转换进度与当前工作区不一致。");
  return { directory, progress };
}

export async function loadExternalSession(root: string, id: string): Promise<ExternalSession> {
  const { directory, progress } = await readExternalProgress(root, id);
  if (progress.version === 1) {
    const { version, ...session } = progress;
    return session;
  }
  const { version, units: stored, input, ...state } = progress;
  const file = path.join(directory, "units.jsonl"), info = await lstat(file);
  if (!info.isFile() || info.size !== stored.bytes) throw new Error("转换进度的原稿页面不完整。");
  const units: ImportUnit[] = [], hash = createHash("sha256");
  const stream = createReadStream(file, { encoding: "utf8", highWaterMark: 1024 * 1024 });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      hash.update(line).update("\n");
      units.push(JSON.parse(line));
    }
  } finally { lines.close(); stream.destroy(); }
  if (units.length !== stored.count || hash.digest("hex") !== stored.sha256) throw new Error("转换进度的原稿页面与保存时不一致。");
  const session = { ...state, input: { ...input, units } };
  savedUnits.set(session, stored);
  return session;
}
