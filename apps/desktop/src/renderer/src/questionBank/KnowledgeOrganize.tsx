import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { KnowledgeOrganizeProgress, KnowledgeOrganizeResult } from "../../../shared/questionBank/knowledgeMarks";
import { ExternalHandOffOffer } from "../editor/FigureHandOff";
import { RailSectionIcon } from "../ui/RailSectionIcon";

export interface KnowledgeNotice { text: string; undo?: () => void; error?: boolean }

/**
 * Above the knowledge list while documents in view have not been gone through: ChalkLee AI marks their knowledge, so
 * each piece runs where it should and is named for what it teaches. It shows how far it has got and can be stopped;
 * without a model service it is handed to an AI app outside ChalkLee.
 */
export function KnowledgeOrganize({ answer, pending, folders, document, onNotice, onOpenAiSettings, onOpenConnectionSettings }: {
  /** The knowledge search that counted them, a new one each time the list is searched again. */
  answer: object;
  /** Documents in view not yet gone through. */
  pending: number;
  folders: readonly string[];
  /** The one document in view, by its workspace-relative path. */
  document: string | null;
  onNotice(notice: KnowledgeNotice | null): void;
  onOpenAiSettings?(): void;
  onOpenConnectionSettings?(): void;
}) {
  const [progress, setProgress] = useState<KnowledgeOrganizeProgress | null>(null);
  const [handOff, setHandOff] = useState(false);
  // Closed, it stays away until other documents are waiting.
  const [closedAt, setClosedAt] = useState<number | null>(null);
  // The count from before a run is out of date until the list is searched again with what it wrote.
  const answerRef = useRef(answer);
  answerRef.current = answer;
  const [staleAnswer, setStaleAnswer] = useState<object | null>(null);
  // A run started from another tab shows here too.
  useEffect(() => window.chalkLee.onKnowledgeProgress?.(next => {
    if (next.total) setProgress(next);
    else { setStaleAnswer(answerRef.current); setProgress(null); }
  }), []);
  const request = { ...(folders.length ? { folders: [...folders] } : {}), ...(document ? { document } : {}) };

  const undo = (undoId: string) => {
    onNotice({ text: "正在撤销…" });
    window.chalkLee.undoKnowledgeChange!(undoId)
      .then(result => onNotice({ text: result.kept.length ? `已撤销整理；${result.kept.join("、")}之后又改过知识，保持不变` : "已撤销整理" }))
      .catch(reason => onNotice({ error: true, text: `未能撤销：${reason instanceof Error ? reason.message : String(reason)}` }));
  };
  const finished = (result: Exclude<KnowledgeOrganizeResult, { status: "no-model" }>) => {
    // Nothing written, nothing new is coming.
    if (!result.documents) setStaleAnswer(null);
    const failed = result.failed ? `，${result.failed} 份没能整理，可以再试一次` : "";
    const text = result.status === "stopped" ? `已停止，整理了 ${result.documents} 份文档` : `已整理 ${result.documents} 份文档，标出 ${result.knowledge} 条知识${failed}`;
    onNotice({ text, ...(result.undoId ? { undo: () => undo(result.undoId!) } : {}), ...(result.failed && !result.documents ? { error: true } : {}) });
  };
  const start = async () => {
    setHandOff(false);
    onNotice(null);
    setProgress({ done: 0, total: pending, failed: 0 });
    try {
      const result = await window.chalkLee.organizeKnowledge!(request);
      if (result.status === "no-model") setHandOff(true);
      else finished(result);
    } catch (reason) {
      setStaleAnswer(null);
      onNotice({ error: true, text: `未能整理知识：${reason instanceof Error ? reason.message : String(reason)}` });
    } finally { setProgress(null); }
  };

  if (!window.chalkLee.organizeKnowledge) return null;
  if (progress) return (
    <div className="figure-redraw-note figure-redraw-hand-off knowledge-organize" role="status" aria-live="polite">
      <span className="figure-notice-lead">
        <span className="loading-spinner knowledge-organize-spinner" aria-hidden="true" />
        <span className="figure-notice-text">正在整理知识 {progress.done}/{progress.total}</span>
      </span>
      <span className="figure-notice-actions">
        <button type="button" className="figure-notice-secondary" onClick={() => void window.chalkLee.stopOrganizingKnowledge?.()}>停止</button>
      </span>
    </div>
  );
  if (handOff) return (
    <div className="figure-redraw-note figure-redraw-hand-off knowledge-organize">
      <ExternalHandOffOffer offer="整理知识需要先接上 AI 大模型" copied="已复制，粘贴到 WorkBuddy 等外部 AI 应用中发送，整理好后在这里查看"
        copy={() => window.chalkLee.copyKnowledgeInstruction!(request)} setUp={onOpenConnectionSettings} addModel={onOpenAiSettings} onDismiss={() => setHandOff(false)} />
    </div>
  );
  if (!pending || closedAt === pending || answer === staleAnswer) return null;
  return (
    <div className="figure-redraw-note figure-redraw-hand-off knowledge-organize">
      <span className="figure-notice-lead">
        <span className="figure-notice-icon" aria-hidden="true"><RailSectionIcon section="ai" size={15} /></span>
        <span className="figure-notice-text">{pending} 份文档的知识还没整理</span>
      </span>
      <span className="figure-notice-actions">
        <button type="button" className="figure-notice-primary" title="找出这些文档中的考点讲解、方法、定义等，按讲的内容命名并标上知识点" onClick={() => void start()}>用 ChalkLee AI 整理</button>
        <button type="button" className="question-bank-icon-button knowledge-organize-close" aria-label="关闭提示" onClick={() => setClosedAt(pending)}><X size={12} /></button>
      </span>
    </div>
  );
}
