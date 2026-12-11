import { useEditor, EditorContent } from "@tiptap/react";
import { ArrowUpRight, BookX, ChevronDown, ChevronUp, CornerDownLeft, FilePlus2, ShoppingBasket, Tag, TextSearch } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { knowledgeTitleWords, type KnowledgeEntry, type KnowledgeResult, type KnowledgeSnapshot } from "../../../shared/questionBank/knowledge";
import { nodeText } from "../../../shared/questionBank/search";
import { chalkLeeQuestionNumberPaperAttributes } from "../editor/autoNumbers";
import { prepareEditorContent } from "../editor/editorContent";
import { chalkLeeExtensions } from "../editor/editorSchema";
import { ChalkLeeImageDisplayContext, createChalkLeeImageDisplayUrls } from "../editor/imageDisplayUrls";
import { chalkLeeEditorLayout } from "../editor/layoutAppearance";
import { chalkLeeSearchDecorations, chalkLeeSearchHighlightKey, chalkLeeSearchHighlightTransaction } from "../editor/searchHighlight";
import { QuestionBankText } from "./QuestionBankContent";
import { QUESTION_CARD_FOLD_HEIGHT, questionCardFolds } from "./questionCardFold";
import { useQuestionCardLook } from "./questionCardLook";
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

export interface KnowledgeListProps {
  library: QuestionLibrary;
  highlight: QuestionBankHighlight;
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
}

/**
 * 知识 in 本地搜题: each card is an explanation from a saved document, drawn as on its page. It goes into the document
 * open in 文档 where the caret is, and its questions are a click away, listed by its knowledge points.
 */
export function KnowledgeList({ library, highlight, insertInto, busy, onInsert, onStart, onOpen, onDismiss, inBasket, onToggleBasket }: KnowledgeListProps) {
  const { knowledge, selectedKnowledge, selectKnowledge, setKind, setSelection } = library;
  const items = knowledge?.items ?? [];
  const selectedKey = selectedKnowledge ? knowledgeItemKey(selectedKnowledge) : null;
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
    if (event.target !== event.currentTarget) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = items[index + step];
    if (!next) return;
    selectKnowledge(next);
    const list = event.currentTarget.parentElement;
    (list?.querySelectorAll<HTMLElement>(".knowledge-card")[index + step])?.focus();
  };
  return <>
    {items.map((item, index) => (
      <KnowledgeCard
        key={knowledgeItemKey(item)}
        item={item}
        selected={selectedKey === knowledgeItemKey(item)}
        highlight={highlight}
        insertInto={insertInto}
        busy={busy}
        onSelect={() => selectKnowledge(item)}
        onInsert={onInsert ? () => onInsert(item) : undefined}
        onStart={onStart ? () => onStart(item) : undefined}
        onOpen={() => onOpen(item)}
        onDismiss={onDismiss ? () => onDismiss(item) : undefined}
        inBasket={inBasket?.(item) ?? false}
        onToggleBasket={onToggleBasket ? () => onToggleBasket(item) : undefined}
        onFindQuestions={() => findQuestions(item)}
        onPickTag={tag => setSelection({ scope: "tags", nodes: [{ kind: "tag", name: tag }] })}
        onKeyDown={event => onCardKeyDown(event, index)}
      />
    ))}
  </>;
}

