import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Check, ChevronRight, FileClock, FileText, Info, ListOrdered, LoaderCircle, X, ListChecks } from "lucide-react";
import type { ImportHistory } from "../../../shared/conversion/types";
import { doubaoResumeHint } from "../../../shared/conversion/failure";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { conversionMethodText, conversionOcrUse, type StartConversionRequest } from "../../../shared/conversion/tasks";
import { sourceFormat } from "../../../shared/document/kinds";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "操作失败，请重试。").replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");

export function ImportDialog({ title, heading, children, className = "", initialFocus, onClose }: {
  title: string; heading?: ReactNode; children: ReactNode; className?: string; initialFocus?: string; onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>(initialFocus ?? "input, button")?.focus();
    return () => { if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, []);
  return <div className="chalklee-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={ref} className={`ai-import-dialog ${className}`} role="dialog" aria-modal="true" aria-label={title} onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
      if (event.key === "Tab") {
        const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]') ?? []);
        // The dialog may initially focus a heading outside the tab order.
        const atStart = document.activeElement === items[0] || (event.target as HTMLElement).tabIndex < 0;
        const target = event.shiftKey && atStart ? items.at(-1) : !event.shiftKey && document.activeElement === items.at(-1) ? items[0] : null;
        if (target) { event.preventDefault(); target.focus(); }
      }
    }}>
      <header>{heading ?? <strong>{title}</strong>}<button type="button" aria-label="关闭" onClick={onClose}><X size={17} /></button></header>
      {children}
    </div>
  </div>;
}

/** ChalkLee keeps no copy of an original, so it is gone for good once changed or removed. */
const SOURCE_GONE = "原稿已改动或不在工作区";

