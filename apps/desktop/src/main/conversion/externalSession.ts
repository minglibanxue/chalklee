import { conversionTaggingRequest, type ExternalConversionTags } from "./tagging";
import { conversionRequirements } from "../settings/ai";
import { sourceFormat } from "../../shared/document/kinds";
import { createHash, randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { lstat, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { validatedImportArchive } from "../../shared/conversion/importDocument";
import { readChalkLeeArchive, type ChalkLeeArchiveAssetInput, type ChalkLeeDocument } from "@chalklee/format";
import { renderChalkLeeDocx } from "../workspace/docxExport";
import type { PreparedImport, ImportFollowUp, ImportFollowUpItem, ImportNotice, ImportRecord, ImportResult } from "../../shared/conversion/types";
import { AgentWorkspaceService, type AgentWorkspaceOptions } from "../agent/workspace";
import type { AgentEditorBridge } from "../agent/editorBridge";
import { snapshotConversionSource } from "./sources";
import type { ExternalConversionEvent } from "./taskQueue";
import type { ConversionWorkerHost } from "./workerHost";
import { applyProofread } from "./proofread";
import { finalizeImportDocument, makeDocument, readImportHistory, saveImportDocument } from "./documentImport";
import { conversionStorageDirectory, conversionStorageNames, openConversionStorage } from "./cacheStorage";
import { autonomousIssueId } from "./autonomous/state";
import { ImportPreviewHost, type PreviewView } from "./previewHost";
import { recognizeSourcePages } from "./sourceOcr";
import { externalOcr } from "../settings/ocr";
import { isIgnoredName, resolveWorkspaceEntry } from "../workspace/files";
import { ownDocumentGaps } from "./ownDocumentGaps";
import { readWorkspaceConversionSources, sourceTypeOf } from "./workspaceLinks";
import { ruleStartDocument, type RuleStartPlace } from "./ruleImport";
import { isOwnFolder, OWN_FOLDER_DOCUMENT, packOwnFolder, writeOwnFolder } from "./ownFolder";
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
}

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
}

interface ExternalClient { connectionId?: string; agent?: string; signal?: AbortSignal }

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

/** Where each session's starting document is written: outside the workspace, where the agent's own tools can change it. */
const START_ROOT = () => path.join(tmpdir(), "chalklee-conversion");
/** Starting documents of sessions this old are cleared away when another is written. */
const START_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const UNSURE_LISTED = 40;

/** The document converting by rules makes of the original, written as a folder the agent goes on from. */
interface ExternalStart {
  folder: string; document: string; questions: number; imagePages?: number[]; formulaPictures?: number; tablePictures?: number;
  unsure?: RuleStartPlace[]; unsureCount?: number; note: string;
}

