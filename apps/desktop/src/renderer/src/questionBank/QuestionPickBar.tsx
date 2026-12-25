import { ArchiveRestore, ArchiveX, BookOpen, ChevronDown, CornerDownLeft, FilePlus2, ShoppingBasket, Sparkles, SquareCheck, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { CHALKLEE_OFFERED_CATEGORIES, chalkLeeCategoryName, isChalkLeeNumberedCategory, type ChalkLeeQuestionCategory } from "@chalklee/format";
import { AppSelect } from "../ui/AppSelect";
import { TextColumns } from "../ui/lucideBackports";
import { CHALKLEE_LOCAL_COLUMN_LABELS, chalkLeePickedColumnHint, type ChalkLeePickedColumns } from "../editor/columnOptions";

export interface QuestionPickBarProps {
  count: number;
  /** How many of the ticked items are knowledge rather than questions. */
  knowledgeCount?: number;
  /** How many documents the ticked items come from; named when more than one. */
  documents: number;
  /** “全选”: what else is listed or on the paper, absent when everything shown is ticked. */
  pickAll: { count: number; title: string } | null;
  /** “反选”: the questions listed or on the paper, absent when there are none to invert. */
  invertible: number;
  /** Where those questions come from, which is how 反选 names them. */
  pickScope: "library" | "paper";
  /** The open paper they can go into, absent when there is none or every one comes from it. */
  insertInto: string | null;
  /** “移出题库” / “放回题库” for questions, “移出题库” for knowledge; absent when mixed or outside a workspace. */
  removal: "remove" | "restore" | "dismiss-knowledge" | null;
  busy: boolean;
  onPickAll(): void;
  onInvert(): void;
  /**
   * 例题, 练习 for every ticked question at once, as 组卷 needs; absent where the questions cannot be written.
   * Null is 普通题. Questions of several documents are set to the same kind in each.
   */
  onCategory: ((choice: { category: ChalkLeeQuestionCategory | null; name: string } | null) => void) | null;
  /** The kinds offered: the open document's, each with its first number (例1); the common ones where there is none to go by. */
  categories?: ReadonlyArray<{ category: ChalkLeeQuestionCategory; name: string; meta?: string }>;
  /** 分栏 for the ticked questions of the open paper, 1 taking it off; absent where they are not on it or it is in columns as a whole. */
  onColumns?: ((count: number) => void) | null;
  columnSelection?: ChalkLeePickedColumns | null;
  onAsk(): void;
  onBasket(): void;
  onInsert(): void;
  onRemoval(): void;
  onCompose(): void;
  onClear(): void;
}

/** Room the bar keeps from the edges of the middle. */
const MARGIN = 32;

/** What to do with the ticked questions or knowledge, floating over the middle wherever they are being picked. */
export function QuestionPickBar({ count, knowledgeCount = 0, documents, pickAll, invertible, pickScope, insertInto, removal, busy, onPickAll, onInvert, onCategory, categories, onColumns = null, columnSelection, onAsk, onBasket, onInsert, onRemoval, onCompose, onClear }: QuestionPickBarProps) {
  const ref = useRef<HTMLDivElement>(null);
  // Where the middle is too narrow for every label, the other actions keep only their icons, named in their
  // tooltips; the main one keeps its words. The width with every label is measured, not guessed.
  const [compact, setCompact] = useState(false);
  const [, setRoom] = useState(0);
  const fullWidth = useRef(0);
  const questionCount = Math.max(0, count - knowledgeCount);
  const columnHint = columnSelection ? chalkLeePickedColumnHint(columnSelection) : undefined;
  const onlyKnowledge = knowledgeCount > 0 && questionCount === 0;
  const hasKnowledge = knowledgeCount > 0;
  const countText = onlyKnowledge ? `已选 ${knowledgeCount} 条知识`
    : hasKnowledge ? `已选 ${knowledgeCount} 条知识和 ${questionCount} 题`
    : `已选 ${questionCount} 题`;
  const content = `${questionCount}\u0000${knowledgeCount}\u0000${documents}\u0000${pickAll ? 1 : 0}\u0000${invertible > 0 ? 1 : 0}\u0000${onCategory ? 1 : 0}\u0000${onColumns ? 1 : 0}\u0000${insertInto ?? ""}\u0000${removal ?? ""}`;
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
  const composeTitle = onlyKnowledge ? "新建一份文档，按选择的先后放入这些知识"
    : hasKnowledge ? "新建一份文档，按选择的先后放入这些内容"
    : "新建一份文档，按选择的先后放入这些题";
  const askTitle = onlyKnowledge ? "把这些知识附在 ChalkLee AI 的消息上"
    : hasKnowledge ? "把这些内容附在 ChalkLee AI 的消息上"
    : "把这些题附在 ChalkLee AI 的消息上";
  const compose = (primary: boolean) => (
    <button type="button" className={primary ? "question-pick-primary" : undefined} disabled={busy} title={composeTitle} aria-label="组成新文档" onClick={onCompose}>
      <FilePlus2 size={15} aria-hidden="true" /><span>组成新文档</span>
    </button>
  );
  return (
    <div ref={ref} className={`question-pick-bar${compact ? " compact" : ""}`} role="toolbar" aria-label={onlyKnowledge ? "已选知识" : hasKnowledge ? "已选内容" : "已选题目"}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); onClear(); } }}>
      <span className="question-pick-count" aria-live="polite">
        <SquareCheck size={15} aria-hidden="true" />{countText}{documents > 1 ? <small>来自 {documents} 份文档</small> : null}
      </span>
      {pickAll ? <button type="button" className="question-pick-text" title={pickAll.title} onClick={onPickAll}>全选</button> : null}
      {invertible > 0 ? <button type="button" className="question-pick-text" title={`反选：把${pickScope === "library" ? "列出的" : "本文档的"} ${invertible} 题里已选的取消，没选的选上`} onClick={onInvert}>反选</button> : null}
      <span className="question-pick-divider" aria-hidden="true" />
      {onCategory ? <AppSelect className="question-pick-category" label="设为哪种题" value="" placeholder="设为" title="把已选的题一起设为例题、练习等"
        menuWidth="fit" menuAlign="end" disabled={busy}
        triggerIcon={<><BookOpen size={15} aria-hidden="true" /><span>设为</span><ChevronDown size={12} aria-hidden="true" /></>}
        options={(categories?.length ? categories : CHALKLEE_OFFERED_CATEGORIES.map(category => ({ category, name: chalkLeeCategoryName(undefined, category), meta: undefined as string | undefined })))
          .map(item => ({ value: String(item.category), label: item.name, ...(item.meta ? { meta: item.meta } : {}) }))}
        onChange={value => {
          const category = Number(value);
          const item = categories?.find(found => found.category === category);
          // 普通题 are the questions no kind numbers apart.
          if (!isChalkLeeNumberedCategory(category)) { onCategory(null); return; }
          onCategory({ category, name: item?.name ?? chalkLeeCategoryName(undefined, category) });
        }} /> : null}
      {onColumns ? <AppSelect className="question-pick-category" label="分栏" value="" placeholder="分栏" title="把已选的、挨在一起的题排成几栏"
        menuWidth="fit" menuAlign="end" disabled={busy}
        triggerIcon={<><TextColumns size={15} aria-hidden="true" /><span>分栏</span><ChevronDown size={12} aria-hidden="true" /></>}
        options={CHALKLEE_LOCAL_COLUMN_LABELS.map((label, index) => ({ value: String(index + 1), label,
          group: index ? columnHint : undefined, disabled: index > 0 && columnSelection?.together === 0 }))}
        onChange={value => onColumns(Number(value))} /> : null}
      <button type="button" title={askTitle} aria-label="问 ChalkLee AI" onClick={onAsk}>
        <Sparkles size={15} aria-hidden="true" /><span>问 ChalkLee AI</span>
      </button>
      <button type="button" disabled={busy} title="加入选题篮，之后可插入其他文档" aria-label="加入选题篮" onClick={onBasket}>
        <ShoppingBasket size={15} aria-hidden="true" /><span>加入选题篮</span>
      </button>
      {removal === "remove" ? <button type="button" disabled={busy} title="移出题库，文档里的题不变，可以在“已移出题库”中放回" aria-label="移出题库" onClick={onRemoval}>
        <ArchiveX size={15} aria-hidden="true" /><span>移出题库</span>
      </button> : removal === "restore" ? <button type="button" disabled={busy} title="放回题库，搜题时又能找到" aria-label="放回题库" onClick={onRemoval}>
        <ArchiveRestore size={15} aria-hidden="true" /><span>放回题库</span>
      </button> : removal === "dismiss-knowledge" ? <button type="button" disabled={busy} title="移出题库，文档里的内容不变，可撤销" aria-label="移出题库" onClick={onRemoval}>
        <ArchiveX size={15} aria-hidden="true" /><span>移出题库</span>
      </button> : null}
      {insertInto ? <>
        {compose(false)}
        <button type="button" className="question-pick-primary" disabled={busy} title={hasKnowledge ? `按选择的先后插在《${insertInto}》的光标处，可撤销` : `插在《${insertInto}》光标所在题之后，可撤销`} aria-label={`插入到《${insertInto}》`} onClick={onInsert}>
          <CornerDownLeft size={15} aria-hidden="true" /><span>插入到《<em>{insertInto}</em>》</span>
        </button>
      </> : compose(true)}
      <button type="button" className="question-pick-close" title="取消选择（Esc）" aria-label="取消选择" onClick={onClear}><X size={15} aria-hidden="true" /></button>
    </div>
  );
}
