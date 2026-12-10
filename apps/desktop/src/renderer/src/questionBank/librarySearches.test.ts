import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_LIBRARY_FILTERS, closeLibrarySearches, createLibrarySearch, loadLibrarySearches, saveLibrarySearches, showLibrarySearch,
  type LibrarySearchConditions, type LibrarySearchState
} from "./librarySearches";

const conditions = (query: string, extra: Partial<LibrarySearchConditions> = {}): LibrarySearchConditions =>
  ({ query, filters: EMPTY_LIBRARY_FILTERS, selection: { scope: "all", nodes: [] }, matchAll: false, ...extra });
const stateOf = (...queries: string[]): LibrarySearchState => {
  const searches = queries.map(query => createLibrarySearch(conditions(query)));
  return { root: "/w", searches, activeId: searches[0].id };
};
const queries = (state: LibrarySearchState) => state.searches.map(search => `${search.query || "全部"}${search.id === state.activeId ? "*" : ""}`);

describe("search tabs", () => {
  it("lists a search in its own tab, reusing a tab with the same conditions or an untouched current one", () => {
    let state = stateOf("");
    state = showLibrarySearch(state, conditions("函数"));
    expect(queries(state)).toEqual(["函数*"]);
    state = showLibrarySearch(state, conditions("几何", { filters: { ...EMPTY_LIBRARY_FILTERS, grade: 9 } }));
    expect(queries(state)).toEqual(["函数", "几何*"]);
    // The same words and tags in another order are the same search.
    state = showLibrarySearch(state, conditions(" 函数 "));
    expect(queries(state)).toEqual(["函数*", "几何"]);
    state = showLibrarySearch(state, conditions("几何"));
    expect(queries(state)).toEqual(["函数", "几何", "几何*"]);
  });

  it("closes into the right neighbour, and closing every tab leaves one listing every question", () => {
    let state = stateOf("a", "b", "c");
    state = { ...state, activeId: state.searches[1].id };
    state = closeLibrarySearches(state, search => search.query === "b", () => createLibrarySearch());
    expect(queries(state)).toEqual(["a", "c*"]);
    state = closeLibrarySearches(state, search => search.query === "c", () => createLibrarySearch());
    expect(queries(state)).toEqual(["a*"]);
    state = closeLibrarySearches(state, () => true, () => createLibrarySearch());
    expect(queries(state)).toEqual(["全部*"]);
  });
});

describe("saved search tabs", () => {
  const storage = new Map<string, string>();
  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("brings back each workspace's conditions and current tab, but not their lists", () => {
    const state = stateOf("函数", "");
    state.searches[1] = { ...state.searches[1], selection: { scope: "tags", nodes: [{ kind: "tag", name: "一次函数" }, { kind: "group", id: "g1" }] }, matchAll: true, sort: "recent", response: { total: 3 } as never };
    saveLibrarySearches({ ...state, activeId: state.searches[1].id });
    const loaded = loadLibrarySearches("/w", false);
    expect(loaded.searches.map(({ query, selection, matchAll, sort, response }) => ({ query, selection, matchAll, sort, response }))).toEqual([
      { query: "函数", selection: { scope: "all", nodes: [] }, matchAll: false, sort: "default", response: null },
      { query: "", selection: state.searches[1].selection, matchAll: true, sort: "recent", response: null }
    ]);
    expect(loaded.activeId).toBe(loaded.searches[1].id);
    expect(loadLibrarySearches("/other", true).searches.map(search => [search.query, search.matchAll, search.sort])).toEqual([["", true, "default"]]);
  });

  it("keeps only valid conditions from a damaged record", () => {
    storage.set("chalklee.question-library.searches:/w", JSON.stringify({
      searches: [null, { query: 3, sort: "bogus", filters: { grade: "九", type: 5, difficulty: "hard", solution: "ai" }, selection: { scope: "tags", nodes: [{ kind: "tag" }] } }],
      active: 7
    }));
    const loaded = loadLibrarySearches("/w", false);
    expect(loaded.searches.map(({ query, filters, selection, sort }) => ({ query, filters, selection, sort }))).toEqual([
      { query: "", filters: { ...EMPTY_LIBRARY_FILTERS, difficulty: "hard", solution: "ai" }, selection: { scope: "all", nodes: [] }, sort: "default" }
    ]);
    storage.set("chalklee.question-library.searches:/w", "{");
    expect(loadLibrarySearches("/w", false).searches).toHaveLength(1);
  });

  it("keeps a tab's document and the questions taken out of the library, each a search of its own", () => {
    const document = { path: "初三/期中.chalklee", title: "期中" };
    let state = stateOf("");
    state = showLibrarySearch(state, conditions("", { document, sort: "document" }));
    state = showLibrarySearch(state, conditions("", { selection: { scope: "removed", nodes: [] } }));
    expect(state.searches.map(search => [search.document?.title ?? null, search.selection.scope])).toEqual([["期中", "all"], [null, "removed"]]);
    expect(showLibrarySearch(state, conditions("", { document, sort: "document" })).activeId).toBe(state.searches[0].id);
    saveLibrarySearches(state);
    const loaded = loadLibrarySearches("/w", false);
    expect(loaded.searches.map(search => [search.document, search.selection.scope, search.sort])).toEqual([[document, "all", "document"], [null, "removed", "default"]]);
  });

  it("keeps and restores folder conditions and treats folder lists as distinct searches", () => {
    let state = stateOf("");
    state = showLibrarySearch(state, conditions("", { folders: ["初三/数学", "高一"] }));
    // Same folders in another order reuse the tab.
    expect(showLibrarySearch(state, conditions("", { folders: ["高一", "初三/数学"] })).activeId).toBe(state.searches[0].id);
    // Different folder opens a new tab.
    state = showLibrarySearch(state, conditions("函数", { folders: ["初三/物理"] }));
    expect(state.searches.map(search => search.folders)).toEqual([["初三/数学", "高一"], ["初三/物理"]]);
    saveLibrarySearches(state);
    const loaded = loadLibrarySearches("/w", false);
    expect(loaded.searches.map(search => [search.query, search.folders])).toEqual([["", ["初三/数学", "高一"]], ["函数", ["初三/物理"]]]);
  });
});
