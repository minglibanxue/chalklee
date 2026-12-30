import type { ImportFollowUp, ImportFollowUpItem, ImportPart, ImportProgress, ImportRecord, ImportResult, PreparedImport } from "./types";
import type { SplitRules } from "./splitRules";
import type { WorkspaceFileNode } from "../contracts";
import { allowanceSpent, conversionFailureText, conversionServiceProblem, doubaoResumeHint, DOUBAO_DISCONNECTED, USAGE_PROBLEM } from "./failure";
import { countPages, pageRangesText, remainingPages, type PageRange } from "./parts";
import { textWithName } from "../settings/aiProviders";

/**
 * "drafted": the whole first draft is the result, waiting for the teacher to ask for proofreading or skip it.
 * "draft": the conversion fell short; what it reached is saved and it can continue. Teachers read 转换未完成, never 草稿.
 */
export type ConversionStatus = "queued" | "preparing" | "running" | "saving" | "stopping" | "stopped" | "interrupted" | "failed" | "completed" | "draft" | "drafted";
export interface ConversionTask {
  id: string;
  workspaceRoot: string;
  source: WorkspaceFileNode;
  snapshot: WorkspaceFileNode;
  sourceHash: string;
  status: ConversionStatus;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  finishedAt?: number;
  elapsedMs: number;
  attempt: number;
  /** Runs in a row that fell short, the ones ChalkLee added by itself included. */
  unfinishedRuns?: number;
  retryOf?: string;
  /** The ChalkLee this conversion is written into as a new version: the draft it continues, or the paper converted again. */
  into?: string;
  progress?: ImportProgress;
  error?: string;
  result?: ImportResult;
  /** The teacher asked for the draft in `result` to be proofread; later attempts continue the proofreading. */
  phase?: "proofread";
  /** `elapsedMs` when proofreading was asked for, so its time is told apart from the conversion's. */
  proofreadFromMs?: number;
  /** What the finished proofread did to the teacher's document, until they have seen it. */
  proofreadChanges?: { changed: number; kept: number; seen?: boolean };
  /** External agent driving the current attempt through MCP; absent for the built-in pipeline. */
  agent?: string;
  /** The client may still be connected while its conversation is idle or cancelled. */
  externalWait?: "idle" | "disconnected" | "cancelled";
  /** The agent makes the whole document with its own tools, and may work a long while between calls to ChalkLee. */
  externalOwn?: boolean;
  sessionId?: string;
  attempts: { attempt: number; status: ConversionStatus; finishedAt: number; result?: ImportResult; pendingReviewCount?: number; agent?: string }[];
  dismissed?: boolean;
  /** Closed the document's follow-up/unfinished banner without removing this task from the task list. */
  noticeDismissed?: boolean;
  /** Places of the delivered result the teacher has checked. */
  reviewed?: string[];
  pendingReviewCount?: number;
  /** Waiting to run before batch work: started from the original the person was looking at. */
  priority?: boolean;
  /** Started for this one original by hand (its banner, its own menu or a retry), not as part of a batch. */
  requested?: boolean;
  /** Conversions started together from a folder or by ChalkLee AI; starting more while one still runs joins it. */
  batchId?: string;
  /** The pages of a PDF this run converts into the document, when not all of them at once. */
  part?: ImportPart;
  /** Goes on with the next part, until all pages are converted or something needs the teacher. */
  rest?: boolean;
  /** Why it stopped going on by itself, in the teacher's words. */
  paused?: string;
  /** Keeps this conversion's recognition and progress apart from earlier conversions of the same original (testing). */
  cacheScope?: string;
  /** Originals converted after `source` into the same ChalkLee: its answers, printed in a file of their own. */
  joined?: { source: WorkspaceFileNode; sourceHash: string }[];
  /** Converted by the workspace's markers, without a model; absent for ChalkLee AI. */
  method?: ConversionMethod;
  /** The models its runs used since it was last converted afresh, in order, so continuing with another reuses the progress made. */
  models?: ConversionModelUse[];
  /** Services whose balance ran out while converting it, not to go on with again by itself. */
  balanceTried?: string[];
  /** When it last went on with another model by itself, its balance having run out. */
  switched?: { from: string; to: string; at: number };
  /** How much of the model it used since the teacher last started or continued it, weighed as its budget counts. */
  usage?: number;
}
/** The model a conversion is run with: its service, and the address and name its progress is kept under. */
export interface ConversionModelUse { serviceId: string; name: string; baseUrl: string; model: string }
/** Conversions that went on with another model by themselves since `previous`, their balance having run out. */
export const newlySwitchedConversions = (previous: readonly ConversionTask[], next: readonly ConversionTask[]) =>
  next.filter(task => task.switched && previous.some(old => old.id === task.id && old.switched?.at !== task.switched!.at));
