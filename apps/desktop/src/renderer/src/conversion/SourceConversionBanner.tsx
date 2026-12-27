import { canSkipConversion, documentKindLabel, isLatexKind, isMarkdownKind } from "../../../shared/document/kinds";
import { useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowRight, Check, ChevronDown, Clock3, LoaderCircle } from "lucide-react";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { isKeptOriginal, sameWorkspaceDirectory } from "../../../shared/workspace/paths";
import { conversionActivity, conversionIdleText, conversionIsActive, conversionIsRunning, conversionNextStep, conversionPages, conversionPagesText, conversionStatusText, conversionUnfinished, proofreadPending, type ConversionPartRequest, type ConversionTask, type StartConversionRequest, conversionFollowUp, conversionServiceText, conversionStoppedByService } from "../../../shared/conversion/tasks";
import { DocumentFileIcon } from "../ui/DocumentFileIcon";
import { LONG_ORIGINAL_PAGES, MAX_CONVERSION_BYTES, MAX_PART_PAGES, pageRangesText, remainingPages, SHORT_ORIGINAL_PAGES } from "../../../shared/conversion/parts";
import { ConvertPartButton } from "./ConversionParts";
import { ServiceSteps, type ConversionFallback } from "./ServiceSteps";
import { outOfBalance, type TopUpPlace } from "./topUp";
import { useConversionClock } from "./hooks";
import { EXTERNAL, ExternalHandOffButton, handOffErrorText as errorText, useExternalHandOff, type ExternalConnection } from "./ExternalHandOff";
import { AnswerLinkButton, type AnswerSelection } from "./AnswerLinks";
import type { ConversionItem } from "../../../shared/conversion/answerConversions";
import { AppSelect } from "../ui/AppSelect";

export { externalConnectionOf, type ExternalConnection } from "./ExternalHandOff";

const CONVERSION_METHOD_LABELS = {
  ai: "用 ChalkLee AI 转换",
  external: "交给外部 AI 应用",
  rules: "按规则转换"
};
type ConversionMethodChoice = keyof typeof CONVERSION_METHOD_LABELS;

