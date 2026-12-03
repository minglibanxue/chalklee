import { isConvertibleKind } from "../../shared/document/kinds";
import { createHash } from "node:crypto";
import { readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { readImportRetryHistory } from "./documentImport";
import { documentKind, readWorkspaceDocument } from "../workspace/files";
import type { ConversionPartRequest, StartConversionRequest } from "../../shared/conversion/tasks";
import { MAX_PART_PAGES, pageRangeProblem, type PageRange } from "../../shared/conversion/parts";
import type { WorkspaceFileNode } from "../../shared/contracts";
import { sameKindOfOriginal } from "../../shared/conversion/answerFiles";
import { readWorkspaceConversionSources, readWorkspaceSourceHash, sourceTypeOf } from "./workspaceLinks";
import type { ChalkLeeSource } from "@chalklee/format";

/** How many pages each PDF has. */
export type PdfPageCounter = (files: ArrayBuffer[]) => Promise<number[]>;

/**
 * The paper and the answer file a ChalkLee was converted from, as files beside it: each with the content it had, or under
 * its name once edited. Undefined for a ChalkLee made from one original.
 */
async function pairedOriginals(documentPath: string): Promise<{ paper?: string; answers?: string } | undefined> {
  const sources = await readWorkspaceConversionSources(documentPath).catch((): ChalkLeeSource[] => []);
  const paper = sources.find(source => source.id === "original"), answers = sources.find(source => /^joined_\d+$/.test(source.id));
  if (!paper || !answers) return undefined;
  const directory = path.dirname(documentPath);
  const files = (await readdir(directory, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isFile()).map(entry => path.join(directory, entry.name));
  const find = async (source: ChalkLeeSource) => {
    const named = (file: string) => !!source.fileName && path.basename(file).toLocaleLowerCase() === source.fileName.toLocaleLowerCase();
    const candidates = files.filter(file => sourceTypeOf(file) === source.type).sort((a, b) => Number(named(b)) - Number(named(a)));
    for (const file of candidates) if (source.sha256 && (await readWorkspaceSourceHash(file).catch(() => "")) === source.sha256.toLowerCase()) return file;
    return candidates.find(named);
  };
  return { paper: await find(paper), answers: await find(answers) };
}

/**
 * Converting again into a ChalkLee made from a paper and its answer file converts the two together, whichever of them it
 * was asked for and however they are named: the answers alone would take the paper's place in it, and the paper alone
 * would take its answers out of it.
 */
async function withItsOriginals(request: StartConversionRequest): Promise<StartConversionRequest> {
  if (typeof request.into !== "string" || request.part !== undefined) return request;
  const pair = await pairedOriginals(await realpath(request.into).catch(() => request.into!));
  if (!pair) return request;
  const asked = await realpath(request.sourcePath).catch(() => request.sourcePath);
  if (pair.answers && asked === pair.answers) {
    if (!pair.paper) throw new Error(`《${path.basename(request.into, ".chalklee")}》的试卷原稿不在旁边了，答案原稿不能单独写进这份文档。`);
    const { expectedModifiedAt: _asked, ...rest } = request;
    return { ...rest, sourcePath: pair.paper, joined: [pair.answers], fromJoined: true };
  }
  return asked === pair.paper && !request.joined?.length && pair.answers ? { ...request, joined: [pair.answers] } : request;
}

/**
 * The conversions one start makes. A paper and its answer file with more pages together than one conversion takes are
 * converted each by itself, as they would be without the other; only the answers, when they were asked for after the
 * paper had its ChalkLee.
 */
export async function snapshotConversionSources(rootPath: string, request: StartConversionRequest, countPages?: PdfPageCounter) {
  const asked = await withItsOriginals(request);
  const { apart, ...first } = await snapshotConversionSource(rootPath, asked, countPages);
  if (!apart) return [first];
  const { apart: _none, ...answers } = await snapshotConversionSource(rootPath, { sourcePath: apart });
  return asked.fromJoined ? [answers] : [first, answers];
}

/** A window or a tool can send anything: only known requests and whole page numbers get through. */
export function conversionPartRequest(value: unknown): ConversionPartRequest {
  if (value === "next" || value === "rest") return value;
  const range = value as PageRange | null;
  const problem = range && typeof range === "object" ? pageRangeProblem(range) : "请输入起止页码。";
  if (problem) throw new Error(problem);
  return { from: range!.from, to: range!.to };
}

/** `countPages`: a paper and its answers in PDFs more pages together than one conversion takes are given back `apart`. */
export async function snapshotConversionSource(rootPath: string, request: StartConversionRequest, countPages?: PdfPageCounter) {
  const workspaceRoot = await realpath(rootPath);
  const sourcePath = await realpath(request.sourcePath);
  const extension = documentKind(sourcePath);
  if (request.part !== undefined && extension !== "pdf") throw new Error("只有 PDF 可以按页分批转换。");
  if (!extension || !isConvertibleKind(extension)) throw new Error("请选择 DOC、DOCX、PDF、LaTeX 或 Markdown 原稿。");
  const bytes = await readWorkspaceDocument(workspaceRoot, sourcePath);
  if (bytes.size > 100 * 1024 * 1024) throw new Error("单篇转换支持最大 100 MB 的原稿。");
  if (request.expectedModifiedAt !== undefined && bytes.modifiedAt !== request.expectedModifiedAt) throw new Error("原稿已更新，请重新加载后转换。");
  const sourceHash = createHash("sha256").update(new Uint8Array(bytes.data)).digest("hex");
  const history = await readImportRetryHistory(workspaceRoot, request.retryOf, sourceHash);
  const source: WorkspaceFileNode = { kind: "file", id: `file:${sourcePath}`, fileId: sourcePath, path: sourcePath, name: history?.record.sourceName ?? path.basename(sourcePath), extension, size: bytes.size, modifiedAt: bytes.modifiedAt, status: "unparsed" };
  // No copy is kept: the conversion reads the original itself and checks it still has this content.
  const snapshot = source;
  // Continuing from a result's saved progress updates that result; converting again may name the paper to update.
  const into = typeof request.into === "string" ? request.into : history ? request.retryOf : undefined;
  // Its answers, printed in a file of their own, are converted after it into the same ChalkLee; converting by
  // rules reads the paper alone.
  let joined: { source: WorkspaceFileNode; sourceHash: string }[] = [], apart: string | undefined;
  for (const entry of request.method !== "rules" && Array.isArray(request.joined) ? request.joined.slice(0, 1) : []) {
    if (typeof entry !== "string") throw new Error("请选择要一起转换的答案原稿。");
    const joinedPath = await realpath(entry), kind = documentKind(joinedPath);
    if (joinedPath === sourcePath) continue;
    if (!kind || !sameKindOfOriginal(extension, kind)) throw new Error("试卷和答案同为 PDF 或同为 Word 时才能合成一份转换。");
    if (request.part !== undefined) throw new Error("试卷和答案合成一份转换时不能按页分批。");
    const joinedBytes = await readWorkspaceDocument(workspaceRoot, joinedPath);
    if (bytes.size + joinedBytes.size > 100 * 1024 * 1024) throw new Error("单篇转换支持最大 100 MB 的原稿。");
    joined.push({
      source: { kind: "file", id: `file:${joinedPath}`, fileId: joinedPath, path: joinedPath, name: path.basename(joinedPath), extension: kind, size: joinedBytes.size, modifiedAt: joinedBytes.modifiedAt, status: "unparsed" },
      sourceHash: createHash("sha256").update(new Uint8Array(joinedBytes.data)).digest("hex")
    });
    // A paper that cannot be counted is left to its conversion to say what is wrong with it.
    const pages = extension === "pdf" && countPages ? await countPages([bytes.data, joinedBytes.data]).catch(() => undefined) : undefined;
    if (pages && pages[0] + pages[1] > MAX_PART_PAGES) { joined = []; apart = joinedPath; }
  }
  return { workspaceRoot, source, snapshot, sourceHash, ...(history ? { retryOf: request.retryOf } : {}), ...(into ? { into } : {}), ...(joined.length ? { joined } : {}), ...(apart ? { apart } : {}), ...(request.method === "rules" ? { method: "rules" as const } : {}) };
}
