import { tagName } from "../ui/tagName";
import { ArchiveX, ArrowUpRight, Check, ChevronRight, CornerDownLeft, FilePlus2, PenLine, Replace, ShoppingBasket, Tag } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { knowledgeTitleWords, type KnowledgeEntry, type KnowledgeResult, type KnowledgeSnapshot } from "../../../shared/questionBank/knowledge";
import { nodeText } from "../../../shared/questionBank/search";
import { QuestionBankText } from "./QuestionBankContent";
import { KnowledgeCardPaper, type KnowledgeContentSaveResult } from "./KnowledgeCardPaper";
import { contentEditText, flushQuestionCardEdit } from "./questionCardEdits";
import { QUESTION_CARD_FOLD_HEIGHT } from "./questionCardFold";
import { isPickModifier, pickModifierLabel, pickRange } from "./questionPicks";
import type { QuestionBankHighlight } from "./questionPresentation";
import { knowledgeItemKey, type QuestionLibrary } from "./useQuestionLibrary";

/** Snapshots read for cards, by entry and saved content, so scrolling back does not read the document again. */
const snapshots = new Map<string, Promise<KnowledgeSnapshot>>();
const KEPT_SNAPSHOTS = 80;
function readSnapshot(item: KnowledgeEntry): Promise<KnowledgeSnapshot> {
  const key = `${knowledgeItemKey(item)}\u0000${item.contentHash}`;
  let found = snapshots.get(key);
  if (found) { snapshots.delete(key); snapshots.set(key, found); return found; }
  const read = window.chalkLee.readKnowledgeSnapshot;
  found = read ? read(item.path, item.knowledgeId) : Promise.reject(new Error("这个版本还不能读取知识。"));
  found.catch(() => snapshots.delete(key));
  snapshots.set(key, found);
  for (const oldest of snapshots.keys()) { if (snapshots.size <= KEPT_SNAPSHOTS) break; snapshots.delete(oldest); }
  return found;
}

/** A piece's card holds its paper's column, as a question's does, so cards from one document share a left edge. */
const CARD_COLUMN_SLACK = 4;
/** Head, foot and gaps around the paper, for the room a card holds before it is drawn. */
const CARD_CHROME = 84;

export interface KnowledgeListProps {
  library: QuestionLibrary;
  highlight: QuestionBankHighlight;
  /** The library is on screen; leaving it saves a card being edited. */
  active: boolean;
  /** The document open in 文档 that a card can go into; null when there is none. */
  insertInto: string | null;
  busy: boolean;
  onInsert?(item: KnowledgeResult): void;
  /** With no document to go into: a new one holding it, to pair questions with. */
  onStart?(item: KnowledgeResult): void;
  /** Opens its document at it. */
  onOpen(item: KnowledgeResult): void;
  /** Takes it off the library's knowledge; the document keeps its words. */
  onDismiss?(item: KnowledgeResult): void;
  /** Whether it, or a copy of it, is in the question basket. */
  inBasket?(item: KnowledgeResult): boolean;
  onToggleBasket?(item: KnowledgeResult): void;
  /** Whether a piece, or a copy of it, is ticked. */
  isPicked?(item: KnowledgeResult): boolean;
  /** Something is ticked somewhere: Shift-click ticks a run. */
  picking?: boolean;
  /** Ticks or unticks a card; `range` (Shift) ticks every card from the last one ticked here instead. */
  onTogglePick?(item: KnowledgeResult, range: readonly KnowledgeResult[] | null): void;
  /** ⌘A: ticks every listed card. */
  onPickMany?(items: readonly KnowledgeResult[]): void;
  onClearPicks?(): void;
  onFocusSearch?(): void;
  /** Beside a paper: each card takes the place of the piece the caret is in, or goes in past it. */
  beside?: KnowledgeListBeside;
}

export interface KnowledgeListBeside {
  documentPath: string;
  /** The piece of knowledge the caret is in on the paper. */
  target: { id: string; label: string } | null;
  /** Pieces put on the paper from this list, by card, while still there. */
  placedByCard: ReadonlyMap<string, readonly string[]>;
  onReplace(item: KnowledgeResult): void;
  onInsert(item: KnowledgeResult): void;
  insertOnly?: boolean;
}