/** "DeepSeek 余额不足，已改用千问接着转换". */
export const conversionSwitchedText = ({ from, to }: NonNullable<ConversionTask["switched"]>) =>
  `${textWithName("", from, "余额不足，")}${textWithName("已改用", to, "接着转换")}`;
/** How an original is converted when not by ChalkLee AI. */
export type ConversionMethod = "rules";
/** `priority`: started from the original the person is looking at, so it runs before batch work still waiting. */
/** Pages of a PDF to convert into one document: these, the next ones, or all that are left, part by part. */
export type ConversionPartRequest = PageRange | "next" | "rest";
/** `part`: not the whole original at once. */
export interface StartConversionRequest { method?: ConversionMethod; part?: ConversionPartRequest; sourcePath: string; /** Originals converted after this one into the same ChalkLee: its answers, printed in a file of their own. */ joined?: string[]; /** Asked for from the answer file once its paper had a ChalkLee: what is new is the answers. */ fromJoined?: boolean; expectedModifiedAt?: number; retryOf?: string; /** The ChalkLee to update with the result. */ into?: string; force?: boolean; priority?: boolean; /** Shared by the originals started together. */ batch?: string }
/** What the batch card does to every task of one batch at once. */
export type ConversionBatchAction = "stop" | "resume" | "proofread" | "skip-proofread";
/** A figure's place on a PDF page, in pixels of the page image the conversion cropped it from. */
export interface PdfFigureRegion { page: number; rect: { x: number; y: number; width: number; height: number }; sourceRegion?: [number, number, number, number] }
/** `companions`: for a .tex original, the files it names, keyed by their path relative to its folder; for a Markdown original, the pictures it shows from its folder, keyed by their addresses. `part`: the pages to prepare. */
export type ConversionPreparationRequest = { requestId: string; sourcePath: string; data: ArrayBuffer; companions?: Record<string, Uint8Array>; part?: ImportPart; joined?: { sourcePath: string; data: ArrayBuffer }[]; splitRules?: SplitRules } | { requestId: string; cancel: true }
  | { requestId: string; figures: { data: ArrayBuffer; regions: PdfFigureRegion[] } } | { requestId: string; pages: ArrayBuffer[] };
/** `figures`: each region rendered again as a PNG data URL, in order; null where it would not be sharper. `pageCounts`: each PDF's pages. */
export type ConversionPreparationReply = { requestId: string; message?: string; input?: PreparedImport; figures?: (string | null)[]; pageCounts?: number[]; error?: string };
export const conversionIsActive = (task: Pick<ConversionTask, "status">) => ["queued", "preparing", "running", "saving", "stopping"].includes(task.status);
export const conversionIsRunning = (task: Pick<ConversionTask, "status">) => ["preparing", "running", "saving", "stopping"].includes(task.status);
/** Tasks that just ended on their own; a stop the person asked for is not news. */
export const newlyEndedConversions = (previous: readonly ConversionTask[], next: readonly ConversionTask[]) =>
  next.filter(task => previous.some(old => old.id === task.id && conversionIsActive(old)) && ["completed", "draft", "drafted", "failed"].includes(task.status));
/**
 * Where a finished first draft opens: in front when the teacher is looking at its original or at nothing, beside it when
 * they started this conversion by hand, otherwise not at all, so a batch does not flood the tabs.
 */
export function draftOpening(task: Pick<ConversionTask, "source" | "snapshot" | "requested">, activePath: string | undefined): "front" | "background" | undefined {
  if (!activePath || activePath === task.source.path || activePath === task.snapshot.path) return "front";
  return task.requested ? "background" : undefined;
}
/** The draft is open to proofreading: just delivered, or a proofread that stopped before it was done. */
export const proofreadPending = (task: Pick<ConversionTask, "status" | "phase" | "agent">) =>
  !task.agent && (task.status === "drafted" || task.phase === "proofread" && ["stopped", "interrupted", "failed"].includes(task.status));
/** A conversion that ended before it finished: stopped, interrupted, failed or unfinished. Deleting it leaves the original as if never converted. */
export const conversionDeletable = (task: Pick<ConversionTask, "status" | "phase" | "agent">) =>
  ["stopped", "interrupted", "failed", "draft"].includes(task.status) && !proofreadPending(task);
