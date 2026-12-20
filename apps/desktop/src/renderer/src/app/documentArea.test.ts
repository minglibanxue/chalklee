import { describe, expect, it } from "vitest";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import {
  areaTabs, changeArea, currentTabId, EMPTY_DOCUMENT_AREA, joinArea, moveInArea, putSearchesAwayInArea, reorderInArea, restoreArea, showDocumentInArea, showInArea, showSearchBesideInArea, showSearchInArea, tuckSearchInArea,
  type DocumentArea
} from "./documentArea";
import { blankTabId, createTab, type OpenTab } from "./tabs";
import type { SplitSide } from "./splitView";

function open(name: string, side?: SplitSide, original?: boolean): OpenTab {
  const extension = name.split(".").at(-1) as WorkspaceFileNode["extension"];
  return { ...createTab({ kind: "file", fileId: name, name, path: `/w/${name}`, extension, size: 1, modifiedAt: 1 } as WorkspaceFileNode), ...(side ? { side } : {}), ...(original ? { original } : {}) };
}
const areaOf = (...tabs: OpenTab[]): DocumentArea => tabs.reduce((area, tab) => showInArea(changeArea(area, { tabs: [...area.tabs, tab] }), tab.file.fileId), EMPTY_DOCUMENT_AREA);
const sides = (area: DocumentArea) => area.tabs.map(tab => [tab.file.name, tab.side]);
const strip = (area: DocumentArea, side: SplitSide = "main") => areaTabs(area).filter(tab => tab.side === side).map(tab => tab.id);
const closeSearch = (area: DocumentArea, id: string) => changeArea(area, { searches: area.searches.filter(search => search.id !== id) });
const viewIdOf = (area: DocumentArea, name: string) => area.tabs.find(tab => tab.file.name === name)!.viewId;

describe("document area", () => {
  it("opens files on the side last pressed once split", () => {
    const area = areaOf(open("a.chalklee"), open("b.chalklee", "beside"), open("c.chalklee"));
    expect(sides(area)).toEqual([["a.chalklee", "main"], ["b.chalklee", "beside"], ["c.chalklee", "beside"]]);
    expect(currentTabId(area)).toBe("c.chalklee");
  });

  it("keeps the document current beside its original, also one laid out from Markdown", () => {
    for (const original of [open("a.pdf", "beside"), open("a.md", "beside", true)]) {
      expect(currentTabId(areaOf(open("a.chalklee"), original))).toBe("a.chalklee");
    }
    expect(currentTabId(areaOf(open("a.chalklee"), open("notes.md", "beside")))).toBe("notes.md");
  });

  it("follows a renamed file on the side that is not current", () => {
    const area = showInArea(areaOf(open("a.chalklee"), open("b.chalklee", "beside")), "a.chalklee");
    const renamed = changeArea(area, { tabs: area.tabs.map(tab => tab.file.name === "b.chalklee" ? { ...tab, file: { ...tab.file, fileId: "new" } } : tab) });
    expect(renamed.view.shown).toEqual({ main: "a.chalklee", beside: "new" });
  });

  it("shows a neighbour on each side that loses its tab", () => {
    const area = areaOf(open("a.chalklee"), open("b.chalklee"), open("x.chalklee", "beside"), open("y.chalklee", "beside"));
    const closed = changeArea(area, { tabs: area.tabs.filter(tab => !["b.chalklee", "y.chalklee"].includes(tab.file.name)) });
    expect(closed.view.shown).toEqual({ main: "a.chalklee", beside: "x.chalklee" });
  });

  it("moves documents beside to the main side when it is left empty", () => {
    const area = areaOf(open("a.chalklee"), open("x.chalklee", "beside"));
    const closed = changeArea(area, { tabs: area.tabs.slice(1) });
    expect(sides(closed)).toEqual([["x.chalklee", "main"]]);
    expect(closed.view).toMatchObject({ shown: { main: "x.chalklee", beside: null }, focus: "main", current: "main" });
  });

  it("drops an empty tab beside when the last document closes", () => {
    const split = changeArea(areaOf(open("a.chalklee")), { blanks: { main: false, beside: true } });
    const closed = changeArea(showInArea(split, blankTabId("beside")), { tabs: [] });
    expect(closed.blanks).toEqual({ main: false, beside: false });
    expect(closed.view.shown).toEqual({ main: null, beside: null });
  });

  it("goes back from an empty tab to what its side showed, a search too", () => {
    const area = showSearchInArea(areaOf(open("a.chalklee"), open("b.chalklee")), "s1");
    const blank = showInArea(changeArea(area, { blanks: { main: true, beside: false } }), blankTabId("main"));
    expect(changeArea(blank, { blanks: { main: false, beside: false } }).view.shown.main).toBe("s1");
  });

  it("moves a tab across and keeps its view", () => {
    const area = areaOf(open("a.chalklee"), open("b.chalklee"), open("x.chalklee", "beside"));
    const moved = moveInArea(area, "a.chalklee", "beside", "x.chalklee");
    expect(sides(moved)).toEqual([["b.chalklee", "main"], ["a.chalklee", "beside"], ["x.chalklee", "beside"]]);
    expect(viewIdOf(moved, "a.chalklee")).toBe(area.tabs[0].viewId);
    expect(moved.view.shown).toEqual({ main: "b.chalklee", beside: "a.chalklee" });
  });

  it("ends the split with the tabs of both sides in one strip, the current one in front", () => {
    const area = showInArea(areaOf(open("a.chalklee"), open("a.pdf", "beside", true), open("b.chalklee", "beside")), "b.chalklee");
    const joined = joinArea(area);
    expect(sides(joined)).toEqual([["a.chalklee", "main"], ["b.chalklee", "main"]]);
    expect(currentTabId(joined)).toBe("b.chalklee");
  });
});

