import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import type { AssistantQuestionSearch } from "../../../shared/agent/assistant";
import {
  QUESTION_DIFFICULTY_LABELS, QUESTION_FILTER_UNSET, QUESTION_FILTER_UNSET_LABEL, QUESTION_SOLUTION_LABELS, questionGradeLabel, questionLocationMatcher, questionTypeFilterLabel, type QuestionBankResult, type QuestionBankSearchRequest, type QuestionBankSort
} from "../../../shared/questionBank/search";
import { inQuestionRegion, regionLabel } from "../../../shared/questionBank/regions";
import {
  DEFAULT_FILTER_ROWS, FILTER_ROWS_KEY, KNOWLEDGE_FILTER_ROWS, LIBRARY_FILTER_ROWS, parseFilterRows, type QuestionLibraryFilterKey
} from "../../../shared/questionBank/filterRows";
import { EMPTY_QUESTION_TAG_TREE, type QuestionTagTree } from "../../../shared/questionBank/tagTree";
import { isKnowledgeSort, type KnowledgeResult, type KnowledgeSearchRequest } from "../../../shared/questionBank/knowledge";
import {
  EMPTY_LIBRARY_FILTERS, LIBRARY_PAGE, createLibrarySearch, libraryDocumentName, sameConditions, tabForSearch, type LibraryKind, type LibrarySearch, type LibrarySearchConditions, type LibrarySearchState, type QuestionLibraryFilters
} from "./librarySearches";
import type { QuestionListPosition } from "./questionCardViewport";
import { ALL_QUESTIONS, cleanTagSelection, displayTagTree, tagNodeName, tagSelectionUnits, type DisplayTagTree, type TagSelection } from "./tagSelection";

export { EMPTY_LIBRARY_FILTERS, LIBRARY_PAGE, type QuestionLibraryFilters };

const MATCH_KEY = "chalklee.question-library.match-all";
const COLLAPSED_KEY = "chalklee.question-library.collapsed";
const EXPAND_LONG_KEY = "chalklee.question-library.expand-long";
const SHOW_SOLUTIONS_KEY = "chalklee.question-library.show-solutions";
const SHOW_NUMBERS_KEY = "chalklee.question-library.show-numbers";
const SHOW_CITATIONS_KEY = "chalklee.question-library.show-citations";
const CARD_STRIPES_KEY = "chalklee.question-library.card-stripes";
const LIBRARY_MAX = 500;
const KNOWLEDGE_DEBOUNCE_MS = 65;
const QUESTION_DEBOUNCE_MS = 16;
const INDEX_DEBOUNCE_MS = 140;

export const questionKey = (entry: { path: string; questionId: string }) => `${entry.path}\u0000${entry.questionId}`;
export const knowledgeItemKey = (entry: { path: string; knowledgeId: string }) => `${entry.path}\u0000${entry.knowledgeId}`;

export function libraryFilterLabel(key: QuestionLibraryFilterKey, value: string | number, groupedChoices = true) {
  if ((key === "type" || key === "difficulty") && value === QUESTION_FILTER_UNSET) return QUESTION_FILTER_UNSET_LABEL;
  if (key === "type") return groupedChoices ? questionTypeFilterLabel(String(value)) : String(value);
  if (key === "year") return String(value);
  if (key === "region") return regionLabel(String(value));
  if (key === "grade") return questionGradeLabel(Number(value));
  if (key === "kind") return String(value);
  if (key === "archive") return value === "saved" ? "已归档" : "未归档";
  if (key === "solution") return QUESTION_SOLUTION_LABELS[value as keyof typeof QUESTION_SOLUTION_LABELS] ?? String(value);
  return QUESTION_DIFFICULTY_LABELS[value as keyof typeof QUESTION_DIFFICULTY_LABELS] ?? String(value);
}

function loadFlag(key: string, fallback = false) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw === "true";
  } catch { return fallback; }
}

