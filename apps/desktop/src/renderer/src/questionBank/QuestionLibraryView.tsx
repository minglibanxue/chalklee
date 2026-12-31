import { isQuestionCollectionPath } from "../../../shared/questionBank/search";
import { tagName } from "../ui/tagName";
import { hideManualPopover, showManualPopover } from "../ui/manualPopover";
import { chalkLeeQuestionLabelText, chalkLeeQuestionNumberName } from "@chalklee/format";
import { Archive, ArchiveRestore, ArchiveX, ArrowDownWideNarrow, ArrowUpRight, Check, ChevronDown, CopyPlus, CornerDownLeft, FileText, Folder, ListFilter, PenLine, Presentation, Replace, Search, SearchX, Settings2, ShoppingBasket, SquareLibrary, Tag, X } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import {
  QUESTION_BANK_SORTS, QUESTION_FILTER_CHOICE,
  type QuestionBankCount,
  type QuestionBankLocation,
  type QuestionBankResult,
  type QuestionBasketItem
} from "../../../shared/questionBank/search";
import {
  DifficultyStars,
  QuestionBankText,
  QuestionTypeTag,
  inQuestionBasket,
  type QuestionSolutionVisibility
} from "./QuestionBankContent";
import type { QuestionContentSaveResult } from "../../../shared/questionBank/contentEdit";
import { DEFAULT_FILTER_ROWS, KNOWLEDGE_FILTER_ROWS, LIBRARY_FILTER_ROWS, type QuestionLibraryFilterKey } from "../../../shared/questionBank/filterRows";
import { questionPaperColumnPx } from "../../../shared/questionBank/paperSize";
import type { ChalkLeeQuestionNoteKeeper } from "../editor/ChalkLeeQuestionNote";
import { QuestionCardPaper, type QuestionCardPaperProps } from "./QuestionCardPaper";
import { contentEditText, flushQuestionCardEdit } from "./questionCardEdits";
import { QUESTION_CARD_FOLD_BEYOND, QUESTION_CARD_FOLD_HEIGHT, QUESTION_CARD_UNFOLD_ROOM, hitsOnlyInSolutions, knownQuestionPaperHeight, questionPaperHeightKey } from "./questionCardFold";
import { insertAfterQuestionLabel, knowledgeBasketItems, questionBankHighlight, questionCardTags, questionLocationOf, replaceQuestionLabel, type QuestionBankHighlight } from "./questionPresentation";
import { attachOverlayScrollbars } from "../viewers/overlayScrollbars";
import { AppSelect } from "../ui/AppSelect";
import { APP_MENU_OPEN_EVENT, appSelectMenuPosition } from "../ui/appSelectBehavior";
import { libraryDocumentName } from "./librarySearches";
import { LibraryFilterRow, LibraryRegionRows } from "./LibraryFilterRow";
import { QuestionFolderPicker } from "./QuestionFolderPicker";
import { KnowledgeList } from "./KnowledgeList";
import { KNOWLEDGE_SORTS, isKnowledgeSort, type KnowledgeResult } from "../../../shared/questionBank/knowledge";
import { QuestionTagTreePanel } from "./QuestionTagTreePanel";
import { nodeKey, tagNodeName, tagNodePath } from "./tagSelection";
import { createQuestionPaperQueue, findQuestionCard, readQuestionListPosition, restoreQuestionListPosition, useQuestionCardViewport, type QuestionPaperQueue } from "./questionCardViewport";
import { createQuestionSnapshotLoader, readCardSnapshot, type OpenPaper, type QuestionSnapshotLoader } from "./questionSnapshotCache";
import { isPickModifier, pickKey, pickModifierLabel, pickRange, type PickedQuestion } from "./questionPicks";
import { holdsQuestionCard, startQuestionTagDrag } from "./questionTagDrag";
import { useQuestionArchive } from "./QuestionArchive";
import { removalChangeText, useQuestionRemoval } from "./questionRemoval";
import { libraryFilterLabel as filterLabel, questionKey, type QuestionLibrary, type QuestionLibraryFilters } from "./useQuestionLibrary";

export interface QuestionLibraryViewProps {
  openPaper?: OpenPaper;
  library: QuestionLibrary;
  active: boolean;
  /** Increment to focus the search box when the library is opened. */
  focusRequest: number;
  basket: QuestionBasketItem[];
  /** Whether the left tag sidebar is currently visible. */
  tagSidebarVisible?: boolean;
  /** Toggles the left tag sidebar so the teacher can filter by tags. */
  /** In a split, where the left pane need not be its tags: they are picked from a list by the search box. */
  inlineTags?: boolean;
  onToggleTagSidebar?(): void;
  onToggleBasket(location: QuestionBankLocation, copies: readonly QuestionBankLocation[]): void;
  /** Opens the paper in 文档, selects the question and marks the matched words. */
  onOpenPaper(location: QuestionBankLocation, highlight: QuestionBankHighlight): void;
  /** Selects the question and shows its properties, where every paper holding it is listed. */
  onShowSources?(item: QuestionBankResult): void;
  /** Shown beside a paper to put questions in it, in place of the one the caret is in. */
  beside?: QuestionLibraryBeside;
  /** In 本地搜索 while a paper is open in 文档: a card goes back to it, with the library beside it, to take the place of one of its questions. */
  replaceInPaper?: { title: string; onReplace(item: QuestionBankResult): void };
  /** Opens ChalkLee AI's similar-question generator for this question. */
  onAskSimilar?(item: QuestionBankResult): void;
  /** Opens the full-window teaching whiteboard for the question's currently displayed document. */
  onOpenWhiteboard?(item: QuestionBankResult): void;
  /** Questions ticked here or on papers, by pickKey; a card is ticked when any of its copies is. */
  pickedKeys?: ReadonlySet<string>;
  /** Ticks or unticks a card; `range` (Shift) ticks every card from the last one ticked here instead. */
  onTogglePick?(item: QuestionBankResult, range: readonly QuestionBankResult[] | null): void;
  /** ⌘A: ticks every listed card. */
  onPickMany?(items: readonly QuestionBankResult[]): void;
  onClearPicks?(): void;
  /** What a card takes along when dragged onto a tag in the left pane: itself, or every ticked question when it is one of them. Absent while no tags are shown. */
  draggedQuestions?(item: QuestionBankResult): readonly PickedQuestion[];
  /** Whether a piece of knowledge, or a copy of it, is ticked. */
  isKnowledgePicked?(item: KnowledgeResult): boolean;
  /** Ticks or unticks a knowledge card; `range` (Shift) ticks every card from the last one ticked here instead. */
  onToggleKnowledgePick?(item: KnowledgeResult, range: readonly KnowledgeResult[] | null): void;
  /** ⌘A on knowledge cards: ticks every listed card. */
  onPickManyKnowledge?(items: readonly KnowledgeResult[]): void;
  /** A one-off notice shown above the list, e.g. after batch “移出题库” on the pick bar. */
  externalNotice?: { id: number; text: string; undo?: () => void; error?: boolean } | null;
  /** Writes the note of the copy a card shows to its document; null removes it. */
  onSaveNote?(item: QuestionBankResult, note: string | null): Promise<void>;
  /** 知识 in 本地搜索: where a card can go and how its document opens. */
  knowledge?: QuestionLibraryKnowledge;
}

export interface QuestionLibraryKnowledge {
  /** The name of the document open in 文档 that knowledge goes into where its caret is; null when none is open. */
  insertInto: string | null;
  busy: boolean;
  onInsert(item: KnowledgeResult): void;
  /** With no document to go into: a new one holding it. */
  onStart?(item: KnowledgeResult): void;
  onOpen(item: KnowledgeResult): void;
  /** Adds it to the question basket, or takes it, and its copies, out. */
  onToggleBasket?(item: KnowledgeResult): void;
}

/**
 * The list beside a paper is for choosing what goes in it: each card takes the place of the question the caret is in,
 * or goes after it. Taking questions out of the library, editing them where they came from and asking ChalkLee AI about
 * them stay in 本地搜索.
 */
export interface QuestionLibraryBeside {
  /** The paper's path: a card holding a copy of one of its questions says so. */
  documentPath: string;
  /** The questions on the paper as it is now, saved or not; the library knows it as last saved. */
  documentQuestionIds: ReadonlySet<string>;
  /** Questions placed onto this paper from the library in this session (cardKey -> questionIds still on the paper). */
  placedByCard: ReadonlyMap<string, readonly string[]>;
  /** The question the caret is in on the paper; null while it is in none. */
  target: { id: string; label: string } | null;
  busy: boolean;
  onReplace(item: QuestionBankResult): void;
  /** After the target, or where the caret is while there is none. */
  onInsert(item: QuestionBankResult): void;
  /** A card brought from 本地搜索 to take a question's place: pinned at the top of the list until the search changes. */
  pinned: QuestionBankResult | null;
  /** Choosing questions for knowledge just put in: each goes in after it, the last put in, and none is replaced. */
  pairing?: boolean;
  /** Independent 分屏搜索 or pairing: primary action inserts into the paper rather than replacing a target question. */
  insertOnly?: boolean;
  /** 知识 beside the paper: a card takes the place of the piece the caret is in, or goes in past it. */
  knowledge?: QuestionLibraryBesideKnowledge;
}

export interface QuestionLibraryBesideKnowledge {
  /** The piece of knowledge the caret is in on the paper; null while it is in none. */
  target: { id: string; label: string } | null;
  busy: boolean;
  /** Pieces put on the paper from this list, by card, while still there. */
  placedByCard: ReadonlyMap<string, readonly string[]>;
  onReplace(item: KnowledgeResult): void;
  /** Past the target and its examples, or where the caret is while there is none; questions to pair with it follow. */
  onInsert(item: KnowledgeResult): void;
  onOpen(item: KnowledgeResult): void;
  onToggleBasket?(item: KnowledgeResult): void;
  insertOnly?: boolean;
}

/** A card's content is narrower than the list by the list's padding and its own. */
const LIST_INSET = 20;
const CARD_INSET = 22;
/** The padding around the paper inside a card's body. */
const BODY_INSET = 24;
/** What a card holds besides its body, not counting its padding: the head row and the foot row. */
const CARD_CHROME = 34;
const CARD_FOOT = 28;
/**
 * Room for rounding in the estimated width of the question's column, which is centered in a wider card
 * and must not scale the question down.
 */
