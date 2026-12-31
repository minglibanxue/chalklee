import { archivePathResolver, type ArchiveRenames } from "../../../shared/questionBank/archivePaths";
import {
  isQuestionDifficultyFilter, normalizeQuestionPaths, QUESTION_BANK_SORT_LABELS, questionBankTypeFilter, QUESTION_SOLUTION_LABELS,
  type QuestionBankResult, type QuestionBankSearchResponse, type QuestionBankSort, type QuestionBankType, type QuestionDifficultyFilter, type QuestionSolutionFilter
} from "../../../shared/questionBank/search";
import { isQuestionRegion } from "../../../shared/questionBank/regions";
import type { KnowledgeResult, KnowledgeSearchResponse } from "../../../shared/questionBank/knowledge";
import { ALL_QUESTIONS, nodeKey, type TagNodeRef, type TagSelection } from "./tagSelection";

/** What a search tab lists: questions, or knowledge (explanations under headings and in boxes). */
export type LibraryKind = "questions" | "knowledge";

export interface QuestionLibraryFilters {
  archive?: "saved" | "unsaved" | null;
  year: number | null; grade: number | null; region: string | null; type: QuestionBankType | null; difficulty: QuestionDifficultyFilter | null; solution: QuestionSolutionFilter | null;
  /** The kind of knowledge, as 方法: knowledge's own, as types and difficulty are questions'. */
  kind: string | null;
}
export const EMPTY_LIBRARY_FILTERS: QuestionLibraryFilters = { year: null, grade: null, region: null, type: null, difficulty: null, solution: null, kind: null };
export const LIBRARY_PAGE = 100;

/** The title shown for an indexed ChalkLee, including those restored before the index is ready. */
export const libraryDocumentName = (path: string) => path.split("/").pop()!.replace(/\.chalklee$/i, "");

export interface LibrarySearchConditions {
  query: string;
  filters: QuestionLibraryFilters;
  selection: TagSelection;
  matchAll: boolean;
  sort?: QuestionBankSort;
  documents?: string[];
  folders?: string[];
  kind?: LibraryKind;
}

/** One search tab: its conditions, the last list it showed and the question picked in it. */
export interface LibrarySearch extends LibrarySearchConditions {
  id: string;
  sort: QuestionBankSort;
  folders: string[];
  documents: string[];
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
  /** The workspace these searches belong to. */
  root: string | null;
  searches: LibrarySearch[];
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
    documents: normalizeQuestionPaths(conditions.documents),
    folders: normalizeQuestionPaths(conditions.folders),
    limit: LIBRARY_PAGE, response: null, responseKey: null, error: null, selected: null,
    kind: conditions.kind === "knowledge" ? "knowledge" : "questions", knowledge: null, knowledgeKey: null, selectedKnowledge: null
  };
}

export function hasConditions(search: LibrarySearchConditions): boolean {
  return search.kind === "knowledge" || Boolean(search.query.trim()) || search.selection.scope !== "all" || Object.values(search.filters).some(value => value != null) || Boolean(search.documents?.length) || Boolean(search.folders?.length);
}

export function sameConditions(a: LibrarySearchConditions, b: LibrarySearchConditions): boolean {
  const tagsA = a.selection.nodes.map(nodeKey).sort(), tagsB = b.selection.nodes.map(nodeKey).sort();
  const samePaths = (left: string[] = [], right: string[] = []) => {
    const paths = new Set(left);
    return left.length === right.length && right.every(path => paths.has(path));
  };
  return a.query.trim() === b.query.trim()
    && (a.kind ?? "questions") === (b.kind ?? "questions")
    && a.selection.scope === b.selection.scope
    && tagsA.length === tagsB.length && tagsA.every((key, index) => key === tagsB[index])
    && (tagsA.length < 2 || a.matchAll === b.matchAll)
    && (a.sort ?? "default") === (b.sort ?? "default")
    && samePaths(a.documents, b.documents) && samePaths(a.folders, b.folders)
    && (a.filters.archive ?? null) === (b.filters.archive ?? null)
    && (Object.keys(EMPTY_LIBRARY_FILTERS) as Array<keyof QuestionLibraryFilters>).every(key => a.filters[key] === b.filters[key]);
}

/**
 * The tab to list a search in: one with the same conditions, or the one in front while it still lists every question,
 * which takes the conditions; null when it needs a new one.
 */
