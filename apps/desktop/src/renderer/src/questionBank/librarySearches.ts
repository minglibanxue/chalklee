import {
  isQuestionDifficultyFilter, normalizeQuestionFolder, QUESTION_BANK_SORT_LABELS, questionBankTypeFilter, QUESTION_SOLUTION_LABELS,
  type QuestionBankResult, type QuestionBankSearchResponse, type QuestionBankSort, type QuestionBankType, type QuestionDifficultyFilter, type QuestionSolutionFilter
} from "../../../shared/questionBank/search";
import type { KnowledgeResult, KnowledgeSearchResponse } from "../../../shared/questionBank/knowledge";
import { ALL_QUESTIONS, nodeKey, type TagNodeRef, type TagSelection } from "./tagSelection";

/** What a search tab lists: questions, or knowledge (explanations under headings and in boxes). */
export type LibraryKind = "questions" | "knowledge";

export interface QuestionLibraryFilters {
  year: number | null; grade: number | null; type: QuestionBankType | null; difficulty: QuestionDifficultyFilter | null; solution: QuestionSolutionFilter | null;
  /** The kind of knowledge, as 方法: knowledge's own, as types and difficulty are questions'. */
  kind: string | null;
}
export const EMPTY_LIBRARY_FILTERS: QuestionLibraryFilters = { year: null, grade: null, type: null, difficulty: null, solution: null, kind: null };
export const LIBRARY_PAGE = 100;

/** One ChalkLee whose questions a tab lists: its workspace-relative path and the name it showed when picked. */
export interface LibraryDocumentCondition { path: string; title: string }

/** What a search tab lists: the words, the filter rows, the tag tree's picks, folders, one document and the result order. */
export interface LibrarySearchConditions {
  query: string;
  filters: QuestionLibraryFilters;
  selection: TagSelection;
  matchAll: boolean;
  sort?: QuestionBankSort;
  document?: LibraryDocumentCondition | null;
  folders?: string[];
  kind?: LibraryKind;
}

/** One search tab: its conditions, the last list it showed and the question picked in it. */
export interface LibrarySearch extends LibrarySearchConditions {
  id: string;
  sort: QuestionBankSort;
  folders: string[];
  /** The search box, which runs ahead of `query` while an input method is composing. */
  input: string;
  limit: number;
  /** The displayed questions keep their own highlight until the new results arrive. */
  response: (QuestionBankSearchResponse & { query: string }) | null;
  /** The effective request that produced the in-memory response. */
  responseKey: string | null;
  error: string | null;
  selected: QuestionBankResult | null;
  kind: LibraryKind;
  /** The last list of knowledge, while the tab lists knowledge. */
  knowledge: KnowledgeSearchResponse | null;
  knowledgeKey: string | null;
  /** The piece of knowledge picked in the list. */
  selectedKnowledge: KnowledgeResult | null;
}

export interface LibrarySearchState {
  /** The workspace these tabs belong to. */
  root: string | null;
  searches: LibrarySearch[];
  activeId: string;
}

export const MAX_SAVED_SEARCHES = 20;
const MAX_QUERY_LENGTH = 200;

export function createLibrarySearch(conditions: Partial<LibrarySearchConditions> = {}): LibrarySearch {
  const query = conditions.query ?? "";
  return {
    id: crypto.randomUUID(),
    query, input: query,
    filters: conditions.filters ?? EMPTY_LIBRARY_FILTERS,
    selection: conditions.selection ?? ALL_QUESTIONS,
    matchAll: conditions.matchAll ?? false,
    sort: conditions.sort ?? "default",
    document: conditions.document ?? null,
    folders: conditions.folders ? [...new Set(conditions.folders.map(normalizeQuestionFolder).filter((folder): folder is string => Boolean(folder)))].slice(0, 50) : [],
    limit: LIBRARY_PAGE, response: null, responseKey: null, error: null, selected: null,
    kind: conditions.kind === "knowledge" ? "knowledge" : "questions", knowledge: null, knowledgeKey: null, selectedKnowledge: null
  };
}