const CARD_COLUMN_SLACK = 4;
const ROOM_UPDATE_DELAY_MS = 160;
/** Below this the search box would be left too little room beside the buttons' names. */
const NARROW_CONTROLS = 840;

/** The library's middle pane: search, filter rows, the chosen conditions and whole questions. */
export function QuestionLibraryView({ openPaper, library, active, focusRequest, basket, tagSidebarVisible = true, inlineTags = false, onToggleTagSidebar, onToggleBasket, onOpenPaper, onShowSources, onAskSimilar, onOpenWhiteboard, pickedKeys, onTogglePick, onPickMany, onClearPicks, draggedQuestions, isKnowledgePicked, onToggleKnowledgePick, onPickManyKnowledge, externalNotice, onSaveNote, beside, replaceInPaper, knowledge: knowledgeActions }: QuestionLibraryViewProps) {
  const { response, error, pending, input, setInput, query, setQuery, filters, setFilter, shownFilterRows, toggleFilterRow, sort, setSort, expandLong, setExpandLong, showSolutions, setShowSolutions, showNumbers, setShowNumbers, showCitations, setShowCitations, cardStripes, setCardStripes, selection, setSelection, tree, units, matchAll, setMatchAll, selected, select, documents, folders, setLocations, waitingForLocation, kind, setKind, knowledge } = library;
  // Beside a paper knowledge is listed where the paper can take it.
  const knowledgeMode = kind === "knowledge" && (!beside || Boolean(beside.knowledge));
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [cardRoom, setCardRoom] = useState(0);
  const listContentRef = useRef<HTMLDivElement>(null);
  const scrollbarXRef = useRef<HTMLDivElement>(null);
  const scrollbarYRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const handledFocus = useRef(0);
  const snapshots = useMemo(() => createQuestionSnapshotLoader(item => readCardSnapshot(item, openPaper)), [library.workspaceRoot, openPaper]);
  useEffect(() => () => snapshots.clear(), [snapshots]);
  const { observe, observeNear, revealVisible } = useQuestionCardViewport();
  const [papers] = useState(() => createQuestionPaperQueue(() => listRef.current));
  useLayoutEffect(() => { papers.searching(pending); }, [papers, pending]);
  useEffect(() => () => papers.dispose(), [papers]);
  const rawItems = response?.items ?? [];
  const pinned = beside?.pinned ?? null;
  // Choosing questions for knowledge, those the paper already had come after the rest: its own examples are not what
  // the teacher is looking for. One put in from this list stays where it was.
  const pairingPath = beside?.pairing ? beside.documentPath : null;
  const pairingIds = beside?.pairing ? beside.documentQuestionIds : null;
  const pairingPlaced = beside?.pairing ? beside.placedByCard : null;
  const items = useMemo(() => {
    let ordered = rawItems;
    if (pairingPath && pairingIds) {
      const already = (item: QuestionBankResult) => {
        const placed = pairingPlaced?.get(questionKey(item)) ?? [];
        return [questionLocationOf(item), ...item.duplicates].some(copy => copy.path === pairingPath && pairingIds.has(copy.questionId) && !placed.includes(copy.questionId));
      };
      const later = rawItems.filter(already);
      if (later.length) ordered = [...rawItems.filter(item => !later.includes(item)), ...later];
    }
    if (!pinned) return ordered;
    const pinnedKey = questionKey(pinned);
    const match = ordered.find(candidate => questionKey(candidate) === pinnedKey);
    return [match ?? pinned, ...ordered.filter(candidate => questionKey(candidate) !== pinnedKey)];
  }, [rawItems, pinned, pairingPath, pairingIds, pairingPlaced]);
  // Each search tab comes back where it was scrolled to.
  const searchId = library.currentSearchId;
  const currentSearchRef = useRef(searchId);
  currentSearchRef.current = searchId;
  // Kept with the searches, so one comes back where it was on either side; a list just mounted has yet to go there.
  const scrollPositions = library.scrollPositions;
  const shownSearchRef = useRef(scrollPositions.has(searchId) ? null : searchId);
  // The saved offset may be inside a tall rich card, so give it its full height before restoring.
  // The scroll and resize listeners already track this position. Reading
  // scrollTop during render would also flush layout of the paper beside it.
  const listPosition = scrollPositions.get(searchId);
  const restoringCard = shownSearchRef.current === searchId ? undefined : listPosition?.key;
  const selectedKey = selected ? questionKey(selected) : undefined;
  // One card is edited at a time; what its last edit did stays on it, with the undo.
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editCaret, setEditCaret] = useState<{ x: number; y: number } | null>(null);
  const [editOutcome, setEditOutcome] = useState<{ key: string; text: string; undoId: string | null } | null>(null);
  // Confirming an AI-written answer drops the card from the "AI 写的" list, and taking a question out of the library
  // drops it from every list, so their undo stays above the list.
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const [listNotice, setListNotice] = useState<{ text: string; undo?: () => void; error?: boolean } | null>(null);
  const removal = useQuestionRemoval();
  const showingRemoved = selection.scope === "removed";
  const startEditing = (item: QuestionBankResult, caret: { x: number; y: number } | null) => {
    const key = questionKey(item);
    if (editingKey === key) return;
    snapshots.request(item);
    void flushQuestionCardEdit().then(saved => {
      if (!saved) return;
      setEditOutcome(null);
      setEditCaret(caret);
      setEditingKey(key);
    });
  };
  const finishEditing = (key: string, result: QuestionContentSaveResult | null) => {
    setEditingKey(current => current === key ? null : current);
    if (result) setEditOutcome({ key, text: contentEditText(result), undoId: result.undoId });
    window.requestAnimationFrame(() => findQuestionCard(listContentRef.current, key)?.focus({ preventScroll: true }));
  };
  const undoEdit = (key: string, undoId: string) => {
    setEditOutcome({ key, text: "正在撤销…", undoId: null });
    window.chalkLee.undoQuestionContent(undoId)
      .then(result => setEditOutcome({ key, undoId: null, text: !result.kept.length ? "已撤销这次修改"
        : `${result.restored ? "已撤销，" : ""}${result.kept.map(name => `《${name}》`).join("、")}之后又改过，保留了新的修改` }))
      .catch(reason => setEditOutcome({ key, undoId: null, text: `未能撤销：${reason instanceof Error ? reason.message : String(reason)}` }));
  };
  const confirmAiSolutions = (item: QuestionBankResult) => {
    const key = questionKey(item);
    if (confirmingKey === key) return;
    setConfirmingKey(key);
    const label = item.number ? chalkLeeQuestionNumberName(item.number) : "这道题";
    void window.chalkLee.confirmQuestionAiSolutions(item.path, item.questionId)
      .then(result => {
        const extra = result.papers > 1 ? `，已同步到 ${result.papers} 份文档` : "";
        const failed = result.failed.length ? `，${result.failed.map(name => `《${name}》`).join("、")}未能同步` : "";
        const undoId = result.undoId;
        setListNotice({ text: result.papers ? `已核对${label}${extra}${failed}` : `${label}已核对过`, ...(undoId ? { undo: () => undoConfirm(undoId) } : {}) });
      })
      .catch(reason => setListNotice({ text: `未能核对${label}：${reason instanceof Error ? reason.message : String(reason)}`, error: true }))
      .finally(() => setConfirmingKey(current => current === key ? null : current));
  };
  const undoConfirm = (undoId: string) => {
    setListNotice({ text: "正在撤销…" });
    window.chalkLee.undoQuestionContent(undoId)
      .then(result => setListNotice({ text: !result.kept.length ? "已撤销核对，恢复“答案（AI）”标记"
        : `${result.restored ? "已撤销核对，" : ""}${result.kept.map(name => `《${name}》`).join("、")}之后又改过，保留了新的修改` }))
      .catch(reason => setListNotice({ error: true, text: `未能撤销：${reason instanceof Error ? reason.message : String(reason)}` }));
  };
  /** Takes a question out of the library or puts it back; the documents keep it either way. */
  const setRemoved = (item: QuestionBankResult, removed: boolean) => {
    void removal?.set([questionLocationOf(item)], removed, { label: item.number ? chalkLeeQuestionNumberName(item.number) : "这道题" });
  };
  useEffect(() => { setListNotice(null); }, [searchId, filters.solution, selection.scope]);
  // Taken out of the library, every copy the card stands for; the documents keep their words.
  const dismissKnowledge = (item: KnowledgeResult) => {
    window.chalkLee.dismissKnowledge!(item.path, item.knowledgeId)
      .then(({ undoId }) => setListNotice({ text: `“${item.title}”已移出题库`, ...(undoId ? { undo: () => {
        setListNotice({ text: "正在撤销…" });
        window.chalkLee.undoKnowledgeChange!(undoId)
          .then(result => setListNotice({ text: result.kept.length ? `未能撤销：${result.kept.join("、")}之后又改过知识` : `已放回“${item.title}”`, error: Boolean(result.kept.length) }))
          .catch(reason => setListNotice({ error: true, text: `未能撤销：${reason instanceof Error ? reason.message : String(reason)}` }));
      } } : {}) }))
      .catch(reason => setListNotice({ error: true, text: `未能移出题库：${reason instanceof Error ? reason.message : String(reason)}` }));
  };
  // Whatever took questions out or put them back while the list is shown, a card or the bar, says so above it with the undo.
  const lastRemoval = removal?.lastChange ?? null;
  const shownRemoval = useRef(lastRemoval?.id ?? 0);
  useEffect(() => {
    if (!lastRemoval || lastRemoval.id === shownRemoval.current) return;
    shownRemoval.current = lastRemoval.id;
    if (!active) return;
    const change = lastRemoval;
    setListNotice({ text: removalChangeText(change), error: Boolean(change.error),
      ...(change.error || change.undo ? {} : { undo: () => void removal?.set(change.questions, !change.removed, { label: change.label, undo: true }) }) });
  }, [lastRemoval, active]);
  const shownExternalNotice = useRef(externalNotice?.id ?? 0);
  useEffect(() => {
    if (!externalNotice || externalNotice.id === shownExternalNotice.current) return;
    shownExternalNotice.current = externalNotice.id;
    if (!active) return;
    setListNotice({ text: externalNotice.text, ...(externalNotice.undo ? { undo: externalNotice.undo } : {}), ...(externalNotice.error ? { error: true } : {}) });
  }, [externalNotice, active]);
  useLayoutEffect(() => {
    if (shownSearchRef.current === searchId) return;
    shownSearchRef.current = searchId;
    if (listRef.current) restoreQuestionListPosition(listRef.current, listContentRef.current, scrollPositions.get(searchId));
  }, [searchId]);
  const shownPlace = useRef({ active: active && shownSearchRef.current === searchId, searchId });
  // A paper can finish rendering without a scroll event. Keep the anchor in
  // sync with that new geometry, not just the last wheel position.
  useLayoutEffect(() => {
    const list = listRef.current, content = listContentRef.current;
    if (!active || !list || !content) return;
    const remember = () => {
      if (currentSearchRef.current === searchId && list.clientHeight) scrollPositions.set(searchId, readQuestionListPosition(list, content));
    };
    const observer = new ResizeObserver(remember);
    observer.observe(content);
    return () => { observer.disconnect(); remember(); };
  }, [active, searchId]);
  useLayoutEffect(() => {
    const returning = active && (!shownPlace.current.active || shownPlace.current.searchId !== searchId);
    shownPlace.current = { active, searchId };
    const list = listRef.current, content = listContentRef.current;
    const position = scrollPositions.get(searchId);
    if (!returning || !list || !content || !position) return;
    // Replacing the hidden placeholders with real cards can adjust Chromium's
    // automatic scroll anchor. Restore the saved question and offset as their
    // heights settle; any new teacher interaction ends this restoration.
    const previousAnchor = list.style.overflowAnchor;
    list.style.overflowAnchor = "none";
    const restore = () => restoreQuestionListPosition(list, content, position);
    restore();
    const frame = window.requestAnimationFrame(restore);
    const observer = new ResizeObserver(restore);
    observer.observe(content);
    let stopped = false;
    const events = ["wheel", "pointerdown", "keydown", "touchstart", "input"] as const;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      observer.disconnect(); window.cancelAnimationFrame(frame); window.clearTimeout(timer);
      list.style.overflowAnchor = previousAnchor;
      for (const event of events) window.removeEventListener(event, stop, true);
    };
    const timer = window.setTimeout(() => { restore(); stop(); }, 500);
    for (const event of events) window.addEventListener(event, stop, true);
    return stop;
  }, [active, searchId]);
  useLayoutEffect(() => {
    if (!active || !listRef.current || !listContentRef.current) return;
    revealVisible(listRef.current, listContentRef.current);
    papers.wake();
  }, [active, items, papers, revealVisible, searchId]);
  // Cards waiting to be drawn work out their height from this, without each measuring the list.
  useLayoutEffect(() => {
    const content = listContentRef.current;
    if (!content) return;
    const update = () => {
      if (content.clientWidth) setCardRoom(Math.max(1, content.clientWidth - LIST_INSET - CARD_INSET));
    };
    // Setting it restyles every card, so a window being dragged wider waits until it stops.
    let timer = 0;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, ROOM_UPDATE_DELAY_MS);
    });
    observer.observe(content);
    update();
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, []);

  useEffect(() => {
    const list = listRef.current;
    const content = listContentRef.current;
    const scrollbarX = scrollbarXRef.current;
    const scrollbarY = scrollbarYRef.current;
    if (!list || !content || !scrollbarX || !scrollbarY) return;
    const overlayScrollbars = attachOverlayScrollbars(list, content, scrollbarX, scrollbarY);
    return () => overlayScrollbars.dispose();
  }, []);

  useEffect(() => {
    if (!active || !focusRequest || focusRequest === handledFocus.current) return;
    handledFocus.current = focusRequest;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [active, focusRequest]);

  // Keep the selected question marked, but let typing go straight to search.
  // Keeping native selection focus in a long multicolumn paper makes Chromium
  // recompute its selection bounds on every scroll of the adjacent list.
  useEffect(() => {
    if (!active || !beside || beside.insertOnly || beside.pinned || knowledgeMode) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement?.matches(".chalklee-editor-content")) inputRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);

  const tokens = knowledgeMode ? knowledge?.tokens : response?.tokens;
  const shownQuery = knowledgeMode ? query : response?.query ?? query;
  const highlight = useMemo(() => questionBankHighlight(shownQuery, tokens ?? []), [shownQuery, tokens]);
  const status = knowledgeMode ? knowledge?.status : response?.status;
  const facets = response?.facets;
  const groupedChoices = facets?.types.some(option => option.value === QUESTION_FILTER_CHOICE);
  const tagConditions = selection.scope === "tags" ? selection.nodes : [];
  // Knowledge keeps the grade chosen for questions; the questions' other properties wait until questions are shown again.
  const filterRows = knowledgeMode ? KNOWLEDGE_FILTER_ROWS : LIBRARY_FILTER_ROWS;
  const filterConditions = filterRows.flatMap(({ key, label }) => {
    const value = filters[key];
    return value == null ? [] : [{ key, label, text: filterLabel(key, value, groupedChoices) }];
  });
  // Row visibility only affects the controls. A hidden condition still filters results and has a removable chip.
  const availableRows = filterRows.filter(({ key }) => {
    if (key === "grade") return (knowledgeMode ? knowledge?.facets : facets)?.grades?.length;
    if (key === "kind") return knowledge?.facets.kinds?.length;
    if (key === "year") return facets?.years?.length;
    if (key === "region") return facets?.regions?.length;
    if (key === "solution") return facets?.showSolutions;
    return true;
  });
  const visibleRows = availableRows.filter(row => shownFilterRows.includes(row.key));
  const hiddenConditions = filterConditions.filter(condition => !visibleRows.some(row => row.key === condition.key));
  const hiddenCount = hiddenConditions.length;
  const attributeOptions = filterRows.flatMap(({ key, label }) => {
    const hidden = hiddenConditions.find(condition => condition.key === key);
    const disabled = !availableRows.some(row => row.key === key);
    if (disabled && !hidden) return [];
    return [{
      value: key, label, disabled, toggle: true, meta: hidden?.text,
      title: hidden ? `${label}：${hidden.text}（筛选中）` : undefined
    }];
  });
  const customRows = availableRows.some(row => shownFilterRows.includes(row.key) !== DEFAULT_FILTER_ROWS.includes(row.key));
  const queryText = query.trim();
  const scopeCondition = selection.scope === "untagged" || selection.scope === "removed" && !knowledgeMode;
  const locationCount = documents.length + folders.length;
  const documentLabels = useMemo(() => {
    const names = documents.map(libraryDocumentName);
    const seen = new Set<string>(), repeated = new Set<string>();
    for (const name of names) {
      if (seen.has(name)) repeated.add(name);
      seen.add(name);
    }
    return names.map((name, index) => repeated.has(name) ? documents[index].replace(/\.chalklee$/i, "") : name);
  }, [documents]);
  const conditionCount = tagConditions.length + filterConditions.length + (scopeCondition ? 1 : 0) + locationCount;
  const barConditionCount = conditionCount + (queryText ? 1 : 0);
  const strict = matchAll && units.length > 1;

  // One count at a time: indexing progress sits by the search box; "找到 N 题" closes the condition bar.
  const indexingText = !library.workspaceRoot || status?.state !== "indexing" ? "" : `正在建立索引 ${status.indexedDocuments}/${status.totalDocuments}`;
  const foundText = waitingForLocation || !library.workspaceRoot || status?.state === "indexing" || !barConditionCount ? ""
    : knowledgeMode ? knowledge ? `找到 ${knowledge.total} 条知识` : ""
    : response ? `找到 ${response.total} 题` : "";

  const focusCard = (key: string) => {
    const element = findQuestionCard(listContentRef.current, key);
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: "nearest" });
  };
  // Where the list is narrow, beside a paper or between both sidebars, the buttons by the search box keep only their icons.
  const controlsRef = useRef<HTMLDivElement>(null);
  const [narrowControls, setNarrowControls] = useState(false);
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const observer = new ResizeObserver(() => setNarrowControls(controls.clientWidth < NARROW_CONTROLS));
    observer.observe(controls);
    return () => observer.disconnect();
  }, []);
  const pinnedKey = pinned ? questionKey(pinned) : null;
  const pinnedScrollRef = useRef<string | null>(null);
  useEffect(() => {
    if (!active || !pinnedKey) { pinnedScrollRef.current = null; return; }
    const token = `${searchId}\u0000${pinnedKey}`;
    if (pinnedScrollRef.current === token) return;
    pinnedScrollRef.current = token;
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [active, searchId, pinnedKey]);
  const choose = (item: QuestionBankResult, focus = false) => { select(item); if (focus) focusCard(questionKey(item)); };
  const copiesOf = (item: QuestionBankResult) => [questionLocationOf(item), ...item.duplicates];
  const isPicked = (item: QuestionBankResult) => Boolean(pickedKeys?.size) && copiesOf(item).some(copy => pickedKeys!.has(pickKey(copy.path, copy.questionId)));
  const picking = Boolean(pickedKeys?.size);
  // Shift ticks the run from the card ticked last in this list, as in Finder.
  const pickAnchor = useRef<string | null>(null);
  const togglePick = (item: QuestionBankResult, range: boolean) => {
    if (!onTogglePick) return;
    const key = questionKey(item);
    const run = range && !isPicked(item) ? pickRange(items, questionKey, pickAnchor.current, key) : null;
    pickAnchor.current = key;
    onTogglePick(item, run);
  };
  const clearQuery = () => { setInput(""); setQuery(""); inputRef.current?.focus(); };
  const clearAll = () => { setInput(""); setQuery(""); library.clearConditions(); };
  const onCardKeyDown = (event: KeyboardEvent<HTMLElement>, item: QuestionBankResult) => {
    // Esc and ⌘A also work from the card's tick box, which keeps the focus after a click.
    const fromPick = event.target instanceof Element && event.target.matches(".question-card-pick") && (event.key === "Escape" || event.key.toLowerCase() === "a");
    if (event.target !== event.currentTarget && !fromPick) return;
    const index = items.findIndex(candidate => questionKey(candidate) === questionKey(item));
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = items[index + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) choose(next, true);
      else if (event.key === "ArrowUp") inputRef.current?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      // Beside a paper the card is there to go in it; Enter puts it in place of the question the caret is in.
      if (!beside) onOpenPaper(questionLocationOf(item), highlight);
      else if (beside.insertOnly) {
        if (!beside.busy) beside.onInsert(item);
      } else {
        const key = questionKey(item);
        const isTarget = Boolean(beside.target) && (
          copiesOf(item).some(copy => copy.path === beside.documentPath && copy.questionId === beside.target!.id)
          || (beside.placedByCard.get(key)?.includes(beside.target!.id) ?? false)
        );
        if (beside.target && !beside.busy && !isTarget) beside.onReplace(item);
      }
    } else if (event.key === " ") {
      event.preventDefault();
      onToggleBasket(questionLocationOf(item), copiesOf(item));
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (picking && onClearPicks) onClearPicks();
      else inputRef.current?.focus();
    } else if (event.key.toLowerCase() === "a" && isPickModifier(event) && !event.shiftKey && !event.altKey && onPickMany) {
      event.preventDefault();
      onPickMany(items);
    }
  };

  const filterRow = (key: QuestionLibraryFilterKey, label: string) => {
    if (key === "archive") return <LibraryFilterRow key={key} id={key} name={label}
      options={["saved", "unsaved"].map(value => ({ key: value, label: filterLabel(key, value), on: filters.archive === value, disabled: false }))}
      onPick={picked => setFilter(key, picked === "saved" || picked === "unsaved" ? picked : null)} />;
    if (key === "region") return <LibraryRegionRows key={key} regions={facets?.regions} value={filters.region} onPick={value => setFilter(key, value)} />;
    const entries: readonly QuestionBankCount<string | number>[] | undefined = key === "year" ? facets?.years
      : key === "grade" ? knowledgeMode ? knowledge?.facets.grades : facets?.grades
      : key === "kind" ? knowledge?.facets.kinds
      : key === "type" ? facets?.types
      : key === "solution" ? facets?.solutions
      : facets?.difficulties;
    const chosen = filters[key];
    return (
      <LibraryFilterRow
        key={key}
        id={key}
        name={label}
        options={(entries ?? []).map(entry => ({
          key: String(entry.value), label: filterLabel(key, entry.value, groupedChoices), count: entry.count, on: chosen === entry.value, disabled: entry.count === 0
        }))}
        onPick={picked => setFilter(key, (picked == null ? null : entries?.find(entry => String(entry.value) === picked)?.value ?? null) as QuestionLibraryFilters[typeof key])}
        hint={key === "difficulty" && facets && !facets.rated ? <span className="question-library-filter-hint">在右侧题目属性中设置难度后，即可按难度筛选</span> : null}
      />
    );
  };

  const tagConditionCount = tagConditions.length + (selection.scope === "untagged" ? 1 : 0);
  const sortOptions = knowledgeMode ? KNOWLEDGE_SORTS : QUESTION_BANK_SORTS;
  const activeSort = knowledgeMode && !isKnowledgeSort(sort) ? "default" : sort;
  const currentSort = sortOptions.find(option => option.value === activeSort) ?? sortOptions[0];
  const displayOptions = [
    { value: "expand-long", label: knowledgeMode ? "展开长内容" : "展开长题", title: knowledgeMode ? "较长的知识直接完整展示，不折叠收起" : "长题直接完整展示，不折叠收起", toggle: true, checked: expandLong, setChecked: setExpandLong },
    ...(knowledgeMode ? [] : [
      { value: "show-solutions", label: "展开答案与解析", title: "在题目卡片中默认显示答案与解析", toggle: true, checked: showSolutions, setChecked: setShowSolutions },
      { value: "show-numbers", label: "显示题号", title: "在题干前显示原卷题号", toggle: true, checked: showNumbers, setChecked: setShowNumbers },
      { value: "show-citations", label: "显示出处", title: "在题干前显示题目出处，如（2018 蛟川二模）", toggle: true, checked: showCitations, setChecked: setShowCitations }
    ]),
    { value: "card-stripes", label: "交替底色", title: knowledgeMode ? "隔一条知识加浅灰底色，方便区分" : "隔一道题加浅灰底色，方便区分题目", toggle: true, checked: cardStripes, setChecked: setCardStripes }
  ];
  // Numbers and citations are on by default. The button describes only changes to this view.
  const displayChanges = displayOptions.filter(option => option.checked !== (option.value === "show-numbers" || option.value === "show-citations"));
  const displayActive = displayChanges.length > 0;
  const displayTitle = displayActive ? `显示：${displayChanges.map(option => option.checked ? option.label : `不${option.label}`).join("、")}` : "显示设置";

  return (
    <section className="question-library" aria-label="本地搜索">
      {library.workspaceRoot ? (
        <div ref={controlsRef} className={`question-library-controls${narrowControls ? " is-narrow" : ""}`}>
          <div className="question-library-search-row">
            {!beside || beside.knowledge ? (
              <div className="question-library-kind" role="radiogroup" aria-label="搜索的内容">
                <button type="button" role="radio" aria-checked={!knowledgeMode} onClick={() => setKind("questions")}>题目</button>
                <button type="button" role="radio" aria-checked={knowledgeMode} title="文档中题目之外的讲解，如考点、方法、知识梳理" onClick={() => setKind("knowledge")}>知识</button>
              </div>
            ) : null}
            <label className="question-bank-search question-library-search">
              <Search className="search-field-icon" size={15} aria-hidden="true" />
              <input
                ref={inputRef}
                type="search"
                value={input}
                placeholder={beside ? knowledgeMode ? "搜索知识的标题、内容、文档名或标签" : "搜索题干、公式、文档名或标签" : knowledgeMode ? "搜索知识的标题、内容、文档名或标签，多个词用空格分开" : "搜索题干、选项、公式、文档名或标签，多个词用空格分开"}
                aria-label={knowledgeMode ? "搜索知识" : "搜索题目"}
                autoComplete="off"
                spellCheck={false}
                onChange={event => { setInput(event.target.value); if (!composingRef.current) setQuery(event.target.value); }}
                onCompositionStart={() => { composingRef.current = true; }}
                onCompositionEnd={event => { composingRef.current = false; setQuery(event.currentTarget.value); }}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing || waitingForLocation) return;
                  if (knowledgeMode) {
                    const first = knowledge?.items[0];
                    if ((event.key === "ArrowDown" || event.key === "Enter") && first) {
                      event.preventDefault();
                      library.selectKnowledge(first);
                      listContentRef.current?.querySelector<HTMLElement>(".knowledge-card")?.focus();
                    } else if (event.key === "Escape" && input) { event.preventDefault(); setInput(""); setQuery(""); }
                    return;
                  }
                  if ((event.key === "ArrowDown" || event.key === "Enter") && items[0]) { event.preventDefault(); choose(items[0], true); }
                  else if (event.key === "Escape" && input) { event.preventDefault(); setInput(""); setQuery(""); }
                }}
              />
              {input ? <button type="button" className="question-bank-icon-button" title="清空关键词" aria-label="清空关键词" onClick={clearQuery}><X size={13} /></button> : null}
            </label>
            <div className="question-library-search-actions">
              {beside || inlineTags ? (
                <BesideTagPicker library={library} active={active} count={tagConditionCount} />
              ) : onToggleTagSidebar ? (
                <button
                  type="button"
                  className="question-library-filter-toggle"
                  aria-expanded={tagSidebarVisible}
                  title={tagSidebarVisible ? "按标签筛选（点击收起左侧标签栏）" : "按标签筛选（点击展开左侧标签栏）"}
                  onClick={onToggleTagSidebar}
                >
                  <Tag size={14} aria-hidden="true" />
                  <span>标签</span>
                  {!tagSidebarVisible && tagConditionCount ? <em>{tagConditionCount}</em> : null}
                </button>
              ) : null}
              <QuestionFolderPicker library={library} active={active} />
              {availableRows.length ? (
                <AppSelect
                  className={`question-library-attribute-select${customRows || filterConditions.length ? " is-active" : ""}`}
                  label="属性"
                  title={hiddenCount ? `隐藏的筛选条件：${hiddenConditions.map(item => `${item.label}：${item.text}`).join("、")}` : "选择要显示的筛选属性"}
                  menuAlign="end"
                  menuWidth={196}
                  triggerIcon={<><ListFilter size={14} aria-hidden="true" /><span>属性</span>{hiddenCount ? <em>{hiddenCount}</em> : null}<ChevronDown size={12} aria-hidden="true" /></>}
                  value=""
                  selectedValues={visibleRows.map(row => row.key)}
                  options={[
                    ...attributeOptions,
                    { value: "toggle-all", label: visibleRows.length ? "隐藏全部属性" : "恢复显示", group: " ", action: true }
                  ]}
                  onChange={value => {
                    if (value === "toggle-all") {
                      library.toggleAllFilterRows(knowledgeMode ? "knowledge" : "questions", availableRows.map(row => row.key));
                      return;
                    }
                    const row = availableRows.find(row => row.key === value);
                    if (row) toggleFilterRow(row.key);
                  }}
                />
              ) : null}
              <AppSelect
                className={`question-library-sort-select${activeSort !== "default" ? " is-sorted" : ""}`}
                label="排序方式"
                title={`排序：${currentSort.label}`}
                menuAlign="end"
                menuWidth={168}
                triggerIcon={<><ArrowDownWideNarrow size={14} aria-hidden="true" /><span>{currentSort.buttonLabel}</span><ChevronDown size={12} aria-hidden="true" /></>}
                value={activeSort}
                options={sortOptions.map(option => ({ value: option.value, label: option.label }))}
                onChange={value => {
                  const picked = sortOptions.find(option => option.value === value);
                  if (!picked) return;
                  scrollPositions.delete(searchId);
                  if (listRef.current) listRef.current.scrollTop = 0;
                  setSort(picked.value);
                }}
              />
              <AppSelect
                className={`question-library-display-select${displayActive ? " is-active" : ""}`}
                label="显示设置"
                title={displayTitle}
                menuAlign="end"
                menuWidth={184}
                triggerIcon={<><Settings2 size={14} aria-hidden="true" /><span>显示</span><ChevronDown size={12} aria-hidden="true" /></>}
                value={displayChanges.find(option => option.checked)?.value ?? ""}
                selectedValues={displayOptions.filter(option => option.checked).map(option => option.value)}
                options={displayOptions}
                onChange={value => {
                  const option = displayOptions.find(option => option.value === value);
                  if (option) option.setChecked(!option.checked);
                }}
              />
            </div>
            {indexingText ? <small className="question-library-count" aria-live="polite">{indexingText}</small> : null}
          </div>
          {visibleRows.length ? <div className="question-library-filters">{visibleRows.map(row => filterRow(row.key, row.label))}</div> : null}
          {barConditionCount ? (
            <div className="question-library-conditions" role="group" aria-label="已选条件">
              {documents.map((path, index) => (
                <ConditionChip key={path} icon={<FileText size={11} aria-hidden="true" />}
                  label={`《${documentLabels[index]}》`} title={path}
                  onRemove={() => setLocations({ documents: documents.filter(item => item !== path) })} />
              ))}
              {folders.map(folderPath => (
                <ConditionChip
                  key={folderPath}
                  icon={<Folder size={11} aria-hidden="true" />}
                  label={folderPath}
                  title={folderPath}
                  onRemove={() => setLocations({ folders: folders.filter(item => item !== folderPath) })}
                />
              ))}
              {locationCount && (queryText || conditionCount > locationCount) ? <span className="question-library-divider" aria-hidden="true" /> : null}
              {queryText ? <ConditionChip label={`关键词：${queryText}`} onRemove={clearQuery} /> : null}
              {queryText && conditionCount - locationCount ? <span className="question-library-divider" aria-hidden="true" /> : null}
              {selection.scope === "untagged" ? <ConditionChip icon={<Tag size={11} aria-hidden="true" />} label="未打标签" onRemove={() => setSelection({ scope: "all", nodes: [] })} /> : null}
              {selection.scope === "removed" && !knowledgeMode ? <ConditionChip icon={<ArchiveX size={11} aria-hidden="true" />} label="已移出题库" onRemove={() => setSelection({ scope: "all", nodes: [] })} /> : null}
              {tagConditions.map((ref, index) => (
                <span key={nodeKey(ref)} className="question-library-condition-item">
                  {index ? <span className="question-library-joint">{strict ? "且" : "或"}</span> : null}
                  <ConditionChip icon={ref.kind === "group" ? <Folder size={11} aria-hidden="true" /> : <Tag size={11} aria-hidden="true" />} label={tagNodeName(tree, ref)} tag={ref.kind === "tag"} title={[...tagNodePath(tree, ref), tagNodeName(tree, ref)].join(" › ") + (ref.kind === "group" ? "：带有其下任一标签的题" : "")}
                    onRemove={() => setSelection(current => {
                      const nodes = current.nodes.filter(other => nodeKey(other) !== nodeKey(ref));
                      return nodes.length ? { scope: "tags", nodes } : { scope: "all", nodes: [] };
                    })} />
                </span>
              ))}
              {tagConditions.length > 1 ? (
                <div className="question-library-match" role="group" aria-label="多个标签的匹配方式">
                  <button type="button" aria-pressed={!matchAll} title="题目带有其中任意一个标签即可" onClick={() => setMatchAll(false)}>任意包含</button>
                  <button type="button" aria-pressed={matchAll} title="题目要带有每一个所选标签；勾选整个分组时，带有该分组下任一标签即算" onClick={() => setMatchAll(true)}>严格匹配</button>
                </div>
              ) : null}
              {(tagConditions.length || scopeCondition) && filterConditions.length ? <span className="question-library-divider" aria-hidden="true" /> : null}
              {filterConditions.map(condition => (
                <ConditionChip key={condition.key} label={`${condition.label}：${condition.text}`}
                  onRemove={() => setFilter(condition.key, null)} />
              ))}
              {barConditionCount > 1 ? <button type="button" className="question-filter-clear" onClick={clearAll}>清除全部</button> : null}
              {foundText ? <small className="question-library-count" aria-live="polite">{foundText}</small> : null}
            </div>
          ) : null}
          {listNotice ? (
            <div className={`question-library-confirm-note${listNotice.error ? " is-error" : ""}`} role={listNotice.error ? "alert" : "status"} aria-live="polite">
              <span>{listNotice.text}</span>
              {listNotice.undo ? <button type="button" className="question-library-confirm-undo" onClick={listNotice.undo}>撤销</button> : null}
              <button type="button" className="question-bank-icon-button question-library-confirm-close" aria-label="关闭提示" onClick={() => setListNotice(null)}><X size={12} /></button>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="question-library-list-shell sidebar-overlay-scroll-shell">
        <div className="question-library-list sidebar-overlay-scroll-area" ref={listRef} role="listbox" aria-label={knowledgeMode ? "知识" : "题目"} aria-busy={pending}
          onScroll={event => {
            papers.noteScroll(event.currentTarget.scrollTop);
            if (active && shownSearchRef.current === searchId && event.currentTarget.clientHeight && listContentRef.current) scrollPositions.set(searchId, readQuestionListPosition(event.currentTarget, listContentRef.current));
          }}>
          <div className="question-library-list-content sidebar-overlay-scroll-content" ref={listContentRef}>
            {!library.workspaceRoot ? <div className="question-bank-empty"><SquareLibrary size={26} /><span>打开工作区后，即可在这里浏览其中所有 ChalkLee 的题目</span></div>
              : error ? <div className="question-bank-empty"><span>{error}</span></div>
              : knowledgeMode ? !knowledge || waitingForLocation ? <div className="question-bank-empty"><span className="loading-spinner" /><span>正在读取知识…</span></div>
                : !knowledge.items.length ? <EmptyKnowledge response={knowledge} searching={Boolean(query.trim())} filtered={conditionCount > 0} onClear={library.clearConditions} />
                : <>
                  {beside?.knowledge ? (
                    <KnowledgeList library={library} highlight={highlight} active={active} insertInto={null} busy={beside.knowledge.busy}
                      onOpen={beside.knowledge.onOpen} inBasket={item => knowledgeBasketItems(basket, item).length > 0} onToggleBasket={beside.knowledge.onToggleBasket}
                      beside={{ documentPath: beside.documentPath, ...beside.knowledge }} />
                  ) : (
                    <KnowledgeList library={library} highlight={highlight} active={active} insertInto={knowledgeActions?.insertInto ?? null} busy={knowledgeActions?.busy ?? false}
                      onInsert={knowledgeActions?.onInsert} onStart={knowledgeActions?.onStart} onOpen={item => knowledgeActions?.onOpen(item)} onDismiss={window.chalkLee.dismissKnowledge ? dismissKnowledge : undefined}
                      inBasket={item => knowledgeBasketItems(basket, item).length > 0} onToggleBasket={knowledgeActions?.onToggleBasket}
                      isPicked={isKnowledgePicked} picking={picking} onTogglePick={onToggleKnowledgePick} onPickMany={onPickManyKnowledge}
                      onClearPicks={onClearPicks} onFocusSearch={() => inputRef.current?.focus()} />
                  )}
                  {library.canLoadMore ? <button type="button" className="question-library-more" onClick={library.loadMore}>显示更多（还有 {Math.max(0, knowledge.total - knowledge.items.length)} 条）</button> : null}
                </>
              : !response || waitingForLocation ? <div className="question-bank-empty"><span className="loading-spinner" /><span>正在读取题目…</span></div>
              : !items.length ? <EmptyLibrary response={response} searching={Boolean(query.trim())} filtered={conditionCount > 0} removedList={showingRemoved} onClear={library.clearConditions} />
              : <>
                {items.map((item, index) => {
                  const key = questionKey(item);
                  const hereIds = beside ? [
                    ...copiesOf(item).filter(copy => copy.path === beside.documentPath && beside.documentQuestionIds.has(copy.questionId)).map(copy => copy.questionId),
                    ...(beside.placedByCard.get(key) ?? [])
                  ] : [];
                  return (
                    <QuestionCard
                      key={`${searchId}\u0000${key}`}
                      item={item}
                      selected={selectedKey === key}
                      highlight={highlight}
                      inBasket={inQuestionBasket(basket, copiesOf(item))}
                      picked={isPicked(item)}
                      picking={picking}
                      onPick={onTogglePick ? range => togglePick(item, range) : undefined}
                      onDragToTag={draggedQuestions ? transfer => startQuestionTagDrag(transfer, draggedQuestions(item)) : undefined}
                      snapshots={snapshots}
                      papers={papers}
                      cardRoom={cardRoom}
                      initiallyNear={key === restoringCard || (index === 0 && !restoringCard && !listPosition?.scrollTop)}
                      observe={observe}
                      observeNear={observeNear}
                      editCaret={editCaret}
                      onSelect={() => choose(item)}
                      active={active}
                      foldLong={!expandLong}
                      defaultShowSolutions={showSolutions}
                      showNumbers={showNumbers}
                      showCitations={showCitations}
                      striped={cardStripes && index % 2 === 1}
                      editing={editingKey === key}
                      editNote={editOutcome?.key === key ? editOutcome : null}
                      onEdit={caret => startEditing(item, caret)}
                      onEditClose={result => finishEditing(key, result)}
                      onUndoEdit={undoId => undoEdit(key, undoId)}
                      reviewAi={filters.solution === "ai"}
                      confirmingAi={confirmingKey === key}
                      onConfirmAi={() => confirmAiSolutions(item)}
                      removed={showingRemoved}
                      onSetRemoved={removal ? () => setRemoved(item, !showingRemoved) : undefined}
                      onToggleBasket={() => onToggleBasket(questionLocationOf(item), copiesOf(item))}
                      onOpenPaper={() => onOpenPaper(questionLocationOf(item), highlight)}
                      onShowSources={onShowSources ? () => onShowSources(item) : undefined}
                      onAskSimilar={onAskSimilar ? () => onAskSimilar(item) : undefined}
                      onOpenWhiteboard={onOpenWhiteboard ? () => onOpenWhiteboard(item) : undefined}
                      replaceInPaper={replaceInPaper && !beside ? { title: replaceInPaper.title, onReplace: () => replaceInPaper.onReplace(item) } : undefined}
                      besideCard={beside ? {
                        target: beside.target,
                        busy: beside.busy,
                        isTarget: Boolean(beside.target) && hereIds.includes(beside.target!.id),
                        inDocument: hereIds.length > 0,
                        onReplace: () => beside.onReplace(item),
                        onInsert: () => beside.onInsert(item),
                        pairing: Boolean(beside.pairing),
                        insertOnly: Boolean(beside.insertOnly)
                      } : null}
                      onPickTag={tag => setSelection({ scope: "tags", nodes: [{ kind: "tag", name: tag }] })}
                      onKeyDown={event => onCardKeyDown(event, item)}
                      onSaveNote={onSaveNote ? note => onSaveNote(item, note) : undefined}
                    />
                  );
                })}
                {library.canLoadMore ? <button type="button" className="question-library-more" onClick={library.loadMore}>显示更多（还有 {Math.max(0, response.total - rawItems.length)} 题）</button>
                  : response.total > rawItems.length ? <p className="question-bank-more">只显示前 {rawItems.length} 题，加关键词或条件可以缩小范围</p> : null}
              </>}
          </div>
        </div>
        <div ref={scrollbarYRef} className="sidebar-overlay-scrollbar sidebar-overlay-scrollbar-y" aria-hidden="true" />
        <div ref={scrollbarXRef} className="sidebar-overlay-scrollbar sidebar-overlay-scrollbar-x" aria-hidden="true" />
      </div>
    </section>
  );
}