/** Runs ChalkLee adds by itself after a conversion falls short, before the teacher hears of it. */
export const AUTO_CONTINUE_LIMIT = 2;
export interface ConversionUnfinished {
  /** What is left, in the teacher's words. */
  detail: string;
  /** The balance, the Key or the model is in the way, which only the teacher can change in settings. */
  service: boolean;
  /** Something came out of it, so there is a document worth opening. */
  usable: boolean;
  /** It stopped again after running by itself and at the teacher's request; another model is the better next step. */
  stuck: boolean;
}
const PAGES_NAMED = 5;
/** Why a conversion that fell short stopped, and what the teacher can do about it. */
export function conversionUnfinished(task: Pick<ConversionTask, "status" | "error" | "result" | "unfinishedRuns">): ConversionUnfinished {
  const record = task.status === "draft" ? task.result?.record : undefined;
  const units = record?.conversion?.units ?? [];
  const left = units.filter(unit => unit.status === "source-preserved");
  const reason = task.status === "draft" ? left.find(unit => unit.reason)?.reason ?? "" : task.error ?? "";
  const service = !!conversionServiceProblem(reason);
  // Every page marked means the run stopped as a whole, not that each page failed.
  const pages = !service && left.length < units.length ? left.flatMap(unit => unit.page ? [unit.page] : []) : [];
  // A handout has no questions to count, but pages that did convert are worth opening.
  const usable = !!record?.questionCount || pages.length > 0 || units.some(unit => unit.status === "converted");
  const detail = pages.length ? `${pages.length > PAGES_NAMED ? `有 ${pages.length} 页` : `第 ${pages.join("、")} 页`}没转好，其余已保存`
    : !service && record && !usable ? "还没有转出可用内容，进度已保存"
    : reason ? conversionFailureText(reason) : "还没转完，进度已保存";
  return { detail, service, usable, stuck: !service && (task.unfinishedRuns ?? 0) > AUTO_CONTINUE_LIMIT + 1 };
}
/** The pages of a PDF converted so far and those left, when it is converted in parts. */
export function conversionPages(task: Pick<ConversionTask, "result"> | undefined) {
  const pages = task?.result?.record?.pages;
  return pages && { ...pages, left: remainingPages(pages.count, pages.parts) };
}
/**
 * Why converting the rest should wait for the teacher after a part: going on would likely spend as much for as little.
 * One page in five left as its image is more than an odd difficult page.
 */
export function conversionPartTrouble(task: Pick<ConversionTask, "part" | "result">): string | undefined {
  const { part } = task, conversion = task.result?.record.conversion;
  if (!part || !conversion) return undefined;
  if (conversion.followUp?.service) return `${conversion.followUp.service}，已暂停，前面的内容已保存`;
  const units = (conversion.units ?? []).filter(unit => unit.page !== undefined && unit.page >= part.from && unit.page <= part.to);
  const failed = new Set(units.filter(unit => unit.status !== "converted" || conversion.followUp?.pages.includes(unit.page!)).map(unit => unit.page));
  const total = new Set(units.map(unit => unit.page)).size;
  return failed.size * 5 > total ? `第 ${pageRangesText([part])} 页中有 ${failed.size} 页没转好，已暂停，看过后可以继续` : undefined;
}
/** What is left of a PDF converted in parts, or why converting the rest stopped. */
export function conversionPagesText(pages: { count: number; left: readonly PageRange[] }, paused?: string): string {
  return paused ?? `共 ${pages.count} 页，还有 ${countPages(pages.left)} 页没转`;
}
/** Whether the document's top conversion notice is closed; falls back to `dismissed` for older saved records. */
export const conversionNoticeDismissed = (task: Pick<ConversionTask, "noticeDismissed" | "dismissed">) =>
  Boolean(task.noticeDismissed ?? task.dismissed);
/** What a delivered conversion leaves to check. */
export const conversionFollowUp = (task: Pick<ConversionTask, "status" | "result">) =>
  task.status === "completed" ? task.result?.record?.conversion?.followUp : undefined;
/**
 * Handed over by the program because the model could not be used (the balance, the Key or the model): the document is
 * there to look at, but nothing says the conversion is done, and continuing once settings are right converts it in full.
 */
export const conversionStoppedByService = (task: Pick<ConversionTask, "status" | "result">) => !!conversionFollowUp(task)?.service;
/** "18～27、30": three or more numbers in a row read as a range. */
function numberRuns(numbers: string[]): string[] {
  const sorted = [...new Set(numbers.map(Number))].sort((a, b) => a - b), runs: number[][] = [];
  for (const number of sorted) {
    const run = runs.at(-1);
    if (run && run.at(-1) === number - 1) run.push(number); else runs.push([number]);
  }
  return runs.flatMap(run => run.length >= 3 ? [`${run[0]}～${run.at(-1)}`] : run.map(String));
}
/**
 * A run the model stopped (the balance, the Key or the model itself): what is left and what to do, which is all a teacher
 * needs. Its questions to check are only what it did not get to, and continuing redoes none of what is done.
 */