function useLibraryFlag(key: string, fallback = false) {
  const [value, setValue] = useState(() => loadFlag(key, fallback));
  const save = useCallback((next: boolean) => {
    setValue(next);
    try { localStorage.setItem(key, String(next)); } catch { /* Preference only. */ }
  }, [key]);
  return [value, save] as const;
}

function loadFilterRows(key = FILTER_ROWS_KEY) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? DEFAULT_FILTER_ROWS : parseFilterRows(raw);
  } catch { return DEFAULT_FILTER_ROWS; }
}

function loadCollapsed(): Set<string> {
  try {
    const value = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(0, 2000) : []);
  } catch { return new Set(); }
}

const resolve = <T,>(action: SetStateAction<T>, current: T): T => typeof action === "function" ? (action as (value: T) => T)(current) : action;

/**
 * The open searches and what they share: the tag groups, how cards show and what the tag tree has folded. Their tabs
 * are among the documents'; each side of the window lists one of them with {@link useQuestionLibrary}.
 */
export function useLibrarySearches({ workspaceRoot, active, notify }: { workspaceRoot: string | null; active: boolean; notify(message: string): void }) {
  const [tagTree, setTagTree] = useState<QuestionTagTree>(EMPTY_QUESTION_TAG_TREE);
  const [searchState, setSearchState] = useState<LibrarySearchState>(() => ({ root: workspaceRoot, searches: [] }));
  const searchStateRef = useRef(searchState);
  searchStateRef.current = searchState;
  const inFlight = useRef<Promise<unknown> | null>(null);
  /** Where each search's list was left, whichever side shows it next. */
  const scrollPositions = useRef(new Map<string, QuestionListPosition>()).current;
  const [revision, setRevision] = useState(0);
  // Group counts come from the saved groups, so each saved change lists again.
  const [treeSaves, setTreeSaves] = useState(0);
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [shownFilterRows, setShownFilterRows] = useState(() => loadFilterRows());
  const saveFilterRows = useCallback((next: readonly QuestionLibraryFilterKey[]) => {
    setShownFilterRows(next);
    try { localStorage.setItem(FILTER_ROWS_KEY, JSON.stringify(next)); } catch { /* Preference only. */ }
  }, []);
  const toggleFilterRow = useCallback((key: QuestionLibraryFilterKey) => {
    saveFilterRows(shownFilterRows.includes(key) ? shownFilterRows.filter(row => row !== key) : [...shownFilterRows, key]);
  }, [shownFilterRows, saveFilterRows]);
  const toggleAllFilterRows = useCallback((kind: LibraryKind, available: readonly QuestionLibraryFilterKey[]) => {
    const previousKey = `${FILTER_ROWS_KEY}.previous-${kind}`;
    // Hide the whole set, including rows without data until indexing completes or the workspace changes.
    const rows = kind === "knowledge" ? KNOWLEDGE_FILTER_ROWS : LIBRARY_FILTER_ROWS;
    const other = shownFilterRows.filter(key => !rows.some(row => row.key === key));
    if (available.some(key => shownFilterRows.includes(key))) {
      try { localStorage.setItem(previousKey, JSON.stringify(shownFilterRows)); } catch { /* Preference only. */ }
      saveFilterRows(other);
      return;
    }
    // Some rows remembered in another workspace may not be available here.
    const previous = loadFilterRows(previousKey);
    const restore = available.some(key => previous.includes(key)) ? previous : DEFAULT_FILTER_ROWS;
    saveFilterRows([...other, ...rows.map(row => row.key).filter(key => restore.includes(key))]);
  }, [shownFilterRows, saveFilterRows]);
  const [expandLong, setExpandLong] = useLibraryFlag(EXPAND_LONG_KEY);
  const [showSolutions, setShowSolutions] = useLibraryFlag(SHOW_SOLUTIONS_KEY);
  const [showNumbers, setShowNumbers] = useLibraryFlag(SHOW_NUMBERS_KEY, true);
  const [showCitations, setShowCitations] = useLibraryFlag(SHOW_CITATIONS_KEY, true);
  const [cardStripes, setCardStripes] = useLibraryFlag(CARD_STRIPES_KEY);
  // Every tag used in the workspace, from the latest list of any tab; null until the first one arrives.
  const [usedTags, setUsedTags] = useState<string[] | null>(null);
  // The workspace whose tag groups have been read (or failed to read); until then picks are kept as they are.
  const [treeReadyRoot, setTreeReadyRoot] = useState<string | null>(null);
  const treeReady = Boolean(workspaceRoot) && treeReadyRoot === workspaceRoot;
  // Edits queue behind each other; the latest confirmed tree is the fallback when one fails.
  const savedTreeRef = useRef<QuestionTagTree>(EMPTY_QUESTION_TAG_TREE);
  const treeWriteRef = useRef<Promise<unknown>>(Promise.resolve());
  const tagTreeRef = useRef(tagTree);
  tagTreeRef.current = tagTree;

  // Opening a tab revalidates its search version with the worker anyway. Do
  // not re-render the document surface for every indexing batch in the background.
  useEffect(() => active ? window.chalkLee.onQuestionBankChange(change => setRevision(change.revision)) : undefined, [active]);
  // Tag groups of the workspace the library last read them for.
  const treeRootRef = useRef<string | null>(null);
  useEffect(() => {
    setTagTree(EMPTY_QUESTION_TAG_TREE); savedTreeRef.current = EMPTY_QUESTION_TAG_TREE;
    treeRootRef.current = null; setUsedTags(null); setTreeReadyRoot(null);
  }, [workspaceRoot]);
  // Read once the library is first opened in a workspace.
  useEffect(() => {
    if (!active || !workspaceRoot || treeRootRef.current === workspaceRoot) return;
    treeRootRef.current = workspaceRoot;
    let cancelled = false, loaded = false;
    window.chalkLee.readQuestionTagTree()
      .then(tree => { loaded = true; if (!cancelled) { savedTreeRef.current = tree; tagTreeRef.current = tree; setTagTree(tree); setTreeReadyRoot(workspaceRoot); } })
      .catch(reason => { loaded = true; if (!cancelled) { setTreeReadyRoot(workspaceRoot); notify(`未能读取标签分组：${reason instanceof Error ? reason.message : String(reason)}`); } });
    return () => { cancelled = true; if (!loaded && treeRootRef.current === workspaceRoot) treeRootRef.current = null; };
  }, [active, workspaceRoot]);
  // ChalkLee AI's edits to the groups show at once once the library has read them; otherwise the first read finds them.
  useEffect(() => window.chalkLee.onQuestionTagTreeChange?.(next => {
    if (treeRootRef.current !== workspaceRoot) return;
    savedTreeRef.current = next; tagTreeRef.current = next; setTagTree(next); setTreeSaves(value => value + 1);
  }), [workspaceRoot]);
  useEffect(() => {
    const timer = window.setTimeout(() => { try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed])); } catch { /* Preference only. */ } }, 200);
    return () => window.clearTimeout(timer);
  }, [collapsed]);

  // Before the first list, the searches' own tags stand in for the used ones so a restored tab keeps them.
  const usedKey = (usedTags ?? [...new Set(searchState.searches.flatMap(search => search.selection.nodes.flatMap(ref => ref.kind === "tag" ? [ref.name] : [])))]).join("\u0000");
  const tree = useMemo(() => displayTagTree(tagTree, usedKey ? usedKey.split("\u0000") : []), [tagTree, usedKey]);

  const updateSearch = useCallback((id: string, edit: (search: LibrarySearch) => LibrarySearch) => setSearchState(state => {
    const index = state.searches.findIndex(search => search.id === id);
    if (index < 0) return state;
    const next = edit(state.searches[index]);
    return next === state.searches[index] ? state : { ...state, searches: state.searches.map((item, i) => i === index ? next : item) };
  }), []);

  /** Applies a tag-group edit at once and saves it; a failed save puts the saved tree back. */
  const editTagTree = useCallback((edit: (tree: QuestionTagTree) => QuestionTagTree, onSaved?: () => void): boolean => {
    let next: QuestionTagTree;
    try { next = edit(tagTreeRef.current); }
    catch (reason) { notify(reason instanceof Error ? reason.message : String(reason)); return false; }
    tagTreeRef.current = next;
    setTagTree(next);
    const root = treeRootRef.current;
    // Queued edits belong to the folder where they were made, even if the page switches meanwhile.
    const write = treeWriteRef.current.then(() => window.chalkLee.writeQuestionTagTree(next, root ?? undefined));
    treeWriteRef.current = write.catch(() => undefined);
    write.then(saved => {
      if (root !== treeRootRef.current) return;
      onSaved?.();
      savedTreeRef.current = saved; setTreeSaves(value => value + 1);
    })
      .catch(reason => {
        if (root !== treeRootRef.current) return;
        notify(`未能保存标签分组：${reason instanceof Error ? reason.message : String(reason)}`);
        tagTreeRef.current = savedTreeRef.current;
        setTagTree(savedTreeRef.current);
      });
    return true;
  }, [notify]);
  const toggleCollapsed = useCallback((id: string, force?: boolean) => setCollapsed(current => {
    const next = new Set(current);
    if (force ?? !next.has(id)) next.add(id); else next.delete(id);
    return next;
  }), []);

  /** The searches of a workspace, in place of those open before. */
  const restoreSearches = useCallback((root: string | null, searches: LibrarySearch[]) => { scrollPositions.clear(); setSearchState({ root, searches }); }, [scrollPositions]);
  /** Starts a search with these conditions, every question without any, or over again in one already open; returns its id. */
  const startSearch = useCallback((conditions: Partial<LibrarySearchConditions> = {}, { over, selected = null }: { over?: string; selected?: QuestionBankResult | null } = {}) => {
    const started = { ...createLibrarySearch({ matchAll: loadFlag(MATCH_KEY), ...conditions }), selected }, search = over ? { ...started, id: over } : started;
    if (over) scrollPositions.delete(over);
    setSearchState(state => {
      const index = state.searches.findIndex(item => item.id === search.id);
      return { ...state, searches: index < 0 ? [...state.searches, search] : state.searches.map((item, i) => i === index ? search : item) };
    });
    return search.id;
  }, [scrollPositions]);
  /** Lists these conditions: in an open search with the same ones, in the one in front while it lists every question, or in a new one. */
  const showConditions = useCallback((conditions: LibrarySearchConditions, among: readonly string[], frontId: string | null) => {
    const open = searchStateRef.current.searches.filter(search => among.includes(search.id)), tab = tabForSearch(open, frontId, conditions);
    return tab && sameConditions(tab, conditions) ? tab.id : startSearch(conditions, tab ? { over: tab.id } : {});
  }, [startSearch]);
  const keepSearches = useCallback((ids: ReadonlySet<string>) => setSearchState(state => {
    const searches = state.searches.filter(search => ids.has(search.id));
    return searches.length === state.searches.length ? state : { ...state, searches };
  }), []);
  const titleOf = useCallback((search: LibrarySearch) => librarySearchTitle({ ...search, selection: treeReady ? cleanTagSelection(tree, search.selection) : search.selection }, tree), [tree, treeReady]);

  return {
    workspaceRoot, notify,
    root: searchState.root, searches: searchState.searches, updateSearch, restoreSearches, startSearch, showConditions, keepSearches, titleOf, scrollPositions,
    tagTree, tree, treeReady, editTagTree, collapsed, setCollapsed, toggleCollapsed, usedTags, setUsedTags,
    revision, treeSaves, inFlight,
    shownFilterRows, toggleFilterRow, toggleAllFilterRows,
    expandLong, setExpandLong, showSolutions, setShowSolutions, showNumbers, setShowNumbers, showCitations, setShowCitations, cardStripes, setCardStripes
  };
}