function ConditionChip({ icon, label, tag, title, onRemove }: { icon?: ReactNode; label: string; tag?: boolean; title?: string; onRemove(): void }) {
  return (
    <button type="button" className="question-filter-chip" title={`${title ?? label}，点击移除`} aria-label={`移除条件 ${label}`} onClick={onRemove}>
      {icon}<span>{tag ? tagName(label) : label}</span><X size={11} strokeWidth={2.4} />
    </button>
  );
}

function EmptyKnowledge({ response, searching, filtered, onClear }: { response: NonNullable<QuestionLibrary["knowledge"]>; searching: boolean; filtered: boolean; onClear(): void }) {
  if (response.status.state === "indexing") return <div className="question-bank-empty"><span className="loading-spinner" /><span>正在建立索引，已读完的文档可以先看</span></div>;
  if (!response.knowledgeCount) return (
    <div className="question-bank-empty">
      <SquareLibrary size={26} />
      <span>工作区中还没有找到知识</span>
      <small>讲义中带标题的考点、方法和知识梳理会出现在这里，例如“考点一”下面、例题前面的讲解</small>
    </div>
  );
  return (
    <div className="question-bank-empty">
      <SearchX size={26} />
      <span>{searching ? "没有找到相关知识" : "当前条件下没有知识"}</span>
      {filtered ? <button type="button" onClick={onClear}>清除条件</button> : <small>换个关键词再试</small>}
    </div>
  );
}