export function conversionServiceText(followUp: Pick<ImportFollowUp, "service" | "pages">): string {
  if (!followUp.pages.length && followUp.service === DOUBAO_DISCONNECTED) return conversionFailureText(followUp.service);
  const left = !followUp.pages.length ? "还没转完" : followUp.pages.length > PAGES_NAMED ? `还有 ${followUp.pages.length} 页没转好` : `第 ${followUp.pages.join("、")} 页还没转好`;
  return `${followUp.service}，${left}；${serviceFix(followUp.service ?? "")}继续转换，已转好的部分不重做`;
}
/** A conversion that waited behind one the model stopped, and was not started: it would only have stopped the same way. */
export const conversionHeldText = (service: string) => `${service}，还没开始转换；${serviceFix(service)}继续`;
const serviceFix = (service: string) => doubaoResumeHint(service) ??
  (service === USAGE_PROBLEM ? "需要时" : allowanceSpent(service) ? "额度恢复后" : /余额|额度/.test(service) ? "充值后" : /Key/.test(service) ? "改好 Key 后" : "换个模型后");

export function conversionFollowUpText(followUp: ImportFollowUp): string {
  if (followUp.service) return conversionServiceText(followUp);
  if (followUp.items && !numberedOnce(followUp.items)) return [followUp.service, `有 ${conversionFollowUpItems(followUp).length} 处请检查`].filter(Boolean).join("，");
  const runs = numberRuns(followUp.questions);
  const questions = !runs.length ? "" : runs.length > PAGES_NAMED ? `有 ${new Set(followUp.questions).size} 道题请检查` : `第 ${runs.join("、")} 题请检查`;
  const pages = !followUp.pages.length ? "" : followUp.pages.length > PAGES_NAMED ? `有 ${followUp.pages.length} 页保留为原图` : `第 ${followUp.pages.join("、")} 页保留为原图`;
  return [followUp.service, questions, pages, questions || pages ? "" : "部分内容请检查"].filter(Boolean).join("，");
}
/** The places to check in reading order. Results saved before reasons were recorded still list their numbers. */
export function conversionFollowUpItems(followUp: ImportFollowUp): ImportFollowUpItem[] {
  const listed: ImportFollowUpItem[] = followUp.items ?? [...followUp.questions.map(question => ({ question, reason: "请检查" })), ...followUp.pages.map(page => ({ page, reason: "保留为原图" }))];
  // One place is gone to and checked once, with everything that was found there.
  const places = new Map<string, ImportFollowUpItem>();
  for (const item of listed) {
    const key = followUpItemKey(item), known = places.get(key);
    places.set(key, known ? { ...known, reason: joinFollowUpReasons([known.reason, item.reason]) } : item);
  }
  const items = [...places.values()];
  // Numbers give the reading order only while each is one question. A book's start again, and its examples have none.
  if (items.every(item => item.page !== undefined) && !numberedOnce(items)) return items.sort((a, b) => a.page! - b.page!);
  const rank = (item: ImportFollowUpItem) => item.question ? Number(item.question) : Number.MAX_SAFE_INTEGER;
  return items.sort((a, b) => rank(a) - rank(b) || (a.page ?? 0) - (b.page ?? 0));
}
/** Whether every place in a question is in one of its own, so that its number says which place it is. */
const numberedOnce = (items: readonly ImportFollowUpItem[]) => {
  const numbers = items.flatMap(item => item.question ?? []);
  return new Set(numbers).size === numbers.length && !items.some(item => !item.question && (item.nodeId || item.assetId));
};
/** "题图可能缺了一部分；第 2 处，请核对": the teacher is asked to check once. */
export const joinFollowUpReasons = (reasons: readonly string[]) => [...new Set(reasons)]
  .map((reason, index, all) => index < all.length - 1 ? reason.replace(/，请核对$/, "") : reason).join("；");
/** How many places are still to check, whether or not the notice is showing. */
export function followUpPlacesLeft(task: ConversionTask) {
  const followUp = conversionFollowUp(task);
  return followUp ? conversionFollowUpItems(followUp).filter((item, _index, items) => !followUpItemReviewed(item, items, task.reviewed)).length : 0;
}
/** The heading a source page kept as an image carries in the document. */
export const keptPageHeading = (page: number | undefined) => `第 ${page} 页原稿（待核对）`;
const followUpNumberKey = (item: ImportFollowUpItem) => item.question ? `q${item.question}` : `p${item.page}`;
export const followUpItemKey = (item: ImportFollowUpItem) => item.assetId ? `a${item.assetId}` : item.nodeId ? `n${item.nodeId}`
  : item.question && item.page ? `${followUpNumberKey(item)}@${item.page}` : followUpNumberKey(item);