export type LibrarySearches = ReturnType<typeof useLibrarySearches>;

/**
 * One side's library: the search shown there, its list and the question chosen in it. Out of sight it keeps the search
 * it last showed.
 */
export function useQuestionLibrary(store: LibrarySearches, { searchId, active }: { searchId: string | null; active: boolean }) {
  const { workspaceRoot, updateSearch, tree, treeReady, setUsedTags, revision, treeSaves, inFlight } = store;
  const [pending, setPending] = useState(false);
  const lastSearch = useRef<{ controls: string; query: string; limit: number } | null>(null);
  const shownIdRef = useRef<string | null>(null);
  if (searchId !== null) shownIdRef.current = searchId;
  const [none] = useState(() => createLibrarySearch());
  const current = store.searches.find(search => search.id === shownIdRef.current) ?? none;
  const { id: currentId, query, filters, matchAll, sort, limit, folders, documents, kind } = current;
  const locationsKey = JSON.stringify([folders, documents]);

  // Picks of groups or tags that were removed or renamed fall away once the groups are known.
  const currentSelection = treeReady ? cleanTagSelection(tree, current.selection) : current.selection;
  // A picked group means nothing until the groups are read.
  const waitingForGroups = !treeReady && currentSelection.nodes.some(ref => ref.kind === "group");
  const units = tagSelectionUnits(tree, currentSelection);
  const unitsKey = JSON.stringify(units);
  const tagMatch = matchAll && units.length > 1 ? "all" : "any";
  const filtersKey = JSON.stringify(filters);

  const updateCurrent = useCallback((edit: (search: LibrarySearch) => LibrarySearch) => updateSearch(currentId, edit), [updateSearch, currentId]);
  /** A change of conditions lists again from the first page. */
  const narrow = useCallback((patch: (search: LibrarySearch) => Partial<LibrarySearch>) => updateCurrent(search => ({ ...search, ...patch(search), limit: LIBRARY_PAGE })), [updateCurrent]);

  useEffect(() => {
    if (!active || !workspaceRoot || store.root !== workspaceRoot || current === none || waitingForGroups) {
      lastSearch.current = null;
      return;
    }
    const effectiveSort = kind === "knowledge" ? (isKnowledgeSort(sort) ? sort : "default") : sort;
    const controls = JSON.stringify([workspaceRoot, currentId, kind, filtersKey, unitsKey, tagMatch, currentSelection.scope, effectiveSort, locationsKey, treeSaves]);
    const locations = { ...(documents.length ? { documents } : {}), ...(folders.length ? { folders } : {}) };
    const responseKey = JSON.stringify([controls, query, limit]);
    const previous = lastSearch.current;
    lastSearch.current = { controls, query, limit };
    // Give clicks their own request immediately. Coalesce typing and index
    // revisions, which can arrive in bursts while the worker is busy.
    const immediate = previous?.controls !== controls
      || (previous.query === query ? previous.limit !== limit : !query.trim());
    let cancelled = false;
    // Knowledge is few enough to list again each time; it answers with the tag counts for its own entries.
    if (kind === "knowledge") {
      setPending(true);
      const runKnowledge = () => {
        const request: KnowledgeSearchRequest = {
          query, limit, sort: isKnowledgeSort(sort) ? sort : "default",
          tagUnits: units.length ? units : null, tagMatch, untagged: currentSelection.scope === "untagged",
          ...locations,
          ...(filters.grade != null ? { grade: filters.grade } : {}), ...(filters.kind ? { kind: filters.kind } : {})
        };
        const search = window.chalkLee.searchKnowledge?.(request) ?? Promise.reject(new Error("这个版本还不能搜索知识。"));
        search.then(result => {
          if (cancelled) return;
          setPending(false);
          // The tag tree shows the tags knowledge carries.
          const used = result.facets.tagTree?.used;
          if (used) setUsedTags(current => current && current.join("\u0000") === used.join("\u0000") ? current : used);
          updateSearch(currentId, search => {
            // A piece the search no longer lists is no longer selected, so its properties do not stay beside other cards.
            const picked = search.selectedKnowledge && result.items.find(item => knowledgeItemKey(item) === knowledgeItemKey(search.selectedKnowledge!));
            return { ...search, knowledge: result, knowledgeKey: responseKey, error: null, selectedKnowledge: picked ?? null };
          });
        }).catch(reason => {
          if (cancelled) return;
          updateSearch(currentId, search => ({ ...search, error: reason instanceof Error ? reason.message : String(reason) }));
          setPending(false);
        });
      };
      const timer = immediate ? undefined : window.setTimeout(runKnowledge, KNOWLEDGE_DEBOUNCE_MS);
      if (immediate) runKnowledge();
      return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
    }
    const knownVersion = current.responseKey === responseKey && !current.error
      && current.response?.status.state === "ready" && current.response.revision >= revision
      ? current.response.searchVersion : undefined;
    const api = window.chalkLee;
    const revalidate = api.searchQuestionBankIfChanged;
    setPending(!(knownVersion && revalidate));
    const runSearch = async () => {
      // The worker handles one search at a time. After a slow search, send only the latest input.
      if (inFlight.current) await inFlight.current.catch(() => {});
      if (cancelled) return;
      const { kind: _knowledgeKind, archive, ...questionFilters } = filters;
      const request: QuestionBankSearchRequest = {
        query, ...questionFilters, ...(archive ? { archive } : {}), sort, limit,
        tagUnits: units.length ? units : null, tagMatch, untagged: currentSelection.scope === "untagged",
        ...(currentSelection.scope === "removed" ? { removed: true } : {}), ...locations
      };
      const search = knownVersion && revalidate ? revalidate(request, knownVersion) : api.searchQuestionBank(request);
      inFlight.current = search;
      search
        .then(result => {
          if (cancelled) return;
          setPending(false);
          if (!result) return;
          const used = result.facets.tagTree?.used;
          if (used) setUsedTags(current => current && current.join("\u0000") === used.join("\u0000") ? current : used);
          // The chosen question follows its latest indexed state while it is listed.
          updateSearch(currentId, search => {
            const fresh = search.selected && result.items.find(item => questionKey(item) === questionKey(search.selected!));
            return { ...search, response: { ...result, query }, responseKey, error: null, selected: fresh ?? search.selected };
          });
        })
        .catch(reason => {
          if (cancelled) return;
          updateSearch(currentId, search => ({ ...search, error: reason instanceof Error ? reason.message : String(reason) }));
          setPending(false);
        }).finally(() => { if (inFlight.current === search) inFlight.current = null; });
    };
    const delay = previous?.query === query ? INDEX_DEBOUNCE_MS : QUESTION_DEBOUNCE_MS;
    const timer = immediate ? undefined : window.setTimeout(runSearch, delay);
    if (immediate) runSearch();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [active, workspaceRoot, store.root, currentId, kind, query, filtersKey, unitsKey, tagMatch, currentSelection.scope, sort, locationsKey, limit, revision, treeSaves, waitingForGroups]);

  const setInput = useCallback((input: string) => updateCurrent(search => search.input === input ? search : { ...search, input }), [updateCurrent]);
  const setQuery = useCallback((action: SetStateAction<string>) => narrow(search => ({ query: resolve(action, search.query) })), [narrow]);
  const setFilters = useCallback((action: SetStateAction<QuestionLibraryFilters>) => narrow(search => {
    const filters = resolve(action, search.filters);
    const outside = filters.region && filters.region !== search.filters.region && search.selected && !inQuestionRegion(search.selected.region, filters.region);
    return { filters, ...(outside ? { selected: null } : {}) };
  }), [narrow]);
  const setFilter = useCallback(<K extends QuestionLibraryFilterKey>(key: K, value: QuestionLibraryFilters[K]) => setFilters(current => ({ ...current, [key]: value })), [setFilters]);
  const setSelection = useCallback((action: SetStateAction<TagSelection>) => narrow(search => ({ selection: resolve(action, search.selection) })), [narrow]);
  /** Remembered for the next new tab as well. */
  const setMatchAll = useCallback((value: boolean) => {
    narrow(() => ({ matchAll: value }));
    try { localStorage.setItem(MATCH_KEY, String(value)); } catch { /* Preference only. */ }
  }, [narrow]);
  const setSort = useCallback((value: QuestionBankSort) => narrow(() => ({ sort: value })), [narrow]);
  /** Lists questions or knowledge under the same words, tags and locations. */
  const setKind = useCallback((value: LibraryKind) => narrow(search => search.kind === value ? {}
    // Knowledge taken out is put back on its paper, so its list has no “已移出题库”.
    : { kind: value, error: null, ...(value === "knowledge" && search.selection.scope === "removed" ? { selection: ALL_QUESTIONS } : {}) }), [narrow]);
  const selectKnowledge = useCallback((item: KnowledgeResult | null) => updateCurrent(search => search.selectedKnowledge === item ? search : { ...search, selectedKnowledge: item }), [updateCurrent]);
  const clearConditions = useCallback(() => narrow(() => ({ selection: ALL_QUESTIONS, filters: EMPTY_LIBRARY_FILTERS, documents: [], folders: [] })), [narrow]);
  const setLocations = useCallback((locations: Pick<LibrarySearchConditions, "folders" | "documents">) => narrow(search => {
    const matches = questionLocationMatcher({ folders: locations.folders ?? search.folders, documents: locations.documents ?? search.documents });
    return {
      ...locations,
      ...(matches && search.selected && !matches(search.selected.relativePath) ? { selected: null } : {}),
      ...(matches && search.selectedKnowledge && !matches(search.selectedKnowledge.relativePath) ? { selectedKnowledge: null } : {})
    };
  }), [narrow]);
  const select = useCallback((action: SetStateAction<QuestionBankResult | null>) => updateCurrent(search => {
    const selected = resolve(action, search.selected);
    return selected === search.selected ? search : { ...search, selected };
  }), [updateCurrent]);

  const response = current.response;
  const knowledge = kind === "knowledge" ? current.knowledge : null;
  // Keep counts available for further picks, but never offer a previous paper's cards for replacement.
  const waitingForLocation = useMemo(() => {
    const matches = questionLocationMatcher({ folders, documents });
    const list = kind === "knowledge" ? knowledge : response;
    const region = filters.region;
    return Boolean((matches && list?.items.some(item => !matches(item.relativePath)))
      || (kind === "questions" && region && response?.items.some(item => !inQuestionRegion(item.region, region))));
  }, [folders, documents, filters.region, kind, knowledge, response]);
  return {
    workspaceRoot, currentSearchId: currentId, scrollPositions: store.scrollPositions,
    tagTree: store.tagTree, tree, editTagTree: store.editTagTree, collapsed: store.collapsed, setCollapsed: store.setCollapsed, toggleCollapsed: store.toggleCollapsed,
    selection: currentSelection, setSelection, units, matchAll, setMatchAll,
    input: current.input, setInput, query, setQuery,
    documents, folders, setLocations, waitingForLocation,
    filters, setFilter, setFilters, sort, setSort, clearConditions,
    shownFilterRows: store.shownFilterRows, toggleFilterRow: store.toggleFilterRow, toggleAllFilterRows: store.toggleAllFilterRows,
    expandLong: store.expandLong, setExpandLong: store.setExpandLong, showSolutions: store.showSolutions, setShowSolutions: store.setShowSolutions,
    showNumbers: store.showNumbers, setShowNumbers: store.setShowNumbers,
    showCitations: store.showCitations, setShowCitations: store.setShowCitations, cardStripes: store.cardStripes, setCardStripes: store.setCardStripes,
    response, error: current.error, pending,
    kind, setKind, knowledge, selectedKnowledge: current.selectedKnowledge, selectKnowledge,
    /** Counts for the tag and directory trees, of what the tab lists. */
    facets: kind === "knowledge" ? knowledge?.facets : response?.facets,
    canLoadMore: kind === "knowledge" ? Boolean(knowledge && knowledge.total > knowledge.items.length && limit < LIBRARY_MAX)
      : Boolean(response && response.total > response.items.length && limit < LIBRARY_MAX),
    loadMore: () => updateCurrent(search => ({ ...search, limit: Math.min(LIBRARY_MAX, search.limit + LIBRARY_PAGE) })),
    selected: current.selected, select
  };
}

export type QuestionLibrary = ReturnType<typeof useQuestionLibrary>;

/** A search ChalkLee AI made, as conditions: its words, filters and tags, each one required. */
export function assistantSearchConditions(search: AssistantQuestionSearch): LibrarySearchConditions {
  const tags = search.tags ?? [];
  return {
    query: search.query?.trim() ?? "",
    filters: { ...(search.archive ? { archive: search.archive } : {}), year: search.year ?? null, grade: search.grade ?? null, region: search.region ?? null, type: search.type ?? null, difficulty: search.difficulty ?? null, solution: search.solution ?? null, kind: null },
    selection: search.removed ? { scope: "removed", nodes: [] } : search.untagged ? { scope: "untagged", nodes: [] } : tags.length ? { scope: "tags", nodes: tags.map(name => ({ kind: "tag", name })) } : ALL_QUESTIONS,
    matchAll: tags.length > 1 || loadFlag(MATCH_KEY),
    folders: search.folders ?? []
  };
}

/** The listed conditions in words, as the condition bar shows them; empty while every question is listed. */
export function libraryConditionLabels({ query, filters, selection, tree, units, matchAll, documents, folders, kind }: Pick<QuestionLibrary, "query" | "filters" | "selection" | "tree" | "units" | "matchAll" | "documents" | "folders"> & { kind?: LibraryKind }): string[] {
  const labels: string[] = [];
  if (query.trim()) labels.push(`关键词“${query.trim()}”`);
  for (const path of documents) labels.push(`文档《${libraryDocumentName(path)}》（${path}）`);
  if (folders.length) labels.push(`文件夹：${folders.join("、")}`);
  if (selection.scope === "untagged") labels.push("未打标签");
  if (selection.scope === "removed") labels.push("已移出题库的题");
  if (selection.scope === "tags" && selection.nodes.length) {
    const names = selection.nodes.map(ref => `${tagNodeName(tree, ref)}${ref.kind === "group" ? "（分组，含其下任一标签）" : ""}`);
    labels.push(`标签：${names.join(matchAll && units.length > 1 ? " 且 " : " 或 ")}`);
  }
  for (const row of kind === "knowledge" ? KNOWLEDGE_FILTER_ROWS : LIBRARY_FILTER_ROWS) {
    const value = filters[row.key];
    if (value != null) labels.push(`${row.label}：${libraryFilterLabel(row.key, value)}`);
  }
  return labels;
}

/** A search tab's name: its words, tags and filters in a row; a tab without any lists every question. */
export function librarySearchTitle(search: Pick<LibrarySearch, "query" | "filters" | "selection" | "documents" | "folders"> & { kind?: LibraryKind }, tree: DisplayTagTree): string {
  const selection = search.selection;
  const parts = [...search.documents.map(path => `《${libraryDocumentName(path)}》`), ...search.folders, search.query.trim()];
  if (search.kind === "knowledge") {
    if (selection.scope === "untagged") parts.push("未打标签");
    if (selection.scope === "tags") parts.push(...selection.nodes.map(ref => tagNodeName(tree, ref)));
    for (const row of KNOWLEDGE_FILTER_ROWS) if (search.filters[row.key] != null) parts.push(libraryFilterLabel(row.key, search.filters[row.key]!));
    const named = parts.filter(Boolean).join(" ");
    return named ? `知识 ${named}` : "全部知识";
  }
  if (selection.scope === "untagged") parts.push("未打标签");
  if (selection.scope === "removed") parts.push("已移出题库");
  if (selection.scope === "tags") parts.push(...selection.nodes.map(ref => tagNodeName(tree, ref)));
  for (const row of LIBRARY_FILTER_ROWS) {
    const value = search.filters[row.key];
    // 未标 alone does not say what is missing.
    if (value != null) parts.push(value === QUESTION_FILTER_UNSET ? `${QUESTION_FILTER_UNSET_LABEL}${row.label}` : libraryFilterLabel(row.key, value));
  }
  return parts.filter(Boolean).join(" ") || "全部题目";
}