export function hasConditions(search: LibrarySearchConditions): boolean {
  return search.kind === "knowledge" || Boolean(search.query.trim()) || search.selection.scope !== "all" || Object.values(search.filters).some(value => value != null) || Boolean(search.document) || Boolean(search.folders?.length);
}

export function sameConditions(a: LibrarySearchConditions, b: LibrarySearchConditions): boolean {
  const tagsA = a.selection.nodes.map(nodeKey).sort(), tagsB = b.selection.nodes.map(nodeKey).sort();
  const foldersA = [...(a.folders ?? [])].sort(), foldersB = [...(b.folders ?? [])].sort();
  return a.query.trim() === b.query.trim()
    && (a.kind ?? "questions") === (b.kind ?? "questions")
    && a.selection.scope === b.selection.scope
    && tagsA.length === tagsB.length && tagsA.every((key, index) => key === tagsB[index])
    && (tagsA.length < 2 || a.matchAll === b.matchAll)
    && (a.sort ?? "default") === (b.sort ?? "default")
    && (a.document?.path ?? null) === (b.document?.path ?? null)
    && foldersA.length === foldersB.length && foldersA.every((folder, index) => folder === foldersB[index])
    && (Object.keys(EMPTY_LIBRARY_FILTERS) as Array<keyof QuestionLibraryFilters>).every(key => a.filters[key] === b.filters[key]);
}

/**
 * Lists a search in a tab of its own: a tab with the same conditions is reused, and so is
 * the current tab while it still lists every question; otherwise a new tab opens at the end.
 */
export function showLibrarySearch(state: LibrarySearchState, conditions: LibrarySearchConditions): LibrarySearchState {
  const same = state.searches.find(search => sameConditions(search, conditions));
  if (same) return { ...state, activeId: same.id };
  const current = state.searches.find(search => search.id === state.activeId);
  const search = createLibrarySearch(conditions);
  if (current && !hasConditions(current)) {
    return { ...state, searches: state.searches.map(item => item === current ? search : item), activeId: search.id };
  }
  return { ...state, searches: [...state.searches, search], activeId: search.id };
}

/** Closes tabs; the current one gives way to its right neighbour, and closing them all leaves one listing every question. */
export function closeLibrarySearches(state: LibrarySearchState, shouldClose: (search: LibrarySearch) => boolean, fresh: () => LibrarySearch): LibrarySearchState {
  const remaining = state.searches.filter(search => !shouldClose(search));
  if (remaining.length === state.searches.length) return state;
  if (!remaining.length) {
    const search = fresh();
    return { ...state, searches: [search], activeId: search.id };
  }
  if (remaining.some(search => search.id === state.activeId)) return { ...state, searches: remaining };
  const index = state.searches.findIndex(search => search.id === state.activeId);
  const next = state.searches.slice(index + 1).find(search => remaining.includes(search)) ?? remaining.at(-1)!;
  return { ...state, searches: remaining, activeId: next.id };
}

export function reorderLibrarySearch(state: LibrarySearchState, id: string, beforeId: string | null): LibrarySearchState {
  const moving = state.searches.find(search => search.id === id);
  if (!moving || (beforeId !== null && !state.searches.some(search => search.id === beforeId))) return state;
  const next = state.searches.filter(search => search.id !== id);
  next.splice(beforeId === null ? next.length : next.findIndex(search => search.id === beforeId), 0, moving);
  return next.every((search, index) => search === state.searches[index]) ? state : { ...state, searches: next };
}

const storageKey = (root: string) => `chalklee.question-library.searches:${root}`;