/** Places used to be remembered by number alone. That still counts where the number is one place; elsewhere it would hide the others. */
export const followUpItemReviewed = (item: ImportFollowUpItem, items: readonly ImportFollowUpItem[], reviewed: readonly string[] = []) =>
  reviewed.includes(followUpItemKey(item))
  || reviewed.includes(followUpNumberKey(item)) && items.filter(other => followUpNumberKey(other) === followUpNumberKey(item)).length === 1;
const NEARBY_WORDS = 16;
/** A page of the original, or of the answer file converted with it. */
const pageText = (item: Pick<ImportFollowUpItem, "page" | "sourceId">) => item.page ? `${item.sourceId ? "答案" : ""}第 ${item.page} 页` : "";
export function followUpItemLocation(item: ImportFollowUpItem) {
  // Its paragraph is recorded where the number alone may be several questions; the page tells them apart.
  if (item.question) return `${item.nodeId || item.assetId ? pageText(item) : ""}第 ${item.question} 题`;
  const words = (item.nodeId || item.assetId) && item.sourceText;
  const near = words ? `“${words.length > NEARBY_WORDS ? `${words.slice(0, NEARBY_WORDS)}…` : words}”附近` : "";
  return `${pageText(item)}${near}`;
}
/** Said of words left out of any question, which one press on the document can make a question. */
const LEFT_AS_WORDS = /留作了普通段落|留在了题外/, LEFT_THROUGH = /^从这里到第 (\d+) 题/;
export const followUpItemLeftAsWords = (item: Pick<ImportFollowUpItem, "reason">) => LEFT_AS_WORDS.test(item.reason);
/** Said of an answer left waiting for its question; put into it on the document, there is nothing left to check. */
const ANSWER_WAITING = /^(?:答案没有归到题目里|文档里没有这道题，原稿上的题目可能没有转换出来)$/;
export const followUpItemAnswerWaiting = (item: Pick<ImportFollowUpItem, "reason">) => ANSWER_WAITING.test(item.reason);
/** The last question of a run of them left as words together. */
export const followUpItemThrough = (item: Pick<ImportFollowUpItem, "reason">) => Number(LEFT_THROUGH.exec(item.reason)?.[1]) || undefined;
export const followUpItemText = (item: ImportFollowUpItem) => `${followUpItemLocation(item)}：${item.reason}`;
/** What ChalkLee AI is asked for one place: only that place, in this document, without side files. */
export const followUpItemRequest = (item: ImportFollowUpItem) => {
  const place = followUpItemText(item), page = pageText(item);
  return `对照原稿${place.startsWith(page) ? "" : page}检查${place}。有错直接改在这份文档里，没错告诉我。只处理这一处，不要新建文档。`;
};

/** What moves an unfinished conversion on: settings when something there is in the way, another model once this one keeps stopping. */
export function conversionNextStep(task: Pick<ConversionTask, "result">, unfinished: ConversionUnfinished, model?: string): "settings" | "model" | "continue" {
  if (unfinished.service) return "settings";
  return unfinished.stuck && task.result?.record.model === model ? "model" : "continue";
}
/** Whether a task's document is worth opening, or its original with the banner says more. */
export const conversionOpenTarget = (task: Pick<ConversionTask, "status" | "error" | "result" | "unfinishedRuns">): "result" | "source" =>
  task.result && (task.status !== "draft" || conversionUnfinished(task).usable) ? "result" : "source";