describe("searches among the documents' tabs", () => {
  it("lists them in one strip and keeps the document behind current", () => {
    const area = changeArea(showSearchInArea(areaOf(open("a.chalklee")), "s1"), {});
    const later = showInArea(changeArea(area, { tabs: [...area.tabs, open("b.chalklee")] }), "s1");
    expect(strip(later)).toEqual(["a.chalklee", "s1", "b.chalklee"]);
    expect(later.view.shown).toEqual({ main: "s1", beside: null });
    expect(currentTabId(later)).toBe("a.chalklee");
    expect(currentTabId(changeArea(later, { tabs: [] }))).toBeNull();
  });

  it("reorders a search and a document with each other", () => {
    const area = showSearchInArea(areaOf(open("a.chalklee"), open("b.chalklee")), "s1");
    const first = reorderInArea(area, "s1", viewIdOf(area, "a.chalklee"));
    expect(strip(first)).toEqual(["s1", "a.chalklee", "b.chalklee"]);
    const last = reorderInArea(first, viewIdOf(area, "a.chalklee"), null);
    expect(strip(last)).toEqual(["s1", "b.chalklee", "a.chalklee"]);
    expect(last.tabs.map(tab => tab.file.name)).toEqual(["b.chalklee", "a.chalklee"]);
    expect(reorderInArea(last, "s1", "missing")).toBe(last);
  });

  it("gives a replaced document's place to the new one", () => {
    const area = reorderInArea(showSearchInArea(areaOf(open("a.chalklee"), open("b.chalklee")), "s1"), "s1", null);
    const between = reorderInArea(area, "s1", viewIdOf(area, "b.chalklee"));
    const replaced = changeArea(between, { tabs: [between.tabs[0], open("c.chalklee", "main")] });
    expect(strip(replaced)).toEqual(["a.chalklee", "s1", "c.chalklee"]);
  });

  it("goes back to what was shown before a search closes", () => {
    const area = showInArea(areaOf(open("a.chalklee"), open("b.chalklee")), "a.chalklee");
    const searching = showSearchInArea(showSearchInArea(area, "s1"), "s2");
    const one = closeSearch(searching, "s2");
    expect(one.view.shown.main).toBe("s1");
    expect(closeSearch(one, "s1").view.shown.main).toBe("a.chalklee");
  });

  it("opens across from the current document, which stays in front", () => {
    const split = areaOf(open("a.chalklee"), open("b.chalklee", "beside"));
    expect(showSearchBesideInArea(showInArea(split, "a.chalklee"), "s1").view.shown).toEqual({ main: "a.chalklee", beside: "s1" });
    const fromBeside = showSearchBesideInArea(split, "s1");
    expect(fromBeside.view.shown).toEqual({ main: "s1", beside: "b.chalklee" });
    expect(currentTabId(fromBeside)).toBe("b.chalklee");
  });

  it("brings the teacher's own search over to the document and keeps it when the split ends", () => {
    const area = showSearchInArea(showSearchInArea(areaOf(open("a.chalklee"), open("b.chalklee")), "s1"), "s2");
    const beside = showSearchBesideInArea(area, "s2");
    expect(beside.view.shown).toEqual({ main: "b.chalklee", beside: "s2" });
    expect(strip(beside)).toEqual(["a.chalklee", "b.chalklee", "s1"]);
    const joined = joinArea(beside);
    expect(strip(joined)).toEqual(["a.chalklee", "b.chalklee", "s1", "s2"]);
    expect(joined.view.shown.main).toBe("b.chalklee");
  });

  it("closes a search opened for the document once the split ends, however it ends", () => {
    const area = showSearchBesideInArea(areaOf(open("a.chalklee"), open("b.chalklee")), "s1");
    expect(joinArea(area).searches).toEqual([]);
    expect(changeArea(area, { tabs: area.tabs.slice(0, 1) }).searches).toHaveLength(1);
    const closed = changeArea(area, { tabs: [] });
    expect(closed.searches).toEqual([]);
    expect(closed.view.shown).toEqual({ main: null, beside: null });
  });

  it("keeps one the teacher dragged into the document's strip", () => {
    const area = showSearchBesideInArea(areaOf(open("a.chalklee")), "s1");
    const dragged = moveInArea(area, "s1", "main");
    expect(strip(dragged)).toEqual(["a.chalklee", "s1"]);
    expect(dragged.searches).toEqual([{ id: "s1", side: "main" }]);
  });

  it("tucks a search behind what its side showed, or behind the document", () => {
    const split = showInArea(areaOf(open("a.chalklee"), open("b.chalklee", "beside")), "a.chalklee");
    const tucked = tuckSearchInArea(showSearchBesideInArea(split, "s1"), "s1");
    expect(tucked.view.shown).toEqual({ main: "a.chalklee", beside: "b.chalklee" });
    expect(strip(tucked, "beside")).toEqual(["b.chalklee", "s1"]);
    const alone = tuckSearchInArea(showSearchBesideInArea(areaOf(open("a.chalklee")), "s1"), "s1");
    expect(alone.view.shown).toEqual({ main: "a.chalklee", beside: null });
    expect(strip(alone)).toEqual(["a.chalklee", "s1"]);
  });

  it("puts every search beside the document away at once", () => {
    const split = showInArea(areaOf(open("a.chalklee"), open("b.chalklee", "beside")), "a.chalklee");
    const own = moveInArea(showSearchInArea(split, "s1"), "s1", "beside");
    const covered = showSearchBesideInArea(showSearchBesideInArea(showInArea(own, "a.chalklee"), "s1"), "s2");
    expect(covered.view.shown).toEqual({ main: "a.chalklee", beside: "s2" });
    const back = putSearchesAwayInArea(covered, "beside");
    expect(back.view).toMatchObject({ shown: { main: "a.chalklee", beside: "b.chalklee" }, focus: "main", current: "main" });
    expect(strip(back, "beside")).toEqual(["b.chalklee", "s1"]);

    const alone = showSearchBesideInArea(showSearchInArea(showInArea(areaOf(open("a.chalklee"), open("b.chalklee")), "a.chalklee"), "s1"), "s1");
    const ended = putSearchesAwayInArea(showSearchBesideInArea(alone, "s2"), "beside");
    expect(strip(ended)).toEqual(["a.chalklee", "b.chalklee", "s1"]);
    expect(ended.view).toMatchObject({ shown: { main: "a.chalklee", beside: null }, focus: "main" });
  });

  it("ends the split around the document when the searches put away were on the main side", () => {
    const area = showSearchBesideInArea(areaOf(open("a.chalklee", "main"), open("b.chalklee", "beside")), "s1");
    const alone = changeArea(area, { tabs: area.tabs.slice(1) });
    expect(alone.view.shown).toEqual({ main: "s1", beside: "b.chalklee" });
    const ended = putSearchesAwayInArea(alone, "main");
    expect(ended.searches).toEqual([]);
    expect(ended.view).toMatchObject({ shown: { main: "b.chalklee", beside: null }, focus: "main", current: "main" });
  });

  it("takes the place of an empty tab beside the document", () => {
    const split = changeArea(areaOf(open("a.chalklee")), { blanks: { main: false, beside: true } });
    const searching = showSearchBesideInArea(showInArea(split, blankTabId("beside")), "s1");
    expect(strip(searching, "beside")).toEqual(["s1"]);
    expect(searching.view.shown).toEqual({ main: "a.chalklee", beside: "s1" });
  });

  it("stands alone when the document across from it closes", () => {
    const area = moveInArea(showSearchInArea(areaOf(open("a.chalklee")), "s1"), "s1", "beside");
    const closed = changeArea(area, { tabs: [] });
    expect(closed.view.shown).toEqual({ main: "s1", beside: null });
    expect(closed.searches).toEqual([{ id: "s1", side: "main" }]);
    expect(currentTabId(closed)).toBeNull();
  });

  it("uncovers the document last looked at", () => {
    const area = showSearchInArea(showInArea(areaOf(open("a.chalklee"), open("b.chalklee")), "a.chalklee"), "s1");
    expect(showDocumentInArea(area).view.shown.main).toBe("a.chalklee");
    const across = showSearchBesideInArea(area, "s1");
    expect(showDocumentInArea(across).view).toMatchObject({ shown: { main: "a.chalklee", beside: "s1" }, focus: "main" });
    expect(showDocumentInArea(showSearchInArea(EMPTY_DOCUMENT_AREA, "s1")).view.shown.main).toBeNull();
  });

  it("comes back as it was left", () => {
    const tabs = [open("a.chalklee", "main"), open("b.chalklee", "beside")];
    const area = restoreArea({ tabs, searches: [{ id: "s1", side: "main" }, { id: "s2", side: "beside" }], order: ["s1", tabs[0].viewId, "s2", tabs[1].viewId], shown: ["a.chalklee", "b.chalklee", "s2"] });
    expect(strip(area)).toEqual(["s1", "a.chalklee"]);
    expect(strip(area, "beside")).toEqual(["s2", "b.chalklee"]);
    expect(area.view.shown).toEqual({ main: "a.chalklee", beside: "s2" });
    expect(currentTabId(area)).toBe("a.chalklee");
  });
});