function EmptyLibrary({ response, searching, filtered, removedList, onClear }: { response: NonNullable<QuestionLibrary["response"]>; searching: boolean; filtered: boolean; removedList: boolean; onClear(): void }) {
  if (response.status.state === "indexing") return <div className="question-bank-empty"><span className="loading-spinner" /><span>正在建立索引，已读完的文档可以先看</span></div>;
  if (removedList && !searching && !filtered) return <div className="question-bank-empty"><ArchiveX size={26} /><span>没有移出题库的题</span></div>;
  if (!response.status.questionCount) return <div className="question-bank-empty"><SquareLibrary size={26} /><span>工作区中还没有 ChalkLee 题目</span><small>PDF、Word、Markdown 转换为 ChalkLee 后，其中的题目会出现在这里</small></div>;
  return (
    <div className="question-bank-empty">
      <SearchX size={26} />
      <span>{searching ? "没有找到相关题目" : "当前条件下没有题目"}</span>
      {filtered ? <button type="button" onClick={onClear}>清除条件</button> : <small>换个关键词，或检查公式写法</small>}
    </div>
  );
}

/** What a saved edit did, in one line; a plain save to one document needs only the undo beside it. */
function BesideTagPicker({ library, active, count }: { library: QuestionLibrary; active: boolean; count: number }) {
  const id = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => { if (!active && open) setOpen(false); }, [active, open]);

  useLayoutEffect(() => {
    if (!open) return;
    const popover = popoverRef.current, anchorEl = triggerRef.current;
    if (!popover || !anchorEl) { setOpen(false); return; }
    // The top layer escapes clipping while keeping .question-bank-beside-frame ancestry so the paper's target frame stays.
    showManualPopover(popover);
    const position = () => {
      const rect = appSelectMenuPosition(anchorEl.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, 420, 268, 420, "end");
      Object.assign(popover.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, maxHeight: `${rect.maxHeight}px` });
    };
    position();
    window.addEventListener("resize", position);
    return () => {
      hideManualPopover(popover);
      window.removeEventListener("resize", position);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const closeOther = (event: Event) => { if ((event as CustomEvent<string>).detail !== id) setOpen(false); };
    const closeBlur = () => setOpen(false);
    const closeEsc = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("keydown", closeEsc);
    window.addEventListener(APP_MENU_OPEN_EVENT, closeOther);
    window.addEventListener("blur", closeBlur);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("keydown", closeEsc);
      window.removeEventListener(APP_MENU_OPEN_EVENT, closeOther);
      window.removeEventListener("blur", closeBlur);
    };
  }, [id, open]);

  return (
    <span ref={rootRef} className="question-tag-picker-anchor">
      <button
        ref={triggerRef}
        type="button"
        className="question-library-filter-toggle"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="按标签筛选"
        onClick={() => {
          if (open) setOpen(false);
          else { window.dispatchEvent(new CustomEvent(APP_MENU_OPEN_EVENT, { detail: id })); setOpen(true); }
        }}
      >
        <Tag size={14} aria-hidden="true" />
        <span>标签</span>
        {!open && count ? <em>{count}</em> : null}
      </button>
      <div
        ref={popoverRef}
        className="question-tag-popover"
        role="dialog"
        aria-label="按标签筛选"
        onKeyDown={event => {
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus({ preventScroll: true });
        }}
      >
        {open ? <QuestionTagTreePanel library={library} picker revealSelection /> : null}
      </div>
    </span>
  );
}