/** Connection heartbeats prove connectivity, not that a conversation is still converting. */
export const EXTERNAL_CONVERSION_IDLE_MS = 2 * 60_000;
/** An agent making the whole document itself writes and runs its own code between calls, while still connected. */
export const EXTERNAL_OWN_DOCUMENT_IDLE_MS = 15 * 60_000;
export const EXTERNAL_CONNECTION_HEARTBEAT_MS = 15_000;
export const EXTERNAL_CONNECTION_TIMEOUT_MS = 45_000;
export function conversionStatusText(task: ConversionTask, options?: { methodShown?: boolean }): string {
  if (task.agent && task.status === "interrupted" && task.externalWait) return "等待继续转换";
  if (task.agent && task.status !== "stopping" && conversionIsRunning(task)) return options?.methodShown ? "正在转换" : "外部 AI 正在转换";
  const pages = conversionPages(task);
  if (task.status === "completed" && pages?.left.length) return `已转换第 ${pageRangesText(pages.parts)} 页`;
  if (task.part && !task.agent && task.status !== "stopping" && conversionIsRunning(task)) return `正在转换第 ${pageRangesText([task.part])} 页`;
  if (task.phase === "proofread") return ({ queued: "等待校对", preparing: "正在校对", running: "正在校对", saving: "正在校对", stopping: "正在停止", stopped: "已停止校对", interrupted: "校对已中断", failed: "校对未完成", completed: "校对完成", draft: "转换未完成", drafted: "初稿完成" })[task.status];
  return ({ queued: "等待转换", preparing: "转换中", running: "转换中", saving: "转换中", stopping: "正在停止", stopped: "已停止", interrupted: "转换已中断", failed: "转换未完成",
    completed: conversionStoppedByService(task) ? "转换未完成" : "转换完成", draft: "转换未完成", drafted: "初稿完成" })[task.status];
}
export function conversionIdleText(task: Pick<ConversionTask, "updatedAt">, now = Date.now()): string {
  const minutes = Math.floor((now - task.updatedAt) / 60_000);
  return minutes < 2 ? "" : `最近活动 ${minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时`}前`;
}
/** Teacher-facing label for the model recorded on a conversion. */
export const conversionModelLabel = (model?: string): string =>
  !model ? "" : model.startsWith("external:") ? "外部 AI" : model === "rules" ? "按规则转换" : model;
/** How a conversion was made, as its record tells the teacher; `models`, every one it was converted with, in order. */
export const conversionMethodText = (model?: string, models?: readonly string[]): string =>
  !model ? "" : model.startsWith("external:") ? "用外部 AI 应用转换" : model === "rules" ? "按规则转换" : `用 ChalkLee AI 转换，模型 ${(models?.length ? models : [model]).join("、")}`;
/** What a page read with OCR says of how it was read; records made before they named the service tell it by this alone. */
export const OCR_READ_NOTE = "已用 OCR 模型识别";
/** A spread may be read in halves, and an external AI may ask two services to read the same page. */
function* ocrReadings(conversion: ImportRecord["conversion"]) {
  for (const unit of conversion?.units ?? []) {
    const service = unit.ocr ?? (unit.recognitionReason?.includes(OCR_READ_NOTE) ? "" : undefined);
    if (service !== undefined) yield { service, page: unit.page ?? unit.id };
  }
  for (const { service, pages } of conversion?.ocrPages ?? []) for (const page of pages) yield { service, page };
}
/** The OCR services a conversion read pages of its original with, and how many pages each; an older record names none. */
export function conversionOcrUse(conversion: ImportRecord["conversion"]): { service?: string; pages: number }[] {
  const pages = new Map<string, Set<number | string>>();
  for (const { service, page } of ocrReadings(conversion)) {
    const read = pages.get(service) ?? new Set<number | string>();
    read.add(page);
    pages.set(service, read);
  }
  return [...pages].map(([service, read]) => ({ ...(service ? { service } : {}), pages: read.size }));
}
/** OCR usage for a delivered attempt: unique page count and whether any page fell back to the conversion model. */
export function conversionTaskOcrSummary(task: Pick<ConversionTask, "status" | "result">): { pages: number; fallback: boolean } | undefined {
  if (!["completed", "drafted", "draft"].includes(task.status)) return undefined;
  const record = task.result?.record;
  if (!record) return undefined;
  const pages = new Set<number | string>();
  for (const { page } of ocrReadings(record.conversion)) pages.add(page);
  // Earlier conversions recorded the handover only in their notices.
  const fallback = Boolean(record.conversion?.units?.some(unit => unit.ocrFallback) || record.warnings?.some(({ message }) =>
    (message.includes("的 OCR 识别未完成（") || message.startsWith("OCR 模型不可用（")) && message.endsWith("改用转换模型识别。")));
  if (!pages.size && !fallback) return undefined;
  return { pages: pages.size, fallback };
}
/** Only a delivered result belongs to this attempt. A stopped retry can still have the preceding result. */
export function conversionTaskOcrText(task: Pick<ConversionTask, "status" | "result">): string[] {
  const ocr = conversionTaskOcrSummary(task);
  if (!ocr) return [];
  if (!ocr.pages) return ocr.fallback ? ["OCR 未成功", "已改用转换模型"] : [];
  return [`OCR 识别 ${ocr.pages} 页`, ...(ocr.fallback ? ["部分页面改用转换模型"] : [])];
}
/**
 * Text a person pastes into their own agent; the agent resolves the workspace-relative path through ChalkLee MCP.
 * The leading "./" keeps a file at the workspace root from reading as a bare name to search for.
 */
export function conversionInstruction(relativePath: string, resume = false, sessionId?: string): string {
  const target = `./${relativePath}`;
  return resume
    ? `请通过已连接的 ChalkLee MCP，把 ChalkLee 当前工作区中的「${target}」转换为 ChalkLee，完成后打开。先调用 conversion_guide 读取转换规则；${sessionId
      ? `上次转换的会话 ID 是 ${sessionId}`
      : "可先用 conversion_tasks({action:\"list\"}) 查找对应原稿未停止、未交付的会话"}，若已有改了一半的底稿或未完成的文档，可继续完善后沿用同一 sessionId 调用 conversion_deliver 交付，否则直接调用 conversion_open 重新开始，完成后打开结果。`
    : `请通过已连接的 ChalkLee MCP，把 ChalkLee 当前工作区中的「${target}」转换为 ChalkLee，完成后打开。`;
}
/**
 * Several originals at once for an AI app outside ChalkLee, one after another as ChalkLee AI converts a batch; an answer
 * file that goes with a paper is read into the paper's document, as ChalkLee AI does.
 */
export function conversionBatchInstruction(items: ReadonlyArray<{ path: string; answers?: string[] }>): string {
  if (items.length === 1 && !items[0].answers?.length) return conversionInstruction(items[0].path);
  return [`请通过已连接的 ChalkLee MCP，把 ChalkLee 当前工作区中的这 ${items.length} 份原稿逐份转换为 ChalkLee，转完一份再转下一份：`,
    ...items.map(item => `- 「./${item.path}」${item.answers?.length ? `，答案和解析在${item.answers.map(file => `「./${file}」`).join("、")}，写进这份的题目里` : ""}`)].join("\n");
}
/**
 * What ChalkLee AI's own conversion left undone, when it stopped short and saved a document: stopped by the model (its
 * balance, its Key or the model itself), not finished, or with pages still kept as their image. An AI app outside ChalkLee
 * goes on from that document rather than convert the original anew. `pages` leaves out a run that stopped as a whole,
 * which marks every page.
 */
export function builtInProgress(record: ImportRecord | undefined): { pages: number[]; service?: string } | undefined {
  const conversion = record?.conversion;
  if (!conversion || conversion.strategy === "rules-v1" || conversion.structureModel === "rules" || conversion.structureModel.startsWith("external:")) return undefined;
  const units = conversion.units ?? [], left = units.filter(unit => unit.status === "source-preserved");
  const pages = left.length < units.length ? [...new Set(left.flatMap(unit => unit.page ? [unit.page] : []))].sort((a, b) => a - b) : [];
  const service = conversion.followUp?.service;
  if (conversion.status !== "draft" && !service && !left.length) return undefined;
  return { pages, ...(service ? { service } : {}) };
}
/**
 * Text a person pastes into their own agent to go on with what ChalkLee AI left: the document it saved, `pages` still kept
 * as their image, and why it stopped. Opening the session finds that document and starts from it.
 */
export function conversionRelayInstruction(relativePath: string, documentPath: string, progress: { pages: readonly number[]; service?: string }): string {
  const { pages, service } = progress;
  const left = !pages.length ? "" : pages.length > PAGES_NAMED ? `，还有 ${pages.length} 页没转` : `，第 ${pages.join("、")} 页还没转`;
  return `请通过已连接的 ChalkLee MCP，接着转换 ChalkLee 当前工作区中的「./${relativePath}」：ChalkLee AI 转了一部分${service ? `后因${service}停下` : "没有转完"}，结果在「./${documentPath}」${left}。先调用 conversion_guide 读取转换规则，再调用 conversion_open，从返回的底稿接着做，已转好的部分不用重做，完成后打开。`;
}
/** Each step and each model reply reports progress, so this long without any means a request is likely stuck. */
export const BUILT_IN_CONVERSION_STALL_MS = 5 * 60_000;
const durationText = (ms: number) => {
  const minutes = Math.floor(ms / 60_000);
  return minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ""}`;
};
/** How long an ended conversion took in all, proofreading included; an interrupted one tells only its status. */
export function conversionDurationText(task: Pick<ConversionTask, "status" | "elapsedMs">): string {
  if (conversionIsActive(task) || task.status === "interrupted" || !task.elapsedMs) return "";
  return task.elapsedMs < 60_000 ? "用时不到 1 分钟" : `用时 ${durationText(task.elapsedMs)}`;
}
/**
 * What ChalkLee's own conversion is doing: the current step and actual elapsed
 * time, told the same way for every format. External agents report no steps.
 */