/**
 * 知识 in 本地搜索: each card is an explanation from a saved document, drawn and edited as on its page, as a question's
 * card is. It goes into the document open in 文档 where the caret is, and its questions are a click away.
 */
export function KnowledgeList({ library, highlight, active, insertInto, busy, onInsert, onStart, onOpen, onDismiss, inBasket, onToggleBasket, isPicked, picking = false, onTogglePick, onPickMany, onClearPicks, onFocusSearch, beside }: KnowledgeListProps) {
  const { knowledge, selectedKnowledge, selectKnowledge, setKind, setSelection, expandLong, cardStripes } = library;
  const items = knowledge?.items ?? [];
  const selectedKey = selectedKnowledge ? knowledgeItemKey(selectedKnowledge) : null;
  // Shift ticks the run from the card ticked last in this list, as for questions.
  const pickAnchor = useRef<string | null>(null);
  const togglePick = (item: KnowledgeResult, range: boolean) => {
    if (!onTogglePick) return;
    const key = knowledgeItemKey(item);
    const run = range && !(isPicked?.(item) ?? false) ? pickRange(items, knowledgeItemKey, pickAnchor.current, key) : null;
    pickAnchor.current = key;
    onTogglePick(item, run);
  };
  // One card is edited at a time, as with questions; what its last edit did stays on it, with the undo.
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editCaret, setEditCaret] = useState<{ x: number; y: number } | null>(null);
  const [editOutcome, setEditOutcome] = useState<{ key: string; text: string; undoId: string | null } | null>(null);
  const startEditing = (item: KnowledgeResult, caret: { x: number; y: number } | null) => {
    const key = knowledgeItemKey(item);
    if (editingKey === key) return;
    void flushQuestionCardEdit().then(saved => {
      if (!saved) return;
      setEditOutcome(null);
      setEditCaret(caret);
      setEditingKey(key);
      selectKnowledge(item);
    });
  };
  const finishEditing = (item: KnowledgeResult, result: KnowledgeContentSaveResult | null) => {
    const key = knowledgeItemKey(item);
    setEditingKey(current => current === key ? null : current);
    // An edit that took out its first block leaves the piece starting at the next one.
    const now = result ? knowledgeItemKey({ path: item.path, knowledgeId: result.knowledgeId }) : key;
    if (result) setEditOutcome({ key: now, text: contentEditText(result), undoId: result.undoId });
    window.requestAnimationFrame(() => document.querySelector<HTMLElement>(`.question-library .knowledge-card[data-knowledge-key="${CSS.escape(now)}"]`)?.focus({ preventScroll: true }));
  };
  const undoEdit = (key: string, undoId: string) => {
    const undo = window.chalkLee.undoKnowledgeContent;
    if (!undo) return;
    setEditOutcome({ key, text: "正在撤销…", undoId: null });
    undo(undoId)
      .then(result => setEditOutcome({ key, undoId: null, text: !result.kept.length ? "已撤销这次修改"
        : `${result.restored ? "已撤销，" : ""}${result.kept.map(name => `《${name}》`).join("、")}之后又改过，保留了新的修改` }))
      .catch(reason => setEditOutcome({ key, undoId: null, text: `未能撤销：${reason instanceof Error ? reason.message : String(reason)}` }));
  };
  const findQuestions = (item: KnowledgeResult) => {
    // Its knowledge points, any of them; without any, the words of its title.
    setKind("questions");
    if (item.tags.length) {
      library.setQuery("");
      library.setInput("");
      setSelection({ scope: "tags", nodes: item.tags.map(name => ({ kind: "tag" as const, name })) });
      library.setMatchAll(false);
    } else {
      const words = knowledgeTitleWords(item.title);
      library.setInput(words);
      library.setQuery(words);
    }
  };
  const onCardKeyDown = (event: KeyboardEvent<HTMLElement>, index: number) => {
    // Esc and ⌘A also work from the card's tick box, which keeps the focus after a click.
    const fromPick = event.target instanceof Element && event.target.matches(".question-card-pick") && (event.key === "Escape" || event.key.toLowerCase() === "a");
    if (event.target !== event.currentTarget && !fromPick) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (picking && onClearPicks) onClearPicks();
      else onFocusSearch?.();
      return;
    }
    if (event.key.toLowerCase() === "a" && isPickModifier(event) && !event.shiftKey && !event.altKey && onPickMany) {
      event.preventDefault();
      onPickMany(items);
      return;
    }
    if (event.key === " " && onToggleBasket) {
      event.preventDefault();
      onToggleBasket(items[index]);
      return;
    }
    // Beside a paper Enter puts the card in place of the piece the caret is in, as for questions; in 本地搜索 it edits.
    if (event.key === "Enter" && beside) {
      event.preventDefault();
      const item = items[index];
      if (beside.insertOnly) {
        if (!busy) beside.onInsert(item);
        return;
      }
      const key = knowledgeItemKey(item), target = beside.target;
      const isTarget = Boolean(target) && ((item.path === beside.documentPath && item.knowledgeId === target!.id) || (beside.placedByCard.get(key)?.includes(target!.id) ?? false));
      if (target && !busy && !isTarget) beside.onReplace(item);
      return;
    }
    if (event.key === "Enter" && window.chalkLee.readKnowledgeForEdit) { event.preventDefault(); startEditing(items[index], null); return; }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = items[index + step];
    if (!next) {
      if (step < 0) onFocusSearch?.();
      return;
    }
    selectKnowledge(next);
    const list = event.currentTarget.parentElement;
    (list?.querySelectorAll<HTMLElement>(".knowledge-card")[index + step])?.focus();
  };
  return <>
    {items.map((item, index) => {
      const key = knowledgeItemKey(item);
      return (
        <KnowledgeCard
          key={key}
          item={item}
          selected={selectedKey === key}
          picked={isPicked?.(item) ?? false}
          picking={picking}
          onPick={onTogglePick && !beside ? range => togglePick(item, range) : undefined}
          highlight={highlight}
          active={active}
          foldLong={!expandLong}
          striped={cardStripes && index % 2 === 1}
          insertInto={insertInto}
          busy={busy}
          editing={editingKey === key}
          editCaret={editCaret}
          editNote={editOutcome?.key === key ? editOutcome : null}
          onSelect={() => selectKnowledge(item)}
          onInsert={onInsert ? () => onInsert(item) : undefined}
          onStart={onStart ? () => onStart(item) : undefined}
          onOpen={() => onOpen(item)}
          onDismiss={onDismiss && !beside ? () => onDismiss(item) : undefined}
          onEdit={window.chalkLee.readKnowledgeForEdit && !beside ? caret => startEditing(item, caret) : undefined}
          besideCard={beside ? {
            target: beside.target,
            // The piece the caret is in, read from this card's document, or put there from this card.
            isTarget: Boolean(beside.target) && ((item.path === beside.documentPath && item.knowledgeId === beside.target!.id) || (beside.placedByCard.get(key)?.includes(beside.target!.id) ?? false)),
            inDocument: item.path === beside.documentPath,
            onReplace: () => beside.onReplace(item),
            onInsert: () => beside.onInsert(item),
            insertOnly: Boolean(beside.insertOnly)
          } : undefined}
          onEditClose={result => finishEditing(item, result)}
          onUndoEdit={undoId => undoEdit(key, undoId)}
          inBasket={inBasket?.(item) ?? false}
          onToggleBasket={onToggleBasket ? () => onToggleBasket(item) : undefined}
          onFindQuestions={() => findQuestions(item)}
          onPickTag={tag => setSelection({ scope: "tags", nodes: [{ kind: "tag", name: tag }] })}
          onKeyDown={event => onCardKeyDown(event, index)}
        />
      );
    })}
  </>;
}

