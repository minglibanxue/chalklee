import { ArchiveRestore, ArchiveX, CornerDownLeft, FilePlus2, Replace, ShoppingBasket, Sparkles, SquareCheck, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

export interface QuestionPickBarProps {
  count: number;
  /** How many documents the ticked questions come from; named when more than one. */
  documents: number;
  /** “全选”: what else is listed or on the paper, absent when everything shown is ticked. */
  pickAll: { count: number; title: string } | null;
  /** The open paper they can go into, absent when there is none or every one comes from it. */
  insertInto: string | null;
  /** “替换第 3 题”: the question the caret is in on that paper, which the ticked ones can take the place of. */
  replace: string | null;
  /** “移出题库”, or “放回题库” where the questions taken out are listed; absent outside a workspace. */
  removal: "remove" | "restore" | null;
  busy: boolean;
  onPickAll(): void;
  onAsk(): void;
  onBasket(): void;
  onInsert(): void;
  onReplace(): void;
  onRemoval(): void;
  onCompose(): void;
  onClear(): void;
}

/** Room the bar keeps from the edges of the middle. */
const MARGIN = 32;

/** What to do with the ticked questions, floating over the middle wherever they are being picked. */
export function QuestionPickBar({ count, documents, pickAll, insertInto, replace, removal, busy, onPickAll, onAsk, onBasket, onInsert, onReplace, onRemoval, onCompose, onClear }: QuestionPickBarProps) {
  const ref = useRef<HTMLDivElement>(null);
  // Where the middle is too narrow for every label, the other actions keep only their icons, named in their
  // tooltips; the main one keeps its words. The width with every label is measured, not guessed.
  const [compact, setCompact] = useState(false);
  const [, setRoom] = useState(0);
  const fullWidth = useRef(0);
  const content = `${count}\u0000${documents}\u0000${pickAll ? 1 : 0}\u0000${insertInto ?? ""}\u0000${replace ?? ""}\u0000${removal ?? ""}`;
  useLayoutEffect(() => { setCompact(false); }, [content]);
  useLayoutEffect(() => {
    const bar = ref.current, host = bar?.parentElement;
    if (!bar || !host) return;
    if (!bar.classList.contains("compact")) fullWidth.current = bar.scrollWidth;
    const next = host.clientWidth - MARGIN < fullWidth.current;
    if (next !== compact) setCompact(next);
  });
  useLayoutEffect(() => {
    const host = ref.current?.parentElement;
    if (!host) return;
    const observer = new ResizeObserver(() => setRoom(host.clientWidth));
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const compose = (primary: boolean) => (
    <button type="button" className={primary ? "question-pick-primary" : undefined} disabled={busy} title="新建一份试卷，按选择的先后放入这些题" aria-label="组成新试卷" onClick={onCompose}>
      <FilePlus2 size={15} aria-hidden="true" /><span>组成新试卷</span>
    </button>
  );
  return (
    <div ref={ref} className={`question-pick-bar${compact ? " compact" : ""}`} role="toolbar" aria-label="已选题目"
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); onClear(); } }}>
      <span className="question-pick-count" aria-live="polite">
        <SquareCheck size={15} aria-hidden="true" />已选 {count} 题{documents > 1 ? <small>来自 {documents} 份文档</small> : null}
      </span>
      {pickAll ? <button type="button" className="question-pick-text" title={pickAll.title} onClick={onPickAll}>全选</button> : null}
      <span className="question-pick-divider" aria-hidden="true" />
      <button type="button" title="把这些题附在 ChalkLee AI 的消息上" aria-label="问 ChalkLee AI" onClick={onAsk}>
        <Sparkles size={15} aria-hidden="true" /><span>问 ChalkLee AI</span>
      </button>
      <button type="button" disabled={busy} title="加入选题篮，之后可插入其他文档" aria-label="加入选题篮" onClick={onBasket}>
        <ShoppingBasket size={15} aria-hidden="true" /><span>加入选题篮</span>
      </button>
      {removal === "remove" ? <button type="button" disabled={busy} title="移出题库，文档里的题不变，可以在“已移出题库”中放回" aria-label="移出题库" onClick={onRemoval}>
        <ArchiveX size={15} aria-hidden="true" /><span>移出题库</span>
      </button> : removal === "restore" ? <button type="button" disabled={busy} title="放回题库，搜题时又能找到" aria-label="放回题库" onClick={onRemoval}>
        <ArchiveRestore size={15} aria-hidden="true" /><span>放回题库</span>
      </button> : null}
      {insertInto ? <>
        {compose(false)}
        {replace ? <button type="button" disabled={busy} title={`${count > 1 ? `用这 ${count} 道题` : "用这道题"}${replace}，可撤销`} aria-label={replace} onClick={onReplace}>
          <Replace size={15} aria-hidden="true" /><span>{replace}</span>
        </button> : null}
        <button type="button" className="question-pick-primary" disabled={busy} title={`插在《${insertInto}》光标所在题之后，可撤销`} aria-label={`插入到《${insertInto}》`} onClick={onInsert}>
          <CornerDownLeft size={15} aria-hidden="true" /><span>插入到《<em>{insertInto}</em>》</span>
        </button>
      </> : compose(true)}
      <button type="button" className="question-pick-close" title="取消选择（Esc）" aria-label="取消选择" onClick={onClear}><X size={15} aria-hidden="true" /></button>
    </div>
  );
}
