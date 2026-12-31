import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_LIBRARY_FILTERS, createLibrarySearch, loadLibrarySearches, saveLibrarySearches, tabForSearch,
  type LibrarySearch, type LibrarySearchConditions, type LibrarySearchPlace
} from "./librarySearches";

const conditions = (query: string, extra: Partial<LibrarySearchConditions> = {}): LibrarySearchConditions =>
  ({ query, filters: EMPTY_LIBRARY_FILTERS, selection: { scope: "all", nodes: [] }, matchAll: false, ...extra });
const searchOf = (query: string, extra: Partial<LibrarySearchConditions> = {}) => createLibrarySearch(conditions(query, extra));
const place = (at: number, extra: Partial<LibrarySearchPlace> = {}): LibrarySearchPlace => ({ side: "main", at, shown: false, pressed: false, ...extra });
const save = (...searches: LibrarySearch[]) => saveLibrarySearches("/w", searches.map((search, index) => ({ search, ...place(index) })));

describe("a search's tab", () => {
  it("is one with the same conditions, else the one in front while it lists every question, else a new one", () => {
    const all = searchOf(""), functions = searchOf("函数"), geometry = searchOf("几何", { filters: { ...EMPTY_LIBRARY_FILTERS, grade: 9 } });
    const searches = [functions, all, geometry];
    expect(tabForSearch(searches, geometry.id, conditions(" 函数 "))).toBe(functions);
    expect(tabForSearch(searches, all.id, conditions("几何"))).toBe(all);
    expect(tabForSearch(searches, geometry.id, conditions("几何"))).toBeNull();
    expect(tabForSearch(searches, null, conditions("圆"))).toBeNull();
  });

  it("tells documents, folders and the questions taken out of the library apart", () => {
    const documents = ["初三/期中.chalklee", "初二/期中.chalklee"];
    const searches = [searchOf("", { documents, sort: "document" }), searchOf("", { selection: { scope: "removed", nodes: [] } }), searchOf("", { folders: ["初三/数学", "高一"] })];
    expect(tabForSearch(searches, null, conditions("", { documents: [...documents].reverse(), sort: "document" }))).toBe(searches[0]);
    expect(tabForSearch(searches, null, conditions("", { documents: [documents[0]], sort: "document" }))).toBeNull();
    expect(tabForSearch(searches, null, conditions("", { selection: { scope: "removed", nodes: [] } }))).toBe(searches[1]);
    // Same folders in another order reuse the tab; another folder does not.
    expect(tabForSearch(searches, null, conditions("", { folders: ["高一", "初三/数学"] }))).toBe(searches[2]);
    expect(tabForSearch(searches, null, conditions("", { folders: ["初三/物理"] }))).toBeNull();
  });
});

describe("saved search tabs", () => {
  it("restores scopes on the migrated files and folders only", () => {
    save(searchOf("函数", { documents: ["收录题目/讲义.chalklee", "归档题目/讲义.chalklee"], folders: ["收录题目", "数学/收录题目"] }));
    expect(loadLibrarySearches("/w", [["讲义.chalklee", "讲义 副本.chalklee"]])[0].search).toMatchObject({
      documents: ["归档题目/讲义 副本.chalklee", "归档题目/讲义.chalklee"], folders: ["归档题目", "数学/收录题目"]
    });
  });

  const storage = new Map<string, string>();
  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("brings back each workspace's conditions and where their tabs were, but not their lists", () => {
    const selection = { scope: "tags" as const, nodes: [{ kind: "tag" as const, name: "一次函数" }, { kind: "group" as const, id: "g1" }] };
    saveLibrarySearches("/w", [
      { search: searchOf("函数"), ...place(0) },
      { search: { ...searchOf("", { selection, matchAll: true, sort: "recent" }), response: { total: 3 } as never }, ...place(2, { side: "beside", shown: true, pressed: true }) },
      { search: searchOf(""), ...place(3) }
    ]);
    expect(loadLibrarySearches("/w").map(({ search: { query, selection, matchAll, sort, response }, ...rest }) => ({ query, selection, matchAll, sort, response, ...rest }))).toEqual([
      { query: "函数", selection: { scope: "all", nodes: [] }, matchAll: false, sort: "default", response: null, ...place(0) },
      { query: "", selection, matchAll: true, sort: "recent", response: null, ...place(2, { side: "beside", shown: true, pressed: true }) },
      { query: "", selection: { scope: "all", nodes: [] }, matchAll: false, sort: "default", response: null, ...place(3) }
    ]);
    expect(loadLibrarySearches("/other")).toEqual([]);
    expect(loadLibrarySearches(null)).toEqual([]);
  });

  it("turns searches from before they shared the documents' tabs into tabs, without the plain one always open then", () => {
    storage.set("chalklee.question-library.searches:/w", JSON.stringify({ searches: [{ query: "" }, { query: "函数" }], active: 1 }));
    expect(loadLibrarySearches("/w").map(({ search, ...rest }) => [search.query, rest])).toEqual([["函数", { ...place(0), at: null }]]);
  });

  it("keeps only valid conditions from a damaged record", () => {
    storage.set("chalklee.question-library.searches:/w", JSON.stringify({
      tabs: true,
      searches: [null, { query: 3, sort: "bogus", side: "left", at: "2", filters: { grade: "九", type: 5, difficulty: "hard", solution: "ai" }, selection: { scope: "tags", nodes: [{ kind: "tag" }] } }]
    }));
    expect(loadLibrarySearches("/w").map(({ search: { query, filters, selection, sort }, side, at }) => ({ query, filters, selection, sort, side, at }))).toEqual([
      { query: "", filters: { ...EMPTY_LIBRARY_FILTERS, difficulty: "hard", solution: "ai" }, selection: { scope: "all", nodes: [] }, sort: "default", side: "main", at: null }
    ]);
    storage.set("chalklee.question-library.searches:/w", "{");
    expect(loadLibrarySearches("/w")).toEqual([]);
  });

  it("restores a city as one condition distinct from a province-wide search", () => {
    save(searchOf("", { filters: { ...EMPTY_LIBRARY_FILTERS, region: "浙江/杭州" } }));
    const { search } = loadLibrarySearches("/w")[0];
    expect(search.filters.region).toBe("浙江/杭州");
    expect(tabForSearch([search], null, conditions("", { filters: { ...EMPTY_LIBRARY_FILTERS, region: "浙江" } }))).toBeNull();
  });

  it("restores a legacy single-document tab without widening it to the whole folder", () => {
    const document = { path: "初三/期中.chalklee", title: "期中" };
    storage.set("chalklee.question-library.searches:/w", JSON.stringify({ searches: [{ document, folders: ["初三"] }] }));
    expect(loadLibrarySearches("/w")[0].search).toMatchObject({ documents: [document.path], folders: [] });
  });

  it("keeps a search's document, folders and the questions taken out of the library", () => {
    const documents = ["初三/期中.chalklee", "初二/期中.chalklee"];
    save(searchOf("", { documents, folders: ["高一"], sort: "document" }), searchOf("", { selection: { scope: "removed", nodes: [] } }), searchOf("函数", { folders: ["初三/物理"] }));
    expect(loadLibrarySearches("/w").map(({ search }) => [search.documents, search.selection.scope, search.sort, search.folders])).toEqual([
      [documents, "all", "document", ["高一"]], [[], "removed", "default", []], [[], "all", "default", ["初三/物理"]]
    ]);
  });
});