function KnowledgeCard({ item, selected, picked, picking, onPick, highlight, active, foldLong, striped, insertInto, busy, editing, editCaret, editNote, onSelect, onInsert, onStart, onOpen, onDismiss, onEdit, onEditClose, onUndoEdit, inBasket, onToggleBasket, onFindQuestions, onPickTag, onKeyDown, besideCard }: {
  item: KnowledgeResult;
  selected: boolean;
  picked: boolean;
  picking: boolean;
  onPick?(range: boolean): void;
  highlight: QuestionBankHighlight;
  active: boolean;
  foldLong: boolean;
  /** Every second card shaded, when the teacher has the library alternate them. */
  striped: boolean;
  insertInto: string | null;
  busy: boolean;
  editing: boolean;
  editCaret: { x: number; y: number } | null;
  editNote: { text: string; undoId: string | null } | null;
  onSelect(): void;
  onInsert?(): void;
  onStart?(): void;
  onOpen(): void;
  onDismiss?(): void;
  onEdit?(caret: { x: number; y: number } | null): void;
  onEditClose(result: KnowledgeContentSaveResult | null): void;
  onUndoEdit(undoId: string): void;
  inBasket: boolean;
  onToggleBasket?(): void;
  onFindQuestions(): void;
  onPickTag(tag: string): void;
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;
  besideCard?: { target: { id: string; label: string } | null; isTarget: boolean; inDocument: boolean; onReplace(): void; onInsert(): void; insertOnly: boolean };
}) {
  const ref = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [snapshot, setSnapshot] = useState<KnowledgeSnapshot | Error | null>(null);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || near) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setNear(true); },
      { root: element.closest(".question-library-list"), rootMargin: "600px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near && !editing) return;
    let cancelled = false;
    readSnapshot(item).then(found => { if (!cancelled) setSnapshot(found); }, reason => { if (!cancelled) setSnapshot(reason instanceof Error ? reason : new Error(String(reason))); });
    return () => { cancelled = true; };
  }, [near, editing, item.path, item.knowledgeId, item.contentHash]);
  // A name ChalkLee AI gave it, where its own first line does not say it, heads the card after the headings it is under.
  const firstLine = snapshot && !(snapshot instanceof Error) ? knowledgeFirstLine(snapshot.nodes[0]) : null;
  const trail = firstLine !== null && !firstLine.includes(item.title) ? [...item.trail, item.title] : item.trail;
  const paper = item.paper;
  const style = paper ? { "--question-card-column": `${paper.widthPx + CARD_COLUMN_SLACK}px`,
    "--question-card-block": `${(foldLong ? Math.min(paper.heightPx, QUESTION_CARD_FOLD_HEIGHT) : paper.heightPx) + CARD_CHROME}px` } as CSSProperties : undefined;
  const insertTitle = insertInto ? `插入到《${insertInto}》的光标处，接着为它配题，可撤销` : "";
  return (
    <article ref={ref} className={`question-card knowledge-card${selected ? " selected" : ""}${picked ? " picked" : ""}${editing ? " editing" : ""}${striped ? " striped" : ""}`} role="option" aria-selected={selected}
      aria-label={`${item.title}，${item.documentTitle}`} tabIndex={0} data-knowledge-key={knowledgeItemKey(item)} style={style}
      onMouseDown={event => {
        if (onPick && !editing && event.shiftKey && (isPickModifier(event) || picking)) event.preventDefault();
      }}
      onClick={event => {
        if ((event.target as HTMLElement).closest("button")) return;
        if (onPick && !editing && (isPickModifier(event) || event.shiftKey && picking)) {
          onPick(event.shiftKey);
          return;
        }
        onSelect();
      }}
      onFocus={event => { if (event.target === event.currentTarget && !selected) onSelect(); }}
      onDoubleClick={event => {
        if (!onEdit || editing || (event.target as HTMLElement).closest("button, header, footer")) return;
        window.getSelection()?.removeAllRanges();
        onEdit({ x: event.clientX, y: event.clientY });
      }}
      onKeyDown={onKeyDown}>
      {/* The document's name sits over the middle of the piece, which is centred at its paper's width; where it is in
          its document keeps to the left and the actions to the right, as on a question's card. */}
      <header className="question-card-head">
        <div className={`question-card-head-start${editing ? "" : " knowledge-card-trail"}`}>
          {onPick ? (
            <button type="button" className={`question-card-pick${picked ? " selected" : ""}`} role="checkbox" aria-checked={picked}
              aria-label={picked ? "取消选择这条知识" : "选择这条知识"} title={picked ? "取消选择，Shift 点击连选" : `选择这条知识，Shift 点击连选；也可以 ${pickModifierLabel()} 点击卡片`}
              onMouseDown={event => { if (event.shiftKey) event.preventDefault(); }}
              onClick={event => onPick(event.shiftKey)}>
              {picked ? <Check size={11} strokeWidth={3.2} aria-hidden="true" /> : null}
            </button>
          ) : null}
          {editing ? <div ref={setToolbarHost} className="question-card-tools" /> : <>
            {item.kind ? <em className="knowledge-card-kind">{item.kind}</em> : null}
            <span title={[...item.trail, item.title].join(" › ")}>{trail.join(" › ")}</span>
          </>}
        </div>
        <button type="button" className="question-card-source" title={`打开文档并定位到这里\n${item.relativePath}`} onClick={onOpen}>
          <span>{item.documentTitle}</span><ArrowUpRight size={12} aria-hidden="true" />
        </button>
        <div className="question-card-head-end">
          {item.copies && !editing ? <span className="question-card-copies" title={`另有 ${item.copies} 份文档包含同样的内容`}>另 {item.copies} 份</span> : null}
          {besideCard ? (
            <div className="question-card-actions">
              {besideCard.isTarget ? <span className="question-card-here">就是这条</span> : besideCard.inDocument ? <span className="question-card-here" title="这条知识来自这份文档">已在本文档</span> : null}
              {besideCard.insertOnly ? null : (
                <button type="button" className="question-card-insert" disabled={busy}
                  title={besideCard.target ? `插在“${besideCard.target.label}”和它的例题后面，接着为它配题，可撤销` : "插到光标处，接着为它配题，可撤销"}
                  aria-label={besideCard.target ? `插在“${besideCard.target.label}”后面` : "插到光标处"} onClick={besideCard.onInsert}>
                  <CornerDownLeft size={14} />
                </button>
              )}
              {onToggleBasket ? (
                <button type="button" className={`question-card-basket${inBasket ? " selected" : " is-quiet"}`} aria-pressed={inBasket}
                  title={inBasket ? "已在选题篮，点击移出" : "加入选题篮"} aria-label={inBasket ? "已在选题篮，点击移出" : "加入选题篮"} onClick={onToggleBasket}>
                  <ShoppingBasket size={15} />
                </button>
              ) : null}
              {besideCard.insertOnly ? (
                <button type="button" className="question-card-confirm question-card-pair" disabled={busy}
                  title="插到光标处，接着为它配题，可撤销"
                  aria-label="插到光标处" onClick={besideCard.onInsert}>
                  <CornerDownLeft size={13} strokeWidth={2.2} aria-hidden="true" /><span>插入</span>
                </button>
              ) : !besideCard.isTarget ? (
                <button type="button" className="question-card-confirm question-card-replace" disabled={busy || !besideCard.target}
                  title={besideCard.target ? `替换“${besideCard.target.label}”，后面的例题保留，可撤销` : "先在文档里点一下要替换的知识"}
                  aria-label={besideCard.target ? `替换“${besideCard.target.label}”` : "替换"} onClick={besideCard.onReplace}>
                  <Replace size={13} strokeWidth={2.2} aria-hidden="true" /><span>替换</span>
                </button>
              ) : null}
            </div>
          ) : <div className="question-card-actions">
            {editing ? <button type="button" className="question-card-done" onClick={() => void flushQuestionCardEdit()}><Check size={13} aria-hidden="true" />完成</button> : <>
              {onDismiss ? (
                <button type="button" className="question-card-remove" title="移出题库，文档里的内容不变" aria-label="移出题库" onClick={onDismiss}>
                  <ArchiveX size={14} />
                </button>
              ) : null}
              {insertInto && onInsert ? (
                <button type="button" className="question-card-insert" disabled={busy} title={insertTitle} aria-label={`插入到《${insertInto}》`} onClick={onInsert}>
                  <CornerDownLeft size={14} />
                </button>
              ) : !insertInto && onStart ? (
                <button type="button" className="question-card-insert" disabled={busy} title="用它新建文档，接着为它配题" aria-label="用它新建文档" onClick={onStart}>
                  <FilePlus2 size={14} />
                </button>
              ) : null}
              {onEdit ? (
                <button type="button" className="question-card-edit" title="编辑" aria-label="编辑这段知识" onClick={() => onEdit(null)}>
                  <PenLine size={14} />
                </button>
              ) : null}
              {onToggleBasket ? (
                <button type="button" className={`question-card-basket${inBasket ? " selected" : ""}`} aria-pressed={inBasket}
                  title={inBasket ? "已在选题篮，点击移出" : "加入选题篮"} aria-label={inBasket ? "已在选题篮，点击移出" : "加入选题篮"} onClick={onToggleBasket}>
                  <ShoppingBasket size={15} />
                </button>
              ) : null}
            </>}
          </div>}
        </div>
      </header>
      <div className="question-card-body shows-text">
        {snapshot && !(snapshot instanceof Error) ? (
          <KnowledgeCardPaper snapshot={snapshot} highlight={highlight} editing={editing} active={active} foldLong={foldLong} caret={editCaret} toolbarHost={editing ? toolbarHost : null} onClose={onEditClose} />
        ) : snapshot instanceof Error ? <p className="question-card-edit-note is-error" role="alert"><span>{snapshot.message}</span></p>
          : <KnowledgeText item={item} highlight={highlight} />}
      </div>
      {editNote && !editing ? (
        <p className="question-card-edit-note" aria-live="polite">
          <span>{editNote.text}</span>
          {editNote.undoId ? <button type="button" onClick={() => onUndoEdit(editNote.undoId!)}>撤销</button> : null}
        </p>
      ) : null}
      {editing ? null : (
        <footer className="question-card-foot">
          {item.tags.map(tag => (
            <button key={tag} type="button" className="question-card-tag" title={`只看“${tag}”`} onClick={() => onPickTag(tag)}><Tag className="question-card-tag-icon" size={11} aria-hidden="true" /><span className="question-card-tag-label">{near ? tagName(tag) : tag}</span></button>
          ))}
          <button type="button" className="question-card-solutions knowledge-card-find" onClick={onFindQuestions}
            title={item.tags.length ? `找带有“${item.tags.join("”“")}”的题` : `搜索“${knowledgeTitleWords(item.title)}”相关的题`}>
            找相关的题<ChevronRight size={13} aria-hidden="true" />
          </button>
        </footer>
      )}
    </article>
  );
}