/** The workspace's search tabs as last left; a missing or damaged record starts with one tab listing every question. */
export function loadLibrarySearches(root: string | null, matchAll: boolean): LibrarySearchState {
  const fallback = () => { const search = createLibrarySearch({ matchAll }); return { root, searches: [search], activeId: search.id }; };
  if (!root) return fallback();
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(root)) ?? "null") as { searches?: unknown; active?: unknown } | null;
    const searches = (Array.isArray(parsed?.searches) ? parsed.searches : []).flatMap(item => {
      const conditions = parseConditions(item);
      return conditions ? [createLibrarySearch(conditions)] : [];
    }).slice(0, MAX_SAVED_SEARCHES);
    if (!searches.length) return fallback();
    const active = typeof parsed?.active === "number" ? searches[Math.min(Math.max(0, Math.floor(parsed.active)), searches.length - 1)] : searches[0];
    return { root, searches, activeId: active.id };
  } catch {
    return fallback();
  }
}

/** Keeps only the conditions; lists are searched again when the tabs come back. */
export function saveLibrarySearches(state: LibrarySearchState) {
  if (!state.root) return;
  const searches = state.searches.slice(0, MAX_SAVED_SEARCHES);
  const record = {
    searches: searches.map(({ query, filters, selection, matchAll, sort, document, folders, kind }) => ({
      query, filters, selection, matchAll, ...(sort !== "default" ? { sort } : {}), ...(document ? { document } : {}), ...(folders.length ? { folders } : {}),
      ...(kind === "knowledge" ? { kind } : {})
    })),
    active: Math.max(0, searches.findIndex(search => search.id === state.activeId))
  };
  try { localStorage.setItem(storageKey(state.root), JSON.stringify(record)); } catch { /* Tabs come back only when storage is available. */ }
}

function parseConditions(value: unknown): LibrarySearchConditions | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const filters = (item.filters && typeof item.filters === "object" ? item.filters : {}) as Record<string, unknown>;
  const number = (input: unknown) => typeof input === "number" && Number.isFinite(input) ? input : null;
  const selection = (item.selection && typeof item.selection === "object" ? item.selection : {}) as Record<string, unknown>;
  const nodes = (Array.isArray(selection.nodes) ? selection.nodes : []).flatMap((node): TagNodeRef[] => {
    const ref = node as Record<string, unknown> | null;
    if (ref?.kind === "tag" && typeof ref.name === "string" && ref.name) return [{ kind: "tag", name: ref.name }];
    if (ref?.kind === "group" && typeof ref.id === "string" && ref.id) return [{ kind: "group", id: ref.id }];
    return [];
  });
  const scope = selection.scope === "untagged" || selection.scope === "removed" ? selection.scope : selection.scope === "tags" && nodes.length ? "tags" : "all";
  const document = item.document && typeof item.document === "object" ? item.document as Record<string, unknown> : null;
  const folders = Array.isArray(item.folders)
    ? [...new Set(item.folders.map(normalizeQuestionFolder).filter((folder): folder is string => Boolean(folder)))].slice(0, 50)
    : [];
  return {
    query: typeof item.query === "string" ? item.query.slice(0, MAX_QUERY_LENGTH) : "",
    filters: {
      year: number(filters.year),
      grade: number(filters.grade),
      type: questionBankTypeFilter(filters.type),
      difficulty: isQuestionDifficultyFilter(filters.difficulty) ? filters.difficulty : null,
      solution: typeof filters.solution === "string" && Object.hasOwn(QUESTION_SOLUTION_LABELS, filters.solution) ? filters.solution as QuestionSolutionFilter : null,
      kind: typeof filters.kind === "string" && filters.kind.length <= 40 && filters.kind.trim() ? filters.kind : null
    },
    selection: scope === "tags" ? { scope, nodes } : { scope, nodes: [] },
    matchAll: item.matchAll === true,
    sort: typeof item.sort === "string" && Object.hasOwn(QUESTION_BANK_SORT_LABELS, item.sort) ? item.sort as QuestionBankSort : "default",
    document: typeof document?.path === "string" && document.path && document.path.length <= 1000
      ? { path: document.path, title: typeof document.title === "string" && document.title ? document.title.slice(0, 200) : document.path.split("/").pop()!.replace(/\.chalklee$/i, "") }
      : null,
    folders,
    kind: item.kind === "knowledge" ? "knowledge" : "questions"
  };
}
