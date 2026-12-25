import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { chalkLeeGraphicPicture } from "@chalklee/format";
import { AlertTriangle, BookOpenText, CheckCircle2, ChevronDown, ChevronRight, CornerDownLeft, FilePlus2, GripVertical, LocateFixed, Replace, ShoppingBasket, SquareLibrary, X } from "lucide-react";
import { basketItemUsable, draftQuestionSnapshot, matchesQuestionTypeFilter, questionTypeFilterValues, questionTypeFilterLabel, QUESTION_FILTER_CHOICE, type QuestionBankEntry, type QuestionBankLocation, type QuestionBasketDraft, type QuestionBasketItem } from "../../../shared/questionBank/search";
import type { KnowledgeEntry } from "../../../shared/questionBank/knowledge";
import { KnowledgePreview } from "./KnowledgeList";
import { CHALKLEE_BASKET_DRAG_TYPE } from "../editor/questionBasket";
import { PanelEmptyNote } from "../ui/PanelEmptyNote";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";
import { isChoiceTypeName } from "../../../shared/questionBank/questionTypes";
import { printedCitation } from "../../../shared/document/citation";
import { DifficultyStars, QuestionBankText, QuestionPreview, QuestionSnapshotView, QuestionTypeTag, questionSourceLabel } from "./QuestionBankContent";
import { basketItemKey, questionLocationOf, replaceQuestionLabel, type QuestionReplaceTarget } from "./questionPresentation";

export interface QuestionBasketInsertTarget {
  title: string | null;
  reason: string | null;
  /** The question the caret is in on that paper, which a question of the basket can take the place of. */
  replace?: QuestionReplaceTarget | null;
}

export interface QuestionBasketPanelProps {
  basket: QuestionBasketItem[];
  target: QuestionBasketInsertTarget;
  inserting: boolean;
  onChange(items: QuestionBasketItem[]): void;
  /** `keys` limits the insertion to some items; all usable items otherwise. */
  onInsert(keys?: readonly string[]): void;
  /** Puts this question in place of the one the caret is in on the paper. */
  onReplace(key: string): void;
  /** Creates a new paper holding the usable items in basket order; `keys` limits it to some items. */
  onCompose(keys?: readonly string[]): void;
  onLocate(location: QuestionBankLocation): void;
  /** Opens a piece of knowledge's document at it. */
  onOpenKnowledge(entry: KnowledgeEntry): void;
  onSearch(): void;
}

const NO_HIGHLIGHT = { words: [], tokens: [] };

/** The summary's value for pieces of knowledge; questions are filtered by their type's name. */
const KNOWLEDGE_KIND = "\u0000knowledge";
/** What an item is counted as in the summary: knowledge or its question type; null while it cannot be inserted. */
const basketItemKind = (item: QuestionBasketItem) => !basketItemUsable(item) ? null : item.knowledgeId ? KNOWLEDGE_KIND : item.entry!.type;
const matchesBasketFilter = (item: QuestionBasketItem, filter: string) => {
  const kind = basketItemKind(item);
  return kind !== null && matchesQuestionTypeFilter(kind, filter);
};

/** Cache the small thumbnails, not the original pictures. Each mounted row
 * owns its own URL so evicting another row never breaks the visible image. */
const thumbCache = new Map<string, Blob | null>();
const pendingThumbnails = new Set<() => Promise<void>>();
let activeThumbnails = 0;
function pumpThumbnails() {
  while (activeThumbnails < 3 && pendingThumbnails.size) {
    const job = pendingThumbnails.values().next().value!;
    pendingThumbnails.delete(job);
    activeThumbnails++;
    void job().finally(() => { activeThumbnails--; pumpThumbnails(); });
  }
}

async function compactThumbnail(blob: Blob): Promise<Blob> {
  try {
    const image = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    try {
      const scale = Math.min(1, 128 / Math.max(image.width, image.height));
      if (scale === 1) return blob;
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      if (!context) return blob;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value ?? blob), "image/png"));
    } finally { image.close(); canvas.width = canvas.height = 0; }
  } catch { return blob; }
}

/** A staged question's first drawn figure, stem first, as an SVG picture; null when it has none. */
/** A row's words: a subquestion taken by itself says itself after its group's material, which alone says only 选一选. */
function basketRowText(entry: QuestionBankEntry) {
  const [sub] = entry.partOf ? entry.subQuestions : [];
  return sub ? `${entry.stem} ${sub.number} ${sub.text}` : entry.stem;
}