export function tabForSearch(searches: readonly LibrarySearch[], frontId: string | null, conditions: LibrarySearchConditions): LibrarySearch | null {
  return searches.find(search => sameConditions(search, conditions)) ?? searches.find(search => search.id === frontId && !hasConditions(search)) ?? null;
}

const storageKey = (root: string) => `chalklee.question-library.searches:${root}`;

/** Where a search's tab is among the open ones. */
export interface LibrarySearchPlace {
  side: "main" | "beside";
  /** Its place among the tabs of both sides. */
  at: number | null;
  /** In front on its side; `pressed` on the one last pressed of all. */
  shown: boolean;
  pressed: boolean;
}
export interface SavedLibrarySearch extends LibrarySearchPlace { search: LibrarySearch }

/**
 * The workspace's searches as last left. Records from before searches shared the documents' tabs always held one, so
 * their plain 全部题目 is dropped and the rest stay behind the documents.
 */
export function loadLibrarySearches(root: string | null, renames?: ArchiveRenames): SavedLibrarySearch[] {
  if (!root) return [];
  const resolve = archivePathResolver(renames);
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(root)) ?? "null") as { searches?: unknown; tabs?: unknown } | null;
    return (Array.isArray(parsed?.searches) ? parsed.searches : []).flatMap((item): SavedLibrarySearch[] => {
      const conditions = parseConditions(item);
      if (!conditions || parsed!.tabs !== true && !hasConditions(conditions)) return [];
      if (renames) {
        conditions.documents = conditions.documents?.map(resolve);
        conditions.folders = conditions.folders?.map(resolve);
      }
      const { side, at, shown, pressed } = parsed!.tabs === true ? item as Record<string, unknown> : {} as Record<string, unknown>;
      return [{ search: createLibrarySearch(conditions), side: side === "beside" ? "beside" : "main", at: typeof at === "number" && at >= 0 ? at : null, shown: shown === true, pressed: pressed === true }];
    }).slice(0, MAX_SAVED_SEARCHES);
  } catch {
    return [];
  }
}

/** Keeps only the conditions and places; lists are searched again when the tabs come back. */
export function saveLibrarySearches(root: string, searches: readonly SavedLibrarySearch[]) {
  const record = {
    tabs: true,
    searches: searches.slice(0, MAX_SAVED_SEARCHES).map(({ search: { query, filters, selection, matchAll, sort, documents, folders, kind }, side, at, shown, pressed }) => ({
      query, filters, selection, matchAll, ...(sort !== "default" ? { sort } : {}), ...(documents.length ? { documents } : {}), ...(folders.length ? { folders } : {}),
      ...(kind === "knowledge" ? { kind } : {}),
      ...(side === "beside" ? { side } : {}), ...(at !== null ? { at } : {}), ...(shown ? { shown } : {}), ...(pressed ? { pressed } : {})
    }))
  };
  try { localStorage.setItem(storageKey(root), JSON.stringify(record)); } catch { /* Tabs come back only when storage is available. */ }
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
  // Older tabs stored a single document, which restricted the search to that file.
  const legacy = item.document && typeof item.document === "object" ? (item.document as { path?: unknown }).path : null;
  const documents = normalizeQuestionPaths(legacy ? [legacy] : item.documents);
  const folders = legacy && documents.length ? [] : normalizeQuestionPaths(item.folders);
  return {
    query: typeof item.query === "string" ? item.query.slice(0, MAX_QUERY_LENGTH) : "",
    filters: {
      year: number(filters.year),
      grade: number(filters.grade),
      region: isQuestionRegion(filters.region) ? filters.region : null,
      type: questionBankTypeFilter(filters.type),
      difficulty: isQuestionDifficultyFilter(filters.difficulty) ? filters.difficulty : null,
      ...(filters.archive === "saved" || filters.archive === "unsaved" ? { archive: filters.archive } : {}),
      solution: typeof filters.solution === "string" && Object.hasOwn(QUESTION_SOLUTION_LABELS, filters.solution) ? filters.solution as QuestionSolutionFilter : null,
      kind: typeof filters.kind === "string" && filters.kind.length <= 40 && filters.kind.trim() ? filters.kind : null
    },
    selection: scope === "tags" ? { scope, nodes } : { scope, nodes: [] },
    matchAll: item.matchAll === true,
    sort: typeof item.sort === "string" && Object.hasOwn(QUESTION_BANK_SORT_LABELS, item.sort) ? item.sort as QuestionBankSort : "default",
    documents, folders,
    kind: item.kind === "knowledge" ? "knowledge" : "questions"
  };
}