async function clearOldStarts(root: string, now = Date.now()) {
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const folder = path.join(root, entry.name), info = await stat(folder).catch(() => null);
    if (info && now - info.mtimeMs > START_KEPT_MS) await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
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

/** Render a ChalkLee through the real editor and print path; at most three page images. `stop` is the request's own stop, such as ChalkLee AI's stop button. */
export async function renderChalkLeePreview(bytes: Uint8Array, pages: number[] | undefined, shutdown: AbortSignal, stop?: AbortSignal) {
  const host = new ImportPreviewHost(), signal = stop ? AbortSignal.any([shutdown, stop]) : shutdown;
  try {
    const value = await host.render(bytes, signal);
    const selected = pages ?? Array.from({ length: Math.min(3, value.pageCount) }, (_, i) => i + 1);
    if (selected.some(page => page > value.pageCount)) throw new Error(`文档共 ${value.pageCount} 页，请选择有效页码；首次预览可省略 pages。`);
    const images = await host.pages(value.pdf, selected, signal);
    // The editor's pages print as the same pages; should they ever differ, the printed count stands.
    const layout = value.layout && value.layout.used.length !== value.pageCount
      ? { ...value.layout, note: `编辑区分为 ${value.layout.used.length} 页，打印为 ${value.pageCount} 页，页数以 pageCount 为准` } : value.layout;
    return { pageCount: value.pageCount, audit: value.audit, layout, unmatchedCss: value.unmatchedCss ?? [], renderedHtml: value.renderedHtml, htmlTruncated: value.htmlTruncated, images: images.images };
  } finally { host.close(); }
}

/** The toolbar's PDF export, rendered without the window. */
export async function renderChalkLeePdf(bytes: Uint8Array, view: PreviewView, signal: AbortSignal) {
  const host = new ImportPreviewHost();
  return host.exportPdf(bytes, AbortSignal.any([signal, AbortSignal.timeout(120_000)]), view);
}

/** Page images and text of an original PDF; `forOcr` renders them as a conversion sends them to OCR. */
export async function renderSourcePages(pdf: Uint8Array, pages: number[], shutdown: AbortSignal, stop?: AbortSignal, forOcr = false) {
  const host = new ImportPreviewHost();
  try { return await host.source(pdf, pages, AbortSignal.any([shutdown, ...(stop ? [stop] : []), AbortSignal.timeout(60_000)]), forOcr); }
  finally { host.close(); }
}

export class ExternalImportService {
  private sessions = new Map<string, ExternalSession>();
  private pending: Promise<unknown> = Promise.resolve();
  private releaseTimer?: ReturnType<typeof setTimeout>;
  /** Sessions still preparing their original, which the teacher can stop without waiting for the preparation to end. */
  private preparing = new Map<string, AbortController>();
  private controller = new AbortController();
  readonly workspaceService: AgentWorkspaceService;
  constructor(private readonly options: ExternalImportOptions) {
    this.workspaceService = new AgentWorkspaceService({
      ...options, renderPreview: (bytes, pages, signal) => renderChalkLeePreview(bytes, pages, this.controller.signal, signal),
      renderPdf: (bytes, view) => renderChalkLeePdf(bytes, view, this.controller.signal),
      renderDocx: async (bytes, view) => renderChalkLeeDocx(await readChalkLeeArchive(bytes), view),
      renderSource: (pdf, pages, signal) => renderSourcePages(pdf, pages, this.controller.signal, signal),
      recognizeSource: async (pdf, pages, root, signal) => recognizeSourcePages({ pdf, pages, root, ocr: (await externalOcr())?.ocr, signal,
        render: (bytes, selected, stop) => renderSourcePages(bytes, selected, this.controller.signal, stop, true) }),
      history: async file => readImportHistory(await options.workspace(), file),
      agentName: () => "外部 Agent"
    });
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
    await this.options.track?.({ kind: "call-start", sessionId: id, connectionId: client?.connectionId, ...(client?.agent ? { agent: client.agent } : {}) });
    const cancelled = () => this.notify({ kind: "cancelled", sessionId: id });
    client?.signal?.addEventListener("abort", cancelled, { once: true });
    if (client?.signal?.aborted) cancelled();
    try { client?.signal?.throwIfAborted(); return await task(); }
    finally {
      client?.signal?.removeEventListener("abort", cancelled);
      await this.options.track?.({ kind: "call-end", sessionId: id });
    }
  }
  private runSession<T>(id: string, task: () => Promise<T>): Promise<T> {
    const client = this.client.getStore();
    return this.duringSession(id, () => this.run(async () => { client?.signal?.throwIfAborted(); return task(); }));
  }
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
  openDocument(candidate: string, agent = "外部 Agent") {
    return this.run(async () => {
      this.client.getStore()?.signal?.throwIfAborted();
      const entry = await this.entry(candidate);
      if (entry.kind !== "file" || !/\.(pdf|docx?|tex|md|markdown)$/i.test(entry.path)) throw new Error("请选择工作区中的 PDF、DOC、DOCX、LaTeX 或 Markdown，外部文件先用 document_import 导入。");
      const source = await snapshotConversionSource(entry.root, { sourcePath: entry.path });
      const id = randomUUID();
      // Shown as converting before source preparation; external agents build the whole document on their own between calls.
      await this.options.track?.({ kind: "open", sessionId: id, agent, connectionId: this.client.getStore()?.connectionId, workspaceRoot: source.workspaceRoot, source: source.source, snapshot: source.snapshot, sourceHash: source.sourceHash, own: true });
      return this.duringSession(id, async () => {
        const stop = new AbortController();
        this.preparing.set(id, stop);
        try {
          const signal = AbortSignal.any([this.controller.signal, stop.signal]);
          // Read as converting by rules reads it, the teacher's markers included, so its starting document is that conversion.
          const rules = compileMarkerRules(await readMarkerRules(entry.root));
          const prepared = await this.options.worker.prepare({ ...source, id, attempt: 1 }, signal, () => {}, rules);
          const into = await existingConversion(entry.path, source.sourceHash);
          const input = into ? { ...prepared, into } : prepared;
          const title = source.source.name.replace(/\.(pdf|docx?|tex|md|markdown)$/i, "");
          const session: ExternalSession = { version: 1, id, root: entry.root, sourceName: source.source.name, sourceCopy: source.snapshot.path, input,
            template: makeDocument(title, input, path.relative(entry.root, source.snapshot.path).split(path.sep).join("/")), agent };
          await this.store(session); this.remember(session);
          return { ...this.describe(session), ...await this.start(session, title, signal) };
        } catch (error) {
          // Stopped by the teacher: the task already says so, and the agent is told why.
          if (stop.signal.aborted) throw new Error("用户已在 ChalkLee 中停止这次转换，不要继续写入。用户要求重新转换时，再调用 conversion_open 建立新会话。");
          this.notify({ kind: "failed", sessionId: id, error: error instanceof Error ? error.message : "原稿准备失败。" });
          throw error;
        } finally { this.preparing.delete(id); }
      });
    });
  }
  /**
   * What converting by rules makes of the original, as a folder for the agent to go on from: a model that does not do well
   * making the whole document its own way checks and corrects this one instead; one that does may leave it. Writing it
   * never stops the session: without it the agent makes the document from the original.
   */
  private async start(session: ExternalSession, title: string, signal: AbortSignal): Promise<{ start: ExternalStart } | { startNote: string }> {
    let made: Awaited<ReturnType<typeof ruleStartDocument>>;
    try { made = await ruleStartDocument(session.root, session.input, session.template.provenance!.sources[0].relativePath!, title, signal); }
    catch (error) {
      if (signal.aborted) throw error;
      console.warn("[conversion:external-start]", error instanceof Error ? error.message : error);
      return { startNote: "没能按规则整理出底稿，请按 conversion_guide 的推荐做法从原稿开始做。" };
    }
    if (!made) return { startNote: "这份 PDF 的文字不能直接读取（多为扫描件），没有底稿。返回了 ocr 时用 document_ocr 识别各页，否则看页面图转写，按 conversion_guide 的推荐做法从头写成文件夹。" };
    const root = this.options.startRoot ?? START_ROOT();
    await clearOldStarts(root);
    const folder = path.join(root, session.id, "start");
    await writeOwnFolder(folder, made.bytes, made.pictures);
    const count = (kind: string) => [...made.pictures.values()].filter(group => group === kind).length;
    const start: ExternalStart = {
      folder, document: path.join(folder, OWN_FOLDER_DOCUMENT), questions: made.questions,
      ...(made.imagePages.length ? { imagePages: made.imagePages } : {}),
      ...(count("formulas") ? { formulaPictures: count("formulas") } : {}),
      ...(count("tables") ? { tablePictures: count("tables") } : {}),
      ...(made.unsure.length ? { unsure: made.unsure.slice(0, UNSURE_LISTED), ...(made.unsure.length > UNSURE_LISTED ? { unsureCount: made.unsure.length } : {}) } : {}),
      note: "ChalkLee 按原稿文字层和题号、选项、答案的写法整理的底稿，没有经过 AI：文字照原稿，题目怎么分、答案归属和题图位置要核对；imagePages 是整页保留成图片、要转成文字的页（图片在 assets/pages/）；formulaPictures、tablePictures 是截成图片、要改写成公式和表格的处数（图片在 assets/formulas/、assets/tables/）；unsure 是程序没把握的地方。推荐对照原稿改这个文件夹里的 document.json，再把文件夹交给 conversion_deliver；也可以不用它，自己做整份文档。"
    };
    return { start };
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
  /** The document the agent is making on its own, rendered through the real editor and print path as ChalkLee will show and print
   * it, so the agent sees it before delivering. Invalid content is reported as finish would report it. */
  previewOwn(id: string, file: string, pages?: number[], html = false) {
    this.notify({ kind: "activity", sessionId: id, own: true });
    return this.runSession(id, async () => {
      const session = await this.session(id), mine = await this.ownDocument(session, file);
      const { renderedHtml, htmlTruncated, ...value } = await renderChalkLeePreview(mine.bytes, pages, this.controller.signal);
      // What finish will ask about, shown while the document is still being made.
      const gaps = ownDocumentGaps(session.input.units, mine.document).map(gap => ({ id: autonomousIssueId(gap.issue), issue: gap.issue, ...(session.keepReasons?.[autonomousIssueId(gap.issue)] ? { kept: true } : {}) }));
      return { ...value, pages: value.images.map(image => image.page), ...(html ? { renderedHtml, htmlTruncated } : {}),
        ...(gaps.length ? { missing: gaps, missingNote: "原稿这些文字在文档中找不到。漏掉的补进文档；确实不该收进文档的，交付时在 keep 中写 id 和 reason。" } : {}) };
    });
  }
  /** Delivers a whole document the agent made its own way. Its first whole delivery is tagged from the teacher's tree,
   * so that delivery first answers with what to choose from. */
  finishOwn(id: string, agentName: string, own: OwnDocumentDelivery, draft = false, tags?: ExternalConversionTags, keep: { id: string; reason: string }[] = []) {
    this.notify({ kind: "activity", sessionId: id, own: true });
    return this.runSession(id, async () => {
      const session = await this.session(id);
      // After a whole delivery, the next is that document's proofread. A draft delivered before is gone on with in its document.
      const proofreading = !!session.result && proofreadable(session);
      const mine = await this.ownDocument(session, own.document);
      // The same file delivered the same way again is that delivery; the draft's file delivered whole is not.
      const again = session.deliveredRevision === mine.revision && (session.result?.record.conversion?.status === "draft") === draft;
      if (session.result && (again || proofreading && draft)) return { ...session.result, previewUrl: this.options.editorUrl(session.result.file.path) };
      if (tags && (draft || proofreading)) throw new Error("题型、难度和知识点随首次完整转换交付，已交付文档请使用正常题目编辑。");
      const checks = ownChecks(mine.document, own.checks ?? []);
      // The program cannot read the paper for the agent, but it can tell what of the original's text is not in the document.
      // Each place is put in or kept with a reason, and those kept are shown to the teacher.
      let kept: { issue: string; reason: string }[] = [], keptPlaces: ImportFollowUpItem[] = [];
      if (!draft) {
        if (keep.length) { session.keepReasons = { ...session.keepReasons, ...Object.fromEntries(keep.map(item => [item.id, item.reason])) }; await this.store(session); }
        const gaps = ownDocumentGaps(session.input.units, mine.document);
        const unexplained = gaps.filter(gap => !session.keepReasons?.[autonomousIssueId(gap.issue)]);
        if (unexplained.length) throw new Error(`${unexplained.map(gap => `[${autonomousIssueId(gap.issue)}] ${gap.issue}`).join("\n")}\n逐条处理：漏掉的内容按原稿补进文档再交；核对原稿后确实不该收进文档的（页眉页脚、水印、印在图里的字等），或这一部分原稿的文字层本身不对，再调用 conversion_deliver 时在 keep 中写这一条的 id 和 reason，reason 写清原稿那里是什么。`);
        kept = gaps.map(gap => ({ issue: gap.issue, reason: session.keepReasons![autonomousIssueId(gap.issue)] }));
        keptPlaces = gaps.map((gap, index) => ({ ...(gap.page ? { page: gap.page } : {}), reason: `${gap.place}。${agentName} 的说明：${kept[index].reason}` }));
      }
      const pageCount = await this.renderOwn(mine.bytes);
      if (!draft && !proofreading && !tags) {
        const tagging = await conversionTaggingRequest(session.root, mine.document, path.relative(session.root, session.input.sourcePath), true);
        if (tagging) return { delivered: false, tagging, next: "文档已通过检查。按 tagging.instructions 给每道题标注题型、难度和知识点，再调用 conversion_deliver，document 不变，传 tags:{types:{\"题目id\":\"题型\"},difficulty:{\"题目id\":\"medium\"},tags:{\"题目id\":[\"知识点\"]},groups:{…}}；都不标传 tags:{tags:{}}。" };
      }
      const places = [...checks.followUp?.items ?? [], ...keptPlaces];
      const followUp: ImportFollowUp | undefined = !draft && !proofreading && places.length ? { questions: checks.followUp?.questions ?? [], pages: [], items: places } : undefined;
      const notices = [...checks.notices, ...keptPlaces.map(place => ({ message: place.reason, ...(place.page ? { page: place.page } : {}) }))];
      return this.deliver(session, agentName, { document: mine.document, assets: mine.assets, notices,
        conversion: { ...(followUp ? { followUp } : {}), agent: { rounds: 0, resumed: false, actions: [], previewPages: pageCount, ...(kept.length ? { kept } : {}) } } },
        mine.revision, draft, tags && { ...tags, byId: true });
    });
  }
  /** Saves a delivery as the session's conversion. Once one was delivered whole, the next is its proofread and goes into that document in place. */
  private async deliver(session: ExternalSession, agentName: string, delivery: Delivery, revision: string, draft: boolean, tags?: ExternalConversionTags) {
    const id = session.id, title = session.sourceName.replace(/\.(pdf|docx?|tex|md|markdown)$/i, ""), credentials = { model: `external:${agentName}`, baseUrl: "external-agent", apiKey: "" };
    const record = (status: "converted" | "draft") => ({ strategy: "autonomous-v1" as const, status, ...delivery.conversion, structureModel: `external:${agentName}`, calls: [], cachedUnits: 0 });
    if (session.result && proofreadable(session)) {
      const proofread = finalizeImportDocument({ input: session.input, title, sourceName: session.sourceName, credentials }, delivery.document, delivery.assets, delivery.notices, { ...record("converted"), proofread: "done" });
      const updated = await applyProofread({ root: session.root, file: session.result.file, by: agentName, editors: this.options.editors, changed: this.options.changed }, proofread);
      session.result = { file: updated.file, record: updated.record }; session.deliveredRevision = revision; await this.store(session);
      this.notify({ kind: "finished", sessionId: id, result: session.result });
      this.sessions.delete(id);
      return { ...session.result, previewUrl: this.options.editorUrl(updated.file.path), proofread: { applied: updated.applied, keptTeacherEdits: updated.kept } };
    }
    // A draft delivered before is gone on with in its document, as the original's earlier conversion is (input.into).
    const input = session.result ? { ...session.input, into: session.result.file.path } : session.input;
    const result = await saveImportDocument({ root: session.root, input, title, sourceName: session.sourceName, credentials }, delivery.document, delivery.assets, delivery.notices,
      record(draft ? "draft" : "converted"), this.controller.signal, () => {}, tags);
    session.result = result; session.deliveredRevision = revision; await this.store(session); this.remember(session); this.options.changed(result.file.path, result.file.path === input.into ? "changed" : "added");
    this.notify({ kind: "finished", sessionId: id, result });
    // ChalkLee tidies by the teacher's 转换要求 with its own model; an external delivery leaves that to the agent.
    const requirements = draft ? "" : await Promise.resolve().then(() => conversionRequirements()).catch(() => "");
    return { ...result, previewUrl: this.options.editorUrl(result.file.path),
      ...(draft ? {} : { next: requirements
        ? "转换完成。老师设置了转换要求：请先用 conversion_requirements 传入这份文档的 path 按要求整理，再用 document_show 打开结果（窗口未开时会自动返回浏览器地址），简短报告文档位置、整理情况和已知待核对项，然后结束本次转换。"
        : "转换完成。请用 document_show 打开结果（窗口未开时会自动返回浏览器地址），简短报告文档位置和已知待核对项，然后结束本次转换。" }) };
  }
  /** Reads a .chalklee the agent made itself and makes it the conversion of this session's original. Its content is the agent's;
   * the original it converts, and the record of that, are ChalkLee's. */
  private async ownDocument(session: ExternalSession, file: string) {
    if (!path.isAbsolute(file)) throw new Error("document 请传自己生成的文件夹（含 document.json 和 assets/）或 .chalklee 文件的本机绝对路径。");
    // A folder is packed into the .chalklee it stands for, and from there read as one.
    const folder = await isOwnFolder(file);
    let bytes: Uint8Array, revision: string;
    if (folder) ({ bytes, revision } = await packOwnFolder(file, OWN_DOCUMENT_BYTES, session.template.metadata.title));
    else {
      if (!/\.chalklee$/i.test(file)) throw new Error("document 请传自己生成的文件夹（含 document.json 和 assets/）或 .chalklee 文件的本机绝对路径。");
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) throw new Error(`找不到文档：${file}`);
      if (info.size > OWN_DOCUMENT_BYTES) throw new Error("文档超过 200 MB，请压缩其中的图片后再交付。");
      bytes = await readFile(file);
      revision = createHash("sha256").update(bytes).digest("hex");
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
    const checked = await validatedImportArchive(document, assets);
    return { document, assets, bytes: checked, revision: `own:${revision}` };
  }
  /** Prints the document through the real editor, as finish does; a layout the print loses stops delivery. */
  private async renderOwn(bytes: Uint8Array) {
    const host = new ImportPreviewHost();
    try {
      const value = await host.render(bytes, this.controller.signal);
      if (value.audit.issues.length) throw new Error(`排版检查未通过：\n${value.audit.issues.join("\n")}`);
      return value.pageCount;
    } finally { host.close(); }
  }
  async editorUrl(candidate?: string) {
    const entry = candidate ? await this.entry(candidate) : undefined;
    return { previewUrl: this.options.editorUrl(entry?.path) };
  }
}
