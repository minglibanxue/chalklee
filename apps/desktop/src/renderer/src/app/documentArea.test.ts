import { describe, expect, it } from "vitest";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { areaTabs, changeArea, currentTabId, EMPTY_DOCUMENT_AREA, joinArea, moveInArea, showInArea, showSearchInArea, type DocumentArea } from "./documentArea";
import { blankTabId, createTab, type OpenTab } from "./tabs";
import type { SplitSide } from "./splitView";

function open(name: string, side?: SplitSide, original?: boolean): OpenTab {
  const extension = name.split(".").at(-1) as WorkspaceFileNode["extension"];
  return { ...createTab({ kind: "file", fileId: name, name, path: `/w/${name}`, extension, size: 1, modifiedAt: 1 } as WorkspaceFileNode), ...(side ? { side } : {}), ...(original ? { original } : {}) };
}
const areaOf = (...tabs: OpenTab[]): DocumentArea => tabs.reduce((area, tab) => showInArea(changeArea(area, { tabs: [...area.tabs, tab] }), tab.file.fileId), EMPTY_DOCUMENT_AREA);
const sides = (area: DocumentArea) => area.tabs.map(tab => [tab.file.name, tab.side]);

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

  it("goes back to what a side showed before a search or an empty tab over it", () => {
    const area = showInArea(areaOf(open("a.chalklee"), open("b.chalklee"), open("x.chalklee", "beside")), "a.chalklee");
    const back = showInArea(area, "x.chalklee");
    const searching = showSearchInArea(showSearchInArea(back, "s1"), "s2");
    expect(searching.view.shown).toEqual({ main: "s2", beside: "x.chalklee" });
    const one = changeArea(searching, { searches: ["s1"] });
    expect(changeArea(one, { searches: [] }).view.shown).toEqual({ main: "a.chalklee", beside: "x.chalklee" });
    const blank = showInArea(changeArea(back, { blanks: { main: true, beside: false } }), blankTabId("main"));
    expect(changeArea(blank, { blanks: { main: false, beside: false } }).view.shown.main).toBe("a.chalklee");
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
    expect(closed.view).toEqual({ shown: { main: "x.chalklee", beside: null }, focus: "main", current: "main" });
  });

  it("drops an empty tab beside when the last document closes", () => {
    const split = changeArea(areaOf(open("a.chalklee")), { blanks: { main: false, beside: true } });
    const closed = changeArea(showInArea(split, blankTabId("beside")), { tabs: [] });
    expect(closed.blanks).toEqual({ main: false, beside: false });
    expect(closed.view.shown).toEqual({ main: null, beside: null });
  });

  it("never makes a search the current document", () => {
    const area = showInArea(changeArea(areaOf(open("a.chalklee")), { searches: ["s1", "s2"] }), "s2");
    expect(area.view.shown).toEqual({ main: "a.chalklee", beside: "s2" });
    expect(currentTabId(area)).toBe("a.chalklee");
    expect(currentTabId(changeArea(area, { tabs: [] }))).toBeNull();
  });

  it("opens searches across from the document they were asked for from", () => {
    const split = areaOf(open("a.chalklee"), open("b.chalklee", "beside"));
    const fromMain = showSearchInArea(showInArea(split, "a.chalklee"), "s1");
    expect(fromMain.view.shown).toEqual({ main: "a.chalklee", beside: "s1" });
    const fromBeside = showSearchInArea(split, "s1");
    expect(fromBeside.view.shown).toEqual({ main: "s1", beside: "b.chalklee" });
    expect(currentTabId(fromBeside)).toBe("b.chalklee");
  });

  it("brings the document back to the main side when it was alone beside a search", () => {
    const split = areaOf(open("a.chalklee"), open("b.chalklee", "beside"));
    const closed = changeArea(showSearchInArea(split, "s1"), { tabs: split.tabs.slice(1) });
    expect(closed.view.shown).toEqual({ main: "b.chalklee", beside: "s1" });
    expect(areaTabs(closed).map(tab => tab.side)).toEqual(["main", "beside"]);
    expect(currentTabId(closed)).toBe("b.chalklee");
  });

  it("ends the split with every document in one strip, the current one in front", () => {
    const area = showInArea(areaOf(open("a.chalklee"), open("a.pdf", "beside", true), open("b.chalklee", "beside")), "b.chalklee");
    const joined = joinArea(showSearchInArea(area, "s1"));
    expect(sides(joined)).toEqual([["a.chalklee", "main"], ["b.chalklee", "main"]]);
    expect(joined.searches).toEqual([]);
    expect(currentTabId(joined)).toBe("b.chalklee");
  });

  it("moves a tab across and keeps its place in memory", () => {
    const area = areaOf(open("a.chalklee"), open("b.chalklee"), open("x.chalklee", "beside"));
    const moved = moveInArea(area, "a.chalklee", "beside", "x.chalklee");
    expect(sides(moved)).toEqual([["b.chalklee", "main"], ["a.chalklee", "beside"], ["x.chalklee", "beside"]]);
    expect(moved.tabs.find(tab => tab.file.name === "a.chalklee")?.viewId).toBe(area.tabs[0].viewId);
    expect(moved.view.shown).toEqual({ main: "b.chalklee", beside: "a.chalklee" });
  });
});