export function conversionActivity(task: ConversionTask, now = Date.now()): { step: string; time: string; stalled: boolean } | undefined {
  if (task.agent || !["preparing", "running", "saving"].includes(task.status)) return undefined;
  const progress = task.progress, proofreading = task.phase === "proofread";
  const elapsed = task.elapsedMs - (proofreading ? task.proofreadFromMs ?? 0 : 0) + (task.startedAt ? Math.max(0, now - task.startedAt) : 0);
  const idle = now - task.updatedAt;
  const stalled = task.status !== "saving" && idle >= BUILT_IN_CONVERSION_STALL_MS;
  const spent = elapsed < 60_000 ? "已用不到 1 分钟" : `已用 ${durationText(elapsed)}`;
  return {
    step: stalled ? `已有 ${durationText(idle)}没有新进展，可停止后继续${proofreading ? "校对" : "转换"}` : progress?.message || (proofreading ? "正在准备校对" : "正在准备原稿"),
    time: spent,
    stalled
  };
}
/** What a batch has done, counted the way its card tells it. A draft being proofread counts as converted. */
export interface ConversionBatchSummary {
  id: string;
  total: number;
  converted: number;
  running: number;
  waiting: number;
  proofreading: number;
  /** Stopped, interrupted or fallen short; they can continue together. */
  unfinished: number;
  /** First drafts waiting for the teacher to ask for proofreading or keep them. */
  undecided: number;
  /** Proofreads that stopped and can continue. */
  proofreadUnfinished: number;
  failed: number;
}
export function conversionBatchSummary(tasks: readonly ConversionTask[], id: string): ConversionBatchSummary {
  const members = tasks.filter(task => task.batchId === id);
  const count = (test: (task: ConversionTask) => boolean) => members.filter(test).length;
  const drafted = (task: ConversionTask) => task.phase === "proofread" || ["completed", "drafted"].includes(task.status) && !conversionStoppedByService(task);
  const converted = members.filter(task => drafted(task) && !(conversionIsActive(task) && task.phase !== "proofread"));
  return {
    id, total: members.length, converted: converted.length,
    running: count(task => conversionIsRunning(task) && task.phase !== "proofread"),
    waiting: count(task => task.status === "queued" && task.phase !== "proofread"),
    proofreading: count(task => conversionIsActive(task) && task.phase === "proofread"),
    unfinished: count(task => !task.agent && task.phase !== "proofread" && (["stopped", "interrupted", "failed", "draft"].includes(task.status) || conversionStoppedByService(task))),
    undecided: count(task => task.status === "drafted"),
    proofreadUnfinished: count(task => task.phase === "proofread" && ["stopped", "interrupted", "failed"].includes(task.status)),
    failed: count(task => task.status === "failed")
  };
}
/**
 * The batch the card shows: the one still converting, or else the latest in the list while some of it
 * can still continue or wait for a proofreading decision. A batch that converted in full leaves the card.
 */
