import { Archive, ArrowUpRight } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { chalkLeeQuestionNumberName } from "@chalklee/format";
import type { KeptQuestions, QuestionBankLocation, QuestionTarget } from "../../../shared/questionBank/search";
import { ImportDialog } from "../conversion/SingleImport";

type ArchiveQuestions = (questions: readonly QuestionTarget[]) => Promise<boolean>;
export const QuestionArchiveContext = createContext<ArchiveQuestions | null>(null);
export const useQuestionArchive = () => useContext(QuestionArchiveContext);

export const SearchArchiveContext = createContext<((document?: string) => void) | null>(null);

export function DocumentArchiveRow({ path, relativePath }: { path: string; relativePath: string }) {
  const open = useContext(SearchArchiveContext);
  const [summary, setSummary] = useState<{ total: number; saved: number } | null>(null);
  useEffect(() => {
    const api = window.chalkLee;
    if (!api?.readArchiveSummary || !open) return;
    let live = true, timer = 0, revision = 0;
    const read = () => {
      const request = ++revision;
      api.readArchiveSummary!(path).then(result => {
        if (live && request === revision) setSummary(result);
      }).catch(() => { if (live && request === revision) setSummary(null); });
    };
    read();
    const stop = api.onQuestionBankChange?.(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 300);
    });
    return () => { live = false; stop?.(); window.clearTimeout(timer); };
  }, [path, open]);
  if (!summary?.total || !open) return null;
  const all = summary.total === summary.saved;
  return <button type="button" className="chalklee-property-row chalklee-property-link question-library-source-row"
    title={all ? "查看归档题目" : "查看这份文档中尚未归档的题目"} onClick={() => open(all ? undefined : relativePath)}>
    <Archive size={16} strokeWidth={1.75} /><span>归档题目</span>
    <small>{all ? "已全部归档" : summary.saved + " / " + summary.total + " 题"}</small><ArrowUpRight size={14} />
  </button>;
}

export function archiveMessage({ kept, existing = 0, skipped = 0 }: KeptQuestions) {
  const message = kept ? `已归档 ${kept} 道题` + (existing ? `，另有 ${existing} 道已归档` : "")
    : existing ? existing === 1 ? "这道题已归档" : `这 ${existing} 道题已归档` : "没有可归档的题目";
  return message + (skipped ? `，已跳过 ${skipped} 道移出题库的题` : "");
}

export function ArchiveDeletedAction({ onArchive, onResult }: {
  onArchive(): Promise<KeptQuestions>;
  onResult(message: string): void;
}) {
  const [busy, setBusy] = useState(false);
  return <button type="button" className="chalklee-status-retry" disabled={busy}
    title="保留删除前的题目，当前卷面不变" onClick={async () => {
      setBusy(true);
      try {
        const result = await onArchive();
        const place = result.locations?.[0];
        onResult(place ? "原题已归档至《" + place.documentTitle + "》" +
          (place.number ? chalkLeeQuestionNumberName(place.number) : "") + "，可撤销恢复" : archiveMessage(result));
      } catch (error) {
        onResult("归档失败。" + (error instanceof Error ? error.message : String(error)) + "，可撤销恢复");
      } finally { setBusy(false); }
    }}>{busy ? "正在归档…" : "归档原题"}</button>;
}

/** The receipt points to the actual inserted IDs, even if the same month already held other papers. */
export function ArchivedQuestionsDialog({ locations, onClose, onOpen }: {
  locations: NonNullable<KeptQuestions["locations"]>;
  onClose(): void;
  onOpen(location: QuestionBankLocation): void;
}) {
  return createPortal(<ImportDialog title={`查看归档的 ${locations.length} 道题`} className="archived-questions-dialog" onClose={onClose}>
    <div className="archive-result-list">
      {locations.map((location, index) => <button type="button" key={index}
        onClick={() => { onClose(); onOpen(location); }}>
        <Archive size={15} />
        <span><small>{location.documentTitle}　{location.number ? chalkLeeQuestionNumberName(location.number) : ""}</small>
          {location.stem || "打开查看题目"}</span>
        <ArrowUpRight size={14} />
      </button>)}
    </div>
    <footer><button type="button" onClick={onClose}>关闭</button></footer>
  </ImportDialog>, document.body);
}