export function SourceConversionBanner({ file, answerItem, onAnswers, task, pageCount = 0, scanned = false, ocrMissing = false, askPart = false, onPartAsked, resultAvailable = true, disabled, conversionModel, conversionModelId, caution, topUp, fallback, onSetUpOcr, onStart, onResume, onStop, onProofread, onSkipProofread, onOpenResult, onOpenDocument, onCheckConnection, onCopyInstruction, onEnableConnection, onSetUpAgent, onChooseModel, onSetConversionNeeded, onPreviewRules }: {
  answerItem?: ConversionItem; onAnswers?(selection: AnswerSelection): void;
  file: WorkspaceFileNode; task?: ConversionTask; disabled: boolean;
  /** How many pages the PDF on show has; 0 until it is known. */
  pageCount?: number;
  /** Most of the PDF's pages are scans, read as pictures. */
  scanned?: boolean;
  /** Scans would be read by the conversion model itself: no OCR is set up. */
  ocrMissing?: boolean;
  /** Opens the settings where OCR is chosen. */
  onSetUpOcr?(): void;
  /** Where the conversion model's balance is topped up, for the services whose console ChalkLee knows. */
  topUp?: TopUpPlace;
  /** Another model added in settings, to go on with when the balance of this one runs out. */
  fallback?: ConversionFallback;
  /** The teacher chose 先转一部分 elsewhere, so the banner asks which pages. */
  askPart?: boolean;
  onPartAsked?(): void;
  /** From a workspace scan after this task ended; history alone does not prove its result is usable. */
  resultAvailable?: boolean;
  /** The model the built-in conversion uses; absent until one is set up. */
  conversionModel?: string;
  /** That model's id, to tell whether a conversion that keeps stopping would now run on another one. */
  conversionModelId?: string;
  /** What to know before converting with that model, where it is slow or its allowance small. */
  caution?: string;
  onStart(request: StartConversionRequest): Promise<void>;
  onResume(id: string): Promise<void>;
  onStop(id: string): Promise<void>;
  /** Proofreads the finished first draft against the original, or keeps it as it is. */
  onProofread(id: string): Promise<void>;
  onSkipProofread(id: string): Promise<void>;
  onOpenResult(task: ConversionTask): void;
  /** Opens a ChalkLee this original was converted to earlier, when no task records it. */
  onOpenDocument(path: string): void;
  /** Whether an outside AI app could reach ChalkLee now; asked before copying. */
  onCheckConnection(): Promise<ExternalConnection>;
  /** Copies a sentence for the person's own AI app, which converts through ChalkLee MCP. */
  onCopyInstruction(resume: boolean): Promise<void>;
  /** Turns the MCP connection on, when the person agrees to before copying. */
  onEnableConnection(): Promise<ExternalConnection>;
  /** Opens the MCP settings that explain connecting an AI app. */
  onSetUpAgent(): void;
  /** Opens the model settings, when the balance, the Key or the model itself is what stopped a conversion. */
  onChooseModel(): void;
  /** Keeps an original for reading, out of conversion counts and batches (`needed` false), or brings it back. */
  onSetConversionNeeded?(needed: boolean): Promise<void>;
  /** Opens the marker preview. Its AI fallback changes only this original's button. */
  /** `into`: the ChalkLee converted by the rules before, which the markers are changed for. */
  onPreviewRules(useAi: () => void, into?: string): void;
}) {
  const isPdf = file.extension === "pdf", note = isMarkdownKind(file.extension);
  const preferRules = file.extension === "wsd" || note || isLatexKind(file.extension);
  // Each original mounts its own banner. A choice here never changes the next original's default.
  const [method, setMethod] = useState<ConversionMethodChoice>(preferRules ? "rules" : "ai");
  // Choosing ChalkLee AI under the arrow for a long PDF asks which pages, as its button does.
  const [partsAsked, setPartsAsked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const active = !!task && conversionIsActive(task);
  const agent = task?.agent;
  // An agent's interrupted session can still be picked up where it stopped.
  const resumeAgent = !!agent && task?.status === "interrupted";
  const external = useExternalHandOff({ onCheckConnection, onCopyInstruction: () => onCopyInstruction(resumeAgent), onEnableConnection, onSetUpAgent }, setError);
  // Where to paste stays in view until something else happens here; only the button's check is brief.
  const { handedOff, setHandedOff } = external;
  useEffect(() => setHandedOff(false), [task?.status, task?.agent, setHandedOff]);
  const now = useConversionClock(active);
  const activity = task ? conversionActivity(task, now) : undefined;
  // A first draft waiting for the teacher, or one whose proofread stopped, is a usable result too.
  const awaiting = !!task && proofreadPending(task);
  const proofreading = task?.phase === "proofread";
  const settled = !!task && (["completed", "draft", "drafted"].includes(task.status) || awaiting);
  const linkedResult = resultAvailable && !!task?.result && (isKeptOriginal(file.path) || sameWorkspaceDirectory(file.path, task.result.file.path));
  const unavailableResult = !!task?.result && settled && !linkedResult;
  const hasResult = !!task?.result && settled && linkedResult;
  // Handed over because the model could not be used: there is a document to look at, but the conversion is not done.
  const stopped = hasResult && conversionStoppedByService(task);
  // Told the same way whether the run left a document or nothing at all.
  const unfinished = task && task.phase !== "proofread" && (task.status === "failed" || hasResult && task.status === "draft") ? conversionUnfinished(task) : undefined;
  // ChalkLee AI stopped for its model and saved a document: an outside app goes on from that document. Offered with what
  // puts the model right (ServiceSteps), not where the conversion only paused for using far more than usual.
  const relay = !agent && !task?.part && (stopped || hasResult && task.status === "draft" && !!unfinished?.service);
  // Converted before any task this window remembers (another computer, or records cleared): open it rather than convert again.
  const existing = !task || unavailableResult ? file.convertedTo?.find(result => sameWorkspaceDirectory(file.path, result)) : undefined;
  // Converted before the teacher changed this file: the ChalkLee shows the earlier content, so it is not offered as new work.
  const earlier = !task && !existing ? file.earlierConversions?.find(result => sameWorkspaceDirectory(file.path, result)) : undefined;
  // The copy kept at conversion, shown when the teacher's own file was changed or left the workspace.
  const kept = (!task || unavailableResult) && isKeptOriginal(file.path);
  // Kept for reading, such as a textbook: nothing to convert until the teacher says otherwise.
  const notNeeded = !task && !existing && !earlier && !kept && !!file.noConversion;
  // How far converting in parts has got: from its task, or from the document itself once the task is no longer remembered.
  const partly = !existing && file.partConversion && sameWorkspaceDirectory(file.path, file.partConversion.path) ? file.partConversion : undefined;
  const pages = hasResult && task.status === "completed" ? conversionPages(task)
    : !task && partly ? { count: partly.count, parts: partly.parts, left: remainingPages(partly.count, partly.parts) } : undefined;
  const inParts = !!pages?.left.length;
  const needsSplit = isPdf && file.size > MAX_CONVERSION_BYTES && !active && !hasResult && !inParts && !kept && !notNeeded;
  // A long PDF is first tried on a few pages. One too long to convert at once can only be converted in parts.
  const tooLong = isPdf && pageCount > MAX_PART_PAGES;
  const partsFirst = isPdf && (askPart || !answerItem?.joined && pageCount > LONG_ORIGINAL_PAGES);
  // A long scan read page by page by the model takes several times as long as with OCR: suggested where its pages are chosen.
  const suggestOcr = isPdf && scanned && ocrMissing && !!conversionModel && pageCount > LONG_ORIGINAL_PAGES;
  // An outside app can't continue a document begun in parts. If that result is gone, it can start over with the whole PDF.
  const externalPossible = !tooLong && (!task?.part || unavailableResult);
  const rulesPossible = !tooLong && !(isPdf && scanned);
  const offered = askPart ? "ai" : method === "rules" && rulesPossible ? "rules" : method === "external" && externalPossible ? "external" : "ai";
  // Said before converting with ChalkLee AI, except for a PDF known to be short. A Word original's pages are not known.
  const warned = offered === "ai" && conversionModel && (isPdf ? pageCount > SHORT_ORIGINAL_PAGES : true) ? caution : undefined;
  const status = error ? "暂时无法转换"
    : unavailableResult ? existing ? "已转换为 ChalkLee" : "转换结果不可用"
    : task ? conversionIsRunning(task) && task.status !== "stopping" ? proofreading ? "ChalkLee AI 正在校对" : task.method === "rules" ? "正在按规则转换" : agent ? "外部 AI 正在转换" : "ChalkLee AI 正在转换" : conversionStatusText(task)
    : submitting ? "正在开始转换" : inParts ? `已转换第 ${pageRangesText(pages!.parts)} 页` : existing ? "已转换为 ChalkLee" : earlier ? "转换后改过的原稿" : kept ? "转换时的原稿" : note ? "Markdown 文档" : `${documentKindLabel(file.extension)} 原稿`;
  const pasteTo = resumeAgent ? "粘贴到任意已连接的外部 AI 应用中发送" : `粘贴到 WorkBuddy 等${EXTERNAL}中发送`;
  const description = error || (needsSplit ? "原稿超过 100 MB，请在目录中右键拆分后再转换"
    : handedOff ? `已复制，${pasteTo}${resumeAgent ? "，从中断处接着转换" : relay ? "，接着转换没转好的部分" : "，进度会显示在这里"}`
    : active && agent ? [`进度在${EXTERNAL}中查看`, conversionIdleText(task, now)].filter(Boolean).join("，")
    : task?.status === "queued" ? "前面的转换完成后开始，可切换文档"
    : task?.status === "stopping" ? proofreading ? "初稿保持不变，可稍后继续校对" : "已完成的部分会保留，可稍后继续转换"
    : unavailableResult && !existing ? "ChalkLee 已被删除、移到别处或无法读取，原稿保留"
    : activity ? `${activity.step}，${activity.time}`
    : active || submitting ? "可切换文档，转换在后台继续" : inParts ? conversionPagesText(pages!, task?.paused) : unfinished?.detail || task?.error || (hasResult
    ? task?.status === "drafted" ? "打开看看是否够用；需要时让 AI 对照原稿校对"
    : awaiting ? "初稿保持不变，可以继续校对，或不校对直接使用"
    : stopped ? conversionServiceText(conversionFollowUp(task)!)
    : "打开 ChalkLee 编辑题目、公式和排版，原稿保留"
    : existing ? "原稿保留；重新转换会更新这份 ChalkLee，你改过的内容保留"
    : earlier ? "ChalkLee 按改动前的内容转换；重新转换会更新它，你改过的内容保留"
    : kept ? "原文件已更改或移出工作区，这是转换时保存的副本，仅供对照"
    : notNeeded ? "不需要转换，只用来阅读"
    : warned ? warned
    : partsFirst && pageCount ? `共 ${pageCount} 页，可以先转几页看看效果`
    : file.extension === "wsd" ? "按内容重新排版，转换后请核对公式和插图"
    : note ? "转换为 ChalkLee 后可排版、打印，这份 Markdown 保留"
    : "转换为 ChalkLee 后可编辑题目、公式和排版，原稿保留"));
  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setSubmitting(true); setError(""); setHandedOff(false);
    try { await action(); }
    catch (cause) { if (mounted.current) setError(errorText(cause, "转换未能启动，请重试。")); }
    finally { pending.current = false; if (mounted.current) setSubmitting(false); }
  };
  // Marking is not a conversion: the banner says nothing about starting one while it saves.
  const mark = (needed: boolean) => {
    if (pending.current || !onSetConversionNeeded) return;
    pending.current = true; setError("");
    onSetConversionNeeded(needed).catch(cause => { if (mounted.current) setError(errorText(cause, "未能保存，请重试。")); })
      .finally(() => { pending.current = false; });
  };
  const handOff = () => void external.handOff();
  const startPart = async (part: ConversionPartRequest) => {
    if (pending.current) return;
    pending.current = true; setSubmitting(true); setError(""); setHandedOff(false);
    try { await onStart({ sourcePath: file.path, expectedModifiedAt: file.modifiedAt, priority: true, part, ...(!task && partly ? { into: partly.path } : {}) }); }
    finally { pending.current = false; if (mounted.current) setSubmitting(false); }
  };
  const startAi = () => void run(() => onStart({
    sourcePath: file.path, expectedModifiedAt: file.modifiedAt, priority: true,
    ...(task || unavailableResult ? { force: true } : {})
  }));
  const previewRules = () => {
    setHandedOff(false);
    onPreviewRules(() => setMethod("ai"));
  };
  const choose = (value: string) => {
    if (value !== "rules" && value !== "external" && value !== "ai") return;
    setMethod(value);
    if (value === "rules") previewRules();
    else if (value === "external") handOff();
    else if (partsFirst || tooLong) setPartsAsked(true);
    else startAi();
  };
  const builtIn = conversionModel ? `ChalkLee AI 用“${conversionModel}”识别题目、公式和排版，可在“设置 → ChalkLee AI”中更换` : "需要先接上 AI 大模型，点击后打开设置";
  const done = !active && !submitting && !error && !unfinished && !stopped && !(inParts && task?.paused) && (hasResult || !!existing || inParts);
  const nextStep = task && unfinished ? conversionNextStep(task, unfinished, conversionModelId) : "continue";
  // In the slot of another model to go on with, when none is at hand: what ChalkLee AI converted goes along.
  const relayButton = relay ? <ExternalHandOffButton handOff={external} disabled={disabled || submitting}
    title={`复制一句指令，到 WorkBuddy、Codex 等${EXTERNAL}中粘贴发送；它用自己的模型接着转换没转好的部分，已转好的不重做，结果写回这份 ChalkLee`} /> : undefined;
  // The steps fill the line, so leaving the page is said on hover; they change every minute, so screen readers are not told each one.
  const hint = activity ? `${description}\n可切换文档，${proofreading ? "校对" : "转换"}在后台继续` : description;
  return <div className={`source-conversion-banner${active || submitting ? " is-running" : ""}${error || unfinished || stopped || task?.status === "failed" ? " has-error" : ""}${done ? " is-done" : ""}${activity?.stalled ? " is-stalled" : ""}${handedOff && !active && !error ? " is-handed-off" : ""}`} aria-label="文档转换">
    <span className="source-conversion-symbol" aria-hidden="true">{active || submitting ? task?.status === "queued" ? <Clock3 size={18} /> : activity?.stalled ? <AlertCircle size={18} /> : <LoaderCircle size={18} className="ai-import-spinner" /> : error || unfinished || stopped || task?.status === "failed" ? <AlertCircle size={18} /> : done ? <Check size={18} /> : <DocumentFileIcon kind={file.extension} size={20} />}</span>
    <div className="source-conversion-copy" role="status">
      <strong title={status}>{status}</strong>
      <span className="source-conversion-detail"><span title={hint} aria-live={activity ? "off" : undefined}>{description}</span>
        {/* Without a known app the instruction may have nowhere to go yet. */}
        {handedOff && !error ? <button type="button" className="source-conversion-link" onClick={onSetUpAgent}>如何接入</button> : null}
      </span>
    </div>
    <div className="source-conversion-actions">
      {active ? <button type="button" disabled={submitting || ["saving", "stopping"].includes(task.status)} onClick={() => void run(() => onStop(task.id))}>{task.status === "queued" ? "取消等待" : proofreading ? "停止校对" : "停止转换"}</button>
        : hasResult && task.status === "draft" ? <>
          {nextStep === "settings" ? <ServiceSteps reason={unfinished!.detail} topUp={topUp} fallback={fallback && task && { name: fallback.name, onContinue: () => void run(() => fallback.continue(task.id)) }} external={relayButton} busy={disabled || submitting} continueLabel="继续转换" onContinue={() => void run(() => onResume(task.id))} onChooseModel={onChooseModel} />
            // Continuing is the one thing to do at first; what is done becomes a way out once it keeps stopping.
            : unfinished?.stuck && unfinished.usable ? <button type="button" onClick={() => onOpenResult(task)}>先用已转好的部分</button> : null}
          {nextStep === "settings" ? null : nextStep === "continue" ? <button type="button" className="primary" disabled={disabled || submitting} title={builtIn} onClick={() => void run(() => onResume(task.id))}>{submitting ? "正在开始" : agent ? "改用 ChalkLee AI 转换" : "继续转换"}</button>
            : <button type="button" className="primary" onClick={onChooseModel}>{nextStep === "model" ? "换个模型转换" : "打开模型设置"}<ArrowRight size={14} aria-hidden="true" /></button>}
        </>
        : inParts ? <>
          {task?.part ? <button type="button" disabled={disabled || submitting} title={`${builtIn}；你改过的内容保留`}
            onClick={() => void run(() => onStart({ sourcePath: file.path, expectedModifiedAt: file.modifiedAt, priority: true, part: { from: task.part!.from, to: task.part!.to } }))}>重转这部分</button> : null}
          <button type="button" onClick={() => task ? onOpenResult(task) : onOpenDocument(partly!.path)}>打开 ChalkLee</button>
          {task?.paused && outOfBalance(task.paused) && topUp ? <button type="button" onClick={() => window.open(topUp.url, "_blank", "noopener")}>{topUp.label}</button> : null}
          <ConvertPartButton label="接着转" primary pageCount={pages!.count} converted={pages!.parts} disabled={disabled || submitting} title={builtIn} suggestOcr={suggestOcr} onSetUpOcr={onSetUpOcr} onStart={startPart} />
        </>
        : hasResult ? <>
          {awaiting ? <>
            <button type="button" disabled={submitting} title="直接使用这份初稿，与校对完成后一样" onClick={() => void run(() => onSkipProofread(task.id))}>不校对</button>
            <button type="button" disabled={submitting} title="AI 逐页对照原稿找出差异并直接修改 ChalkLee；修改前的内容保存在版本历史中" onClick={() => void run(() => onProofread(task.id))}>{task.status === "drafted" ? "ChalkLee AI 校对" : "继续校对"}</button>
          </> : null}
          {stopped ? <>
            <button type="button" onClick={() => onOpenResult(task)}>打开 ChalkLee</button>
            <ServiceSteps reason={conversionFollowUp(task)!.service!} topUp={topUp} fallback={fallback && task && { name: fallback.name, onContinue: () => void run(() => fallback.continue(task.id)) }} external={relayButton} busy={disabled || submitting} continueLabel="继续转换" onContinue={() => void run(() => onResume(task.id))} onChooseModel={onChooseModel} />
          </> : <>
            {task.method === "rules" && !awaiting ? <button type="button" disabled={disabled || submitting} title="改标记，看过识别结果再重新转换；更新的是这份 ChalkLee，你改过的内容保留"
              onClick={() => onPreviewRules(() => {}, task.result!.file.path)}>调整标记</button> : null}
            <button type="button" className="primary" onClick={() => onOpenResult(task)}>打开 ChalkLee<ArrowRight size={14} aria-hidden="true" /></button>
          </>}
        </>
        : (existing || earlier) && !submitting ? <>
          {!needsSplit && <button type="button" disabled={disabled} title={`用 ChalkLee AI 再转换一次并更新这份 ChalkLee${conversionModel ? `（${conversionModel}）` : ""}；你改过的内容保留，更新前的内容保存在版本历史中`}
            onClick={() => void run(() => onStart({ sourcePath: file.path, expectedModifiedAt: file.modifiedAt, force: true, priority: true, into: (existing ?? earlier)! }))}>重新转换</button>}
          <button type="button" className="primary" onClick={() => onOpenDocument((existing ?? earlier)!)}>打开 ChalkLee<ArrowRight size={14} aria-hidden="true" /></button>
        </>
        : kept ? null
        : notNeeded ? onSetConversionNeeded ? <button type="button" disabled={disabled} title="重新计入待转换的原稿，之后可以转换"
            onClick={() => mark(true)}>需要转换</button> : null
        : <>
          {answerItem && onAnswers && !needsSplit && !tooLong && !partly && (!task || unavailableResult || task.method === "rules") ?
            <AnswerLinkButton item={answerItem} onOpen={onAnswers} disabled={disabled || submitting} /> : null}
          {/* A note whose ChalkLee is gone may go back to being a note. */}
          {onSetConversionNeeded && (!task || task.method === "rules" || (note && unavailableResult)) && (canSkipConversion(file.extension) || note) ? <button type="button" className="is-quiet" disabled={disabled || submitting}
            title={note ? "只在这里编辑，不转换为 ChalkLee；以后仍可转换" : "课本等只用来阅读的原稿：不计入待转换的原稿，也不参加批量转换；以后仍可转换"}
            onClick={() => mark(false)}>不需要转换</button> : null}
          {/* Nothing converted yet, or the rules could not: any of the three ways may be chosen. */}
          {needsSplit ? null : !task || unavailableResult || task.method === "rules" ? <span className="source-conversion-split" data-rules={rulesPossible} data-external={externalPossible}>
            {offered === "rules" ? <button type="button" className="primary" disabled={disabled || submitting}
                title="先查看题号和标记的识别结果，再在本机转换，不用 AI"
                onClick={previewRules}>{CONVERSION_METHOD_LABELS.rules}</button>
              : offered === "external" ? <ExternalHandOffButton handOff={external} primary disabled={disabled || submitting} label={CONVERSION_METHOD_LABELS.external}
                title={`复制一句转换指令，到 WorkBuddy、Codex 等${EXTERNAL}中粘贴发送；它用自己的模型转换，结果保存在这个工作区`} />
              : partsFirst || tooLong ? <ConvertPartButton label={askPart || pageCount > LONG_ORIGINAL_PAGES ? "先转一部分" : CONVERSION_METHOD_LABELS.ai} primary pageCount={pageCount} disabled={disabled || submitting || !pageCount} title={builtIn}
                startOpen={(askPart || partsAsked) && pageCount > 0} suggestOcr={suggestOcr} onSetUpOcr={onSetUpOcr} onStart={startPart} onClose={() => { setPartsAsked(false); onPartAsked?.(); }} />
              : <button type="button" className="primary" disabled={disabled || submitting} title={builtIn} onClick={startAi}>{submitting ? "正在开始" : unavailableResult ? "重新转换" : CONVERSION_METHOD_LABELS.ai}</button>}
            <AppSelect className="source-conversion-method" label="转换方式" title="选择转换方式" value={offered} menuWidth="fit" menuAlign="end" disabled={disabled || submitting}
              triggerIcon={<ChevronDown size={14} />} options={[
                { value: "ai", label: CONVERSION_METHOD_LABELS.ai, action: true },
                { value: "external", label: CONVERSION_METHOD_LABELS.external, action: true, disabled: !externalPossible },
                { value: "rules", label: `${CONVERSION_METHOD_LABELS.rules}（不用 AI）`, action: true, disabled: !rulesPossible,
                  title: isPdf && scanned ? "扫描件的文字不能直接读取，请用 ChalkLee AI 转换" : undefined }
              ]} onChange={choose} />
          </span> : <>
            {!externalPossible ? null : <ExternalHandOffButton handOff={external} disabled={disabled || submitting}
              title={resumeAgent ? "将已保存的进度交给任意已连接的外部 AI 应用接着转换" : `复制一句转换指令，到 WorkBuddy、Codex 等${EXTERNAL}中粘贴发送；它用自己的模型转换，结果保存在这个工作区`} />}
            {/* Stopped before anything was handed over, for the balance, the Key or the model: what puts it right, then continuing. */}
            {!agent && unfinished?.service && nextStep === "settings" ? <ServiceSteps reason={unfinished.detail} topUp={topUp} fallback={fallback && task && { name: fallback.name, onContinue: () => void run(() => fallback.continue(task.id)) }} busy={disabled || submitting} continueLabel="继续转换" onContinue={() => void run(() => onResume(task.id))} onChooseModel={onChooseModel} />
            : tooLong && !task.part
              ? <ConvertPartButton label="先转一部分" primary pageCount={pageCount} disabled={disabled || submitting || !pageCount} title={builtIn}
                startOpen={askPart && pageCount > 0} suggestOcr={suggestOcr} onSetUpOcr={onSetUpOcr} onStart={startPart} onClose={onPartAsked} />
              : <button type="button" className={nextStep === "continue" ? "primary" : undefined} disabled={disabled || submitting} title={builtIn}
              onClick={() => void run(() => onResume(task.id))}>
              {submitting ? "正在开始" : agent ? "改用 ChalkLee AI 转换" : "继续转换"}
            </button>}
            {nextStep === "continue" || !agent && unfinished?.service && nextStep === "settings" ? null : <button type="button" className="primary" onClick={onChooseModel}>{nextStep === "model" ? "换个模型转换" : "打开模型设置"}<ArrowRight size={14} aria-hidden="true" /></button>}
          </>}
        </>}
    </div>
    {external.prompt}
  </div>;
}
