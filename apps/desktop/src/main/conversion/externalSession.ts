import { isQuestionContextTag } from "../../shared/questionBank/search";
import { agentQuestionInventory } from "../../shared/agent/editing";
import { conversionTaggingRequest, taggingNames, type ExternalConversionTags } from "./tagging";
import { conversionRequirements } from "../settings/ai";
import { sourceFormat } from "../../shared/document/kinds";
import { createHash, randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chalkLeeReferencedAssetIds, readChalkLeeArchive, type ChalkLeeArchiveAssetInput, type ChalkLeeDocument } from "@chalklee/format";
import { renderChalkLeeWsd, renderChalkLeeDocx } from "../workspace/docxExport";
import type { PreparedImport, ImportFollowUp, ImportFollowUpItem, ImportNotice, ImportRecord, ImportResult } from "../../shared/conversion/types";
import { AgentWorkspaceService, type AgentWorkspaceOptions } from "../agent/workspace";
import type { AgentEditorBridge } from "../agent/editorBridge";
import { snapshotConversionSource } from "./sources";
import type { ExternalConversionEvent } from "./taskQueue";
import type { ConversionWorkerHost } from "./workerHost";
import { applyProofread } from "./proofread";
import { finalizeImportDocument, readImportHistory, saveImportDocument } from "./documentImport";
import { makeDocument } from "./replyBlocks";
import { conversionStorageDirectory, conversionStorageNames, openConversionStorage } from "./cacheStorage";
import { autonomousIssueId } from "./autonomous/state";
import { ImportPreviewHost, type LaidOutPaper, type PreviewView, type PrintedPages } from "./previewHost";
import { readSourcePages, recognizeSourcePages, type SourceOcrOptions } from "./sourceOcr";
import { ocrSwitchedText } from "../../shared/settings/ocr";
import { externalOcr, type ChosenOcr } from "../settings/ocr";
import { isIgnoredName, readWorkspaceDocument, resolveWorkspaceEntry } from "../workspace/files";
import { builtInProgress } from "../../shared/conversion/tasks";
import { previewHtmlOn } from "../../shared/conversion/previewHtml";
import { ownDocumentGaps, type OwnDocumentGap } from "./ownDocumentGaps";
import { settleDeliveredDocument } from "./organizedDocument";
import { readWorkspaceConversionSources, sourceTypeOf } from "./workspaceLinks";
import { ruleStartDocument, ruleStartInput, type RuleStartPlace } from "./ruleImport";
import { unreadUnits } from "./ruleReading";
import { fragmentsOf, PLAN_FILE, PLAN_SOURCE_FILE, planFileText, planPaper, planProblems, planReminders, readPlan, startingPlan } from "./externalPlan";
import { writerRuleReading } from "./referenceAgent";
import { sharpenPdfFigures } from "./sharpFigures";
import { runConversionWork } from "./conversionWork";
import { isOwnFolder, OWN_FOLDER_DOCUMENT, packOwnFolder, readOwnFolder, writeOwnFolder, type Cutter, type CutPlace } from "./ownFolder";
import { nativeImage } from "electron";
import type { ImportImage, ImportUnit } from "../../shared/conversion/types";
import { readConversionSource } from "./originals";
import { cropImportFigure } from "./sharpFigures";
import { fitFigure, type PageWords } from "./cropFit";
import { pageInkShapes, sparseTypeHeight, type PageSize } from "./pageInk";
import type { OcrBox, OcrReference, PageRecognizer } from "./ocrReference";
import { ocrServiceName, type ConversionOcr } from "./pageOcr";
import { ocrPageTranscript } from "./ocrTranscript";
import { pdfTranscriptReferences } from "./pdfReferenceSource";
import { delimitBareFormulas, type ImportBox, type ImportTranscript } from "./transcript";
import { compileMarkerRules } from "../../shared/conversion/markerRules";
import { readMarkerRules } from "../workspace/conversionRules";

/** After a whole delivery, the session stays open to proofread it; an unfinished draft is continued in place. */
const proofreadable = (session: ExternalSession) => !session.result || session.result.record.conversion?.status === "converted";