export function draftFigureSvg(node: QuestionBasketDraft["node"]): string | null {
  type Part = { type?: string; attrs?: { svg?: unknown }; content?: unknown[] };
  const find = (parts: readonly unknown[] | undefined): string | null => {
    for (const part of parts ?? []) {
      const value = part as Part;
      if (value?.type === "graphic" && typeof value.attrs?.svg === "string" && value.attrs.svg) return value.attrs.svg;
      const inner = find(value?.content);
      if (inner) return inner;
    }
    return null;
  };
  const stem = (node.content as Part[]).find(part => part?.type === "questionStem" || part?.type === "questionMaterial");
  return find(stem?.content) ?? find(node.content);
}

const hasSolutionText = (entry: QuestionBankEntry | null) => Boolean(entry?.answer || entry?.analysis);

/** A staged question read from its own copy, answers and analysis folded like a saved question's preview. */
function DraftPreview({ draft, questionId, relativePath, hasSolutions }: { draft: QuestionBasketDraft; questionId: string; relativePath: string; hasSolutions: boolean }) {
  const [showSolutions, setShowSolutions] = useState(false);
  const snapshot = useMemo(() => draftQuestionSnapshot(draft, questionId, relativePath), [draft, questionId, relativePath]);
  return (
    <div className="question-bank-preview">
      <QuestionSnapshotView snapshot={snapshot} highlight={NO_HIGHLIGHT} showSolutions={{ answer: showSolutions, analysis: showSolutions }} />
      {hasSolutions ? (
        <div className="question-bank-preview-actions">
          <button type="button" className="question-bank-link" aria-expanded={showSolutions} onClick={() => setShowSolutions(value => !value)}>
            {showSolutions ? <ChevronDown size={12} /> : <ChevronRight size={12} />}答案与解析
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The question's first figure as a small recognition cue in collapsed rows. */
function BasketThumb({ path, questionId, contentHash }: { path: string; questionId: string; contentHash: string }) {
  const key = `${path} ${questionId} ${contentHash}`;
  const [picture, setPicture] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    const job = async () => {
      try {
        let blob = thumbCache.get(key);
        if (blob === undefined) {
          const thumb = await window.chalkLee.readQuestionThumbnail(path, questionId);
          if (cancelled) return;
          blob = thumb ? await compactThumbnail(new Blob([thumb.data], { type: thumb.mediaType })) : null;
          if (cancelled) return;
        }
        if (blob === null || blob.size <= 128 * 1024) {
          thumbCache.delete(key);
          thumbCache.set(key, blob);
          if (thumbCache.size > 100) thumbCache.delete(thumbCache.keys().next().value!);
        }
        if (blob && !cancelled) {
          url = URL.createObjectURL(blob);
          setPicture({ key, url });
        }
      } catch { /* A missing image should not block the basket. */ }
    };
    pendingThumbnails.add(job);
    pumpThumbnails();
    return () => { cancelled = true; pendingThumbnails.delete(job); if (url) URL.revokeObjectURL(url); };
  }, [key, path, questionId]);
  if (picture?.key !== key) return null;
  return <img className="question-basket-thumb" src={picture.url} alt="" draggable={false} />;
}

/** Collected questions from any paper or search, in the right pane beside the paper they go into. */
export function QuestionBasketPanel({ basket, target, inserting, onChange, onInsert, onReplace, onCompose, onLocate, onOpenKnowledge, onSearch }: QuestionBasketPanelProps) {
  const replace = target.title ? target.replace ?? null : null;
  const [confirmClear, setConfirmClear] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ key: string; after: boolean } | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  // The whole basket in summary: pieces of knowledge first, then the questions by type, and their total score.
  const summary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of basket) {
      const kind = basketItemKind(item);
      if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    const knowledge = counts.get(KNOWLEDGE_KIND);
    const names = [...counts.keys()].filter(value => value !== KNOWLEDGE_KIND);
    const choices = names.filter(isChoiceTypeName).reduce((sum, name) => sum + counts.get(name)!, 0);
    const types = questionTypeFilterValues(names, choices && filter === QUESTION_FILTER_CHOICE ? filter : null);
    const grouped = types.includes(QUESTION_FILTER_CHOICE);
    const kinds = [
      ...knowledge ? [{ value: KNOWLEDGE_KIND, label: "知识", count: knowledge }] : [],
      ...types.map(value => ({
        value, label: grouped ? questionTypeFilterLabel(value) : value, count: value === QUESTION_FILTER_CHOICE ? choices : counts.get(value)!
      }))
    ];
    const questions = basket.filter(item => basketItemKind(item) && item.entry && !item.knowledgeId);
    const scored = questions.length > 0 && questions.every(item => item.entry!.score != null);
    return { kinds, score: scored ? questions.reduce((total, item) => total + item.entry!.score!, 0) : null };
  }, [basket, filter]);
  // A kind picked in the summary shows only its items, and the actions below act on what is shown.
  // With one kind left there is nothing to pick between, and a kind that is gone lets the filter go.
  const activeFilter = filter && summary.kinds.length > 1 && summary.kinds.some(kind => kind.value === filter) ? filter : null;
  useEffect(() => { if (filter && !activeFilter) setFilter(null); }, [filter, activeFilter]);
  const shown = activeFilter ? basket.filter(item => matchesBasketFilter(item, activeFilter)) : basket;
  const usable = shown.filter(basketItemUsable);
  const usableKnowledge = usable.filter(item => item.knowledgeId).length;
  const usableQuestions = usable.length - usableKnowledge;
  const shownKeys = activeFilter ? usable.map(basketItemKey) : undefined;
  const countWords = [usableKnowledge ? `${usableKnowledge} 条知识` : "", usableQuestions ? `${usableQuestions} 题` : ""].filter(Boolean).join("和 ");

  const move = useCallback((from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || to >= basket.length) return;
    const next = [...basket];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  }, [basket, onChange]);

  const onDrop = (event: DragEvent, item: QuestionBasketItem) => {
    event.preventDefault();
    if (dragKey && drop) {
      const from = basket.findIndex(candidate => basketItemKey(candidate) === dragKey);
      let to = basket.findIndex(candidate => basketItemKey(candidate) === basketItemKey(item)) + (drop.after ? 1 : 0);
      if (from < to) to--;
      move(from, to);
    }
    setDragKey(null); setDrop(null);
  };

  return (
    <section className="question-basket" aria-label="选题篮">
      <header className="question-pane-header">
        <ShoppingBasket size={15} aria-hidden="true" />
        <strong>选题篮</strong>
        {basket.length ? <span className="question-pane-count">{basket.length}</span> : null}
        <span className="question-pane-spacer" />
        {basket.length ? (
          <button type="button" className={`question-pane-text-button${confirmClear ? " danger" : ""}`} title={activeFilter ? `移出显示的 ${shown.length} 项` : undefined} onClick={() => {
            if (!confirmClear) { setConfirmClear(true); return; }
            const removed = new Set(shown.map(basketItemKey));
            onChange(activeFilter ? basket.filter(item => !removed.has(basketItemKey(item))) : []);
            setConfirmClear(false); setExpanded(null);
          }}>
            {confirmClear ? "确认清空" : "清空"}
          </button>
        ) : null}
      </header>
      {basket.length ? <>
        <div className="question-basket-summary" role="group" aria-label="题型统计">
          {summary.kinds.map(kind => summary.kinds.length > 1 ? (
            <button
              key={kind.value}
              type="button"
              className="question-basket-filter"
              aria-pressed={activeFilter === kind.value}
              title={activeFilter === kind.value ? "显示全部" : `只看${kind.label}`}
              onClick={() => { setFilter(current => current === kind.value ? null : kind.value); setConfirmClear(false); }}
            >{kind.label}<b>{kind.count}</b></button>
          ) : <span key={kind.value} className="question-basket-filter">{kind.label}<b>{kind.count}</b></span>)}
          {summary.score != null ? <span className="question-basket-filter score">共<b>{summary.score}</b>分</span> : null}
        </div>
        <SidebarOverlayScrollArea className="question-basket-scroll">
          <ol className="question-basket-list">
            {basket.map((item, index) => {
              if (activeFilter && !matchesBasketFilter(item, activeFilter)) return null;
              const key = basketItemKey(item);
              const entry = item.entry;
              const draft = item.draft;
              const piece = item.knowledgeId ? item.knowledge ?? null : null;
              const location = !draft && entry ? questionLocationOf(entry) : null;
              const insertedInto = item.insertedInto.at(-1)?.split("/").pop()?.replace(/\.chalklee$/i, "");
              const canPreview = Boolean(draft || location || piece);
              const expandedOpen = expanded === key && canPreview;
              const draftSvg = draft && !expandedOpen ? draftFigureSvg(draft.node) : null;
              return (
                <li
                  key={key}
                  className={`question-basket-row${expandedOpen ? " expanded" : ""}${dragKey === key ? " dragging" : ""}${drop?.key === key && dragKey !== key ? drop.after ? " drop-after" : " drop-before" : ""}${item.status === "missing" ? " missing" : ""}`}
                  draggable={!expandedOpen}
                  onDragStart={event => {
                    setDragKey(key);
                    // Moves within the basket; copies when dropped on the paper.
                    event.dataTransfer.effectAllowed = "copyMove";
                    try { event.dataTransfer.setData(CHALKLEE_BASKET_DRAG_TYPE, key); event.dataTransfer.setData("text/plain", key); } catch { /* Drag data is optional. */ }
                  }}
                  onDragOver={event => {
                    if (!dragKey) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    const rect = event.currentTarget.getBoundingClientRect();
                    setDrop({ key, after: event.clientY > rect.top + rect.height / 2 });
                  }}
                  onDrop={event => onDrop(event, item)}
                  onDragEnd={() => { setDragKey(null); setDrop(null); }}
                >
                  <div
                    className="question-basket-body"
                    role="button"
                    tabIndex={0}
                    aria-expanded={expandedOpen}
                    aria-label={`第 ${index + 1} 项，${item.knowledgeId ? `知识${piece ? `“${piece.title}”` : ""}` : draft ? draft.sourceLabel : entry ? questionSourceLabel(entry) : "题目"}。回车展开预览，Option 加方向键调整顺序`}
                    onClick={event => { if (canPreview && !(event.target as HTMLElement).closest("button, .question-bank-preview")) setExpanded(current => current === key ? null : key); }}
                    onKeyDown={event => {
                      if (event.target !== event.currentTarget) return;
                      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
                        event.preventDefault();
                        // Past the neighbour that is shown: under a filter the ones between stay where they are.
                        const neighbour = shown[shown.indexOf(item) + (event.key === "ArrowUp" ? -1 : 1)];
                        if (neighbour) move(index, basket.indexOf(neighbour));
                      } else if ((event.key === "Enter" || event.key === " ") && canPreview) {
                        event.preventDefault();
                        setExpanded(current => current === key ? null : key);
                      } else if (event.key === "Delete" || event.key === "Backspace") {
                        event.preventDefault();
                        onChange(basket.filter(candidate => basketItemKey(candidate) !== key));
                      }
                    }}
                  >
                    <div className="question-basket-row-head">
                      <span className="question-basket-index" aria-hidden="true"><span className="question-basket-number">{index + 1}</span><GripVertical className="question-basket-grip" size={13} /></span>
                      {item.knowledgeId ? <span className="question-type-tag question-basket-knowledge-tag"><BookOpenText size={12} aria-hidden="true" />知识</span> : null}
                      {entry ? <QuestionTypeTag type={entry.type} /> : null}
                      {entry?.difficulty ? <DifficultyStars difficulty={entry.difficulty} /> : null}
                      {entry?.score != null ? <span className="question-basket-score">{entry.score} 分</span> : null}
                    </div>
                    {expandedOpen && piece ? (
                      <KnowledgePreview entry={piece} />
                    ) : item.knowledgeId ? (
                      <div className="question-basket-stem-row">
                        <div className="question-basket-stem">
                          {piece ? <><strong>{piece.title}</strong>{piece.text ? <> <QuestionBankText text={piece.text.split("\n").join(" ")} highlight={NO_HIGHLIGHT} /></> : null}</>
                            : item.status === "pending" ? "正在读取…" : "原知识已删除"}
                        </div>
                      </div>
                    ) : expandedOpen && draft ? (
                      <DraftPreview draft={draft} questionId={item.questionId} relativePath={item.relativePath} hasSolutions={hasSolutionText(entry)} />
                    ) : expandedOpen && entry && location ? (
                      <QuestionPreview path={location.path} questionId={location.questionId} part={Boolean(item.groupId)} contentHash={`${location.contentHash} ${entry.renderHash}`} fallback={basketRowText(entry)} highlight={NO_HIGHLIGHT} hasSolutions={hasSolutionText(entry)} />
                    ) : (
                      <div className="question-basket-stem-row">
                        <div className="question-basket-stem">
                          {/* As on the card and in the paper it goes into, the citation is printed before the stem. */}
                          {entry ? <>{entry.citation ? printedCitation(entry.citation) : null}<QuestionBankText text={basketRowText(entry)} highlight={NO_HIGHLIGHT} /></> : item.status === "pending" ? "正在读取…" : "原题已删除"}
                        </div>
                        {!draft && entry && location && entry.imageCount > 0 ? <BasketThumb path={location.path} questionId={location.questionId} contentHash={`${location.contentHash} ${entry.renderHash}`} /> : null}
                        {draft && draftSvg ? <img className="question-basket-thumb" src={chalkLeeGraphicPicture(draftSvg)} alt="" /> : null}
                      </div>
                    )}
                    <p className="question-basket-source" title={draft ? [draft.sourceLabel, draft.direction].filter(Boolean).join("，") : piece ? `${piece.relativePath}${piece.trail.length ? `\n${piece.trail.join(" › ")}` : ""}` : entry?.relativePath ?? item.relativePath}>
                      {draft ? draft.sourceLabel : piece ? [piece.documentTitle, ...piece.trail.slice(-1)].join(" › ") : entry ? questionSourceLabel(entry) : item.relativePath.split("/").pop()?.replace(/\.chalklee$/i, "")}
                    </p>
                    {item.status === "changed" ? <p className="question-basket-note warning"><AlertTriangle size={11} />{item.knowledgeId ? "原知识" : "原题"}保存后有修改，将插入最新内容</p> : null}
                    {item.status === "missing" ? <p className="question-basket-note warning"><AlertTriangle size={11} />{item.knowledgeId ? "原知识" : "原题"}已删除或无法读取，插入时跳过</p> : null}
                    {insertedInto ? <p className="question-basket-note done"><CheckCircle2 size={11} />已插入《{insertedInto}》</p> : null}
                  </div>
                  <div className="question-basket-row-actions">
                    {canPreview ? <button type="button" title={target.title ? `插入到《${target.title}》` : target.reason ?? "插入到当前文档"} aria-label={item.knowledgeId ? "插入这条知识" : "插入这道题"} disabled={!target.title || inserting} onClick={() => onInsert([key])}><CornerDownLeft size={13} /></button> : null}
                    {canPreview && !item.knowledgeId && replace && !(location?.path === replace.path && location.questionId === replace.id) ? <button type="button" title={`${replaceQuestionLabel(replace.label)}，可撤销`} aria-label={replaceQuestionLabel(replace.label)} disabled={inserting} onClick={() => onReplace(key)}><Replace size={13} /></button> : null}
                    {location ? <button type="button" title="在文档中定位" aria-label="在文档中定位" onClick={() => onLocate(location)}><LocateFixed size={13} /></button> : null}
                    {piece ? <button type="button" title="在文档中定位" aria-label="在文档中定位" onClick={() => onOpenKnowledge(piece)}><LocateFixed size={13} /></button> : null}
                    <button type="button" title="移出选题篮" aria-label="移出选题篮" onClick={() => onChange(basket.filter(candidate => basketItemKey(candidate) !== key))}><X size={13} /></button>
                  </div>
                </li>
              );
            })}
          </ol>
        </SidebarOverlayScrollArea>
        <footer className="question-basket-footer">
          {target.title ? (
            <div className="question-basket-footer-actions">
              <button type="button" className="question-basket-insert" disabled={!usable.length || inserting} title={`插入到《${target.title}》`} onClick={() => onInsert(shownKeys)}>
                <CornerDownLeft size={14} />
                <span>{inserting ? "正在插入…" : <>插入 {countWords}到《<em>{target.title}</em>》</>}</span>
              </button>
              <button type="button" className="question-basket-compose" disabled={!usable.length || inserting} title={activeFilter ? `新建一份文档，按篮中顺序放入显示的 ${countWords}` : "新建一份文档，按篮中顺序放入全部内容"} onClick={() => onCompose(shownKeys)}>
                <FilePlus2 size={14} />
                <span>组成新文档</span>
              </button>
            </div>
          ) : (
            <button type="button" className="question-basket-insert" disabled={!usable.length || inserting} onClick={() => onCompose(shownKeys)}>
              <FilePlus2 size={14} />
              <span>{inserting ? "正在新建…" : usableKnowledge ? "组成新文档" : `用 ${countWords}组成新文档`}</span>
            </button>
          )}
          <small>{target.title ? usableKnowledge ? "按篮中顺序插在光标处，可撤销" : "插在光标所在题之后，可撤销" : "新建文档并按顺序放入；打开文档后也可插入"}</small>
        </footer>
      </> : (
        <PanelEmptyNote icon={<ShoppingBasket size={20} />} title="选题篮是空的">
          <p>在卷面题目上方的工具条点 <ShoppingBasket size={12} aria-label="选题篮按钮" /> 加入，或在题库的题目和知识上点<span className="nowrap">“加入选题篮”</span>。攒好后一起插入正在编辑的文档。</p>
          <button type="button" className="question-bank-button" onClick={onSearch}><SquareLibrary size={13} />去题库选题</button>
        </PanelEmptyNote>
      )}
    </section>
  );
}