/** How widely a question is spread, in few words; pressed, it shows the documents. */
function QuestionCardSpread({ text, title, onShow }: { text: string; title: string; onShow?(): void }) {
  return onShow ? <button type="button" className="question-card-copies" title={`${title}，点击查看`} onClick={onShow}>{text}</button>
    : <span className="question-card-copies" title={title}>{text}</span>;
}

function QuestionCard({ item, selected, highlight, inBasket, picked, picking, onPick, onDragToTag, snapshots, papers, cardRoom, initiallyNear, observe, observeNear, editCaret, active, foldLong, defaultShowSolutions, showNumbers, showCitations, striped, editing, editNote, reviewAi, confirmingAi, onConfirmAi, removed, onSetRemoved, onEdit, onEditClose, onUndoEdit, onSelect, onToggleBasket, onOpenPaper, onShowSources, onAskSimilar, onOpenWhiteboard, onPickTag, onKeyDown, onSaveNote, replaceInPaper, besideCard }: {
  item: QuestionBankResult;
  active: boolean;
  foldLong: boolean;
  defaultShowSolutions: boolean;
  showNumbers: boolean;
  showCitations: boolean;
  /** Every second card shaded, when the teacher has the library alternate them. */
  striped: boolean;
  editing: boolean;
  editNote: { text: string; undoId: string | null } | null;
  reviewAi: boolean;
  confirmingAi: boolean;
  onConfirmAi(): void;
  /** Listed among the questions taken out of the library, so the card offers to put it back. */
  removed: boolean;
  /** Takes the question out of the library, or puts it back where it is listed as taken out. */
  onSetRemoved?(): void;
  observeNear: ReturnType<typeof useQuestionCardViewport>["observeNear"];
  editCaret: { x: number; y: number } | null;
  onEdit(caret: { x: number; y: number } | null): void;
  onEditClose(result: QuestionContentSaveResult | null): void;
  onUndoEdit(undoId: string): void;
  observe: ReturnType<typeof useQuestionCardViewport>["observe"];
  selected: boolean;
  highlight: QuestionBankHighlight;
  inBasket: boolean;
  picked: boolean;
  /** Something is ticked, here or on a paper: Shift-click ticks a run. */
  picking: boolean;
  /** Absent outside a workspace; `range` is Shift. */
  onPick?(range: boolean): void;
  /** Starts dragging the card onto a tag; absent while there is no tag to drop it on. */
  onDragToTag?(transfer: DataTransfer): void;
  snapshots: QuestionSnapshotLoader;
  papers: QuestionPaperQueue;
  cardRoom: number;
  initiallyNear: boolean;
  onSelect(): void;
  onToggleBasket(): void;
  onOpenPaper(): void;
  onShowSources?(): void;
  onAskSimilar?(): void;
  onOpenWhiteboard?(): void;
  onPickTag(tag: string): void;
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;
  onSaveNote?(note: string | null): Promise<void>;
  replaceInPaper?: { title: string; onReplace(): void };
  /** Beside a paper: the card goes in it rather than being edited, and says when it is the question to replace or already there. */
  besideCard: {
    target: { id: string; label: string } | null;
    busy: boolean;
    isTarget: boolean;
    inDocument: boolean;
    onReplace(): void;
    onInsert(): void;
    pairing: boolean;
    insertOnly: boolean;
  } | null;
}) {
  const ref = useRef<HTMLElement>(null);
  // The note on the card writes to the copy shown; going into it selects the card, so its properties show.
  const noteActions = useRef({ onSaveNote, onSelect, selected });
  noteActions.current = { onSaveNote, onSelect, selected };
  const savesNotes = Boolean(onSaveNote);
  const noteKeeper = useMemo<ChalkLeeQuestionNoteKeeper | null>(() => savesNotes ? {
    save: (_questionId, note) => noteActions.current.onSaveNote!(note),
    focus: () => { if (!noteActions.current.selected) noteActions.current.onSelect(); }
  } : null, [savesNotes]);
  const snapshot = useSyncExternalStore(useCallback((changed: () => void) => snapshots.subscribe(item, changed), [snapshots, item]), () => snapshots.get(item));
  // Each card can still toggle its own answers and analysis; the global display switch, a search hit only in solutions, or the "AI 写的" review list opens them by default.
  const foundInSolutions = useMemo(() => hitsOnlyInSolutions(item, highlight), [item, highlight]);
  const solutionsContext = `${JSON.stringify(highlight)}\u0000${reviewAi ? "ai" : ""}\u0000${defaultShowSolutions ? "all" : ""}`;
  const [solutionsChoice, setSolutionsChoice] = useState<{ context: string; open: boolean } | null>(null);
  const chosen = solutionsChoice?.context === solutionsContext ? solutionsChoice.open : null;
  const solutionsOpen = chosen ?? (defaultShowSolutions || foundInSolutions || reviewAi);
  const solutionsAutoOpened = chosen === null && (defaultShowSolutions || foundInSolutions || reviewAi);
  // Near the view it wants its paper; the queue decides when it is drawn or taken down.
  const [wanted, setWanted] = useState(initiallyNear);
  const [near, setNear] = useState(initiallyNear);
  const [focused, setFocused] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    return observe(element, () => setWanted(true));
  }, [item.renderHash, observe]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    return observeNear(element, setWanted);
  }, [observeNear]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const heightKey = questionPaperHeightKey(item, showCitations, showNumbers);
  const held = useRef<{ hash: string; foldLong: boolean; solutions: boolean; height: number } | null>(null);
  const retained = editing || active && (wanted || near);
  // A distant card needs only its scroll position and keyboard target, not all
  // of its buttons, tags, icons and paper. Keep the component state so the
  // teacher's solution choice and measured height survive leaving the viewport.
  const shellLive = editing || active && (wanted || near || focused || selected);
  const heldShell = useRef<{ hash: string; solutions: boolean; foldLong: boolean; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!shellLive || !element) return;
    const remember = () => {
      const height = element.getBoundingClientRect().height;
      if (height) heldShell.current = { hash: heightKey, solutions: solutionsOpen, foldLong, height };
    };
    remember();
    const observer = new ResizeObserver(remember);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shellLive, heightKey, solutionsOpen, foldLong]);
  useLayoutEffect(() => retained ? snapshots.retain(item) : undefined, [retained, snapshots, item.path, item.questionId, item.renderHash]);
  const hasSnapshot = Boolean(snapshot);
  // Read the leading card while the list is being laid out. It already owns a
  // snapshot pin, so the read can overlap painting the remaining placeholders.
  useLayoutEffect(() => {
    if (active && initiallyNear && wanted && !hasSnapshot) snapshots.request(item);
  }, [active, initiallyNear, wanted, hasSnapshot, snapshots, item]);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (editing && !hasSnapshot) { snapshots.request(item); return; }
    if (!active) { papers.cancel(element); return; }
    if (wanted && !hasSnapshot && !initiallyNear) papers.request(element, () => snapshots.request(item));
    else if (wanted && !near) papers.request(element, () => setNear(true));
    else if (!wanted && near) papers.remove(element, () => {
      // A hidden list measures nothing; the card keeps the height it last had.
      const height = bodyRef.current?.getBoundingClientRect().height;
      if (height) held.current = { hash: heightKey, foldLong, solutions: solutionsOpen, height };
      setNear(false);
    });
    else papers.cancel(element);
    return () => papers.cancel(element);
  }, [active, editing, wanted, near, initiallyNear, hasSnapshot, item, heightKey, foldLong, solutionsOpen, papers, snapshots]);
  // While a saved edit is read back the paper stays as it is.
  const lastSnapshot = useRef<QuestionCardPaperProps["snapshot"] | null>(null);
  if (!retained) lastSnapshot.current = null;
  else if (snapshot && !(snapshot instanceof Error) && snapshot.document) lastSnapshot.current = snapshot as QuestionCardPaperProps["snapshot"];
  const paperSnapshot = lastSnapshot.current;
  const live = Boolean(paperSnapshot) && (editing || active && near);
  const showsText = !live && snapshot instanceof Error && (editing || active && near);
  // Remember what was on paper before another surface hides the list.
  // Holding the number is enough; it must not keep the editor or its images.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!live || !body) return;
    const remember = () => {
      const height = body.getBoundingClientRect().height;
      if (height) held.current = { hash: heightKey, foldLong, solutions: solutionsOpen, height };
    };
    remember();
    const observer = new ResizeObserver(remember);
    observer.observe(body);
    return () => observer.disconnect();
  }, [live, heightKey, foldLong, solutionsOpen]);
  const { widthPx, heightPx, solutionsPx } = item.paper;
  const paperHeight = (solutionsOpen ? heightPx + solutionsPx : knownQuestionPaperHeight(heightKey) ?? heightPx);
  // The shown height folds past a limit when long-question folding is enabled, with a row for the button under it.
  const columnWidth = questionPaperColumnPx(item.paper, item.group);
  const paperWidth = showNumbers && item.number ? columnWidth : widthPx;
  const shown = paperHeight * (cardRoom && paperWidth ? Math.min(1, cardRoom / paperWidth) : 1);
  const waiting = held.current?.hash === heightKey && held.current.foldLong === foldLong && held.current.solutions === solutionsOpen ? held.current.height
    : BODY_INSET + (foldLong && shown > QUESTION_CARD_FOLD_BEYOND ? QUESTION_CARD_FOLD_HEIGHT + QUESTION_CARD_UNFOLD_ROOM : shown);
  const archive = useQuestionArchive();
  const cardTags = questionCardTags(item);
  // The documents it was put into are counted by themselves.
  const otherSources = item.duplicates.filter(copy => !copy.copied).length;
  const hasSolutions = Boolean(item.answer || item.analysis || item.solutionState?.ai
    || (!item.writing && item.solutionState && (!item.solutionState.missingAnswer || !item.solutionState.missingAnalysis)));
  const canConfirmAi = !editing && reviewAi && Boolean(item.solutionState?.ai);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  return (
    <article
      ref={ref}
      className={`question-card${selected ? " selected" : ""}${picked ? " picked" : ""}${editing ? " editing" : ""}${striped ? " striped" : ""}${onDragToTag && !editing ? " taggable" : ""}${shellLive ? "" : " question-card-placeholder"}`}
      role="option"
      aria-selected={selected}
      aria-label={`${item.type}，${item.documentTitle}${item.number ? ` ${chalkLeeQuestionNumberName(item.number)}` : ""}`}
      tabIndex={0}
      data-question-key={questionKey(item)}
      style={{ "--question-card-waiting": `${waiting}px`, "--question-card-block": `${waiting + CARD_CHROME + CARD_FOOT}px`,
        "--question-card-column": `${columnWidth + CARD_COLUMN_SLACK}px`,
        ...(!shellLive && heldShell.current?.hash === heightKey && heldShell.current.solutions === solutionsOpen && heldShell.current.foldLong === foldLong
          ? { "--question-card-placeholder-height": `${heldShell.current.height}px` } : {}) } as CSSProperties}
      data-card-placeholder={shellLive ? undefined : "true"}
      onPointerDown={event => {
        // Settled at each press, before the browser looks: a card always draggable could not have its words selected.
        event.currentTarget.draggable = Boolean(onDragToTag) && !editing && event.pointerType === "mouse" && event.button === 0
          && !event.shiftKey && !isPickModifier(event) && holdsQuestionCard(event.target as Element, picked);
      }}
      onDragStart={event => { if (onDragToTag && event.currentTarget.draggable) onDragToTag(event.dataTransfer); }}
      onMouseDown={event => {
        // Shift-ticking a run should not also stretch a text selection across the cards.
        if (onPick && !editing && event.shiftKey && (isPickModifier(event) || picking)) event.preventDefault();
      }}
      onClick={event => {
        if ((event.target as HTMLElement).closest("button")) return;
        // ⌘-click ticks a card, as in Finder; with something ticked, Shift-click ticks the run up to it.
        if (onPick && !editing && (isPickModifier(event) || event.shiftKey && picking)) {
          onPick(event.shiftKey);
          return;
        }
        onSelect();
      }}
      onFocus={event => {
        setFocused(true);
        setWanted(true);
        if (event.target === event.currentTarget && !selected) onSelect();
      }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}
      onKeyDown={onKeyDown}
      onDoubleClick={event => {
        // Double-clicking a word in the note selects it there, without opening the question for editing.
        if (besideCard || editing || (event.target as HTMLElement).closest("button, header, footer, [data-chalklee-question-note]")) return;
        window.getSelection()?.removeAllRanges();
        onEdit({ x: event.clientX, y: event.clientY });
      }}
    >
      {shellLive ? <>
      {/* The document's name sits over the middle of the question, which is centred at its paper's width; the
          question's own marks keep to the left and the actions to the right. */}
      <header className="question-card-head">
        <div className="question-card-head-start">
          {onPick ? (
            <button type="button" className={`question-card-pick${picked ? " selected" : ""}`} role="checkbox" aria-checked={picked}
              aria-label={picked ? "取消选择这道题" : "选择这道题"} title={picked ? "取消选择，Shift 点击连选" : `选择这道题，Shift 点击连选；也可以 ${pickModifierLabel()} 点击卡片${onDragToTag ? "。选好后拖到左侧的标签上，可一起打上标签" : ""}`}
              onMouseDown={event => { if (event.shiftKey) event.preventDefault(); }}
              onClick={event => onPick(event.shiftKey)}>
              {picked ? <Check size={11} strokeWidth={3.2} aria-hidden="true" /> : null}
            </button>
          ) : null}
          {item.number ? <span className="question-card-number">{item.number}</span> : null}
          {/* Editing, the head holds the paper's toolbar instead, so the question stays where it was. */}
          {editing ? <div ref={setToolbarHost} className="question-card-tools" /> : <>
            <QuestionTypeTag type={item.type} />
            {item.difficulty ? <DifficultyStars difficulty={item.difficulty} /> : null}
            {item.score != null ? <span className="question-card-meta">{item.score} 分</span> : null}
          </>}
        </div>
        {besideCard ? (
          <span className="question-card-source is-static" title={item.relativePath}>
            <span>{item.documentTitle}</span>
          </span>
        ) : (
          <button type="button" className="question-card-source" title={`打开文档并选中这道题\n${item.relativePath}`} onClick={onOpenPaper}>
            <span>{item.documentTitle}</span><ArrowUpRight size={12} aria-hidden="true" />
          </button>
        )}
        <div className="question-card-head-end">
          {otherSources || item.uses?.length ? (
            <span className="question-card-spread">
              {otherSources ? <QuestionCardSpread text={`另 ${otherSources} 份`} title={`另有 ${otherSources} 份文档包含这道题`} onShow={onShowSources} /> : null}
              {item.uses?.length ? <QuestionCardSpread text={`用过 ${item.uses.length} 次`} title={`用在 ${item.uses.length} 份文档里`} onShow={onShowSources} /> : null}
            </span>
          ) : null}
          {besideCard ? (
            <div className="question-card-actions">
              {besideCard.isTarget ? <span className="question-card-here">就是这道题</span> : besideCard.inDocument ? <span className="question-card-here" title="这份文档里已经有这道题">已在本文档</span> : null}
              {besideCard.insertOnly || besideCard.pairing ? null : (
                <button type="button" className="question-card-insert" disabled={besideCard.busy}
                  title={besideCard.target ? `${insertAfterQuestionLabel(besideCard.target.label)}，可撤销` : "插到光标处，可撤销"}
                  aria-label={besideCard.target ? insertAfterQuestionLabel(besideCard.target.label) : "插到光标处"} onClick={besideCard.onInsert}>
                  <CornerDownLeft size={14} />
                </button>
              )}
              <button type="button" className={`question-card-basket${inBasket ? " selected" : " is-quiet"}`} aria-pressed={inBasket}
                title={inBasket ? "已在选题篮，点击移出" : "加入选题篮"} aria-label={inBasket ? "已在选题篮，点击移出" : "加入选题篮"} onClick={onToggleBasket}>
                <ShoppingBasket size={15} />
              </button>
              {/* Independent split search and knowledge pairing put the chosen question into the paper rather than replacing one. */}
              {besideCard.insertOnly || besideCard.pairing ? (
                <button type="button" className="question-card-confirm question-card-pair" disabled={besideCard.busy}
                  title={besideCard.target ? `${insertAfterQuestionLabel(besideCard.target.label)}，可撤销` : "插到光标处，可撤销"}
                  aria-label={besideCard.target ? insertAfterQuestionLabel(besideCard.target.label) : "插到光标处"} onClick={besideCard.onInsert}>
                  <CornerDownLeft size={13} strokeWidth={2.2} aria-hidden="true" /><span>插入</span>
                </button>
              ) : !besideCard.isTarget ? (
                <button type="button" className="question-card-confirm question-card-replace" disabled={besideCard.busy || !besideCard.target}
                  title={besideCard.target ? `${replaceQuestionLabel(besideCard.target.label)}，可撤销` : "先在文档里点一下要替换的题"}
                  aria-label={besideCard.target ? replaceQuestionLabel(besideCard.target.label) : "替换"} onClick={besideCard.onReplace}>
                  <Replace size={13} strokeWidth={2.2} aria-hidden="true" /><span>替换</span>
                </button>
              ) : null}
            </div>
          ) : <div className="question-card-actions">
            {!editing && archive && !removed && !isQuestionCollectionPath(item.relativePath) && <button type="button" className="question-card-similar"
              title="归档这道题，原文档保留" aria-label="归档这道题" onClick={() => archive([item])}>
              <Archive size={14} />
            </button>}
            {!editing && onSetRemoved && !removed ? (
              <button type="button" className="question-card-remove" title="移出题库，文档里的题不变" aria-label="移出题库" onClick={onSetRemoved}>
                <ArchiveX size={14} />
              </button>
            ) : null}
            {!editing && onAskSimilar ? (
              <button type="button" className="question-card-similar" title="用 ChalkLee AI 出相似题" aria-label="用 ChalkLee AI 出相似题" onClick={onAskSimilar}>
                <CopyPlus size={14} />
              </button>
            ) : null}
            {!editing && onOpenWhiteboard ? (
              <button type="button" className="question-card-whiteboard" title="讲解白板" aria-label="讲解白板" onClick={onOpenWhiteboard}>
                <Presentation size={14} />
              </button>
            ) : null}
            {!editing && !removed && replaceInPaper ? (
              <button type="button" className="question-card-replace-in" title={`用这道题替换“${replaceInPaper.title}”里的题`} aria-label="替换文档里的题" onClick={replaceInPaper.onReplace}>
                <Replace size={14} />
              </button>
            ) : null}
            {editing ? <button type="button" className="question-card-done" onClick={() => void flushQuestionCardEdit()}><Check size={13} aria-hidden="true" />完成</button>
              : <button type="button" className="question-card-edit" title="编辑" aria-label="编辑这道题" onClick={() => onEdit(null)}><PenLine size={14} /></button>}
            {!editing && onSetRemoved && removed ? (
              <button type="button" className="question-card-confirm" title="放回题库，搜题时又能找到" aria-label="放回题库" onClick={onSetRemoved}>
                <ArchiveRestore size={13} strokeWidth={2.2} aria-hidden="true" /><span>放回题库</span>
              </button>
            ) : null}
            {canConfirmAi ? (
              <button type="button" className="question-card-confirm" disabled={confirmingAi} title="核对无误，去掉答案和解析的 AI 标记" aria-label="核对无误，去掉答案和解析的 AI 标记" onClick={onConfirmAi}>
                <Check size={13} strokeWidth={2.2} aria-hidden="true" /><span>核对无误</span>
              </button>
            ) : null}
            <button type="button" className={`question-card-basket${inBasket ? " selected" : ""}`} aria-pressed={inBasket}
              title={inBasket ? "已在选题篮，点击移出" : "加入选题篮"} aria-label={inBasket ? "已在选题篮，点击移出" : "加入选题篮"} onClick={onToggleBasket}>
              <ShoppingBasket size={15} />
            </button>
          </div>}
        </div>
      </header>
      <div ref={bodyRef} className={`question-card-body${showsText ? " shows-text" : ""}`}>
        {live ? <QuestionCardPaper item={item} snapshot={paperSnapshot!} editing={editing} active={active} foldLong={foldLong} showSolutions={solutionsOpen} showNumbers={showNumbers} showCitations={showCitations} solutionsFromSearch={solutionsAutoOpened}
          highlight={highlight} caret={editCaret} noteKeeper={noteKeeper} toolbarHost={editing ? toolbarHost : null} onClose={onEditClose} />
          : !showsText ? null : editing ? <p className="question-card-edit-note is-error" role="alert"><span>{(snapshot as Error).message}</span><button type="button" onClick={() => onEditClose(null)}>关闭</button></p>
          : <IndexedQuestionText item={item} showNumbers={showNumbers} highlight={highlight} showSolutions={{ answer: solutionsOpen, analysis: solutionsOpen }} formatFormulas />}
      </div>
      {editNote && !editing ? (
        <p className="question-card-edit-note" aria-live="polite">
          <span>{editNote.text}</span>
          {editNote.undoId ? <button type="button" onClick={() => onUndoEdit(editNote.undoId!)}>撤销</button> : null}
        </p>
      ) : null}
      {/* Untagged questions show no tags here; the tag tree's "未打标签" row gathers them. The answer and analysis open
          from the foot, under the question they belong to; a question without them says so, quietly, in the same place. */}
      {cardTags.length || !editing ? <footer className="question-card-foot">
        {cardTags.map(({ tag, numbers }) => (
          <button key={tag} type="button" className="question-card-tag" title={`只看“${tag}”`} onClick={() => onPickTag(tag)}><Tag className="question-card-tag-icon" size={11} aria-hidden="true" />{numbers ? <span className="question-card-tag-number">{numbers}</span> : null}<span className="question-card-tag-label">{tagName(tag)}</span></button>
        ))}
        {editing ? null : hasSolutions ? (
          <button type="button" className="question-card-solutions" aria-expanded={solutionsOpen} onClick={() => setSolutionsChoice({ context: solutionsContext, open: !solutionsOpen })}>
            答案与解析<ChevronDown size={13} className={solutionsOpen ? "open" : ""} />
          </button>
        ) : <span className="question-card-solutions is-empty">无答案与解析</span>}
      </footer> : null}
      </> : null}
    </article>
  );
}