const NO_HIGHLIGHT: QuestionBankHighlight = { words: [], tokens: [] };

/** A piece of knowledge drawn as on its page, as its card shows it, for a basket row opened to look at it. */
export function KnowledgePreview({ entry }: { entry: KnowledgeEntry }) {
  const [snapshot, setSnapshot] = useState<KnowledgeSnapshot | Error | null>(null);
  useEffect(() => {
    let cancelled = false;
    readSnapshot(entry).then(found => { if (!cancelled) setSnapshot(found); }, reason => { if (!cancelled) setSnapshot(reason instanceof Error ? reason : new Error(String(reason))); });
    return () => { cancelled = true; };
  }, [entry.path, entry.knowledgeId, entry.contentHash]);
  return (
    <div className="question-bank-preview knowledge-preview">
      {snapshot && !(snapshot instanceof Error) ? <KnowledgeCardPaper snapshot={snapshot} highlight={NO_HIGHLIGHT} editing={false} active caret={null} toolbarHost={null} onClose={() => {}} />
        : snapshot instanceof Error ? <p className="question-basket-note warning">{snapshot.message}</p>
        : <KnowledgeText item={entry} highlight={NO_HIGHLIGHT} />}
    </div>
  );
}

/** Before its document is read: the indexed words, with formulas. */
function KnowledgeText({ item, highlight }: { item: KnowledgeEntry; highlight: QuestionBankHighlight }) {
  const lines = item.text.split("\n").slice(0, 12);
  return (
    <div className="question-bank-rich knowledge-card-text">
      <p><strong><QuestionBankText text={item.title} highlight={highlight} formatFormulas /></strong></p>
      {lines.map((line, index) => <p key={index}><QuestionBankText text={line} highlight={highlight} formatFormulas /></p>)}
    </div>
  );
}

/** The words a piece of knowledge opens with: its heading, its box's title or its first line. */
function knowledgeFirstLine(node: KnowledgeSnapshot["nodes"][number] | undefined): string {
  if (!node) return "";
  if (node.type === "box" && typeof node.attrs?.label === "string" && node.attrs.label.trim()) return node.attrs.label.trim();
  return nodeText(node as never).split("\n").map(line => line.trim()).find(Boolean) ?? "";
}