export function SingleImportControls({ host, file, disabled, history, historyError, placesLeft = 0, recordRequests = 0, onAdjustRules, onUseRules, onOpenSource, onShowPlaces, onStart }: {
  host: HTMLElement | null;
  /** Counts the requests to show the conversion record from elsewhere, as the version history's first conversion. */
  recordRequests?: number;
  file: WorkspaceFileNode;
  disabled: boolean;
  history: ImportHistory | null;
  historyError?: string;
  /** Places to check that the notice was closed on. */
  placesLeft?: number;
  onShowPlaces?(): void;
  /** Change the markers this document was converted by and convert its original again; absent while it is converting. */
  onAdjustRules?(source: WorkspaceFileNode, joined: string[]): void;
  /** Read the document itself by the teacher's markers, for one converted by ChalkLee AI. */
  onUseRules?(): void;
  onStart(request: StartConversionRequest): Promise<void>;
  onOpenSource(file: WorkspaceFileNode, page?: number): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  // Only a request made after this document opened shows the record.
  const seenRequests = useRef(recordRequests);
  useEffect(() => {
    if (recordRequests === seenRequests.current) return;
    seenRequests.current = recordRequests;
    setHistoryOpen(true);
  }, [recordRequests]);
  const displayedError = error || historyError && messageOf(new Error(historyError)) || "";
  const convert = async () => {
    if (!history?.source || busy || disabled) return;
    if (history.joined?.some(entry => !entry)) { setError("找不到原来关联的答案或解析，请把原稿放回试卷旁边再转换。"); return; }
    setBusy(true); setError("");
    // Converted with its answer file, it goes on with it.
    const joined = history.joined?.filter((entry): entry is WorkspaceFileNode => !!entry).map(entry => entry.path);
    try { await onStart({ sourcePath: history.source.path, retryOf: file.path, force: true, ...(joined?.length ? { joined } : {}) }); }
    catch (cause) { setError(messageOf(cause)); }
    finally { setBusy(false); }
  };
  if (file.extension !== "chalklee" || !history && !displayedError && !busy) return null;
  // A Markdown it was made from is its original too, still found after it is edited.
  const note = !!history && sourceFormat(history.record.sourceName) === "markdown", origin = history?.source ?? (note ? history?.editedSource : undefined);
  const gone = note ? "原稿不在原处" : SOURCE_GONE;
  // Handed over because the model could not be used: there is a document, but the conversion is not done.
  const service = history?.record.conversion?.followUp?.service;
  // The answer file converted with the paper, by the id its places carry: joined_1 is the first.
  const answerFile = (sourceId?: string) => sourceId?.startsWith("joined_") ? history?.joined?.[Number(sourceId.slice(7)) - 1] ?? undefined : undefined;
  return <>
    {/* Rows of the document's overview card, after its question counts. */}
    {host ? createPortal(<>
      {busy || displayedError || !history ? <div className={`chalklee-property-row ai-conversion-status${displayedError ? " has-error" : ""}`} aria-live="polite">
        {busy ? <LoaderCircle className="ai-import-spinner" size={16} aria-hidden="true" /> : <Info size={16} aria-hidden="true" />}
        <span>{displayedError || (busy ? "正在处理…" : "转换记录不可用")}</span>
      </div> : null}
      {history ? <>
        {origin ? <button type="button" className="chalklee-property-row chalklee-property-link" title={origin.name} onClick={() => onOpenSource(origin)}>
          <FileText size={16} strokeWidth={1.75} aria-hidden="true" /><span>原稿</span>
          <small>{history.source ? origin.name : "转换后改过"}</small><ChevronRight size={14} aria-hidden="true" />
        </button> : <div className="chalklee-property-row ai-conversion-status">
          <FileText size={16} strokeWidth={1.75} aria-hidden="true" /><span>{gone}</span>
        </div>}
        {history.joined?.map((answers, index) => answers ? <button key={answers.path} type="button" className="chalklee-property-row chalklee-property-link" title={answers.name} onClick={() => onOpenSource(answers)}>
          <FileText size={16} strokeWidth={1.75} aria-hidden="true" /><span>答案原稿</span><small>{answers.name}</small><ChevronRight size={14} aria-hidden="true" />
        </button> : <div key={index} className="chalklee-property-row ai-conversion-status">
          <FileText size={16} strokeWidth={1.75} aria-hidden="true" /><span>答案原稿不在原处</span>
        </div>)}
        {/* The markers are tried on the original as it was converted, with its answers. */}
        {onAdjustRules && history.source && history.record.conversion?.strategy === "rules-v1" && !history.joined?.some(entry => !entry) ? <button type="button" className="chalklee-property-row chalklee-property-link" disabled={disabled}
          title="改标记，看过识别结果再重新转换；更新的是这份文档，你改过的内容保留" onClick={() => onAdjustRules(history.source!, history.joined?.flatMap(entry => entry?.path ?? []) ?? [])}>
          <ListOrdered size={16} strokeWidth={1.75} aria-hidden="true" /><span>按规则转换</span><small>调整标记</small><ChevronRight size={14} aria-hidden="true" />
        </button> : null}
        {/* What ChalkLee AI read stays; the markers change only the places they name. */}
        {onUseRules && history.record.conversion && history.record.conversion.strategy !== "rules-v1" ? <button type="button" className="chalklee-property-row chalklee-property-link" disabled={disabled} onClick={onUseRules}>
          <ListOrdered size={16} strokeWidth={1.75} aria-hidden="true" /><span>按规则识别题目</span><ChevronRight size={14} aria-hidden="true" />
        </button> : null}
        {placesLeft ? <button type="button" className="chalklee-property-row chalklee-property-link" onClick={onShowPlaces}>
          <ListChecks size={16} strokeWidth={1.75} aria-hidden="true" /><span>待核对</span>
          <small>{placesLeft} 处</small><ChevronRight size={14} aria-hidden="true" />
        </button> : null}
        {/* A finished conversion's record is part of the version history; an unfinished one stays in sight, to go on with. */}
        {history.record.conversion?.status === "draft" || service ? <button type="button" className="chalklee-property-row chalklee-property-link" onClick={() => setHistoryOpen(true)}>
          <FileClock size={16} strokeWidth={1.75} aria-hidden="true" /><span>转换记录</span>
          <small>{`转换未完成，${history.record.questionCount} 道题`}</small><ChevronRight size={14} aria-hidden="true" />
        </button> : null}
      </> : null}
    </>, host) : null}
    {historyOpen && history ? <ImportDialog title="转换记录" onClose={() => setHistoryOpen(false)}>
      <p>{history.record.sourceName}{history.record.joined?.length ? `和答案《${history.record.joined.map(entry => entry.sourceName).join("》《")}》` : ""}</p>
      {history.record.conversion?.status === "draft" ? <><p>{history.record.conversion.strategy === "autonomous-v1" ? "转换还没完成，进度已保留。继续转换的结果会写回这份文档，你改过的内容保留。" : `有 ${history.record.conversion.units?.filter(unit => unit.status === "source-preserved").length ?? 0} 页保留为原稿图像，还没转好。继续转换会复用已完成的部分，结果写回这份文档。`}</p><button type="button" disabled={busy || disabled} onClick={() => { setHistoryOpen(false); void convert(); }}>继续转换</button></>
        : service ? <><p>{`${service}，转换没有完成。${doubaoResumeHint(service) ?? "在设置中改好后"}继续转换，结果写回这份文档，你改过的内容保留。`}</p><button type="button" disabled={busy || disabled} onClick={() => { setHistoryOpen(false); void convert(); }}>继续转换</button></> : null}
      {history.record.conversion ? <p>本次转换请求 {history.record.conversion.calls.length} 次 · 接口报告用量 {history.record.conversion.calls.reduce((sum, call) => sum + call.totalTokens, 0).toLocaleString()} token{history.record.conversion.cachedUnits ? ` · 复用了 ${history.record.conversion.cachedUnits} 个已完成部分` : ""}</p> : null}
      {history.record.conversion?.agent ? <p>已生成 {history.record.conversion.agent.previewPages} 页排版预览{history.record.conversion.agent.resumed ? " · 从保存的整理进度继续" : ""}</p> : null}
      {history.record.conversion?.plainMath ? <p>{`已统一 ${history.record.conversion.plainMath} 处字母、算式和单位的写法：按普通文字输入的写成公式，公式里的单位用正体`}</p> : null}
      {history.record.conversion?.formulas ? <p>MathType 公式：直接提取 {history.record.conversion.formulas.native} 个 · 图像识别并校对 {history.record.conversion.formulas.recognized} 个 · 保留原图 {history.record.conversion.formulas.unresolved} 个</p> : null}
      <ol className="ai-import-timeline"><li><strong>原稿</strong>{origin ? <><span>{origin.name}</span><button type="button" onClick={() => { setHistoryOpen(false); onOpenSource(origin); }}>打开原稿</button></> : <span>{gone}</span>}</li><li><strong>首次转换</strong><span>{new Date(history.record.createdAt).toLocaleString()}</span>
        {conversionMethodText(history.record.model) ? <span>{conversionMethodText(history.record.model, history.record.models)}</span> : null}
        {conversionOcrUse(history.record.conversion).map(({ service = "OCR", pages }) => <span key={service}>{`用 ${service}${/[\x21-\x7e]$/.test(service) ? " " : ""}识别了 ${pages} 页`}</span>)}</li></ol>
      {history.record.conversion?.requirements ? <section><h3>转换要求</h3>
        <p>{requirementSummary(history.record.conversion.requirements)}</p>
        {history.record.conversion.requirements.notDone.length ? <ul className="ai-import-notices">{history.record.conversion.requirements.notDone.map((item, index) => <li key={index}><span>{`“${item.requirement}”没有照做：${item.reason}`}</span></li>)}</ul> : null}
      </section> : null}
      {history.record.warnings.length ? <section><h3>转换提醒</h3><ul className="ai-import-notices">{history.record.warnings.map((notice, index) => {
        // A notice on a page of the answer file opens that file.
        const shown = notice.sourceId ? answerFile(notice.sourceId) : history.source;
        return <li key={index}><span>{notice.page ? `${notice.sourceId ? "答案" : ""}第 ${notice.page} 页：` : ""}{notice.message}</span>{shown ? <button type="button" onClick={() => { setHistoryOpen(false); onOpenSource(shown, notice.page); }}>查看原处</button> : null}</li>;
      })}</ul></section> : null}
      {!history.record.warnings.length ? <p className="ai-import-muted">未报告识别疑点，建议使用前对照原稿检查题目和公式。</p> : null}
      {error ? <div className="ai-import-message error" role="alert">{error}</div> : null}
    </ImportDialog> : null}
  </>;
}

/** What tidying by the 转换要求 did, as the conversion record tells the teacher. */
function requirementSummary({ changed, answered }: { changed: number; answered?: number }) {
  if (!changed && !answered) return "按转换要求检查过，没有需要改的地方。";
  const done = [changed ? `改了 ${changed} 处` : "", answered ? `给 ${answered} 道题补了答案，标为“答案（AI）”，核对后在题目旁点“核对无误”` : ""].filter(Boolean).join("，");
  return `按转换要求${done}。整理之前的文档在版本历史“按转换要求整理前”中。`;
}