interface ExternalSession {
  version: 1; id: string; root: string; sourceName: string; sourceCopy: string; input: PreparedImport;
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
interface StartDoubt { id: string; nodeId: string; digest: string; question?: string; page?: number; text?: string; reason: string }

export interface ExternalImportOptions {
  workspace(): Promise<string>;
  worker: Pick<ConversionWorkerHost, "prepare">;
  editorUrl(file?: string): string;
  changed(path: string, kind?: "added" | "changed"): void;
  editors?: AgentEditorBridge;
  layouts?: AgentWorkspaceOptions["layouts"];
  notes?: AgentWorkspaceOptions["notes"];
  renderPage?: AgentWorkspaceOptions["renderPage"];
  /** Mirrors sessions into the desktop task list; rejecting "open" keeps an agent off a source ChalkLee is converting. */
  track?(event: ExternalConversionEvent): Promise<void>;
  /** Where each session's starting document is written; a folder of the system's temporary folder unless given. */
  startRoot?: string;
  /** How a scan's pages are read for its starting document: the OCR chosen for external AI and the pages as sent to it; tests stand in for them. */
  scanReading?: { ocr(): Promise<ConversionOcr | undefined>; recognizer?: PageRecognizer; render?: SourceOcrOptions["render"]; ms?: number };
  /**
   * The OCR to go on with once the balance of the one external AI applications read with (`from`) ran out, where the
   * teacher allows it in settings; never one whose balance ran out already (`skip`).
   */
  ocrFallback?(from: string, skip: readonly string[]): Promise<ChosenOcr | undefined>;
}

/** Of the pages left as images, distinguish failed requests and readings with unplaced figures from pages not yet tried. */
interface ScanReadings {
  units: Map<string, ImportUnit>; pages: number[]; left: number[]; failed?: number[]; unplaced?: number[]; unsure: RuleStartPlace[]; ocr: boolean; service?: string; error?: string;
  readBy: Map<number, string>; switched?: { from: string; to: string }; transcripts: Map<string, ImportTranscript>;
}

export interface ExternalClient {
  connectionId?: string; agent?: string; signal?: AbortSignal;
  /** Its work goes on when the caller stops waiting, who may come back for the result. */
  keeps?: boolean;
  /** Set while it works: the session it works in and what it is doing. */
  sessionId?: string; doing?: string;
}

/** A place the converting AI wants the teacher to check: a node of its document, the printed number of a question, or a page of the original. */
export interface ExternalCheck { nodeId?: string; question?: string; page?: number; reason: string }

/** A whole document the agent made its own way, with any tools and code it has, delivered as the conversion of the session's original. */
export interface OwnDocumentDelivery { document: string; checks?: ExternalCheck[] }

/** What a delivery saves. */
interface Delivery {
  document: ChalkLeeDocument; assets: ChalkLeeArchiveAssetInput[]; notices: ImportNotice[];
  conversion: Omit<NonNullable<ImportRecord["conversion"]>, "strategy" | "status" | "structureModel" | "calls" | "cachedUnits">;
}

const OWN_DOCUMENT_BYTES = 200 * 1024 * 1024;
/** Told where the program changed a document before checking it, so the agent does not undo the change in its own file. */
const SETTLED_NOTE = "预览和交付的是 ChalkLee 程序修补后的文档：合并解析版中重复的题，把各小问的答案解析放到小问下，题干开头印着的题号写成题号，拼接断开的行等，和 ChalkLee AI 转换时一样。这些不用在你的文件里照着改。";

/** Where each session's starting document is written: outside the workspace, where the agent's own tools can change it. */
const START_ROOT = () => path.join(tmpdir(), "chalklee-conversion");
/** Starting documents of sessions this old are cleared away when another is written. */
const START_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const UNSURE_LISTED = 40;
/** Pages from which an agent is told to deliver the whole before going over every page: checking them all first, it may never deliver. */
const LONG_ORIGINAL = 20;
/** The picture of a page ChalkLee AI did not convert, kept in its place (preserveImportPage). */
const KEPT_PAGE = "_unconverted_source";
/**
 * How long opening a session reads a scan's pages for its starting document; pages not reached by then stay as images. The
 * agent is told meanwhile that it is still going (agent/longCalls.ts), so a scan of a hundred pages can be read whole.
 */
const START_OCR_MS = 60 * 60_000;
/** Pages rendered for OCR at a time while making a starting document. */
const START_OCR_BATCH = 6;
/** A starting document written where the agent asked: ChalkLee's by its name, and only such a folder is ever cleared away. */
const START_NAME = /^\.?底稿-.*-[0-9a-f]{8}$/;
/** In the temporary folder, where a session's starting document was written elsewhere. */
const START_ELSEWHERE = "elsewhere.json";

/** The document converting by rules makes of the original, written as a folder the agent goes on from. */
interface ExternalStart {
  folder: string; document: string; questions: number; imagePages?: number[]; ocrPages?: number[]; ocrService?: string; formulaPictures?: number; tablePictures?: number;
  unsure?: RuleStartPlace[]; unsureCount?: number; note: string;
  /** The starting plan and the listing it is written over, to deliver the plan instead of the whole document. */
  plan?: string; source?: string;
}

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
/** A plan.json delivered in place of a document, the way ChalkLee AI's model writes a conversion. */
const isPlanFile = (file: string) => /\.json$/i.test(file);
interface CheckedPaper {
  document: ChalkLeeDocument; assets: ChalkLeeArchiveAssetInput[]; bytes: Uint8Array;
}
type SettledPaper = CheckedPaper & Pick<ReturnType<typeof settleDeliveredDocument>, "notices" | "copies"> & { changed: boolean };
/** Check the agent's node IDs against the submitted document, and render the paper as it will be saved. */
interface Submission {
  revision: string; document: ChalkLeeDocument; cuts: CutPlace[]; paper: SettledPaper;
}

/** Where a session keeps what a plan is organized from, and the plan last organized. */
const SCANS_FILE = "scans.json", PLAN_PAPER = "plan-paper.json", PLAN_ARCHIVE = "plan-paper.chalklee";

const PLAN_PROBLEMS_NOTE = "交付时的检查会问到这些地方：没收下的片段（程序已改按规则整理它的段落）、漏写的段落、看起来分错的结构等。在 plan.json 中改好；核对原稿后确实不用改的，交付时在 keep 中写 id 和 reason。";
const PLAN_SENT_BACK = "problems 是交付前的检查找到的问题。逐处对照原稿，在 plan.json 中改好再交；核对后确实不用改的，再调用 conversion_deliver 时在 keep 中写这一处的 id 和 reason。只退回这一次：再交时没有处理的，会逐处列给老师核对。";
const PLAN_FAILED_NEXT = "这份 plan 整理不成文档。按 problems 改好 plan.json 再交；改不好就改 document.json 交付文件夹。";

/** Problems a plan's checks found, as finish and preview give them. */
interface PlanResult {
  problems: { id: string; issue: string }[]; failure: string; notices: ImportNotice[]; followUp?: ImportFollowUp;
}

async function clearOldStarts(root: string, now = Date.now()) {
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const folder = path.join(root, entry.name), info = await stat(folder).catch(() => null);
    if (!info || now - info.mtimeMs <= START_KEPT_MS) continue;
    try {
      const { folder: elsewhere } = JSON.parse(await readFile(path.join(folder, START_ELSEWHERE), "utf8")) as { folder?: unknown };
      if (typeof elsewhere === "string" && path.isAbsolute(elsewhere) && START_NAME.test(path.basename(elsewhere))) await rm(elsewhere, { recursive: true, force: true });
    } catch { /* Written in the temporary folder itself. */ }
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

const inside = (root: string, place: string) => { const relative = path.relative(root, place); return !relative.startsWith("..") && !path.isAbsolute(relative); };
/** Page numbers as runs: 1–3、5. */
const pageRuns = (pages: readonly number[]) => [...pages].sort((a, b) => a - b).reduce<number[][]>((runs, page) => {
  const last = runs.at(-1);
  if (last && page === last.at(-1)! + 1) last.push(page); else runs.push([page]);
  return runs;
}, []).map(run => run.length > 1 ? `${run[0]}–${run.at(-1)}` : String(run[0])).join("、");

/** A whole page's reading cut down to one half of a spread, as the half's own page: the inverse of putting the half back. */
function inRegion(reading: OcrReference, [left, top, width, height]: [number, number, number, number]): OcrReference {
  const clamp = (value: number) => Math.min(1000, Math.max(0, value));
  const box = ([x, y, w, h]: OcrBox): OcrBox => {
    const x0 = clamp((x / 1000 - left) / width * 1000), y0 = clamp((y / 1000 - top) / height * 1000);
    const x1 = clamp(((x + w) / 1000 - left) / width * 1000), y1 = clamp(((y + h) / 1000 - top) / height * 1000);
    return [x0, y0, x1 - x0, y1 - y0];
  };
  const within = ([x, y, w, h]: OcrBox) => { const cx = (x + w / 2) / 1000, cy = (y + h / 2) / 1000; return cx >= left && cx <= left + width && cy >= top && cy <= top + height; };
  return {
    ...reading,
    layouts: reading.layouts.filter(layout => within(layout.box)).map(layout => ({ ...layout, box: box(layout.box),
      ...(layout.pictures ? { pictures: layout.pictures.map(box) } : {}),
      ...(layout.lines ? { lines: layout.lines.map(line => line.box ? { ...line, box: box(line.box) } : line) } : {}) })),
    imageCandidates: reading.imageCandidates.filter(candidate => within(candidate.box)).map(candidate => ({ ...candidate, box: box(candidate.box) }))
  };
}

/** Where a page's lines of words are and how tall its type is, from its text layer, for fitting a crop to a drawing beside them. */
function textLayerWords(unit: ImportUnit, pixels: Uint8Array, size: PageSize): PageWords | undefined {
  const lines = unit.pdfText?.local?.lines ?? unit.pdfText?.lines;
  if (!lines?.length) return undefined;
  const layouts = lines.map(line => ({ id: line.ref, type: "text", text: line.text, box: line.box as OcrBox }));
  const type = sparseTypeHeight(pageInkShapes(pixels, size), layouts, size);
  return type ? { type, places: layouts.map(layout => layout.box) } : undefined;
}

/** Each node's ID and the digest of how it is written, to tell a question left as it was from one changed. */
function nodeDigests(document: ChalkLeeDocument): Map<string, string> {
  const digests = new Map<string, string>();
  const visit = (node: any) => {
    if (typeof node?.attrs?.id === "string") digests.set(node.attrs.id, createHash("sha256").update(JSON.stringify(node)).digest("hex"));
    if (Array.isArray(node?.content)) node.content.forEach(visit);
  };
  visit(document.content);
  return digests;
}

/**
 * The ChalkLee this original already has beside it, converted whole or not yet finished: converting it again goes into that
 * one, merged with the teacher's edits, as ChalkLee's own converting again does, so one original stays one document.
 */
async function existingConversion(sourcePath: string, sourceHash: string): Promise<string | undefined> {
  const directory = path.dirname(sourcePath), type = sourceTypeOf(path.basename(sourcePath));
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const found: { file: string; whole: boolean; modified: number }[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/\.chalklee$/i.test(entry.name)) continue;
    const file = path.join(directory, entry.name);
    try {
      const source = (await readWorkspaceConversionSources(file)).find(item => item.type === type && item.sha256?.toLowerCase() === sourceHash.toLowerCase());
      // A book converted in parts is gone on with by its parts.
      if (!source || source.convertedParts?.length) continue;
      found.push({ file, whole: source.coverage !== "partial", modified: (await stat(file)).mtimeMs });
    } catch { /* An unreadable document is not one to write into. */ }
  }
  return found.sort((a, b) => Number(b.whole) - Number(a.whole) || b.modified - a.modified)[0]?.file;
}

/** The agent's places to check: stepped through at the top of the document, and as notes on their questions, so whoever edits
 * the document next (the teacher, ChalkLee AI or an agent reading toCheck) finds them. */
function ownChecks(document: ChalkLeeDocument, checks: ExternalCheck[]): { followUp?: ImportFollowUp; notices: ImportNotice[] } {
  if (!checks.length) return { notices: [] };
  const owners = new Map<string, string | undefined>();
  const visit = (node: any, question?: string) => {
    const id = node?.attrs?.id, own = id && (node.type === "question" || node.type === "questionGroup") ? id : question;
    if (id) owners.set(id, own);
    if (Array.isArray(node?.content)) node.content.forEach((child: any) => visit(child, own));
  };
  visit(document.content);
  for (const check of checks) {
    if (check.nodeId && !owners.has(check.nodeId)) throw new Error(`checks 中的 nodeId“${check.nodeId}”不在文档中。`);
    if (!check.nodeId && !check.question && !check.page) throw new Error("checks 的每一处至少写 nodeId、question 或 page 之一，老师才能找到它。");
  }
  return {
    followUp: { questions: [...new Set(checks.flatMap(check => check.question ? [check.question] : []))], pages: [],
      items: checks.map(({ nodeId, question, page, reason }) => ({ ...(question ? { question } : {}), ...(page ? { page } : {}), ...(nodeId ? { nodeId } : {}), reason })) },
    // A question number alone is found by its printed number, as in ChalkLee's own notes.
    notices: checks.map(({ nodeId, question, page, reason }) => {
      const owner = nodeId && owners.get(nodeId);
      return { message: question && !owner ? `第 ${question} 题：${reason}` : reason, ...(page ? { page } : {}), ...(nodeId ? { nodeId } : {}), ...(owner ? { questionIds: [owner] } : {}) };
    })
  };
}

/**
 * The documents last laid out in the editor and what was printed of them, by their bytes. An agent looks at a document a
 * few pages at a time, and delivers what it last looked at: the same document is laid out once while it reads the same,
 * for some minutes, so that a font or setting changed meanwhile is soon drawn with.
 */
interface DrawnPaper { key: string; at: number; paper: LaidOutPaper; prints: PrintedPages[] }
const drawnPapers: DrawnPaper[] = [];
const DRAWN_PAPERS = 2, DRAWN_PRINT_BYTES = 32 * 1024 * 1024, DRAWN_PAPER_MS = 10 * 60_000;
async function drawnPaper(host: ImportPreviewHost, bytes: Uint8Array, signal: AbortSignal): Promise<DrawnPaper> {
  const key = createHash("sha256").update(bytes).digest("hex");
  const before = drawnPapers.find(item => item.key === key && Date.now() - item.at < DRAWN_PAPER_MS);
  if (before) return before;
  const drawn: DrawnPaper = { key, paper: await host.check(bytes, signal), at: Date.now(), prints: [] };
  drawnPapers.splice(0, Infinity, drawn, ...drawnPapers.filter(item => item.key !== key));
  drawnPapers.splice(DRAWN_PAPERS);
  return drawn;
}
/** What is printed of a paper with all of `pages` on it, printed now unless it was before. */
async function printedPages(host: ImportPreviewHost, bytes: Uint8Array, drawn: DrawnPaper, pages: number[], signal: AbortSignal): Promise<PrintedPages> {
  const before = drawn.prints.find(print => !print.pages || pages.every(page => print.pages!.includes(page)));
  if (before) return before;
  const print = await host.print(bytes, signal, pages);
  drawn.prints.unshift(print);
  // The editor's pages print as the same pages; should they ever differ, the printed count stands.
  if (!print.pages) drawn.paper.pageCount = print.count;
  let kept = 0;
  // What was printed last is always kept, however many pictures it has: its next pages are what is looked at next.
  drawn.prints = drawn.prints.filter(item => (kept += item.pdf.byteLength) <= DRAWN_PRINT_BYTES || item === print);
  return print;
}

/** Render a ChalkLee through the real editor and print path; at most three page images. `stop` is the request's own stop, such as ChalkLee AI's stop button. */
export async function renderChalkLeePreview(bytes: Uint8Array, pages: number[] | undefined, shutdown: AbortSignal, stop?: AbortSignal, measure = false) {
  const host = new ImportPreviewHost(), signal = stop ? AbortSignal.any([shutdown, stop]) : shutdown;
  try {
    const drawn = await drawnPaper(host, bytes, signal), { paper } = drawn;
    const select = () => {
      if (pages?.some(page => page > paper.pageCount)) throw new Error(`文档共 ${paper.pageCount} 页，请选择有效页码；首次预览可省略 pages。`);
      return pages ?? Array.from({ length: Math.min(3, paper.pageCount) }, (_, i) => i + 1);
    };
    const print = await printedPages(host, bytes, drawn, select(), signal), selected = select();
    // A print of some pages numbers them from 1.
    const { images } = await host.pages(print.pdf, selected.map(page => print.pages ? print.pages.indexOf(page) + 1 : page), signal, measure);
    const layout = paper.layout && paper.layout.used.length !== paper.pageCount
      ? { ...paper.layout, note: `编辑区分为 ${paper.layout.used.length} 页，打印为 ${paper.pageCount} 页，页数以 pageCount 为准` } : paper.layout;
    return { pageCount: paper.pageCount, audit: paper.audit, layout, unmatchedCss: paper.unmatchedCss ?? [], ...(paper.rendered ? previewHtmlOn(paper.rendered, selected) : {}),
      images: images.map((image, index) => ({ ...image, page: selected[index] })) };
  } finally { host.close(); }
}

/** The toolbar's PDF export, rendered without the window. */
export async function renderChalkLeePdf(bytes: Uint8Array, view: PreviewView, signal: AbortSignal) {
  const host = new ImportPreviewHost();
  return host.exportPdf(bytes, AbortSignal.any([signal, AbortSignal.timeout(600_000)]), view);
}

/** Page images and text of an original PDF; `forOcr` renders them as a conversion sends them to OCR, `measure` adds where everything on them is. */
export async function renderSourcePages(pdf: Uint8Array, pages: number[], shutdown: AbortSignal, stop?: AbortSignal, { forOcr = false, measure = false }: { forOcr?: boolean; measure?: boolean } = {}) {
  const host = new ImportPreviewHost();
  try { return await host.source(pdf, pages, AbortSignal.any([shutdown, ...(stop ? [stop] : []), AbortSignal.timeout(60_000)]), forOcr, measure); }
  finally { host.close(); }
}

export class ExternalImportService {
  private sessions = new Map<string, ExternalSession>();
  private pending: Promise<unknown> = Promise.resolve();
  private releaseTimer?: ReturnType<typeof setTimeout>;
  /** Sessions still preparing their original, which the teacher can stop without waiting for the preparation to end. */
  private preparing = new Map<string, AbortController>();
  private controller = new AbortController();
  /**
   * Pages of each original read with OCR for external AI since ChalkLee started, by the original's hash and service: for
   * its starting document and by document_ocr, which the agent may call before opening a session or apart from it.
   */
  private ocrRead = new Map<string, Map<string, Set<number>>>();
  /** The original as the rules read it for a session's plans, the same for every plan delivered in it while the session is in memory. */
  private planInputs = new WeakMap<ExternalSession, PreparedImport>();
  /** The agent's own document last put right for a session, kept while the session is in memory. */
  private settledPapers = new WeakMap<ExternalSession, Submission>();
  private findings = new WeakMap<ChalkLeeDocument, (OwnDocumentGap & { id: string })[]>();
  readonly workspaceService: AgentWorkspaceService;
  constructor(private readonly options: ExternalImportOptions) {
    this.workspaceService = new AgentWorkspaceService({
      ...options, renderPreview: (bytes, pages, signal, measure) => renderChalkLeePreview(bytes, pages, this.controller.signal, signal, measure),
      renderPdf: (bytes, view) => renderChalkLeePdf(bytes, view, this.controller.signal),
      renderDocx: async (bytes, view) => renderChalkLeeDocx(await readChalkLeeArchive(bytes), view),
      renderWsd: async (bytes, view) => renderChalkLeeWsd(await readChalkLeeArchive(bytes), view),
      renderSource: (pdf, pages, signal, measure) => renderSourcePages(pdf, pages, this.controller.signal, signal, { measure }),
      recognizeSource: async (pdf, pages, root, signal) => {
        const chosen = await externalOcr(), going = this.goingOn(chosen);
        const result = await recognizeSourcePages({ pdf, pages, root, ocr: chosen?.ocr, name: chosen?.name, fallback: going?.fallback, signal,
          render: (bytes, selected, stop) => renderSourcePages(bytes, selected, this.controller.signal, stop, { forOcr: true }) });
        const hash = createHash("sha256").update(pdf).digest("hex");
        for (const [page, service] of result.readBy) this.noteOcr(hash, service, [page]);
        if (going && result.readBy.size) this.ocrSpent.delete(going.current());
        return result;
      },
      history: async file => readImportHistory(await options.workspace(), file),
      agentName: () => "外部 Agent"
    });
  }
  /** OCR found out of balance while the app runs, which is not gone on with again until it reads a page once more. */
  private ocrSpent = new Set<string>();
  /** Goes on from the chosen OCR to another each time the balance of the one reading runs out; tests stand in for the service. */
  private goingOn(chosen: { id: string } | undefined, recognizer?: PageRecognizer) {
    const next = this.options.ocrFallback;
    if (!chosen?.id || !next) return undefined;
    let current = chosen.id;
    const fallback = async () => {
      this.ocrSpent.add(current);
      const found = await next(current, [...this.ocrSpent]).catch(() => undefined);
      if (!found) return undefined;
      current = found.id;
      return { name: found.name, ocr: found.ocr, ...(recognizer ? { recognizer } : {}) };
    };
    return { fallback, current: () => current };
  }
  private noteOcr(sourceHash: string, service: string, pages: number[]) {
    if (!pages.length) return;
    const services = this.ocrRead.get(sourceHash) ?? new Map<string, Set<number>>();
    const read = services.get(service) ?? new Set<number>();
    for (const page of pages) read.add(page);
    services.set(service, read); this.ocrRead.set(sourceHash, services);
  }
  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.pending.then(() => {
      clearTimeout(this.releaseTimer);
      return task();
    });
    // The queue must not retain the last tool response (which can include page images).
    this.pending = next.then(() => undefined, () => undefined).finally(() => {
      this.releaseTimer = setTimeout(() => { this.sessions.clear(); }, 30000);
      this.releaseTimer.unref();
    });
    return next;
  }
  async close() {
    this.controller.abort();
    await this.pending;
    clearTimeout(this.releaseTimer); this.sessions.clear();
  }
  private async store(session: ExternalSession) {
    const directory = await openConversionStorage(session.root, "external-imports", session.id);
    const temporary = path.join(directory, `${randomUUID()}.next`);
    try {
      await writeFile(temporary, JSON.stringify(session), { mode: 0o600, flag: "wx" });
      await rename(temporary, path.join(directory, "session.json"));
    } finally { await rm(temporary, { force: true }); }
  }
  private client = new AsyncLocalStorage<ExternalClient>();
  withClient<T>(client: ExternalClient, task: () => Promise<T>): Promise<T> { return this.client.run(client, task); }
  private notify(event: ExternalConversionEvent) {
    void this.options.track?.(event).catch(error => console.error("[external-import:track]", error));
  }
  /** Track actual work separately from the bridge's connection heartbeat. */
  private async duringSession<T>(id: string, task: () => Promise<T>): Promise<T> {
    const client = this.client.getStore();
    if (client) client.sessionId = id;
    await this.options.track?.({ kind: "call-start", sessionId: id, connectionId: client?.connectionId, ...(client?.agent ? { agent: client.agent } : {}) });
    const cancelled = () => this.notify({ kind: "cancelled", sessionId: id });
    client?.signal?.addEventListener("abort", cancelled, { once: true });
    if (client?.signal?.aborted) cancelled();
    try { this.stillWanted(client); return await task(); }
    finally {
      client?.signal?.removeEventListener("abort", cancelled);
      await this.options.track?.({ kind: "call-end", sessionId: id });
    }
  }
  private runSession<T>(id: string, task: () => Promise<T>): Promise<T> {
    const client = this.client.getStore();
    return this.duringSession(id, () => this.run(async () => { this.stillWanted(client); return task(); }));
  }
  private stillWanted(client?: ExternalClient) { if (!client?.keeps) client?.signal?.throwIfAborted(); }
  /** The caller came back for work it had stopped waiting for: the conversion is going again, until it leaves once more. */
  joined(client: ExternalClient, signal: AbortSignal) {
    const id = client.sessionId;
    if (!id) return;
    this.notify({ kind: "activity", sessionId: id });
    signal.addEventListener("abort", () => this.notify({ kind: "cancelled", sessionId: id }), { once: true });
  }
  private doing(message: string) { const client = this.client.getStore(); if (client) client.doing = message; }
  private async session(id: string) {
    const session = await this.load(id);
    if (session.stopped) throw new Error("用户已在 ChalkLee 中停止这次转换，不要继续写入。用户要求重新转换时，再调用 conversion_open 建立新会话。");
    return session;
  }
  private remember(session: ExternalSession) {
    // Every successful operation is persisted. Retain only the active source;
    // completed sessions and workspace history need no resident page images.
    this.sessions.clear();
    if (!session.result && !session.stopped) this.sessions.set(session.id, session);
  }
  /** `keep`: hold it as the session in use. A listing reads sessions without displacing the one being worked on. */
  private async load(id: string, workspaceRoot?: string, keep = true) {
    if (!/^[\da-f-]{36}$/.test(id)) throw new Error("无效的转换会话 ID。");
    const root = workspaceRoot ?? await realpath(await this.options.workspace());
    let session = this.sessions.get(id);
    if (!session) {
      const directory = await conversionStorageDirectory(root, "external-imports", id);
      const file = path.join(directory, "session.json");
      if ((await lstat(file)).isSymbolicLink()) throw new Error("转换进度不能是符号链接。");
      session = JSON.parse(await readFile(file, "utf8")) as ExternalSession;
      if (session.version !== 1 || session.id !== id || session.root !== root) throw new Error("转换进度与当前工作区不一致。");
      if (keep) this.remember(session);
    }
    if (session.root !== root) throw new Error("请在 ChalkLee 打开此转换会话所属工作区。");
    return session;
  }
  /** A session of this workspace for listing; null for another workspace's or an unreadable one. */
  private async peek(id: string, root: string) {
    try { return await this.load(id, root, false); } catch { return null; }
  }
  private async entry(candidate = ".", directory = false) {
    const root = await realpath(await this.options.workspace());
    const entry = await resolveWorkspaceEntry(root, path.resolve(root, candidate));
    if (path.relative(root, entry.path).split(path.sep).some(isIgnoredName)) throw new Error("不能操作应用内部文件。");
    if (directory && entry.kind !== "directory") throw new Error("请选择文件夹。");
    return { root, ...entry };
  }
  /** Opens a conversion session; the agent reads the original on disk and delivers a whole .chalklee file. */
  async openDocument(candidate: string, agent = "外部 Agent", startIn?: string) {
    const { entry, source, id } = await this.run(async () => {
      this.stillWanted(this.client.getStore());
      const entry = await this.entry(candidate);
      if (entry.kind !== "file" || !/\.(pdf|docx?|wsd|tex|md|markdown)$/i.test(entry.path)) throw new Error("请选择工作区中的 PDF、DOC、DOCX、EE、LaTeX 或 Markdown，外部文件先用 document_import 导入。");
      const source = await snapshotConversionSource(entry.root, { sourcePath: entry.path });
      const id = randomUUID();
      // Shown as converting before source preparation; external agents build the whole document on their own between calls.
      await this.options.track?.({ kind: "open", sessionId: id, agent, connectionId: this.client.getStore()?.connectionId, workspaceRoot: source.workspaceRoot, source: source.source, snapshot: source.snapshot, sourceHash: source.sourceHash, own: true });
      return { entry, source, id };
    });
    return this.duringSession(id, async () => {
      const stop = new AbortController();
      this.preparing.set(id, stop);
      try {
        const signal = AbortSignal.any([this.controller.signal, stop.signal]);
        const { session, title, relay } = await this.run(async () => {
          signal.throwIfAborted();
          // Read as converting by rules reads it, the teacher's markers included, so its starting document is that conversion.
          const rules = compileMarkerRules(await readMarkerRules(entry.root));
          const prepared = await this.options.worker.prepare({ ...source, id, attempt: 1 }, signal, message => this.doing(message), rules);
          const into = await existingConversion(entry.path, source.sourceHash);
          const input = into ? { ...prepared, into } : prepared;
          const title = source.source.name.replace(/\.(pdf|docx?|wsd|tex|md|markdown)$/i, "");
          const session: ExternalSession = { version: 1, id, root: entry.root, sourceName: source.source.name, sourceCopy: source.snapshot.path, input,
            template: makeDocument(title, input, path.relative(entry.root, source.snapshot.path).split(path.sep).join("/")), agent };
          await this.store(session); this.remember(session);
          // What ChalkLee AI already converted is gone on with; failing that, the original is started from as it would be anyway.
          const relay = await this.relayStart(session, title, startIn).catch(error => { console.warn("[conversion:external-relay]", error instanceof Error ? error.message : error); return undefined; });
          return { session, title, relay };
        });
        // A long scan is read for minutes: other sessions are worked on meanwhile.
        const scans = relay ? undefined : await this.readScans(session, signal);
        return await this.run(async () => {
          signal.throwIfAborted();
          if (scans) this.doing("正在按题号、选项和答案的写法整理底稿");
          const started = relay ?? await this.start(session, title, signal, scans!, startIn);
          await this.store(session); this.remember(session);
          return { ...this.describe(session), ...started };
        });
      } catch (error) {
        // Stopped by the teacher: the task already says so, and the agent is told why.
        if (stop.signal.aborted) throw new Error("用户已在 ChalkLee 中停止这次转换，不要继续写入。用户要求重新转换时，再调用 conversion_open 建立新会话。");
        this.notify({ kind: "failed", sessionId: id, error: error instanceof Error ? error.message : "原稿准备失败。" });
        throw error;
      } finally { this.preparing.delete(id); }
    });
  }
  /**
   * What converting by rules makes of the original, as a folder for the agent to go on from: a model that does not do well
   * making the whole document its own way checks and corrects this one instead; one that does may leave it. Writing it
   * never stops the session: without it the agent makes the document from the original. A scan's pages are read with the
   * OCR the teacher chose for external AI, where there is one, as far as there is time for.
   */
  private async start(session: ExternalSession, title: string, signal: AbortSignal, scans: ScanReadings, startIn?: string): Promise<{ start: ExternalStart } | { startNote: string }> {
    const folder = await this.startFolder(session, title, startIn);
    for (const [page, service] of scans.readBy) this.noteOcr(session.input.sourceHash, service, [page]);
    let made: Awaited<ReturnType<typeof ruleStartDocument>>;
    try { made = await ruleStartDocument(session.root, session.input, session.template.provenance!.sources[0].relativePath!, title, signal, scans.units); }
    catch (error) {
      if (signal.aborted) throw error;
      console.warn("[conversion:external-start]", error instanceof Error ? error.message : error);
      return { startNote: "没能按规则整理出底稿，请按 conversion_guide 的推荐做法从原稿开始做。" };
    }
    if (!made) {
      const why = scans.error ? `文字识别没有完成（${scans.error}），`
        : scans.failed?.length ? `第 ${pageRuns(scans.failed)} 页文字识别失败，`
        : scans.unplaced?.length ? "识别出的题图无法放回原位，"
        : scans.ocr ? "没来得及识别，" : "老师没有给外部 AI 选用文字识别，";
      return { startNote: `这份 PDF 的文字不能直接读取（多为扫描件），${why}没有底稿。返回了 ocr 时用 document_ocr 识别各页，否则看页面图转写，按 conversion_guide 的推荐做法从头写成文件夹。` };
    }
    const { ids } = await writeOwnFolder(folder, made.bytes, made.pictures);
    if (startIn) await this.startedElsewhere(session, folder);
    // A page kept whole is written as its words in the document itself: the plan is given only where every page is read.
    const planned = made.imagePages.length ? undefined : await this.writePlan(session, folder, made.input, scans.transcripts)
      .catch(error => { console.warn("[conversion:external-plan]", error instanceof Error ? error.message : error); return undefined; });
    // A page kept whole is its picture under its unit's name ("page_4" + KEPT_PAGE), as the reading keeps it.
    const pageOf = (asset: string) => session.input.units.find(unit => asset === `${unit.id}${KEPT_PAGE}` || unit.images.some(image => image.id === asset))?.page;
    session.keptPages = [...made.pictures].flatMap(([assetId, kind]) => { const page = kind === "pages" ? pageOf(assetId) : undefined; return page ? [{ assetId, page }] : []; });
    const unsure = [...made.unsure.map(({ nodeId, ref, ...place }) => ({ ...place, ...(nodeId && ids.has(nodeId) ? { nodeId: ids.get(nodeId)! } : {}), ...(planned && ref ? { ref, ...(planned.has(ref) ? { fragment: planned.get(ref)! } : {}) } : {}) })), ...scans.unsure];
    await this.rememberDoubts(session, folder, unsure);
    const unread = scans.left.filter(page => !scans.unplaced?.includes(page) && !scans.failed?.includes(page));
    const count = (kind: string) => [...made.pictures.values()].filter(group => group === kind).length;
    const pdf = sourceFormat(session.sourceName) === "pdf", long = session.input.units.length >= LONG_ORIGINAL;
    const start: ExternalStart = {
      folder, document: path.join(folder, OWN_FOLDER_DOCUMENT), questions: made.questions,
      ...(made.imagePages.length ? { imagePages: made.imagePages } : {}),
      ...(scans.pages.length ? { ocrPages: scans.pages, ...(scans.service ? { ocrService: scans.service } : {}) } : {}),
      ...(count("formulas") ? { formulaPictures: count("formulas") } : {}),
      ...(count("tables") ? { tablePictures: count("tables") } : {}),
      ...(unsure.length ? { unsure: unsure.slice(0, UNSURE_LISTED), ...(unsure.length > UNSURE_LISTED ? { unsureCount: unsure.length } : {}) } : {}),
      note: [
        `ChalkLee 按原稿${scans.pages.length ? "文字层（扫描页用文字识别）" : "文字层"}和题号、选项、答案的写法整理的底稿，没有经过 AI：文字照原稿，${long ? "大部分题已经分好" : "题目怎么分、答案归属和题图位置要核对"}。`,
        ...pdf && !long ? ["PDF 的底稿按页面上的文字位置读出，题目分错、选项和小问读错比 Word 多，英语等文科卷尤其要逐题对照原稿核对。"] : [],
        ...scans.pages.length ? ["ocrPages 是用文字识别读出的扫描页：文字通常也准确，看页面时看出读错的再改，不必逐字核对；题图范围在 preview 的成品页面上对照原稿看，不必逐张打开 assets 里的图片。"] : [],
        ...scans.switched ? [`${ocrSwitchedText(scans.switched)}。`] : [],
        ...scans.failed?.length ? [`第 ${pageRuns(scans.failed)} 页文字识别失败，整页保留成图片。可用 document_ocr 重试，仍然失败时请对照原图转写。`] : [],
        ...unread.length ? [`第 ${pageRuns(unread)} 页${scans.error ? `文字识别没有完成（${scans.error}），` : "没来得及识别，"}整页保留成图片，可用 document_ocr 识别（识别过的页不再计费）。`] : [],
        ...scans.unplaced?.length ? [`第 ${pageRuns(scans.unplaced)} 页已经识别，只是有图放不回原来的位置，整页保留成图片：用 document_ocr 取这页的文字（不再计费），对照页面写进文档。`] : [],
        `imagePages 是整页保留成图片、要转成文字的页（图片在 assets/pages/）；formulaPictures、tablePictures 是截成图片的公式和表格处数（图片在 assets/formulas/、assets/tables/）；unsure 是程序没把握的地方，${planned ? "ref 是它在 source.txt 中的段落，fragment 是它在 plan.json 中的片段，" : ""}nodeId 是它在 document.json 中所在的题目。`,
        planned ? "推荐对照原稿改 plan（plan.json，写法见 conversion_guide({part:\"plan\"})）：source 是它依据的原稿清单，每段一行，标着程序的整理；只改分错的结构和读错的字，再把 plan.json 交给 conversion_deliver，比改整份 document.json 快得多，不用读 document.json。也可以改 document.json 交付文件夹，或自己做整份文档。"
          : "推荐对照原稿改这个文件夹里的 document.json，再把文件夹交给 conversion_deliver；也可以不用它，自己做整份文档。",
        long ? `原稿有 ${session.input.units.length} ${pdf ? "页" : "部分"}，整份交付，不用分册。先处理 imagePages，再按 unsure 和预览中的 problems 对照相关页，改正漏题和分错的题。清楚的公式截图可以保留，不必逐页重写。零星的错字和标题级别交付后用 question_update、content_update 改。`
          : "对照原稿把截成图片的公式和表格改成可编辑的公式和表格。"
      ].join(""),
      ...(planned ? { plan: path.join(folder, PLAN_FILE), source: path.join(folder, PLAN_SOURCE_FILE) } : {})
    };
    return { start };
  }
  /**
   * ChalkLee AI's own conversion of this original that stopped short, as when its model's balance ran out, as the agent's
   * starting document: that document as the teacher has it now, with the pages still kept as their image to convert and the
   * places it left to check, so what ChalkLee AI did is not done again. Delivered, it goes back into that document, merged
   * with what the teacher changed meanwhile. Undefined where the original has no such document.
   */
  private async relayStart(session: ExternalSession, title: string, startIn?: string): Promise<{ start: ExternalStart } | undefined> {
    const into = session.input.into, history = into ? await readImportHistory(session.root, into).catch(() => null) : null;
    const progress = builtInProgress(history?.record);
    if (!into || !progress) return undefined;
    const bytes = new Uint8Array((await readWorkspaceDocument(session.root, into)).data);
    const { document } = await readChalkLeeArchive(bytes);
    // Pages kept as their image: their picture, and which page each is.
    const kept = new Map<string, number>();
    const owners = new Map<string, string>();
    const visit = (node: any, block?: string, question?: string) => {
      const id = typeof node?.attrs?.id === "string" ? node.attrs.id as string : undefined;
      const asked = question ?? (id && (node.type === "question" || node.type === "questionGroup") ? id : undefined), top = block ?? id;
      if (id) owners.set(id, asked ?? top!);
      const asset = node?.type === "image" && typeof node.attrs?.assetId === "string" ? node.attrs.assetId as string : "";
      if (asset.endsWith(KEPT_PAGE)) {
        const page = session.input.units.find(unit => `${unit.id}${KEPT_PAGE}` === asset)?.page ?? Number(/第 (\d+) 页/.exec(String(node.attrs.alt ?? ""))?.[1]);
        if (page) kept.set(asset, page);
      }
      if (Array.isArray(node?.content)) for (const child of node.content) visit(child, top, asked);
    };
    for (const child of document.content.content ?? []) visit(child);
    const folder = await this.startFolder(session, title, startIn);
    const { ids } = await writeOwnFolder(folder, bytes, new Map([...kept.keys()].map(asset => [asset, "pages"])));
    if (startIn) await this.startedElsewhere(session, folder);
    session.relay = true;
    session.keptPages = [...kept].map(([assetId, page]) => ({ assetId, page }));
    const keptAssets = new Set(kept.keys());
    // The pages kept are listed as imagePages; the rest is where ChalkLee AI, or the program after it, was not sure.
    const unsure = (history!.record.conversion?.followUp?.items ?? []).flatMap((item): RuleStartPlace[] => {
      if (item.assetId && keptAssets.has(item.assetId) || !item.question && !item.nodeId && item.page && [...kept.values()].includes(item.page)) return [];
      const owner = item.nodeId && owners.get(item.nodeId), nodeId = owner && ids.get(owner);
      return [{ ...(item.question ? { question: item.question } : {}), ...(item.page ? { page: item.page } : {}),
        ...(item.sourceText ? { text: item.sourceText.length > 60 ? `${item.sourceText.slice(0, 60)}…` : item.sourceText } : {}), reason: item.reason, ...(nodeId ? { nodeId } : {}) }];
    });
    await this.rememberDoubts(session, folder, unsure);
    let questions = 0;
    const count = (node: any) => { if (node?.type === "question" || node?.type === "questionGroup") questions++; else if (Array.isArray(node?.content)) node.content.forEach(count); };
    count(document.content);
    const imagePages = [...new Set(kept.values())].sort((a, b) => a - b);
    const start: ExternalStart = {
      folder, document: path.join(folder, OWN_FOLDER_DOCUMENT), questions, ...(imagePages.length ? { imagePages } : {}),
      ...(unsure.length ? { unsure: unsure.slice(0, UNSURE_LISTED), ...(unsure.length > UNSURE_LISTED ? { unsureCount: unsure.length } : {}) } : {}),
      note: [
        `这是 ChalkLee AI 转了一部分的文档${progress.service ? `（因${progress.service}停下）` : ""}，老师可能已经改过。其余是 ChalkLee AI 转好的，不用重做，也不要改动老师改过的地方。`,
        imagePages.length ? `imagePages 是还没转的页：整页保留成图片（在 assets/pages/），前面有“第 N 页原稿（待核对）”标题和一句说明；对照原稿把这一页转写成题目和段落，放在原来的位置，换掉标题、说明和图片。${sourceFormat(session.sourceName) === "pdf" ? "扫描页可用 document_ocr 识别（老师给外部 AI 选了文字识别时）。" : ""}` : "",
        progress.service && !imagePages.length ? "ChalkLee AI 停下后，没整理完的部分由程序按原稿整理过，unsure 列出了要核对的地方。" : "",
        !progress.service && !imagePages.length ? "没整理进题目的段落是 ChalkLee AI 还没来得及整理的原稿文字，按原稿整理成题目。" : "",
        unsure.length ? "unsure 是要对照原稿核对的地方，nodeId 是它在 document.json 中所在的题目，交付时还和底稿一模一样的会再提醒一次。" : "",
        "改好这个文件夹里的 document.json，再把文件夹交给 conversion_deliver，结果写回原来那份 ChalkLee，老师改过的内容保留。"
      ].filter(Boolean).join("")
    };
    return { start };
  }
  /** Cleared away with the temporary folder's own starting documents, where the agent asked for it to be written elsewhere. */
  private async startedElsewhere(session: ExternalSession, folder: string) {
    session.startFolder = folder;
    const root = this.options.startRoot ?? START_ROOT();
    await mkdir(path.join(root, session.id), { recursive: true });
    await writeFile(path.join(root, session.id, START_ELSEWHERE), JSON.stringify({ folder }));
  }
  /**
   * Where the starting document is written: a new folder in the system's temporary folder, or in the folder the agent
   * asked for when its own tools can reach only that (such as its task folder). In the workspace that folder is hidden,
   * as a name starting with "." is, so the teacher's file tree does not show it.
   */
  private async startFolder(session: ExternalSession, title: string, startIn?: string): Promise<string> {
    if (!startIn) {
      const root = this.options.startRoot ?? START_ROOT();
      await clearOldStarts(root);
      return path.join(root, session.id, "start");
    }
    if (!path.isAbsolute(startIn)) throw new Error("startIn 请传本机文件夹的绝对路径，例如你的任务文件夹。");
    const info = await stat(startIn).catch(() => null);
    if (!info?.isDirectory()) throw new Error(`startIn 不是已有的文件夹：${startIn}`);
    const place = await realpath(startIn), here = inside(session.root, place);
    if (here && path.relative(session.root, place).split(path.sep).some(isIgnoredName)) throw new Error("startIn 不能是应用内部文件夹。");
    const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim().slice(0, 40) || "原稿";
    return path.join(place, `${here ? "." : ""}底稿-${name}-${session.id.slice(0, 8)}`);
  }
  /** The starting document is no longer needed once delivered whole; where it was written in the workspace, it goes. */
  private async dropStart(session: ExternalSession) {
    const folder = session.startFolder;
    if (!folder || !START_NAME.test(path.basename(folder)) || !inside(session.root, folder)) return;
    await rm(folder, { recursive: true, force: true }).catch(error => console.warn("[conversion:external-start]", error));
  }
  /**
   * The questions of the starting document converting by rules was not sure of, with how each is written there: delivered
   * as they were written, they are pointed out once, as ChalkLee's own conversion asks once about each of them.
   */
  private async rememberDoubts(session: ExternalSession, folder: string, places: RuleStartPlace[]) {
    const asked = places.filter(place => place.nodeId);
    if (!asked.length) return;
    // Read back as a delivery of the folder is read, so a question left as it was compares the same.
    const { bytes } = await packOwnFolder(folder, OWN_DOCUMENT_BYTES, session.template.metadata.title);
    const digests = nodeDigests((await readChalkLeeArchive(bytes)).document);
    const byNode = new Map<string, RuleStartPlace[]>();
    for (const place of asked) if (digests.has(place.nodeId!)) byNode.set(place.nodeId!, [...byNode.get(place.nodeId!) ?? [], place]);
    session.unsure = [...byNode].map(([nodeId, group]) => {
      const reason = [...new Set(group.map(place => place.reason))].join("；"), first = group[0];
      return { id: autonomousIssueId(`规则没把握\n${nodeId}\n${reason}`), nodeId, digest: digests.get(nodeId)!, ...(first.question ? { question: first.question } : {}),
        ...(first.page ? { page: first.page } : {}), ...(first.text ? { text: first.text } : {}), reason };
    });
  }
  /**
   * A scan's pages read with the OCR the teacher chose for external AI, made into the paragraphs and pictures converting by
   * rules organizes, as the text layer's pages are. Only as many pages as there is time for: the rest stay as their image,
   * and what was being read is still read to the end and kept for document_ocr.
   */
  private async readScans(session: ExternalSession, signal: AbortSignal): Promise<ScanReadings> {
    const unread = unreadUnits(session.input), units = new Map<string, ImportUnit>(), done = new Set<number>(), unsure: RuleStartPlace[] = [];
    const transcripts = new Map<string, ImportTranscript>();
    const readBy = new Map<number, string>();
    if (!unread.length) return { units, pages: [], left: [], unsure, ocr: false, readBy, transcripts };
    const reading = this.options.scanReading;
    const chosen: ChosenOcr | undefined = await (reading?.ocr ? reading.ocr().then(ocr => ocr && { id: "", name: ocrServiceName(ocr), ocr }) : externalOcr()).catch(() => undefined);
    if (!chosen) return { units, pages: [], left: [], unsure, ocr: false, readBy, transcripts };
    const going = this.goingOn(chosen, reading?.recognizer);
    let { ocr, name } = chosen;
    const pages = [...new Set(unread.map(unit => unit.page!))].sort((a, b) => a - b), readings = new Map<number, OcrReference>();
    const failed = new Set<number>();
    const until = Date.now() + (reading?.ms ?? START_OCR_MS);
    let service: string | undefined, error: string | undefined, switched: { from: string; to: string } | undefined;
    try {
      const pdf = new Uint8Array((await readConversionSource(session.root, session.input.sourceSnapshotPath ?? session.input.sourcePath, session.input.sourceHash)).bytes.data);
      const render: SourceOcrOptions["render"] = reading?.render ?? ((bytes, selected, stop) => renderSourcePages(bytes, selected, this.controller.signal, stop, { forOcr: true }));
      for (let at = 0; at < pages.length && Date.now() < until; at += START_OCR_BATCH) {
        this.doing(`正在识别扫描页（已识别 ${readings.size} / ${pages.length} 页${failed.size ? `，${failed.size} 页失败` : ""}）`);
        const found = await readSourcePages({ pdf, root: session.root, ocr, name, render, signal, fallback: going?.fallback, ...(reading?.recognizer ? { recognizer: reading.recognizer } : {}) }, pages.slice(at, at + START_OCR_BATCH), false, until);
        service = found.service; ocr = found.ocr;
        // The next pages are read with the one that went on.
        if (found.switched) { switched = { from: switched?.from ?? found.switched.from, to: found.switched.to }; name = found.switched.to; }
        for (const [page, value] of found.readings) readings.set(page, value);
        for (const page of found.failures.keys()) failed.add(page);
        for (const [page, by] of found.readBy) readBy.set(page, by);
      }
      if (going && readings.size) this.ocrSpent.delete(going.current());
    } catch (problem) {
      signal.throwIfAborted();
      error = problem instanceof Error ? problem.message : String(problem);
    }
    for (const unit of unread) {
      const found = readings.get(unit.page!);
      if (!found) continue;
      try {
        const onUnit = unit.sourceRegion ? inRegion(found, unit.sourceRegion) : found;
        const transcript = ocrPageTranscript(await this.scanFigures(unit, onUnit, signal), { firstPage: unit.page === 1, figureNames: true });
        const read = { ...transcript, markdown: delimitBareFormulas(transcript.markdown) };
        units.set(unit.id, pdfTranscriptReferences(unit, read)); transcripts.set(unit.id, read);
        done.add(unit.page!);
        unsure.push(...transcript.uncertainties.map(item => ({ page: unit.page!, reason: `文字识别没把握：${item.reason}` })));
      } catch (problem) { console.warn("[conversion:external-start]", unit.label, problem instanceof Error ? problem.message : problem); }
    }
    for (const page of readBy.keys()) if (!done.has(page)) readBy.delete(page);
    return { units, pages: [...done].sort((a, b) => a - b), left: pages.filter(page => !done.has(page)), failed: [...failed],
      unplaced: pages.filter(page => !done.has(page) && readings.has(page)), unsure, ocr: true, readBy, transcripts,
      ...(service ? { service } : {}), ...(error ? { error } : {}), ...(switched ? { switched } : {}) };
  }
  /** A scanned page's pictures placed by its print, so the agent has fewer of them to look at and to cut again; as they were read where that fails. */
  private async scanFigures(unit: ImportUnit, reading: OcrReference, signal: AbortSignal): Promise<OcrReference> {
    const page = unit.scanned ? unit.images.find(image => image.id === unit.id) : undefined;
    if (!page || !reading.layouts.some(layout => ["image", "chart", "table"].includes(layout.type))) return reading;
    try { return await runConversionWork("scanFigures", [reading, page.dataUrl], signal); }
    catch (problem) {
      signal.throwIfAborted();
      console.warn("[conversion:external-figures]", unit.label, problem instanceof Error ? problem.message : problem);
      return reading;
    }
  }
  /**
   * Cuts the pictures a delivered folder names by their place in the original, as ChalkLee's own conversion cuts one: the
   * box fitted to the drawing's edges and kept clear of the words beside it, sized as printed, and drawn again from the
   * PDF at print resolution when saved. Only a PDF has pages to cut from.
   */
  private cutter(session: ExternalSession): Cutter | undefined {
    if (sourceFormat(session.sourceName) !== "pdf") return undefined;
    return async requests => {
      const pages = new Map<string, { pixels: Uint8Array; size: PageSize; words?: PageWords }>();
      return requests.map(({ page: number, crop }) => {
        const candidates = session.input.units.filter(unit => unit.page === number);
        if (!candidates.length) throw new Error(`原稿没有第 ${number} 页，page 按 PDF 的页数算。`);
        const [x, y, w, h] = crop, cx = (x + w / 2) / 1000, cy = (y + h / 2) / 1000;
        // A spread split into halves is cut from the half the box is in, in that half's own thousandths.
        const unit = candidates.find(({ sourceRegion: r }) => !r || cx >= r[0] && cx <= r[0] + r[2] && cy >= r[1] && cy <= r[1] + r[3]) ?? candidates[0];
        const region = unit.sourceRegion, image = unit.images.find(item => item.id === unit.id) as ImportImage | undefined;
        if (!image) throw new Error(`原稿第 ${number} 页没有页面图像。`);
        const clamp = (value: number) => Math.min(1000, Math.max(0, value));
        const local: ImportBox = region ? (() => {
          const x0 = clamp((x / 1000 - region[0]) / region[2] * 1000), y0 = clamp((y / 1000 - region[1]) / region[3] * 1000);
          return [x0, y0, clamp(((x + w) / 1000 - region[0]) / region[2] * 1000) - x0, clamp(((y + h) / 1000 - region[1]) / region[3] * 1000) - y0];
        })() : [x, y, w, h];
        let at = pages.get(unit.id);
        if (!at) {
          const picture = nativeImage.createFromDataURL(image.dataUrl), size = picture.getSize(), pixels = picture.toBitmap();
          at = { pixels, size, words: textLayerWords(unit, pixels, size) };
          pages.set(unit.id, at);
        }
        const fitted = fitFigure(at.pixels, at.size, local, [], at.words);
        const { box, erase } = fitted ?? { box: local, erase: [] };
        const { png, rect, size } = cropImportFigure(unit, image, box, undefined, undefined, erase.length ? erase : undefined);
        const widthPt = Math.min(420, image.widthPt * rect.width / size.width);
        const whole: [number, number, number, number] = region ? [region[0] * 1000 + box[0] * region[2], region[1] * 1000 + box[1] * region[3], box[2] * region[2], box[3] * region[3]] : box as [number, number, number, number];
        const printedBodyPt = session.input.printedBodyPt?.[number];
        return { data: png, mediaType: "image/png", widthPt, heightPt: widthPt * rect.height / rect.width, box: whole, fitted: !!fitted, ...(printedBodyPt ? { printedBodyPt } : {}) };
      });
    };
  }
  /** The desktop stops an agent's conversion by closing its session; later calls explain why they fail. */
  stopSession(workspaceRoot: string, id: string) {
    // Preparing a long original holds the queue; stopping it does not wait for that.
    this.preparing.get(id)?.abort();
    return this.run(async () => {
      let session: ExternalSession;
      try { session = await this.load(id, workspaceRoot); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; } // Preparation failed before saving.
      if (session.result || session.stopped) return;
      session.stopped = true; await this.store(session); this.sessions.delete(id);
    });
  }
  private describe(session: ExternalSession) {
    const sourceKind = sourceFormat(session.sourceName);
    return {
      sessionId: session.id, source: session.input.sourcePath, previewUrl: this.options.editorUrl(session.input.sourcePath),
      sourceKind, unitCount: session.input.units.length,
      ...(sourceKind === "pdf" ? { pageCount: session.input.units.length } : {}),
      warnings: session.input.warnings, result: session.result,
      ...(session.input.into && !session.result ? { convertsInto: path.relative(session.root, session.input.into).split(path.sep).join("/"),
        convertsIntoNote: "原稿旁已有这份 ChalkLee，交付的结果写回这一份：老师没改过的内容换成新结果，老师改过的保留，写入前的内容存为版本。" } : {})
    };
  }
  listSessions() {
    return this.run(async () => {
      const root = await realpath(await this.options.workspace());
      const sessions = [];
      // Sessions are kept with the app for every workspace; list this workspace's.
      for (const id of await conversionStorageNames(root, "external-imports")) {
        const session = await this.peek(id, root);
        if (!session) continue;
        sessions.push({ sessionId: id, source: session.input.sourcePath, result: session.result?.file.path, ...(session.stopped ? { stopped: true } : {}) });
      }
      return sessions;
    });
  }
  /** The starting document's questions converting by rules was not sure of that the document still has as they were written, unless kept with a reason. */
  private unchangedDoubts(session: ExternalSession, document: ChalkLeeDocument): StartDoubt[] {
    if (!session.unsure?.length) return [];
    const digests = nodeDigests(document);
    return session.unsure.filter(place => !session.keepReasons?.[place.id] && digests.get(place.nodeId) === place.digest);
  }
  /** The document the agent is making on its own, rendered through the real editor and print path as ChalkLee will show and print
   * it, so the agent sees it before delivering. Invalid content is reported as finish would report it. */
  previewOwn(id: string, file: string, pages?: number[], html = false) {
    this.notify({ kind: "activity", sessionId: id, own: true });
    return this.runSession(id, async () => {
      const session = await this.session(id);
      // A plan is organized and put right as ChalkLee AI's is: what its checks find, and what the teacher will be shown.
      if (isPlanFile(file)) {
        const mine = await this.planDocument(session, file);
        const { renderedHtml, htmlTruncated, ...value } = await renderChalkLeePreview(mine.bytes, pages, this.controller.signal);
        const problems = mine.plan.problems.map(problem => ({ ...problem, ...(session.keepReasons?.[problem.id] ? { kept: true } : {}) }));
        const reminders = planReminders(mine.plan.followUp);
        return { ...value, pages: value.images.map(image => image.page), ...(html ? { renderedHtml, htmlTruncated } : {}),
          ...(problems.length ? { problems, problemsNote: PLAN_PROBLEMS_NOTE } : {}),
          ...(reminders.length ? { reminders: reminders.slice(0, 30), ...(reminders.length > 30 ? { reminderCount: reminders.length } : {}),
            remindersNote: "程序整理时拿不准、交付后会列给老师核对的地方。对照原稿能改好的，在 plan.json 中改好；原稿就是这样的不用管。" } : {}) };
      }
      const mine = await this.ownDocument(session, file);
      const { paper } = mine;
      const { renderedHtml, htmlTruncated, ...value } = await renderChalkLeePreview(paper.bytes, pages, this.controller.signal);
      // What finish will ask about, shown while the document is still being made.
      const problems = this.problems(session, paper).map(({ id, issue, nodeId, page }) => ({ id, issue, ...(nodeId ? { nodeId } : {}), ...(page ? { page } : {}), ...(session.keepReasons?.[id] ? { kept: true } : {}) }));
      const unsure = this.unchangedDoubts(session, mine.document);
      return { ...value, pages: value.images.map(image => image.page), ...(html ? { renderedHtml, htmlTruncated } : {}),
        ...(paper.changed ? { settledNote: SETTLED_NOTE } : {}),
        ...(problems.length ? { problems, problemsNote: "交付时的检查会问到这些地方：原稿中找不到的文字、排错的题号、看起来分错的结构等。要改的改好；核对原稿后确实不用改的，交付时在 keep 中写 id 和 reason。" } : {}),
        ...(mine.cuts.length ? { cuts: mine.cuts, cutsNote: "用 page 和 crop 指定的图片由 ChalkLee 从原稿裁出：box 是实际裁的范围（整页 0–1000），fitted 为 true 表示裁框已按图形边缘调整过。在预览图中核对，裁错了就改 crop 再预览。" } : {}),
        ...(unsure.length ? { unsure: unsure.map(({ digest, ...place }) => place), unsureNote: "底稿中要核对、至今没有改动的题目。对照原稿核对，要改的改好；确认没问题的，交付时在 keep 中写 id 和 reason。" } : {}) };
    });
  }
  /** Delivers a whole document the agent made its own way. Its first whole delivery is tagged from the teacher's tree,
   * so that delivery first answers with what to choose from. */
  finishOwn(id: string, agentName: string, own: OwnDocumentDelivery, draft = false, tags?: ExternalConversionTags, keep: { id: string; reason: string }[] = []) {
    this.notify({ kind: "activity", sessionId: id, own: true });
    return this.runSession(id, async () => {
      this.doing("正在检查文档和排版");
      const session = await this.session(id);
      // After a whole delivery, the next is that document's proofread. A draft delivered before is gone on with in its document.
      const proofreading = !!session.result && proofreadable(session);
      // The starting document delivered whole is gone from the workspace; delivered again, as when the answer was lost, it is that delivery.
      if (proofreading && session.startFolder && [path.resolve(own.document), path.dirname(path.resolve(own.document))].includes(session.startFolder) && !await stat(own.document).catch(() => null))
        return { ...this.receipt(session.result!), note: "这份底稿已经交付，ChalkLee 已删除工作区中的底稿文件夹。" };
      const planned = isPlanFile(own.document);
      const mine = planned ? await this.planDocument(session, own.document) : { ...await this.ownDocument(session, own.document, draft), plan: undefined };
      // A plan that could not be organized into a document at all is not delivered, however often it comes.
      if (mine.plan?.failure) return { delivered: false, problems: mine.plan.problems, next: PLAN_FAILED_NEXT };
      // The same file delivered the same way again is that delivery; the draft's file delivered whole is not.
      const again = session.deliveredRevision === mine.revision && (session.result?.record.conversion?.status === "draft") === draft;
      if (session.result && (again || proofreading && draft)) return this.receipt(session.result);
      if (tags && (draft || proofreading)) throw new Error("题型、难度和标签随首次完整转换交付，已交付文档请使用正常题目编辑。");
      const checks = ownChecks(mine.document, own.checks ?? []);
      const paper = mine.plan ? { ...mine, notices: mine.plan.notices, copies: [], changed: false } : mine.paper;
      // Then it is checked as ChalkLee's own conversion is: what of the original is not in it, what reads wrong, and, where it
      // started from the rules' document, the questions they were not sure of that it delivers as they were written. What is
      // found is sent back once, as ChalkLee's own first pass is; what the agent leaves of it is pointed out to the teacher,
      // with the agent's reason where it gave one.
      let kept: { issue: string; reason: string }[] = [], keptPlaces: ImportFollowUpItem[] = [], doubtPlaces: ImportFollowUpItem[] = [];
      if (!draft) {
        if (keep.length) { session.keepReasons = { ...session.keepReasons, ...Object.fromEntries(keep.map(item => [item.id, item.reason])) }; await this.store(session); }
        const problems = mine.plan ? mine.plan.problems.map(problem => ({ ...problem, place: problem.issue, nodeId: undefined, page: undefined })) : this.problems(session, paper);
        const reason = (id: string) => session.keepReasons?.[id];
        const unsure = proofreading || mine.plan ? [] : this.unchangedDoubts(session, mine.document), open = problems.filter(problem => !reason(problem.id));
        if ((open.length || unsure.length) && !session.sentBack) {
          session.sentBack = true; await this.store(session);
          return { delivered: false,
            ...(open.length ? { problems: open.map(({ id, issue, nodeId, page }) => ({ id, issue, ...(nodeId ? { nodeId } : {}), ...(page ? { page } : {}) })) } : {}),
            ...(unsure.length ? { unsure: unsure.map(({ digest, ...place }) => place) } : {}),
            ...(paper.changed ? { settledNote: SETTLED_NOTE } : {}),
            next: mine.plan ? PLAN_SENT_BACK : [open.length ? "problems 是交付前的检查找到的问题" : "",
              unsure.length ? `unsure 是${session.relay ? "底稿中要核对" : " ChalkLee 按规则整理时没把握"}的地方，交来的文档里这几道题和底稿一模一样` : ""].filter(Boolean).join("；")
              + "。逐处对照原稿：要改的改好再交；核对后确实不用改的（页眉页脚、水印、印在图里的字、原稿就是这样印的等），再调用 conversion_deliver 时在 keep 中写这一处的 id 和 reason，写清原稿那里是什么。只退回这一次：再交时没有处理的，会逐处列给老师核对。" };
        }
        kept = problems.flatMap(problem => reason(problem.id) ? [{ issue: problem.issue, reason: reason(problem.id)! }] : []);
        // What is left in a plan is pointed out as ChalkLee AI's conversion points it out, in its follow-up.
        if (!mine.plan) keptPlaces = problems.map(problem => ({ ...(problem.nodeId ? { nodeId: problem.nodeId } : {}), ...(problem.page ? { page: problem.page } : {}),
          reason: reason(problem.id) ? `${problem.place}。${agentName} 的说明：${reason(problem.id)}` : problem.place }));
        doubtPlaces = unsure.map(place => ({ nodeId: place.nodeId, ...(place.question ? { question: place.question } : {}), ...(place.page ? { page: place.page } : {}),
          reason: `${session.relay ? "ChalkLee AI 转换时要核对" : "ChalkLee 按规则整理时没把握"}，${agentName} 没有改动：${place.reason}` }));
      }
      const pageCount = await this.renderOwn(paper.bytes);
      if (!draft && !proofreading && !tags) {
        const names = taggingNames(paper.document);
        const tagging = await conversionTaggingRequest(session.root, paper.document, path.relative(session.root, session.input.sourcePath), names);
        if (tagging) { session.tagNames = names; await this.store(session); }
        const left = keptPlaces.length + doubtPlaces.length;
        if (tagging) return { delivered: false, next: `${left ? `文档已检查，还有 ${left} 处会列给老师核对。` : "文档已通过检查。"}按 tagging.instructions 标注题型和难度，只从可选范围打标签，没有可选标签则留空。再调用 conversion_deliver，document 不变，传 tags:{questions:{"题目id":["题型","medium","标签名"]}}，每题一项，题目 id 照抄 tagging.questions 中的。都不标传 tags:{questions:{}}。`, tagging };
      }
      // The agent's own draft cannot bypass the vocabulary by embedding labels in the question nodes.
      // Existing editor changes are preserved separately by the proofread merge.
      // A failed save can be retried. Keep the checked copy unchanged for that retry.
      const document = structuredClone(paper.document);
      for (const { node } of agentQuestionInventory(document)) {
        if (!node.attrs.tags?.length) continue;
        const context = node.attrs.tags.filter(isQuestionContextTag);
        if (context.length) node.attrs.tags = context;
        else delete node.attrs.tags;
      }
      const fromPlan = mine.plan?.followUp, places = [...checks.followUp?.items ?? [], ...fromPlan?.items ?? [], ...keptPlaces, ...doubtPlaces];
      const followUp: ImportFollowUp | undefined = !draft && !proofreading && (places.length || fromPlan?.questions.length)
        ? { questions: [...new Set([...checks.followUp?.questions ?? [], ...fromPlan?.questions ?? []])], pages: fromPlan?.pages ?? [], items: places } : undefined;
      const notices = [...checks.notices, ...structuredClone(paper.notices), ...[...keptPlaces, ...doubtPlaces].map(place => ({ message: place.reason, ...(place.page ? { page: place.page } : {}), ...(place.nodeId ? { nodeId: place.nodeId } : {}) }))];
      return this.deliver(session, agentName, { document, assets: paper.assets, notices,
        conversion: { ...(followUp ? { followUp } : {}), agent: { rounds: 0, resumed: false, actions: [], previewPages: pageCount, ...(kept.length ? { kept } : {}) } } },
        mine.revision, draft, tags && { ...tags, names: session.tagNames ?? {} });
    });
  }
  /**
   * The starting plan beside the starting document: the rules' reading listed as ChalkLee AI's model is shown it
   * (source.txt) and the plan that, delivered as it is, is that reading (plan.json). What the plan is organized from
   * again is kept with the session: the recognized pages' transcripts, and the digest of the listing.
   */
  private async writePlan(session: ExternalSession, folder: string, input: PreparedImport, transcripts: Map<string, ImportTranscript>) {
    const reading = await writerRuleReading(input, session.template, input.splitRules);
    const directory = await openConversionStorage(session.root, "external-imports", session.id);
    await writeFile(path.join(directory, SCANS_FILE), JSON.stringify([...transcripts]), { mode: 0o600 });
    await writeFile(path.join(folder, PLAN_SOURCE_FILE), `${reading.source}\n`, "utf8");
    const fragments = startingPlan(reading, input);
    await writeFile(path.join(folder, PLAN_FILE), planFileText({ corrections: [], fragments }), "utf8");
    session.planSource = digest(reading.source);
    return fragmentsOf(fragments, reading, input);
  }
  /**
   * A delivered plan.json as the document it stands for, organized as ChalkLee AI's own first pass is, with what its checks
   * found. The same plan organized the same way again is the paper made before, so a delivery's questions keep their IDs
   * from the preview to the tags.
   */
  private async planDocument(session: ExternalSession, file: string): Promise<{ document: ChalkLeeDocument; assets: ChalkLeeArchiveAssetInput[]; bytes: Uint8Array; revision: string; cuts: CutPlace[]; plan: PlanResult }> {
    if (!session.planSource) throw new Error("这次会话没有给 plan.json，请交付文件夹（含 document.json 和 assets/）。");
    if (!path.isAbsolute(file)) throw new Error("plan.json 请传本机绝对路径。");
    const info = await lstat(file).catch(() => null);
    if (!info?.isFile()) throw new Error(`找不到 ${file}。`);
    const text = await readFile(file, "utf8"), plan = readPlan(text), asked = !!session.sentBack;
    const revision = `plan:${digest(text)}`, key = digest(`${revision}:${asked}`);
    const directory = await openConversionStorage(session.root, "external-imports", session.id);
    try {
      const saved = JSON.parse(await readFile(path.join(directory, PLAN_PAPER), "utf8")) as { key: string; plan: PlanResult };
      if (saved.key === key) {
        const bytes = new Uint8Array(await readFile(path.join(directory, PLAN_ARCHIVE))), archive = await readChalkLeeArchive(bytes);
        const assets = archive.manifest.assets.map(asset => ({ id: asset.id, path: asset.path, mediaType: asset.mediaType, data: archive.assets[asset.id] }));
        return { document: archive.document, assets, bytes, revision, cuts: [], plan: saved.plan };
      }
    } catch { /* Organized again. */ }
    const signal = this.controller.signal;
    let input = this.planInputs.get(session);
    if (!input) {
      const recognized = new Map<string, ImportUnit>();
      const transcripts = JSON.parse(await readFile(path.join(directory, SCANS_FILE), "utf8").catch(() => "[]")) as [string, ImportTranscript][];
      for (const [id, transcript] of transcripts) { const unit = session.input.units.find(item => item.id === id); if (unit) recognized.set(id, pdfTranscriptReferences(unit, transcript)); }
      const original = session.template.provenance!.sources[0];
      input = ruleStartInput(session.input, original.relativePath!, session.template.metadata.title, recognized);
      if (!input) throw new Error("没能按规则读出原稿，请交付文件夹。");
      this.planInputs.set(session, input);
    }
    const paper = await planPaper({ input, template: session.template, plan, asked, rules: input.splitRules, sourceName: session.sourceName, signal });
    if (digest(paper.source) !== session.planSource) throw new Error("原稿清单和建立会话时不一样了，plan 中的 R 编号对不上。请重新调用 conversion_open 建立会话。");
    const used = chalkLeeReferencedAssetIds(paper.compiled.document);
    let assets = paper.compiled.assets.filter(asset => used.has(asset.id));
    assets = await sharpenPdfFigures(paper.input, assets, async () => new Uint8Array((await readConversionSource(session.root, input.sourceSnapshotPath ?? input.sourcePath, input.sourceHash)).bytes.data), signal);
    assets = await runConversionWork("compactPictures", [assets], signal);
    const document = paper.compiled.document, bytes = await runConversionWork("archive", [document, assets]);
    const result: PlanResult = { problems: planProblems(paper).map(issue => ({ id: autonomousIssueId(issue), issue })), failure: paper.failure,
      notices: paper.compiled.notices, ...(paper.followUp ? { followUp: paper.followUp } : {}) };
    await writeFile(path.join(directory, PLAN_ARCHIVE), bytes, { mode: 0o600 });
    await writeFile(path.join(directory, PLAN_PAPER), JSON.stringify({ key, plan: result }), { mode: 0o600 });
    return { document, assets, bytes, revision, cuts: [], plan: result };
  }
  /** What the delivery checks ask about in a document, each with the ID a reason to keep it is given by. */
  private problems(session: ExternalSession, paper: { document: ChalkLeeDocument; copies: { id: string; number: string }[] }) {
    const before = this.findings.get(paper.document);
    if (before) return before;
    // A page the starting document kept as its picture is still to be written out.
    const used = chalkLeeReferencedAssetIds(paper.document);
    const pages = [...new Set((session.keptPages ?? []).filter(kept => used.has(kept.assetId)).map(kept => kept.page))].sort((a, b) => a - b);
    const kept: OwnDocumentGap[] = pages.length ? [{
      issue: `第${pages.join("、")}页还是底稿里整页保留的图片：对照原稿转成文字和题目，换掉“第 N 页原稿（待核对）”标题、说明和这张图片；确实转不了的，在 keep 中说明。`,
      place: `第${pages.join("、")}页还是整页图片，没有转成文字`, page: pages[0], lines: [] }] : [];
    const problems = [...kept, ...ownDocumentGaps(session.input.units, paper.document, paper.copies)].map(gap => ({ ...gap, id: autonomousIssueId(gap.issue) }));
    this.findings.set(paper.document, problems);
    return problems;
  }
  /** A document put right as ChalkLee's own conversion puts right what its model organized. A fix after which the document
   * would not be saved is not made: it is delivered as the agent made it. */
  private async settled(session: ExternalSession, mine: CheckedPaper): Promise<SettledPaper | undefined> {
    const document = structuredClone(mine.document);
    try {
      const { notices, copies } = settleDeliveredDocument(document, mine.assets, session.input);
      const bytes = await runConversionWork("archive", [document, mine.assets]);
      return { ...mine, document, bytes, notices, copies, changed: JSON.stringify(document.content) !== JSON.stringify(mine.document.content) };
    } catch (error) {
      console.warn("[conversion:external-settle]", error instanceof Error ? error.message : error);
      return undefined;
    }
  }
  /** A retry after a timeout confirms the same delivery, even if the starting folder is gone. */
  private receipt(result: ImportResult) {
    return { ...(result.record.conversion?.status === "converted" ? { delivered: true } : {}), ...result, previewUrl: this.options.editorUrl(result.file.path) };
  }