export function currentConversionBatch(tasks: readonly ConversionTask[]): ConversionBatchSummary | undefined {
  const running = tasks.find(task => task.batchId && conversionIsActive(task));
  const latest = running ?? [...tasks].reverse().find(task => task.batchId && !task.dismissed);
  if (!latest?.batchId) return undefined;
  const summary = conversionBatchSummary(tasks, latest.batchId);
  if (summary.total < 2) return undefined;
  return running || summary.unfinished + summary.proofreadUnfinished + summary.undecided ? summary : undefined;
}
/** "8 份完成初稿，2 份未完成" for a batch that has ended. */
export function conversionBatchEndedText(tasks: readonly ConversionTask[], id: string): string {
  const members = tasks.filter(task => task.batchId === id);
  const service = members.filter(conversionStoppedByService).length;
  const count = (...statuses: ConversionStatus[]) => members.filter(task => statuses.includes(task.status)).length;
  return [[count("completed") - service, "完成"], [count("drafted"), "完成初稿"], [count("failed", "interrupted", "draft") + service, "未完成"], [count("stopped"), "已停止"]]
    .filter(([n]) => n).map(([n, text]) => `${n} 份${text}`).join("，");
}
export function conversionForFile(tasks: ConversionTask[], path: string): ConversionTask | undefined {
  const task = [...tasks].reverse().find(task => task.source.path === path || task.snapshot.path === path || task.result?.file.path === path || task.attempts.some(attempt => attempt.result?.file.path === path));
  if (!task || task.source.path === path || task.snapshot.path === path || task.result?.file.path === path) return task;
  const attempt = task.attempts.find(item => item.result?.file.path === path)!;
  return { ...task, status: attempt.status, result: attempt.result, pendingReviewCount: attempt.pendingReviewCount, progress: undefined };
}