function KnowledgeCard({ item, selected, highlight, insertInto, busy, onSelect, onInsert, onStart, onOpen, onDismiss, inBasket, onToggleBasket, onFindQuestions, onPickTag, onKeyDown }: {
  item: KnowledgeResult;
  selected: boolean;
  highlight: QuestionBankHighlight;
  insertInto: string | null;
  busy: boolean;
  onSelect(): void;
  onInsert?(): void;
  onStart?(): void;
  onOpen(): void;
  onDismiss?(): void;
  inBasket: boolean;
  onToggleBasket?(): void;
  onFindQuestions(): void;
  onPickTag(tag: string): void;
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;
}) {
  const ref = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [snapshot, setSnapshot] = useState<KnowledgeSnapshot | Error | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || near) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setNear(true); },
      { root: element.closest(".question-library-list"), rootMargin: "600px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    readSnapshot(item).then(found => { if (!cancelled) setSnapshot(found); }, reason => { if (!cancelled) setSnapshot(reason instanceof Error ? reason : new Error(String(reason))); });
    return () => { cancelled = true; };
  }, [near, item.path, item.knowledgeId, item.contentHash]);
  const insertTitle = insertInto ? `插入到“${insertInto}”的光标处，可撤销` : "先在“文档”中打开要插入的 ChalkLee 文档";
  // A name ChalkLee AI gave it, where its own first line does not say it, heads the card after the headings it is under.
  const firstLine = snapshot && !(snapshot instanceof Error) ? knowledgeFirstLine(snapshot.nodes[0]) : null;
  const trail = firstLine !== null && !firstLine.includes(item.title) ? [...item.trail, item.title] : item.trail;
  return (
    <article ref={ref} className={`question-card knowledge-card${selected ? " selected" : ""}`} role="option" aria-selected={selected}
      aria-label={`${item.title}，${item.documentTitle}`} tabIndex={0}
      onClick={event => { if (!(event.target as HTMLElement).closest("button")) onSelect(); }}
      onFocus={event => { if (event.target === event.currentTarget && !selected) onSelect(); }}
      onKeyDown={onKeyDown}>
      <header className="question-card-head">
        {/* Its own heading opens the content below; the head says which part of the document it is in. */}
        <div className="question-card-head-start knowledge-card-trail" title={[...item.trail, item.title].join(" › ")}>
          <span>{trail.join(" › ")}</span>
        </div>
        <button type="button" className="question-card-source" title={`打开文档并定位到这里\n${item.relativePath}`} onClick={onOpen}>
          <span>{item.documentTitle}</span><ArrowUpRight size={12} aria-hidden="true" />
        </button>
        <div className="question-card-head-end">
          {item.copies ? <span className="question-card-copies" title={`另有 ${item.copies} 份文档包含同样的内容`}>另 {item.copies} 份</span> : null}
          <div className="question-card-actions">
            {onDismiss ? (
              <button type="button" className="question-card-remove" title="不是知识，从知识中去掉，文档内容不变" aria-label="不是知识" onClick={onDismiss}>
                <BookX size={14} />
              </button>
            ) : null}
            <button type="button" className="question-card-similar knowledge-card-find" title={item.tags.length ? `找带有“${item.tags.join("”“")}”的题` : `搜索“${knowledgeTitleWords(item.title)}”相关的题`}
              aria-label="找相关的题" onClick={onFindQuestions}>
              <TextSearch size={14} />
            </button>
            {/* With no document open to go into, it starts one rather than waiting for one. */}
            {!insertInto && onStart ? (
              <button type="button" className="question-card-confirm knowledge-card-insert" disabled={busy} title="用它新建一份文档，接着在旁边配题" aria-label="用它新建文档" onClick={onStart}>
                <FilePlus2 size={13} strokeWidth={2.2} aria-hidden="true" /><span>新建文档</span>
              </button>
            ) : onInsert ? (
              <button type="button" className="question-card-confirm knowledge-card-insert" disabled={busy || !insertInto} title={insertTitle} aria-label={insertTitle} onClick={onInsert}>
                <CornerDownLeft size={13} strokeWidth={2.2} aria-hidden="true" /><span>插入</span>
              </button>
            ) : null}
            {onToggleBasket ? (
              <button type="button" className={`question-card-basket${inBasket ? " selected" : ""}`} aria-pressed={inBasket}
                title={inBasket ? "已在选题篮，点击移出" : "加入选题篮"} aria-label={inBasket ? "已在选题篮，点击移出" : "加入选题篮"} onClick={onToggleBasket}>
                <ShoppingBasket size={15} />
              </button>
            ) : null}
          </div>
        </div>
      </header>
      <div className="question-card-body shows-text">
        {snapshot && !(snapshot instanceof Error) ? <KnowledgePaper snapshot={snapshot} highlight={highlight} />
          : snapshot instanceof Error ? <p className="question-card-edit-note is-error" role="alert"><span>{snapshot.message}</span></p>
          : <KnowledgeText item={item} highlight={highlight} />}
      </div>
      {item.tags.length ? (
        <footer className="question-card-foot">
          {item.tags.map(tag => (
            <button key={tag} type="button" className="question-card-tag" title={`只看“${tag}”`} onClick={() => onPickTag(tag)}><Tag className="question-card-tag-icon" size={11} aria-hidden="true" />{tag}</button>
          ))}
        </footer>
      ) : null}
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
      {snapshot && !(snapshot instanceof Error) ? <KnowledgePaper snapshot={snapshot} highlight={NO_HIGHLIGHT} />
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

/** The explanation drawn by the paper's own editor, read-only, at its page's width and scaled to the card. */
function KnowledgePaper({ snapshot, highlight }: { snapshot: KnowledgeSnapshot; highlight: QuestionBankHighlight }) {
  const pageRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLElement>(null);
  const look = useQuestionCardLook(snapshot.document, pageRef, paperRef, snapshot.paper.hasMath);
  const [expanded, setExpanded] = useState(false);
  const [assets] = useState(() => new Map(snapshot.assets.map(asset => [asset.id, { mediaType: asset.mediaType, data: new Uint8Array(asset.data) }])));
  const readAsset = useCallback((id: string) => assets.get(id), [assets]);
  const [displayUrls] = useState(() => createChalkLeeImageDisplayUrls(readAsset));
  const content = useMemo(() => prepareEditorContent(snapshot.document), [snapshot]);
  const editor = useEditor({
    injectCSS: false,
    immediatelyRender: false,
    editable: false,
    extensions: chalkLeeExtensions,
    content,
    onDestroy: () => displayUrls.clear(),
    editorProps: {
      attributes: { class: "chalklee-editor-content", "aria-label": "知识内容" },
      handleDOMEvents: { mousedown: view => !view.editable }
    }
  });
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const marks = highlight.words.length || highlight.tokens.length ? chalkLeeSearchDecorations(editor.state.doc, null, highlight) : null;
    editor.view.dispatch(marks ? editor.state.tr.setMeta(chalkLeeSearchHighlightKey, marks).setMeta("addToHistory", false) : chalkLeeSearchHighlightTransaction(editor.state, null));
  }, [editor, highlight]);
  const numbering = useMemo(() => chalkLeeQuestionNumberPaperAttributes(chalkLeeEditorLayout(snapshot.document).questionNumbering), [snapshot]);
  const shownHeight = look.height * look.scale;
  const foldable = questionCardFolds(shownHeight);
  const folded = foldable && !expanded;
  // Folding again brings a card whose top had scrolled away back to its start.
  const sheetRef = useRef<HTMLDivElement>(null);
  const wasExpanded = useRef(false);
  useLayoutEffect(() => {
    const folding = wasExpanded.current && !expanded;
    wasExpanded.current = expanded;
    if (!folding) return;
    const card = sheetRef.current?.closest(".knowledge-card"), list = card?.closest(".question-library-list");
    if (card && list && card.getBoundingClientRect().top < list.getBoundingClientRect().top) card.scrollIntoView({ block: "start" });
  }, [expanded]);
  return (
    <div ref={sheetRef} className="question-card-sheet">
      <div ref={pageRef} className="question-card-page" data-ready={editor ? "true" : "false"}>
        <div className="question-card-window" data-fold={folded ? "bottom" : undefined} style={folded ? { height: QUESTION_CARD_FOLD_HEIGHT } : undefined}>
          <article ref={paperRef} {...numbering.attributes} data-chalklee-design={look.scope} data-zoom={look.scale}
            style={{ ...look.style, ...numbering.style } as CSSProperties}
            className="chalklee-paper question-card-paper hide-answer-space">
            {look.labelCss ? <style data-chalklee-design-layout="">{look.labelCss}</style> : null}
            <ChalkLeeImageDisplayContext.Provider value={displayUrls}>
              <EditorContent className="chalklee-editor-surface" editor={editor} />
            </ChalkLeeImageDisplayContext.Provider>
          </article>
        </div>
      </div>
      {foldable ? (
        <button type="button" className="question-card-unfold" aria-expanded={!folded} onClick={() => setExpanded(!expanded)}>
          {folded ? <>展开全部<ChevronDown size={13} aria-hidden="true" /></> : <>收起<ChevronUp size={13} aria-hidden="true" /></>}
        </button>
      ) : null}
    </div>
  );
}

/** The words a piece of knowledge opens with: its heading, its box's title or its first line. */
function knowledgeFirstLine(node: KnowledgeSnapshot["nodes"][number] | undefined): string {
  if (!node) return "";
  if (node.type === "box" && typeof node.attrs?.label === "string" && node.attrs.label.trim()) return node.attrs.label.trim();
  return nodeText(node as never).split("\n").map(line => line.trim()).find(Boolean) ?? "";
}