  /** Saves a delivery as the session's conversion. Once one was delivered whole, the next is its proofread and goes into that document in place. */
  private async deliver(session: ExternalSession, agentName: string, delivery: Delivery, revision: string, draft: boolean, tags?: ExternalConversionTags) {
    const id = session.id, title = session.sourceName.replace(/\.(pdf|docx?|wsd|tex|md|markdown)$/i, ""), credentials = { model: `external:${agentName}`, baseUrl: "external-agent", apiKey: "" };
    const ocrPages = [...this.ocrRead.get(session.input.sourceHash) ?? []].map(([service, pages]) => ({ service, pages: [...pages].sort((a, b) => a - b) }));
    const record = (status: "converted" | "draft") => ({ strategy: "autonomous-v1" as const, status, ...delivery.conversion, structureModel: `external:${agentName}`, calls: [], cachedUnits: 0,
      ...(ocrPages.length ? { ocrPages } : {}) });
    if (session.result && proofreadable(session)) {
      // Its scans are kept as the first delivery's were, so a picture the agent left alone is not taken for a changed one.
      const assets = await runConversionWork("compactPictures", [delivery.assets], this.controller.signal);
      const proofread = finalizeImportDocument({ input: session.input, title, sourceName: session.sourceName, credentials }, delivery.document, assets, delivery.notices, { ...record("converted"), proofread: "done" });
      const updated = await applyProofread({ root: session.root, file: session.result.file, by: agentName, editors: this.options.editors, changed: this.options.changed }, proofread);
      session.result = { file: updated.file, record: updated.record }; session.deliveredRevision = revision; await this.store(session);
      this.notify({ kind: "finished", sessionId: id, result: session.result });
      this.sessions.delete(id);
      return { ...this.receipt(session.result), proofread: { applied: updated.applied, keptTeacherEdits: updated.kept } };
    }
    // A draft delivered before is gone on with in its document, as the original's earlier conversion is (input.into).
    const input = session.result ? { ...session.input, into: session.result.file.path } : session.input;
    const result = await saveImportDocument({ root: session.root, input, title, sourceName: session.sourceName, credentials }, delivery.document, delivery.assets, delivery.notices,
      record(draft ? "draft" : "converted"), this.controller.signal, () => {}, tags);
    session.result = result; session.deliveredRevision = revision; await this.store(session); this.remember(session); this.options.changed(result.file.path, result.file.path === input.into ? "changed" : "added");
    this.notify({ kind: "finished", sessionId: id, result });
    if (!draft) await this.dropStart(session);
    // ChalkLee tidies by the teacher's 转换要求 with its own model; an external delivery leaves that to the agent.
    const requirements = draft ? "" : await Promise.resolve().then(() => conversionRequirements()).catch(() => "");
    const receipt = this.receipt(result);
    if (draft) return receipt;
    const counts = result.record.conversion?.tags ? "record.conversion.tags.questions 只统计打了标签的题，题型和难度不计入。" : "";
    const next = requirements
      ? "老师设置了转换要求，请先用 conversion_requirements 传入这份文档的 path 按要求整理，再用 document_show 打开结果，简短报告文档位置、整理情况和已知待核对项，然后结束本次转换。"
      : "请用 document_show 打开结果（窗口未开时会自动返回浏览器地址），简短报告文档位置和已知待核对项，然后结束本次转换。";
    return { ...receipt, next: `转换完成。${counts}${next}` };
  }
  /** Reads a .chalklee the agent made itself and makes it the conversion of this session's original. Its content is the agent's;
   * the original it converts, and the record of that, are ChalkLee's. */
  private async ownDocument(session: ExternalSession, file: string, draft = false): Promise<Submission> {
    if (!path.isAbsolute(file)) throw new Error("document 请传自己生成的文件夹（含 document.json 和 assets/）或 .chalklee 文件的本机绝对路径。");
    if (!await stat(file).catch(() => null)) throw new Error(`找不到 ${file}。document 请传自己生成的文件夹（含 document.json 和 assets/）或 .chalklee 文件的本机绝对路径。`);
    // A folder is packed into the .chalklee it stands for, and from there read as one.
    // The fingerprint includes the submitted JSON and the actual bytes of each referenced picture.
    // A draft uses the unmodified submission, even when the same folder has already been previewed.
    const before = draft ? undefined : this.settledPapers.get(session);
    let bytes: Uint8Array, revision: string, cuts: CutPlace[] = [];
    if (await isOwnFolder(file)) {
      const folder = await readOwnFolder(file, OWN_DOCUMENT_BYTES, session.template.metadata.title, this.cutter(session));
      revision = `own:${folder.revision}`;
      if (before?.revision === revision) return before;
      cuts = folder.cuts;
      bytes = await folder.pack();
    } else {
      if (!/\.chalklee$/i.test(file)) throw new Error("document 请传自己生成的文件夹（含 document.json 和 assets/）或 .chalklee 文件的本机绝对路径。");
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) throw new Error(`找不到文档：${file}`);
      if (info.size > OWN_DOCUMENT_BYTES) throw new Error("文档超过 200 MB，请压缩其中的图片后再交付。");
      bytes = await readFile(file);
      revision = `own:${createHash("sha256").update(bytes).digest("hex")}`;
      if (before?.revision === revision) return before;
    }
    const archive = await readChalkLeeArchive(bytes).catch((error: unknown) => { throw new Error(`读取文档失败：${error instanceof Error ? error.message : String(error)}。格式见 conversion_guide({part:"document"})。`); });
    const own = archive.document, original = session.template.provenance!.sources[0], now = new Date().toISOString();
    // Anchors may place the document's content in the original ("original" is its source ID); others have nothing to point at here.
    // One whose node was taken out, as editing the starting document does, points nowhere and goes with it.
    const ids = new Set<string>();
    const collect = (node: { attrs?: { id?: unknown }; content?: unknown[] }) => { if (typeof node.attrs?.id === "string") ids.add(node.attrs.id); node.content?.forEach(child => collect(child as typeof node)); };
    collect(own.content);
    const anchors = (own.provenance?.anchors ?? []).filter(anchor => anchor.sourceId === original.id && ids.has(anchor.nodeId));
    const document: ChalkLeeDocument = { ...own, id: session.template.id,
      metadata: { ...own.metadata, title: own.metadata?.title?.trim() || session.template.metadata.title, createdAt: now, updatedAt: now },
      provenance: { method: "import", sources: [structuredClone(original)], anchors } };
    const assets = archive.manifest.assets.map(asset => ({ id: asset.id, path: asset.path, mediaType: asset.mediaType, data: archive.assets[asset.id] }));
    // The same checks every delivered document passes: the schema, the structure, and every picture it refers to.
    const checked = await runConversionWork("archive", [document, assets]);
    const mine = { document, assets, bytes: checked };
    const paper = draft ? undefined : await this.settled(session, mine);
    if (!paper) return { document, revision, cuts, paper: { ...mine, notices: [], copies: [], changed: false } };
    const submission = { document, revision, cuts, paper };
    this.settledPapers.set(session, submission);
    return submission;
  }
  /** Lays the document out in the real editor, as finish does; content the paper loses stops delivery. Nothing is printed: a long paper takes minutes. */
  private async renderOwn(bytes: Uint8Array) {
    const host = new ImportPreviewHost();
    try {
      const { paper } = await drawnPaper(host, bytes, this.controller.signal);
      if (paper.audit.issues.length) throw new Error(`排版检查未通过：\n${paper.audit.issues.join("\n")}`);
      return paper.pageCount;
    } finally { host.close(); }
  }
  async editorUrl(candidate?: string) {
    const entry = candidate ? await this.entry(candidate) : undefined;
    return { previewUrl: this.options.editorUrl(entry?.path) };
  }
}
