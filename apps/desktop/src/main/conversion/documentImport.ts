import { withoutVersionMark } from "../../shared/conversion/answerFiles";
import { recordConvertedPart } from "./partMerge";
import { sourceFormat } from "../../shared/document/kinds";
import { documentKind } from "../workspace/files";
import { continueImportBlankGroup } from "./blankContinuation";
import { checkPdfTranscriptText } from "./pdfTextFidelity";
import { createHash, randomUUID } from "node:crypto";
import { readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { sharpenPdfFigures } from "./sharpFigures";
import { runConversionWork } from "./conversionWork";
import { appendImportBlocks, assertImportDocument, importContinuationTarget, importText, parseImportReply, questionsWithoutFigures, regenerateImportIds } from "../../shared/conversion/importDocument";
import { readChalkLeeArchive } from "@chalklee/format";
import type { ChalkLeeArchiveAssetInput, ChalkLeeBlockNode, ChalkLeeDocument } from "@chalklee/format";
import { MAX_CONVERSION_BYTES, MAX_IMPORT_UNITS } from "../../shared/conversion/parts";
import type { ImportExecutionOptions, ImportHistory, ImportModelCall, ImportNotice, ImportProgress, ImportRecord, ImportResult, ImportUnit, ImportUnitResult, PreparedImport } from "../../shared/conversion/types";
import { modelPdfText } from "../../shared/conversion/types";
import { validatePreparedImages } from "./preparedImages";
import type { WorkspaceFileNode } from "../../shared/contracts";
import { getAiCredentials } from "../settings/ai";
import { IMPORT_PROMPT_VERSION, PDF_IMPORT_SYSTEM_PROMPT, runImportAgent } from "./model";
import { readTitlePictures } from "./titlePictures";
import { findDocumentKnowledge, mayHoldKnowledge } from "../questionBank/knowledgeAi";
import { knowledgeItemsByHeadings, withKnowledgeBlocks } from "../../shared/questionBank/knowledgeBlocks";
import type { KnowledgeMarkItem } from "../../shared/questionBank/knowledgeMarks";
import { isMarginImage, lockTranscript, parseTranscript, restoreTranscript, STRUCTURE_TRANSCRIPT_PROMPT, TRANSCRIBE_PROMPT, type LockedTranscript } from "./transcript";
import { IncompleteImportReviewError, reviewImportTranscript } from "./review";
import { assertInsideRoot, createWorkspaceChalkLee, readWorkspaceDocument } from "../workspace/files";
import { workspaceStorageDirectory } from "../workspace/storage";
import { carryOverConversionStorage, openConversionStorage } from "./cacheStorage";
import { locateWorkspaceOriginal, readConversionSource } from "./originals";
import { WORD_PLAN_PROMPT } from "./wordPlan";
import { wordSourceEntries } from "../../shared/conversion/wordSource";
import { importQuestionAnchors } from "../../shared/conversion/questionAnchors";
import { resolveWordFormulaImages } from "./wordFormulas";
import { isMathematicsPaper } from "../../shared/conversion/plainMath";
import { questionPaperSubject } from "../../shared/questionBank/search";
import { reconcileImportAnswers, type ImportAnswerEntry } from "./answers";
import { associateQuestionNotices } from "../../shared/conversion/questionReview";
import { checkPdfNativeText, PDF_NATIVE_PLAN_PROMPT, pdfNativePlanInput, type PdfNativeDecision } from "./pdfNativeText";
import { normalizeImportLayout } from "./importLayout";
import { makeDocument, prepareReply, walk } from "./replyBlocks";
import { ImportPageFailure, pageFailure, draftParagraph, preserveImportFragment, preserveImportPage } from "./draft";
import { representedImportImageIdsFromBlocks } from "./structuredContent";
import { applyImportScores } from "./scores";
import { applyExternalConversionTags, type EarlyTagging, type ExternalConversionTags, knowledgeVocabulary, placeConversionTags, placeKnowledgeTags, tagConvertedQuestions, type ConversionTagging } from "./tagging";
import { tidyByRequirements } from "./requirements";
import { recordDocumentVersion } from "../workspace/versions";

const hash = (input: string | Uint8Array) => createHash("sha256").update(input).digest("hex");

export async function importStorageDirectory(root: string, ...parts: string[]): Promise<string> {
  return resolveStorageDirectory(root, parts, true);
}

const resolveStorageDirectory = workspaceStorageDirectory;

async function writeAtomic(filePath: string, bytes: string | Uint8Array): Promise<void> {
  const temporary = `${filePath}.${randomUUID()}.next`;
  await writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
  await rename(temporary, filePath);
}

/** Check completed questions after page fragments have been joined. The last
 * unfinished question may receive its figure on the next page; saving never
 * bypasses this check. */
function assertQuestionFigures(blocks: ChalkLeeBlockNode[], unfinished?: ChalkLeeBlockNode): void {
  const missing = questionsWithoutFigures(blocks, unfinished).map(question => question.label || "无题号");
  if (missing.length) throw new Error(`第 ${missing.join("、")} 题引用了题图，但所属题干或共享材料缺图。请保留各题自己的题图，不用其他题的图片代替；跨页题图应先合并续题。`);
}

function checkCoverage(unit: ImportUnit, blocks: ChalkLeeBlockNode[], ignoredAssetIds: string[] = [], allowContinuation = false, representedImages: string[] = []): { blocks: ChalkLeeBlockNode[]; notices: string[] } {
  if (!unit.page) {
    const sources = wordSourceEntries(unit.blocks, unit.sourceRoles);
    if (sources.length && !sources.some(entry => entry.role === "answer" || entry.role === "analysis")) {
      walk(blocks, node => {
        if (node.type === "questionAnswer" || node.type === "questionAnalysis") throw new Error("Word原稿没有明确的答案解析来源，不能把阅读标题或选项放进答案解析区域。");
      });
    }
    const formulas = (value: unknown) => {
      const count = new Map<string, number>();
      walk(value, node => { if (["mathInline", "blockMath"].includes(node.type)) count.set(node.attrs.latex, (count.get(node.attrs.latex) ?? 0) + 1); });
      return count;
    };
    const sourceFormulas = formulas(unit.blocks), outputFormulas = formulas(blocks);
    for (const [latex, count] of sourceFormulas) if (outputFormulas.get(latex) !== count) throw new Error(`Word 原生公式被改写、遗漏或重复：${latex}。请使用原稿 ref 或逐字保留原生公式，不重新识别或计算公式。`);
  }
  const originalBlankLabels = new Set<string>();
  const resultBlankLabels = new Set<string>();
  const questionLabels = new Set<string>();
  walk(unit.blocks, node => { if (node.type === "blank" && node.attrs?.label) originalBlankLabels.add(node.attrs.label); });
  walk(blocks, node => {
    if (node.type === "blank" && node.attrs?.label) resultBlankLabels.add(node.attrs.label);
    if (node.type === "question" && node.attrs?.number?.mode === "fixed") questionLabels.add(node.attrs.number.label);
  });
  const missingBlanks = [...originalBlankLabels].filter(label => !resultBlankLabels.has(label) || !questionLabels.has(label));
  if (missingBlanks.length) {
    const children = missingBlanks.map(label => ({ type: "question", attrs: { kind: "fill-blank", number: { mode: "fixed", label } }, content: [{ type: "questionStem", content: [{ type: "paragraph", content: [] }] }] }));
    throw new Error(`原稿中编号填空 ${missingBlanks.join("、")} 未完整保留。材料中的 blank.attrs.label 和对应小题 question.attrs.number.label 都必须保留编号。这些编号本身就是已有小题，并非编造占位题。若配对内容在表格里，可完整保留表格到 questionGroup.questionMaterial，同时在该题组的 subQuestionList 加入以下对应小题（不要放在 tableCell 内）：${JSON.stringify(children)}。原稿有独立题干时保留真实题干；没有时使用上述空 paragraph。`);
  }
  const normalize = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
  const coverageText = (node: Record<string, any>): string => {
    if (["text", "mathInline", "blockMath"].includes(node.type)) return importText(node);
    const label = node.type === "option" || node.type === "blank" ? node.attrs?.label : node.attrs?.number?.mode === "fixed" ? node.attrs.number.label : "";
    return `${label ?? ""} ${(node.content ?? []).map(coverageText).join(" ")}`;
  };
  const output = normalize(coverageText({ content: blocks }));
  if (unit.page) assertQuestionFigures(blocks, allowContinuation ? importContinuationTarget(blocks) : undefined);
  if (unit.page && unit.text?.trim()) {
    const chinese = (s: string) => s.replace(/[^\p{Script=Han}]/gu, "");
    const chineseOutput = chinese(output);
    const missingLines = unit.text.split(/\n/).map(line => line.trim()).filter(line => {
      if (/第\s*\d+\s*页|共\s*\d+\s*页|继续见下一页|^\d+[.．]?\s*[（(]续/.test(line)) return false;
      if ((line.match(/\p{Script=Han}/gu)?.length ?? 0) < 8 && (line.match(/\b[A-Za-z]{2,}\b/g)?.length ?? 0) < 5) return false;
      // PDF extraction can reorder positioned symbols in a native equation.
      // Independently preserved Chinese prose is still evidence for this line;
      // equation fidelity is checked against the locked visual transcription.
      const words = chinese(line).match(/.{1,4}/g) ?? [];
      if (words.length >= 2 && words.filter(word => chineseOutput.includes(word)).length / words.length >= .8) return false;
      const probes = normalize(line).match(/.{1,12}/g) ?? [];
      return probes.length >= 2 && probes.filter(probe => output.includes(probe)).length / probes.length < .4;
    });
    if (missingLines.length) throw new Error(`本页仍有正文未转录：${missingLines.slice(0, 8).join("；")}。请输出当前整页的全部题目、材料、表格及题图，跨页续题只影响第一块，不能省略后面的新题。`);
  }
  // A native plan has already consumed every source block exactly once. Text
  // probes would mistake intentionally stripped answer/option labels for loss.
  const missing = unit.nativeReferences ? [] : unit.blocks.filter(block => {
    const input = normalize(coverageText(block).replace(/^\s*\d+[.、．)）]\s*/, ""));
    if (!input) return false;
    if (input.length < 25) return !output.includes(input);
    const probes = input.match(/.{1,24}/g) ?? [];
    return probes.filter(probe => output.includes(probe)).length / probes.length < .65;
  });
  const notices: string[] = [];
  if (missing.length) {
    notices.push(`有 ${missing.length} 个原稿片段未能确认完整识别，已在本部分末尾保留原文，请核对重复或遗漏。`);
    blocks.push(...regenerateImportIds(missing) as ChalkLeeBlockNode[]);
  }
  const referenced = new Set<string>();
  walk(blocks, node => { if (node.attrs?.assetId) referenced.add(node.attrs.assetId); });
  for (const image of unit.images) {
    if (!image.id.startsWith("page_") && !referenced.has(image.id) && !ignoredAssetIds.includes(image.id) && !representedImages.includes(image.id)) {
      blocks.push({ type: "image", attrs: { id: `node_${randomUUID()}`, assetId: image.id, widthPt: Math.min(image.widthPt, 420) } });
      notices.push("有一张原稿图片未能确定归属，已保留在本部分末尾，请移动到正确题目。");
    }
  }
  return { blocks, notices };
}

function reconcilePdfContinuation(previous: ChalkLeeBlockNode | undefined, blocks: ChalkLeeBlockNode[]): void {
  const first = blocks[0];
  if (previous?.type !== "questionGroup" || first?.type !== "question" || previous.attrs.number.mode !== "fixed" || first.attrs.number.mode !== "fixed" || previous.attrs.number.label !== first.attrs.number.label) return;
  const stem = first.content.find(region => region.type === "questionStem");
  if (!stem) return;
  const body = stem.content.filter(block => !/^[（(]?续[）)]?$/.test(importText(block).trim()));
  const firstText = body[0]?.type === "paragraph" ? body[0].content?.[0] : undefined;
  const prefix = firstText?.type === "text" ? firstText.text.match(/^\s*([（(]\d+[）)])\s*/) : null;
  if (!prefix || firstText?.type !== "text") return;
  firstText.text = firstText.text.slice(prefix[0].length);
  stem.content = body;
  first.attrs.number = { mode: "fixed", label: prefix[1] };
  blocks[0] = {
    type: "questionGroup", attrs: { ...previous.attrs, id: `node_${randomUUID()}` },
    content: [
      { type: "questionMaterial", attrs: { id: `node_${randomUUID()}` }, content: [] },
      { type: "subQuestionList", attrs: { id: `node_${randomUUID()}` }, content: [first] }
    ]
  };
}

export async function readImportRetryHistory(root: string, retryOf: string | undefined, sourceHash: string): Promise<ImportHistory | null> {
  if (!retryOf) return null;
  let history: ImportHistory | null;
  try { history = await readImportHistory(root, retryOf); }
  catch (error) {
    // The editable result may be deleted before or during preprocessing. Its
    // absence must not prevent converting the independently validated source.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  if (!history || history.record.sourceHash !== sourceHash) throw new Error("重试原稿与转换记录不一致。");
  return history;
}

export async function prepareImportSession(rootPath: string, input: PreparedImport, signal: AbortSignal, progress: (event: ImportProgress) => void, execution: ImportExecutionOptions = {}, cacheVersion = IMPORT_PROMPT_VERSION) {
  if (execution.reasoningEffort !== undefined && !["low", "medium", "high"].includes(execution.reasoningEffort)) throw new Error("无效的转换推理强度。");
  if (execution.reviewApi !== undefined && !["chat-completions", "responses"].includes(execution.reviewApi)) throw new Error("无效的校对接口。");
  for (const duration of [execution.requestTimeoutMs, execution.reviewTimeoutMs]) {
    if (duration !== undefined && (!Number.isSafeInteger(duration) || duration < 1000 || duration > 3600000)) throw new Error("转换时间预算应在 1 秒至 1 小时之间。");
  }
  const root = await realpath(rootPath);
  signal.throwIfAborted();
  const extension = path.extname(input.sourcePath).toLowerCase();
  if (![".doc", ".docx", ".pdf", ".wsd", ".tex", ".md", ".markdown"].includes(extension)) throw new Error("请选择 DOC、DOCX、PDF、EE、LaTeX 或 Markdown 原稿。");
  // The original itself, wherever it now is; earlier conversions kept a copy, which still reads here.
  const { path: sourceFile, bytes: source } = await readConversionSource(root, input.sourceSnapshotPath ?? input.sourcePath, input.sourceHash);
  // An answer file converted with it must still be the one that was read, wherever it now is.
  if (input.joined?.length) input = { ...input, joined: await Promise.all(input.joined.map(async entry => {
    const found = await readConversionSource(root, entry.sourceSnapshotPath ?? entry.sourcePath, entry.sourceHash);
    return { ...entry, sourceSnapshotPath: found.path, relativePath: path.relative(root, found.path).split(path.sep).join("/") };
  })) };
  if (!input.units?.length || input.units.length > MAX_IMPORT_UNITS || source.size > MAX_CONVERSION_BYTES) throw new Error("文档超过单篇转换的大小或分段限制。");
  validatePreparedImages(input);
  const credentials = { ...await getAiCredentials("conversion"), ...execution };
  const executionValues: (string | number | null)[] = [execution.reasoningEffort ?? null, execution.requestTimeoutMs ?? null, execution.reviewTimeoutMs ?? null];
  if (execution.reviewApi) executionValues.push(execution.reviewApi);
  const executionFingerprint = executionValues.some(value => value !== null) ? `\n${JSON.stringify(executionValues)}` : "";
  if (input.cacheScope !== undefined && !/^[a-f0-9-]{36}$/.test(input.cacheScope)) throw new Error("无效的转换缓存范围。");
  const scope = input.cacheScope ? `\n${input.cacheScope}` : "";
  // A paper converted with its answer file is read apart from the paper on its own.
  const joinedKey = input.joined?.length ? `\njoined:${input.joined.map(entry => entry.sourceHash).join(",")}` : "";
  const cacheName = (baseUrl: string, model: string) => hash(`${input.sourceHash}\n${baseUrl}\n${model}\n${cacheVersion}${executionFingerprint}${scope}${joinedKey}`);
  const cacheDirectory = await openConversionStorage(root, "import-cache", cacheName(credentials.baseUrl, credentials.model));
  // Going on with another model: what the last one read and organized is kept under its name, and carries over.
  const from = input.cacheFrom;
  if (from && typeof from.baseUrl === "string" && typeof from.model === "string" && (from.baseUrl !== credentials.baseUrl || from.model !== credentials.model)) {
    await carryOverConversionStorage(root, "import-cache", cacheName(from.baseUrl, from.model), cacheDirectory);
  }
  // The folder name does not say which original a cache belongs to; this does.
  await writeFile(path.join(cacheDirectory, "source.json"), JSON.stringify({ sourceHash: input.sourceHash }), { flag: "wx", mode: 0o600 })
    .catch(error => { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; });
  const retryHistory = await readImportRetryHistory(root, input.retryOf, input.sourceHash);
  if (input.retryOf && !retryHistory) input = { ...input, retryOf: undefined };
  const sourceName = retryHistory?.record.sourceName ?? path.basename(input.sourcePath);
  const named = path.basename(sourceName, path.extname(sourceName));
  // A paper with its answers in it is no longer the version for students only: 某某卷（原卷版） is 某某卷.
  const title = input.joined?.length ? withoutVersionMark(named) || named : named;
  return { root, input, credentials, title, sourceName, sourceFile, cacheDirectory, execution, executionFingerprint };
}

export async function importSingleDocument(rootPath: string, input: PreparedImport, signal: AbortSignal, progress: (event: ImportProgress) => void, execution: ImportExecutionOptions = {}): Promise<ImportResult> {
  const { importAutonomousDocument } = await import("./autonomous/run");
  if (input.part && input.into) {
    // Found out before anything is converted, and laid out on the paper the document has now.
    const { partTargetPage } = await import("./proofread");
    const page = await partTargetPage(rootPath, input.into, input.sourceHash);
    if (!page) throw new Error(PART_TARGET_MISSING);
    input = { ...input, page };
  }
  return importAutonomousDocument(rootPath, input, signal, progress, execution);
}

const PART_TARGET_MISSING = "要接着转换的文档已移走、删除或缺少转换记录，这几页没有写入。请把它放回原稿旁边再继续，已识别的页面会保留。";

export async function importStagedSingleDocument(rootPath: string, input: PreparedImport, signal: AbortSignal, progress: (event: ImportProgress) => void, execution: ImportExecutionOptions = {}): Promise<ImportResult> {
  const session = await prepareImportSession(rootPath, input, signal, progress, execution);
  const { root, credentials, title, sourceName, sourceFile, cacheDirectory, executionFingerprint } = session;
  input = session.input;
  const document = makeDocument(title, input, path.relative(root, sourceFile).split(path.sep).join("/"));
  document.provenance!.sources[0].fileName = sourceName;
  const assets = new Map<string, ChalkLeeArchiveAssetInput>();
  const notices: ImportNotice[] = input.warnings.map(message => ({ message }));
  const calls: ImportModelCall[] = [];
  const reviews: NonNullable<ImportRecord["conversion"]>["reviews"] = [];
  const formulas = { native: input.mathType?.native ?? 0, recognized: 0, unresolved: 0 };
  const answerEntries: ImportAnswerEntry[] = [];
  let cachedUnits = 0;
  const unitResults: ImportUnitResult[] = [];
  let segmentStart = 0;
  let gapBefore = false;
  for (let index = 0; index < input.units.length; index++) {
    signal.throwIfAborted();
    const formulaResult = await resolveWordFormulaImages(credentials, input.units[index], signal, {
      read: async key => { try { return await readFile(path.join(cacheDirectory, key), "utf8"); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; } },
      write: (key, value) => writeAtomic(path.join(cacheDirectory, key), value)
    }, call => calls.push(call), message => progress({ sourcePath: input.sourcePath, completed: index, total: input.units.length, message }));
    const context = gapBefore ? undefined : importContinuationTarget(document.content.content);
    const previousAnswer = context && answerEntries.find(entry => entry.nodeId === context.attrs.id);
    const answerContinuation = !!previousAnswer;
    let unit: ImportUnit = { ...formulaResult.unit, ...(context && (context.type === "question" || context.type === "questionGroup") ? { continuation: { type: context.type, number: context.attrs.number.mode === "fixed" ? context.attrs.number.label : "", ...(previousAnswer?.parents.length ? { parentNumbers: previousAnswer.parents } : {}) } } : {}) };
    const questionCatalog = document.content.content.filter(node => (node.type === "question" || node.type === "questionGroup") && !answerEntries.some(entry => entry.nodeId === node.attrs.id)).map(node => ({
      number: (node as any).attrs.number, type: node.type,
      subquestions: node.type === "questionGroup" ? node.content.find(region => region.type === "subQuestionList")?.content.filter(item => item.type === "question").map(child => child.attrs.number) : undefined
    }));
    formulas.recognized += formulaResult.recognized;
    formulas.unresolved += formulaResult.unresolved;
    notices.push(...formulaResult.notices.map(message => ({ message })));
    const prompt = JSON.stringify({ label: unit.label, page: unit.page, questionCatalog, continuationTarget: context ? { type: answerContinuation ? "answerEntry" : context.type, attrs: context.attrs } : null, previousEnd: context ? JSON.stringify(context, (key, value) => key === "id" ? undefined : value).slice(-12000) : null, ...(unit.nativeReferences ? { sources: wordSourceEntries(unit.blocks, unit.sourceRoles, unit.sourceQuestionNumbers) } : { blocks: unit.blocks }), textLayer: unit.text, images: unit.images.map(({ id, widthPt, heightPt, pageBounds, role }) => ({ id, widthPt, heightPt, pageBounds, role })) }, (key, value) => key === "id" && typeof value === "string" && value.startsWith("node_") ? undefined : value);
    const fingerprint = `${unit.id}-${hash(prompt + JSON.stringify(unit.images) + JSON.stringify(modelPdfText(unit.pdfText) ?? null))}`;
    const cacheFile = path.join(cacheDirectory, `${fingerprint}-${hash(credentials.structureModel || credentials.model)}.json`);
    let cached: string | undefined;
    try { cached = await readFile(cacheFile, "utf8"); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    progress({ sourcePath: input.sourcePath, completed: index, total: input.units.length, message: cached ? `正在恢复已完成的${unit.label}` : `正在识别${unit.label}（${index + 1} / ${input.units.length}）` });
    let previousError = "";
    let rejectedReply = "";
    let completed = false;
    let transcript: LockedTranscript | undefined;
    let nativeDecision: PdfNativeDecision | undefined;
    const stageProgress = (message: string) => progress({ sourcePath: input.sourcePath, completed: index, total: input.units.length, message });
    const pageImage = unit.page ? unit.images.find(image => image.id === unit.id) : undefined;
    let stage: ImportUnitResult["stage"] = "structure";
    const request: typeof runImportAgent = async (...args) => {
      try { return await runImportAgent(...args); }
      catch (error) { signal.throwIfAborted(); return pageFailure(error); }
    };
    // Visual transcription depends on the source page, not on whether the
    // preceding page has finished. Its cache survives repairs at a page boundary.
    const visualPrompt = JSON.stringify({ label: unit.label, page: unit.page, textLayer: unit.text, continuationTarget: unit.continuation ? { ...unit.continuation, ...(answerContinuation ? { type: "answerEntry" } : {}) } : null, previousEnd: context ? importText(context).slice(-10000) : null, questionCatalog, images: unit.images.map(({ id, widthPt, heightPt, pageBounds }) => ({ id, widthPt, heightPt, pageBounds })) });
    const visualSource = JSON.stringify({ label: unit.label, page: unit.page, textLayer: unit.text, images: unit.images.map(({ id, widthPt, heightPt, pageBounds }) => ({ id, widthPt, heightPt, pageBounds })) });
    const visualFingerprint = `${unit.id}-${hash(visualSource + JSON.stringify(unit.images))}`;
    const prepareTranscript = async (): Promise<LockedTranscript> => {
      const transcriptFile = path.join(cacheDirectory, `${visualFingerprint}-transcript.json`);
      let raw: string | undefined;
      try { raw = await readFile(transcriptFile, "utf8"); lockTranscript(parseTranscript(raw, unit)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error; raw = undefined; }
      if (!raw) {
        let failure = "";
        for (let attempt = 0; attempt < 2; attempt++) {
          stageProgress(`正在识别${unit.label}的文字、公式和题图`);
          stage = "transcribe";
          raw = await request(credentials, `${visualPrompt}${failure ? `\n上次识别格式不完整：${failure}。请重新识别本页全部内容。` : ""}`, [pageImage!], signal, TRANSCRIBE_PROMPT, call => calls.push(call), "transcribe", "text");
          signal.throwIfAborted();
          try { lockTranscript(parseTranscript(raw, unit)); break; }
          catch (error) {
            if ((error as NodeJS.ErrnoException)?.code) throw error;
            failure = error instanceof Error ? error.message : "原文格式不完整";
            await writeAtomic(path.join(cacheDirectory, `rejected-transcript-${unit.id}.json`), JSON.stringify({ error: failure, response: raw.slice(0, 200000) }));
            if (attempt === 1) throw new ImportPageFailure(failure);
          }
        }
        const checked = await checkPdfTranscriptText(credentials, parseTranscript(raw!, unit), unit, signal, call => calls.push(call)).catch(error => { signal.throwIfAborted(); return pageFailure(error); });
        raw = JSON.stringify(checked);
        lockTranscript(parseTranscript(raw, unit));
        await writeAtomic(transcriptFile, raw);
      }
      const locked = lockTranscript(parseTranscript(raw!, unit));
      let reviewInput = locked;
      const reviewedFile = path.join(cacheDirectory, `${visualFingerprint}-${hash(JSON.stringify(unit.continuation ?? null))}-review.json`);
      try {
        const saved = JSON.parse(await readFile(reviewedFile, "utf8"));
        if (saved.sourceHash === hash(raw!) && saved.transcript?.review) {
          const markdown = saved.transcript.markdown.replace(/\[\[math_\d+\]\]/g, (token: string) => `$${saved.transcript.formulas[token.slice(2, -2)]}$`);
          const restored = lockTranscript(parseTranscript(JSON.stringify({ ...saved.transcript, markdown }), unit));
          restored.review = saved.transcript.review;
          if (restored.review?.completed) return restored;
          reviewInput = restored;
        }
      } catch (error) { if ((error as NodeJS.ErrnoException).code && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      stage = "review";
      stageProgress(`正在核对${unit.label}的题图和疑点`);
      try {
        const reviewed = await reviewImportTranscript(credentials, reviewInput, unit, signal, call => calls.push(call), stageProgress);
        signal.throwIfAborted();
        if (reviewed.review?.completed) await writeAtomic(reviewedFile, JSON.stringify({ sourceHash: hash(raw!), transcript: reviewed }));
        return reviewed;
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof IncompleteImportReviewError)) pageFailure(error);
        await writeAtomic(reviewedFile, JSON.stringify({ sourceHash: hash(raw!), transcript: error.transcript }));
        throw error;
      }
    };
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!nativeDecision && unit.page) {
          if (cached) {
            try {
              const saved = JSON.parse(cached);
              nativeDecision = { useNative: saved.nativeText === true && unit.pdfText?.candidate === true, reason: saved.nativeTextReason ?? "复用已完成页面" };
            } catch { cached = undefined; }
          }
          if (!nativeDecision) {
            if (unit.pdfText?.candidate) {
              const decisionFile = path.join(cacheDirectory, `${visualFingerprint}-${hash(JSON.stringify(modelPdfText(unit.pdfText)))}-native-check.json`);
              try {
                const saved = JSON.parse(await readFile(decisionFile, "utf8"));
                if (typeof saved.useNative === "boolean" && typeof saved.reason === "string") nativeDecision = saved;
              } catch (error) { if ((error as NodeJS.ErrnoException).code && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
              if (!nativeDecision) {
                stage = "review";
                stageProgress(`正在核对${unit.label}的原生文字与版面`);
                try { nativeDecision = await checkPdfNativeText(credentials, unit, signal, call => calls.push(call)); }
                catch (error) { signal.throwIfAborted(); pageFailure(error); }
                await writeAtomic(decisionFile, JSON.stringify(nativeDecision));
              }
            } else nativeDecision = { useNative: false, reason: unit.pdfText?.reason ?? "使用视觉识别" };
          }
          if (nativeDecision.useNative) unit = { ...unit, nativeReferences: true, blocks: unit.pdfText!.blocks, text: unit.pdfText!.lines.map(line => line.text).join("\n") };
        }
        const visualInput = unit.page ? unit.images.filter(image => image.id === unit.id) : unit.images.filter(image => !unit.nativeReferences || image.role !== "formula-preview");
        const repair = previousError ? `\n上次结果未通过校验。请按原稿重新输出本部分的完整单个JSON对象，不要输出多个对象或解释。校验错误：${previousError}${/未转录|未完整保留/.test(previousError) ? "\n必须从本部分原稿重新转录，不能只输出遗漏内容或局部补丁。" : `\n上次结果：${rejectedReply.slice(0, 32000)}`}` : "";
        let text: string;
        if (cached) text = cached;
        else if (nativeDecision?.useNative) {
          stage = "structure";
          stageProgress(`正在用原生文字整理${unit.label}的题目${attempt ? `（第 ${attempt + 1} 次）` : ""}`);
          text = await request({ ...credentials, model: credentials.structureModel || credentials.model }, `${pdfNativePlanInput(unit, context)}${repair}`, [], signal, PDF_NATIVE_PLAN_PROMPT, call => calls.push(call), "structure-native");
        }
        else if (pageImage) {
          transcript ??= await prepareTranscript();
          stage = "structure";
          stageProgress(`正在整理${unit.label}的题目${attempt ? `（第 ${attempt + 1} 次）` : ""}`);
          text = await request({ ...credentials, model: credentials.structureModel || credentials.model }, `${repair}\n${JSON.stringify({ questionCatalog, continuationTarget: answerContinuation ? { ...unit.continuation, type: "answerEntry" } : unit.continuation, previousEnd: context ? importText(context).slice(-600) : null })}\n以上只用于归属和续页定位，禁止复制其中内容。以下currentPage是唯一待输出原文，必须包含全部内容；本页答案按answerEntry输出，不能重写前页题目。\n${JSON.stringify({ currentPage: { markdown: transcript.markdown, hasAnswers: transcript.hasAnswers, figures: transcript.figures.map(({ id, alt, questionNumber, materialLabel, optionLabel }) => ({ id, alt, questionNumber, materialLabel, optionLabel })) } })}`, [], signal, STRUCTURE_TRANSCRIPT_PROMPT, call => calls.push(call), "structure");
        } else text = await request({ ...credentials, model: credentials.structureModel || credentials.model }, `${prompt}${repair}`, visualInput, signal, unit.page ? PDF_IMPORT_SYSTEM_PROMPT : unit.nativeReferences ? WORD_PLAN_PROMPT : undefined, call => calls.push(call));
        signal.throwIfAborted();
        const rawReply = text;
        try {
          const reply = parseImportReply(text);
          const openingAnswer = reply.blocks[0] as any;
          if (answerContinuation && openingAnswer?.type === "answerEntry" && openingAnswer.continuesPrevious === true) {
            reply.continuesPrevious = true; delete openingAnswer.continuesPrevious;
          }
          if (transcript && !cached) {
            reply.blocks = restoreTranscript(reply.blocks, transcript, unit);
            const opening = transcript.markdown.trimStart().split("\n")[0].replace(/^#{1,6}\s*/, "").replace(/\*\*/g, "").trim();
            const newSection = /^(?:[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩIVX]+[.．、]|第[一二三四五六七八九十\d]+[节部章]|[一二三四五六七八九十]+[、．]|[A-H]$)/.test(opening);
            const emptyMaterial = (value: any) => value.material == null || (Array.isArray(value.material) && value.material.every((item: unknown) => typeof item === "string" && !item.trim()));
            const first: any = reply.blocks[0];
            if (!newSection && context?.type === "questionGroup" && first?.type === "questionGroup" && emptyMaterial(first) && String(first.number ?? "") === (context.attrs.number.mode === "fixed" ? context.attrs.number.label : "")) reply.continuesPrevious = true;
            if (newSection) reply.continuesPrevious = false;
            const printed = importQuestionAnchors(transcript.markdown)[0];
            if (context?.type === "question" && context.attrs.number.mode === "fixed" && printed?.index === 0 && printed[1] !== context.attrs.number.label) reply.continuesPrevious = false;
            reply.blocks = reply.blocks.flatMap((value: any, at) => value.type === "questionGroup" && !value.number && !value.attrs && emptyMaterial(value) && Array.isArray(value.questions) && value.questions.length && !value.options?.length && value.answer === undefined && value.analysis === undefined && !(at === 0 && reply.continuesPrevious) ? value.questions : [value]);
            reply.warnings = [...transcript.warnings, ...reply.warnings];
            text = JSON.stringify({ ...reply, ignoredAssetIds: transcript.ignoredAssetIds ?? [], review: transcript.review });
          }
          const prepared = prepareReply(reply, unit, context, index);
          if (unit.page && nativeDecision) text = JSON.stringify({ ...JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")), nativeText: nativeDecision.useNative, nativeTextReason: nativeDecision.reason });
          const ignoredAssetIds = transcript?.ignoredAssetIds ?? (cached && pageImage ? JSON.parse(cached).ignoredAssetIds ?? [] : []);
          if (!Array.isArray(ignoredAssetIds) || ignoredAssetIds.some(id => !isMarginImage(unit, id))) throw new Error("略去的页边图像记录无效。");
          const coverage = checkCoverage(unit, prepared.blocks, ignoredAssetIds, index < input.units.length - 1, representedImportImageIdsFromBlocks(unit, reply.blocks));
          const detachedContinuation = gapBefore && reply.continuesPrevious;
          if (detachedContinuation) {
            const first = coverage.blocks.shift();
            if (first) coverage.blocks.unshift(...preserveImportFragment(first));
            reply.continuesPrevious = false;
            coverage.notices.push("前一页尚未完成转换，本页开头的续题片段已保留为正文，待核对归属。");
          }
          if (unit.page && !gapBefore && continueImportBlankGroup(context, coverage.blocks)) reply.continuesPrevious = true;
          if (unit.page && reply.continuesPrevious) reconcilePdfContinuation(context, coverage.blocks);
          const candidate: ChalkLeeDocument = { ...document, provenance: { ...document.provenance!, anchors: [] }, content: { type: "doc", content: coverage.blocks } };
          assertImportDocument(candidate, true);
          const availableAssets = new Set(prepared.assets.map(asset => asset.id));
          walk(candidate.content, node => {
            if (node.attrs?.assetId && !availableAssets.has(node.attrs.assetId)) throw new Error(`模型引用了不存在的素材：${node.attrs.assetId}`);
          });
          const combined = structuredClone(document.content.content);
          if (!appendImportBlocks(combined, coverage.blocks, reply.continuesPrevious && index > 0)) {
            throw new Error(`跨页续题结构不一致。上一部分结尾为 ${context?.type}，题号 ${JSON.stringify(context && "number" in context.attrs ? context.attrs.number : null)}。当前首块必须保持相同类型和题号；若是题组的新小题，应放进相同题组的 subQuestionList。`);
          }
          if (unit.page) assertQuestionFigures(combined.slice(segmentStart), index < input.units.length - 1 ? importContinuationTarget(combined) : undefined);
          walk(combined, node => {
            if (node.type !== "questionGroup") return;
            const labels = node.content.find((r: any) => r.type === "subQuestionList")?.content.filter((q: any) => q.type === "question" && q.attrs.number.mode === "fixed").map((q: any) => q.attrs.number.label) ?? [];
            if (new Set(labels).size !== labels.length) throw new Error("同一题组出现重复小题编号。请将续页的题干或选项接入已有编号小题，不要重新添加整组题号。");
          });
          if (index < input.units.length - 1) {
            const unfinished = importContinuationTarget(combined);
            const complete = combined.filter(block => block !== unfinished);
            if (complete.length) {
              try { assertImportDocument({ ...candidate, content: { type: "doc", content: complete } }); }
              catch (error) { throw new Error(`此前题组尚未完整接入小题或续页。请检查首块的continuesPrevious归属，不能留下空题组后继续新题。${(error as Error).message}`); }
            }
          }
          assertImportDocument({ ...candidate, content: { type: "doc", content: combined } }, index < input.units.length - 1);
          // Commit only after the reusable response is safely stored.
          if (!cached && transcript?.review?.completed !== false) await writeAtomic(cacheFile, text);
          document.content.content = combined;
          answerEntries.push(...prepared.answers.filter(entry => combined.some(block => block.type === "question" && block.attrs.id === entry.nodeId)));
          for (const asset of prepared.assets) assets.set(asset.id, asset);
          const nodeId = coverage.blocks[0]?.attrs.id;
          if (reply.continuesPrevious && index === 0) notices.push({ message: "原稿从续页内容开始，前半题未包含在本次转换中，请对照完整原稿核对。", page: unit.page, nodeId });
          notices.push(...[...reply.warnings, ...coverage.notices].map(message => ({ message, ...(unit.page ? { page: unit.page } : {}), nodeId })));
          if (prepared.assets.some(asset => asset.id.startsWith(`${unit.id}_crop_`))) notices.push({ message: "本页有从页面裁取的题图，请对照原稿检查图形边缘和标注是否完整。", page: unit.page, nodeId });
          walk(coverage.blocks, node => {
            if (node.attrs?.id) document.provenance!.anchors!.push({ nodeId: node.attrs.id, sourceId: "original", locator: unit.page ? { kind: "pdf", page: unit.page } : { kind: sourceFormat(input.sourcePath), note: unit.label } });
          });
          if (cached) cachedUnits++;
          const review = transcript?.review ?? (cached && pageImage ? JSON.parse(cached).review : undefined);
          if (review) reviews.push({ unit: unit.label, ...review });
          unitResults.push({ id: unit.id, label: unit.label, page: unit.page, status: "converted", ...(unit.page ? { recognition: nativeDecision?.useNative ? "native-text" as const : "visual" as const, recognitionReason: nativeDecision?.reason } : {}) });
          gapBefore = false;
          completed = true;
          break;
        } catch (error) {
          signal.throwIfAborted();
          if ((error as NodeJS.ErrnoException)?.code) throw error;
          previousError = error instanceof Error ? error.message : "结构不完整";
          rejectedReply = rawReply;
          cached = undefined;
          await writeAtomic(path.join(cacheDirectory, `rejected-${unit.id}.json`), JSON.stringify({ error: previousError, response: text.slice(0, 200000) }));
          if (attempt === 2) throw new ImportPageFailure(`${unit.label}的识别结果未通过校验：${previousError}`);
          progress({ sourcePath: input.sourcePath, completed: index, total: input.units.length, message: `正在重新识别${unit.label}（第 ${attempt + 2} 次）` });
        }
      }
      if (!completed) throw new ImportPageFailure(`${unit.label}转换未完成。`);
    } catch (error) {
      signal.throwIfAborted();
      if (!pageImage || !(error instanceof ImportPageFailure || error instanceof IncompleteImportReviewError)) throw error;
      // The last accepted fragment may need this page to become a valid question.
      // Preserve it as prose instead of guessing missing children or a figure.
      const previous = importContinuationTarget(document.content.content);
      if (previous) {
        try {
          assertImportDocument({ ...document, provenance: { ...document.provenance!, anchors: [] }, content: { type: "doc", content: [previous] } });
          assertQuestionFigures([previous]);
        } catch {
          const at = document.content.content.indexOf(previous);
          document.content.content.splice(at, 1, ...preserveImportFragment(previous));
          const answerAt = answerEntries.findIndex(entry => entry.nodeId === previous.attrs.id);
          if (answerAt >= 0) answerEntries.splice(answerAt, 1);
        }
        notices.push({ message: "后续页面未完成转换，请核对前一题末尾是否有续页内容；尚不完整的题组已保留为正文。", nodeId: previous.attrs.id, page: input.units[index - 1]?.page });
      }
      const fallback = preserveImportPage(unit, pageImage);
      if (document.content.content.length && document.content.content.at(-1)?.type !== "pageBreak") document.content.content.push({ type: "pageBreak", attrs: { id: `node_${randomUUID()}` } });
      document.content.content.push(...fallback.blocks);
      if (index < input.units.length - 1) document.content.content.push({ type: "pageBreak", attrs: { id: `node_${randomUUID()}` } });
      assets.set(fallback.asset.id, fallback.asset);
      const reason = error.message.split(credentials.apiKey).join("[已隐藏]").replace(/sk-[\w-]+/g, "[已隐藏]").slice(0, 600);
      notices.push({ message: `${unit.label}未完成可靠转换，已保留整页原图：${reason}`, page: unit.page, nodeId: fallback.nodeId });
      unitResults.push({ id: unit.id, label: unit.label, page: unit.page, status: "source-preserved", stage, reason, nodeId: fallback.nodeId, recognition: nativeDecision?.useNative ? "native-text" : "visual", recognitionReason: nativeDecision?.reason });
      walk(fallback.blocks, node => { if (node.attrs?.id) document.provenance!.anchors!.push({ nodeId: node.attrs.id, sourceId: "original", locator: { kind: "pdf", page: unit.page! } }); });
      if (error instanceof IncompleteImportReviewError && error.transcript.review) reviews.push({ unit: unit.label, ...error.transcript.review });
      segmentStart = document.content.content.length;
      gapBefore = true;
      progress({ sourcePath: input.sourcePath, completed: index + 1, total: input.units.length, message: `${unit.label}已保留原图待核对，继续处理后续页面` });
    }
  }
  signal.throwIfAborted();
  progress({ sourcePath: input.sourcePath, completed: input.units.length, total: input.units.length, message: "正在关联整份文档的答案和解析" });
  const isDraft = unitResults.some(unit => unit.status === "source-preserved");
  const answerResult = reconcileImportAnswers(document, answerEntries, isDraft);
  applyImportScores(document);
  notices.push(...answerResult.notices);
  return saveImportDocument(session, document, [...assets.values()], notices, {
    strategy: "staged-v1", status: isDraft ? "draft" : "converted", units: unitResults, structureModel: credentials.structureModel || credentials.model,
    ...(executionFingerprint ? { execution } : {}), calls, cachedUnits, reviews, answers: answerResult.report,
    ...(input.mathType || formulas.recognized || formulas.unresolved ? { formulas } : {})
  }, signal, progress);
}

/** Normalizes a converted document and builds its record, as saving does, without writing anything. */
export function finalizeImportDocument(
  session: Pick<Awaited<ReturnType<typeof prepareImportSession>>, "input" | "credentials" | "title" | "sourceName">,
  document: ChalkLeeDocument, assetInputs: ChalkLeeArchiveAssetInput[], notices: ImportNotice[], conversion: NonNullable<ImportRecord["conversion"]>
): { document: ChalkLeeDocument; assets: ChalkLeeArchiveAssetInput[]; notices: ImportNotice[]; record: ImportRecord } {
  const { input, credentials, title, sourceName } = session;
  // An unfinished conversion does not stand in for its original yet, so the original stays in the folder.
  if (conversion.status === "draft") document.provenance!.sources[0].coverage = "partial";
  placeJoinedOriginals(document, notices, conversion, input);
  if (input.part && input.pageCount) recordConvertedPart(document, document, input.part, input.pageCount, false, conversion.status !== "draft");
  // An unfinished whole-paper conversion says so in its banner and task; the paper itself stays clean.
  if (conversion.status === "draft" && conversion.strategy !== "autonomous-v1") {
    document.content.content.unshift(draftParagraph("部分页面还没转好，已在原位置保留原图，其余内容可编辑；继续转换后会更新这份文档。"));
  }
  const { ids, usedAssets, questionCount } = normalizeImportLayout(document, input);
  for (const notice of notices) if (notice.nodeId && !ids.has(notice.nodeId)) {
    const target = (conversion.answers?.links ?? []).find(link => link.sourceNodeId === notice.nodeId)?.questionNodeId;
    if (target) notice.nodeId = target;
    else delete notice.nodeId;
  }
  const record: ImportRecord = {
    documentId: document.id, sourceName, sourcePath: document.provenance!.sources[0].relativePath!,
    sourceHash: input.sourceHash, model: credentials.model, createdAt: document.metadata.createdAt,
    ...(input.earlierModels?.some(model => model !== credentials.model) ? { models: [...new Set([...input.earlierModels, credentials.model])] } : {}),
    ...(input.joined?.length ? { joined: input.joined.map(entry => ({ sourceName: path.basename(entry.sourcePath), sourcePath: entry.relativePath ?? path.basename(entry.sourcePath), sourceHash: entry.sourceHash })) } : {}),
    warnings: dedupeImportNotices(associateQuestionNotices(notices, document)), questionCount, unitCount: input.units.length,
    ...(input.part && input.pageCount ? { pages: { count: input.pageCount, parts: document.provenance!.sources[0].convertedParts ?? [] } } : {}),
    conversion
  };
  return { document, assets: assetInputs.filter(asset => usedAssets.has(asset.id)), notices, record };
}

/**
 * An answer file converted after its paper had its pages numbered on from the paper's. In the saved document each of
 * them is a page of the answer file itself: it is one of the document's originals, and what was read from its pages,
 * and what is said about them, points at it. Pages kept as their image keep their number among the units, which a
 * later run of the same two files numbers alike.
 */
export function placeJoinedOriginals(document: ChalkLeeDocument, notices: ImportNotice[], conversion: NonNullable<ImportRecord["conversion"]>, input: Pick<PreparedImport, "joined">): void {
  const sources = document.provenance!.sources;
  for (const [index, entry] of (input.joined ?? []).entries()) {
    const sourceId = `joined_${index + 1}`;
    // Finished again from a document that has it already, as when proofread, it is named once; what is new is placed.
    // It stands in for its file as far as the paper does for the paper's.
    const known = sources.find(source => source.id === sourceId);
    if (known) { if (sources[0].coverage) known.coverage = sources[0].coverage; else delete known.coverage; }
    else sources.push({ id: sourceId, type: sourceFormat(entry.sourcePath), fileName: path.basename(entry.sourcePath),
      relativePath: entry.relativePath ?? path.basename(entry.sourcePath), sha256: entry.sourceHash, ...(sources[0].coverage ? { coverage: sources[0].coverage } : {}) });
    if (!entry.firstPage || !entry.pageCount) continue;
    const local = (page: unknown) => typeof page === "number" && page >= entry.firstPage! && page < entry.firstPage! + entry.pageCount! ? page - entry.firstPage! + 1 : undefined;
    for (const anchor of document.provenance!.anchors ?? []) {
      const page = anchor.sourceId === "original" && anchor.locator?.kind === "pdf" ? local(anchor.locator.page) : undefined;
      if (page) { anchor.sourceId = sourceId; anchor.locator = { ...anchor.locator, page }; }
    }
    for (const place of [...notices, ...conversion.followUp?.items ?? []]) {
      const page = place.sourceId ? undefined : local(place.page);
      if (page) Object.assign(place, { page, sourceId });
    }
  }
}

export const dedupeImportNotices = (notices: ImportNotice[]) => notices.filter((notice, index, all) => all.findIndex(other => other.message === notice.message && other.page === notice.page && JSON.stringify(other.questionIds) === JSON.stringify(notice.questionIds)) === index);

/** A queued task can outlive the original's old path. Save beside its current content-matched file, not an earlier result. */
async function importOutputDirectory(root: string, input: PreparedImport): Promise<string> {
  const previousDirectory = path.dirname(input.retryOf ?? input.sourcePath);
  const original = await locateWorkspaceOriginal(root, input.sourcePath, input.sourceHash, previousDirectory);
  // When the teacher removed the original during conversion, the result stays at the last known location.
  return original ? path.dirname(original) : previousDirectory;
}

/** A few small pictures take a model seconds; the paper does not wait longer for its titles. */
const TITLE_PICTURES_MS = 60_000;

export async function saveImportDocument(
  session: Pick<Awaited<ReturnType<typeof prepareImportSession>>, "root" | "input" | "credentials" | "title" | "sourceName">,
  document: ChalkLeeDocument, assetInputs: ChalkLeeArchiveAssetInput[], notices: ImportNotice[], conversion: NonNullable<ImportRecord["conversion"]>,
  signal: AbortSignal, progress: (event: ImportProgress) => void, externalTags?: ExternalConversionTags, earlyTags?: EarlyTagging,
  checkDelivery?: (bytes: Uint8Array) => Promise<{ pageCount: number; issues: string[] }>
): Promise<ImportResult> {
  const { root, input, title, credentials } = session;
  const saving = Date.now();
  progress({ sourcePath: input.sourcePath, completed: input.units.length, total: input.units.length, message: "正在校验并保存可编辑文档" });
  if (conversion.status !== "draft" && !conversion.followUp?.service && !externalTags && credentials.apiKey) {
    const calls: ImportModelCall[] = [], patience = AbortSignal.any([signal, AbortSignal.timeout(TITLE_PICTURES_MS)]);
    // Left as pictures when the model cannot see or does not answer: nothing of the original is lost.
    await readTitlePictures(document, assetInputs, (instructions, prompt, images, abort) =>
      runImportAgent({ ...credentials, reasoningEffort: undefined, serviceThinking: false }, prompt, images, abort, instructions, call => calls.push(call), "title-pictures", "json"), patience)
      .catch((error: unknown) => { signal.throwIfAborted(); console.warn("[import] 读取图片标题失败", error instanceof Error ? error.message : error); });
    if (calls.length) conversion = { ...conversion, calls: [...conversion.calls, ...calls] };
  }
  const finalized = finalizeImportDocument(session, document, assetInputs, notices, conversion);
  // Types, difficulty and knowledge-point tags go on the delivered copy only. The initial version stays without
  // them, so a later proofread sees them as added after the draft and keeps them, as it keeps the teacher's.
  // They read only the text, so they are chosen while the figures are rendered again.
  const tagged = structuredClone(finalized.document);
  const taggingRun: Promise<{ value: ConversionTagging | null } | { error: unknown }> = conversion.status !== "draft" && !conversion.followUp?.service && (externalTags || credentials.apiKey) ? (async () => {
    progress({ sourcePath: input.sourcePath, completed: input.units.length, total: input.units.length, message: "正在标注题型、难度和标签" });
    const relativePath = path.relative(root, input.sourcePath).split(path.sep).join("/");
    return { value: externalTags ? await applyExternalConversionTags(root, tagged, relativePath, externalTags) : await tagConvertedQuestions(root, tagged, relativePath, credentials, signal, earlyTags) };
  })().catch(error => ({ error })) : (earlyTags?.cancel(), Promise.resolve({ value: null }));
  // The knowledge in a handout is marked on the same copy once its questions have their knowledge points, so the library
  // lists it named as they are. It reads only the outline, while the copy is tidied and its figures sharpened; a test
  // paper, holding none, is not asked about.
  const knowledgeCalls: ImportModelCall[] = [];
  // Knowledge and questions use the same workspace vocabulary.
  const knowledgeRun: Promise<{ value: KnowledgeMarkItem[] | null; subject?: { course: string | null; points: string[] } } | { error: unknown }> = conversion.status !== "draft" && !conversion.followUp?.service && !externalTags && credentials.apiKey
    ? taggingRun.then(async () => {
      if (!mayHoldKnowledge(tagged)) return { value: null };
      const thoughtless = { ...credentials, reasoningEffort: undefined, serviceThinking: false };
      // A 知识清单 has no questions to take points from: its subject's knowledge points name its knowledge instead.
      const subject = await knowledgeVocabulary(root, tagged, path.relative(root, input.sourcePath).split(path.sep).join("/"));
      return { subject, value: await findDocumentKnowledge(structuredClone(tagged), subject.tags,
        (instructions, prompt, abort) => runImportAgent(thoughtless, prompt, [], abort, instructions, call => knowledgeCalls.push(call), "knowledge", "json"), signal, subject.points) };
    }).catch((error: unknown) => ({ error }))
    : Promise.resolve({ value: null });
  // The teacher's 转换要求 tidy the same copy once it has its tags. Only the form changes, and the copy as it was
  // before stays a version, so the teacher can go back to it.
  const requirements = conversion.status !== "draft" && !conversion.followUp?.service && credentials.apiKey ? credentials.requirements?.trim() : undefined;
  const pictures = new Map(assetInputs.map(asset => [asset.id, asset]));
  const tidyRun = requirements ? taggingRun.then(async () => {
    const step = (message: string) => progress({ sourcePath: input.sourcePath, completed: input.units.length, total: input.units.length, message });
    step("正在按转换要求整理");
    const before = structuredClone(tagged);
    return { value: await tidyByRequirements(tagged, requirements, credentials, signal, {
      answering: () => step("正在按转换要求补答案"),
      picture: id => {
        const asset = pictures.get(id);
        return asset && /^image\//.test(asset.mediaType) ? { id, dataUrl: `data:${asset.mediaType};base64,${Buffer.from(asset.data).toString("base64")}`, widthPt: 0, heightPt: 0 } : undefined;
      }
    }), before };
  }).catch((error: unknown) => ({ error })) : Promise.resolve({ value: null });
  finalized.assets = await sharpenPdfFigures(input, finalized.assets, async () => new Uint8Array((await readConversionSource(root, input.sourceSnapshotPath ?? input.sourcePath, input.sourceHash)).bytes.data), signal);
  // Scans and photographs, drawn again where they can be, are kept as JPEG from here on: the first version, the
  // delivered paper and any later merge all see the same pictures.
  finalized.assets = await runConversionWork("compactPictures", [finalized.assets], signal);
  // What explains in it is set as knowledge below, so nothing else in it is taken for that later.
  const finished = conversion.status !== "draft" && !conversion.followUp?.service;
  if (finished) finalized.document.metadata = { ...finalized.document.metadata, knowledgeMarked: true };
  // Checked whole and packed, each time with the same pictures.
  const packed = (made: ChalkLeeDocument) => runConversionWork("archive", [made, finalized.assets], signal);
  const bytes = await packed(finalized.document);
  const taggingResult = await taggingRun;
  const tidyResult = await tidyRun;
  signal.throwIfAborted();
  let delivered = bytes, tagging: ConversionTagging | null = null, beforeTidy: Uint8Array | undefined;
  if ("error" in taggingResult) {
    if (externalTags) throw taggingResult.error; // A stale external reply must not silently lose the supplied tags.
    // They are a convenience: the paper is delivered without them.
    console.warn("[import] 标注题型、难度和标签失败", taggingResult.error instanceof Error ? taggingResult.error.message : taggingResult.error);
  } else if (taggingResult.value) {
    tagging = taggingResult.value;
    finalized.record.conversion = { ...finalized.record.conversion!, calls: [...finalized.record.conversion!.calls, ...tagging.calls], tags: { course: tagging.course, questions: tagging.tagged, ...(tagging.early !== undefined ? { early: tagging.early } : {}) } };
  }
  if ("error" in tidyResult) {
    // The paper is delivered as converted; the teacher can still ask ChalkLee AI to tidy it.
    console.warn("[import] 按转换要求整理失败", tidyResult.error instanceof Error ? tidyResult.error.message : tidyResult.error);
  } else if (tidyResult.value) {
    const { calls, ...outcome } = tidyResult.value;
    if (outcome.changed || outcome.answered) {
      try {
        delivered = await packed(tagged);
        beforeTidy = await packed(tidyResult.before);
        finalized.record.conversion = { ...finalized.record.conversion!, calls: [...finalized.record.conversion!.calls, ...calls], requirements: outcome };
      } catch (error) {
        // A tidied paper that does not hold together is not delivered; the paper as converted is.
        console.warn("[import] 按转换要求整理后的文档未通过校验", error instanceof Error ? error.message : error);
        Object.assign(tagged, tidyResult.before);
        beforeTidy = undefined;
      }
    } else finalized.record.conversion = { ...finalized.record.conversion!, calls: [...finalized.record.conversion!.calls, ...calls], requirements: outcome };
  }
  // A mathematics paper's letters and expressions typed as plain text are written as formulas, as its other formulas
  // are, and the units in its formulas upright, on the delivered copy; the first version keeps them as converted. A
  // paper naming no subject is told by its words, as converting by rules gives it none.
  let plainMath = 0;
  if (conversion.status !== "draft" && isMathematicsPaper(tagged, questionPaperSubject(tagged, path.relative(root, input.sourcePath).split(path.sep).join("/")))) {
    try {
      const math = await runConversionWork("plainMath", [tagged], signal);
      if (math) {
        delivered = await packed(math.document);
        Object.assign(tagged, math.document);
        plainMath = math.written;
        finalized.record.conversion = { ...finalized.record.conversion!, plainMath };
      }
    } catch (error) {
      signal.throwIfAborted();
      console.warn("[import] 字母和算式写成公式后的文档未通过校验", error instanceof Error ? error.message : error);
    }
  }
  // What explains becomes blocks of knowledge a teacher sees on the paper: as ChalkLee AI read the outline, or, where no
  // model was asked or its reply could not be used, as the headings and frames tell. The first version has the same
  // blocks, without their names and knowledge points, so a later conversion compares like with like.
  let initial = bytes, knowledgeMarked = false;
  let knowledgeTags: { subject: { course: string | null; points: string[] }; tags: string[] } | null = null;
  const knowledgeResult = await knowledgeRun;
  signal.throwIfAborted();
  if ("error" in knowledgeResult) console.warn("[import] 标出知识失败", knowledgeResult.error instanceof Error ? knowledgeResult.error.message : knowledgeResult.error);
  if (finished) {
    const found = "error" in knowledgeResult ? null : knowledgeResult.value;
    const items = found ?? knowledgeItemsByHeadings(tagged, path.relative(root, input.sourcePath).split(path.sep).join("/"));
    const before = structuredClone(tagged);
    Object.assign(tagged, withKnowledgeBlocks(tagged, items));
    try {
      delivered = await packed(tagged);
      const first = withKnowledgeBlocks(finalized.document, items, { marks: false });
      if (first.content.content.some(block => block.type === "box")) initial = await packed(first);
      knowledgeMarked = true;
      if (found && !("error" in knowledgeResult)) {
        if (knowledgeResult.subject) knowledgeTags = { subject: knowledgeResult.subject, tags: found.flatMap(item => item.tags ?? []) };
        finalized.record.conversion = { ...finalized.record.conversion!, calls: [...finalized.record.conversion!.calls, ...knowledgeCalls] };
      }
    } catch (error) {
      console.warn("[import] 标出知识后的文档未通过校验", error instanceof Error ? error.message : error);
      Object.assign(tagged, before);
      delivered = await packed(tagged);
    }
  }
  if (!plainMath && !knowledgeMarked && tagging && (tagging.tagged || tagging.typed || tagging.rated) && !beforeTidy) delivered = await packed(tagged);
  // The archive, including the final formulas and knowledge blocks, is what the teacher will open.
  if (checkDelivery && conversion.status !== "draft") {
    const checked = await checkDelivery(delivered).catch(error => {
      signal.throwIfAborted();
      console.warn("[import] 排版检查未完成", error instanceof Error ? error.message : error);
      return { pageCount: 0, issues: ["排版检查未完成，请打开文档核对。"] };
    });
    signal.throwIfAborted();
    const agent = finalized.record.conversion?.agent;
    if (agent) agent.previewPages = checked.pageCount;
    for (const message of new Set(checked.issues)) {
      if (finalized.record.warnings.some(item => item.message === message)) continue;
      finalized.record.warnings.push({ message });
      finalized.notices.push({ message });
    }
  }
  progress({ sourcePath: input.sourcePath, completed: input.units.length, total: input.units.length, stage: "saving", message: "正在保存文档" });
  finalized.record.conversion = { ...finalized.record.conversion!, timing: { ...finalized.record.conversion!.timing, saveMs: Date.now() - saving } };
  const directory = await importOutputDirectory(root, input);
  signal.throwIfAborted();
  const placeTags = async () => {
    if (tagging) await placeConversionTags(root, tagging).catch(error => console.warn("[import] 整理标签分组失败", error instanceof Error ? error.message : error));
    if (knowledgeTags) await placeKnowledgeTags(root, knowledgeTags.subject, knowledgeTags.tags).catch(error => console.warn("[import] 整理知识标签分组失败", error instanceof Error ? error.message : error));
  };
  const keepBeforeTidy = (file: string) => beforeTidy ? recordDocumentVersion(root, file, async () => beforeTidy!, "conversion", { label: "按转换要求整理前" }) : undefined;
  // Continuing a draft or converting a paper again updates its ChalkLee, so one paper stays one file.
  if (input.into) {
    const { applyConversion } = await import("./proofread");
    const part = input.part && input.pageCount ? { range: input.part, pageCount: input.pageCount } : undefined;
    const updated = await applyConversion(root, input.into, directory, { initial, delivered, notices: finalized.notices, record: finalized.record, ...(part ? { part } : {}) });
    // What tidying changed in a part is in the version kept before the part was added.
    if (updated) { if (!part) await keepBeforeTidy(updated.file.path); await placeTags(); return updated; }
    // On its own it would be a document with pages missing. Its pages stay recognized, so converting them again is quick.
    if (part) throw new Error(PART_TARGET_MISSING);
  }
  const historyDirectory = await importStorageDirectory(root, "history", finalized.document.id);
  await writeAtomic(path.join(historyDirectory, "initial.chalklee"), initial);
  await writeAtomic(path.join(historyDirectory, "import.json"), JSON.stringify(finalized.record, null, 2));
  signal.throwIfAborted();
  // The state of a conversion shows in its banner and task, not in the file name.
  const file = await createImportCopy(root, directory, title, delivered);
  await keepBeforeTidy(file.path);
  await placeTags();
  return { file, record: finalized.record };
}

export async function createImportCopy(root: string, directory: string, title: string, bytes: Uint8Array): Promise<WorkspaceFileNode> {
  for (let index = 0; index < 1000; index++) {
    const name = index === 0 ? title : `${title}（转换 ${index + 1}）`;
    try { return await createWorkspaceChalkLee(root, directory, name, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer); }
    catch (error) { if (!(error instanceof Error) || !error.message.startsWith("已存在名为")) throw error; }
  }
  throw new Error("同名转换副本过多，请调整原稿名称后重试。");
}

export async function readImportHistory(root: string, documentPath: string): Promise<ImportHistory | null> {
  const bytes = await readWorkspaceDocument(root, documentPath);
  const archive = await readChalkLeeArchive(bytes.data);
  const history = await readPaperImportRecord(root, documentPath, archive.document.id);
  if (history) history.record.warnings = associateQuestionNotices(history.record.warnings, archive.document);
  return history;
}

export async function readPaperImportRecord(root: string, documentPath: string, documentId: string): Promise<ImportHistory | null> {
  if (!/^document_[\da-f-]{36}$/.test(documentId)) return null;
  let directory: string;
  try { directory = await resolveStorageDirectory(root, ["history", documentId], false); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  let record: ImportRecord;
  try { record = JSON.parse(await readFile(path.join(directory, "import.json"), "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  const source = await importHistorySource(root, documentPath, record);
  const editedSource = source ? undefined : await editedMarkdownSource(root, record);
  // The answer files converted with it, each where its content now is.
  const joined = await Promise.all((record.joined ?? []).map(async entry => await importHistorySource(root, documentPath, { ...record, ...entry }).catch(() => undefined) ?? null));
  return { record, ...(source ? { source } : {}), ...(editedSource ? { editedSource } : {}), ...(joined.length ? { joined } : {}) };
}

/** A note converted from is still the teacher's note after editing; an original changed is a different file. */
async function editedMarkdownSource(root: string, record: ImportRecord): Promise<WorkspaceFileNode | undefined> {
  if (sourceFormat(record.sourcePath) !== "markdown" || record.sourcePath.startsWith(".chalklee/")) return undefined;
  try {
    const realRoot = await realpath(root), found = await realpath(path.join(realRoot, record.sourcePath));
    assertInsideRoot(realRoot, found);
    const info = await stat(found);
    if (!info.isFile()) return undefined;
    return { kind: "file", id: `file:${found}`, fileId: found, name: path.basename(found), path: found, extension: documentKind(found)!, size: info.size, modifiedAt: info.mtimeMs, status: "unparsed" };
  } catch { return undefined; }
}

/**
 * The original a conversion record points to: the file at the recorded path or beside the document with the same
 * content, else the copy an earlier version of ChalkLee kept. Undefined once the original was changed or removed.
 */
async function importHistorySource(root: string, documentPath: string, record: ImportRecord): Promise<WorkspaceFileNode | undefined> {
  const recorded = path.join(await realpath(root), record.sourcePath);
  let found = await locateWorkspaceOriginal(root, recorded, record.sourceHash, path.dirname(await realpath(documentPath)), false), kept = false;
  if (!found && record.sourcePath.startsWith(".chalklee/sources/")) {
    try {
      found = await realpath(recorded); kept = true;
      assertInsideRoot(await realpath(root), found);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; found = null; }
  }
  if (!found) return undefined;
  const info = await stat(found);
  return { kind: "file", id: `file:${found}`, fileId: found, name: kept ? record.sourceName : path.basename(found),
    path: found, extension: documentKind(found)!, size: info.size, modifiedAt: info.mtimeMs, status: "unparsed" };
}