/** Before the saved question is read: the indexed text, with formulas but without figures. */
function IndexedQuestionText({ item, showNumbers, highlight, showSolutions, formatFormulas }: {
  item: QuestionBankResult;
  showNumbers: boolean;
  highlight: QuestionBankHighlight;
  showSolutions: QuestionSolutionVisibility;
  formatFormulas: boolean;
}) {
  const label = showNumbers && item.number && !(item.group && item.number.includes("–")) ? chalkLeeQuestionLabelText("dot", item.number) : "";
  const renderText = (value: string) => <QuestionBankText text={value} highlight={highlight} formatFormulas={formatFormulas} />;
  return (
    <div className="question-bank-rich">
      {item.stem.split("\n").map((line, index) => <p key={index}>{index === 0 && label ? <b>{label} </b> : null}{renderText(line)}</p>)}
      {item.options.length ? <div className="question-bank-options flow">{item.options.map(option => (
        <div key={option.label}><b>{option.label}.</b><div>{renderText(option.text)}</div></div>
      ))}</div> : null}
      {item.subQuestions.length ? <ol className="question-bank-subquestions">{item.subQuestions.map((sub, index) => (
        <li key={index}><span className="question-bank-sub-number">{sub.number}</span><div>{renderText(sub.text)}</div></li>
      ))}</ol> : null}
      {([["答案", showSolutions.answer ? item.answer : ""], ["解析", showSolutions.analysis ? item.analysis : ""]] as const).map(([label, text]) => text ? (
        <div key={label} className="question-bank-solution"><span>{label}</span><div>{renderText(text)}</div></div>
      ) : null)}
    </div>
  );
}
