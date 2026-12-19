import { describe, expect, it } from "vitest";
import { EMPTY_SPLIT_VIEW, closeSplitTabs, focusSide, moveTabToSide, showTab, tabAfterClosing, type SplitSide, type SplitTab, type SplitView } from "./splitView";

const tab = (id: string, side: SplitSide = "main", editable = true): SplitTab => ({ id, side, editable });
const view = (main: string | null, beside: string | null, focus: SplitSide = "main", current: SplitSide = focus): SplitView => ({ shown: { main, beside }, focus, current });
const standsAlone = (item: SplitTab) => !item.id.startsWith("search");

describe("split view", () => {
  it("makes the document that is pressed current", () => {
    const tabs = [tab("a"), tab("b", "beside")];
    expect(focusSide(view("a", "b"), tabs, "beside")).toEqual(view("a", "b", "beside"));
  });

  it("keeps the document being written current while an original or a search is used", () => {
    const tabs = [tab("a"), tab("original", "beside", false)];
    expect(showTab(view("a", null), tabs, "original")).toEqual(view("a", "original", "beside", "main"));
  });

  it("takes up an original when nothing next to it can be written in", () => {
    const tabs = [tab("pdf", "main", false), tab("original", "beside", false)];
    expect(focusSide(view("pdf", "original"), tabs, "beside")).toEqual(view("pdf", "original", "beside"));
  });

  it("stays on the side that shows something", () => {
    expect(focusSide(view("a", null), [tab("a")], "beside")).toEqual(view("a", null));
  });

  it("returns the same view when nothing changes", () => {
    const shown = view("a", null);
    expect(showTab(shown, [tab("a")], "a")).toBe(shown);
    expect(showTab(EMPTY_SPLIT_VIEW, [], "missing")).toBe(EMPTY_SPLIT_VIEW);
  });

  it("puts a neighbour from the same side in a closing tab's place", () => {
    const tabs = [tab("a"), tab("x", "beside"), tab("b"), tab("c")];
    expect(tabAfterClosing(tabs, new Set(["a"]), "a")).toBe("b");
    expect(tabAfterClosing(tabs, new Set(["c"]), "c")).toBe("b");
    expect(tabAfterClosing(tabs, new Set(["x"]), "x")).toBeNull();
  });

  it("ends the split when the side beside has no tab left", () => {
    const tabs = [tab("a"), tab("b", "beside")];
    expect(closeSplitTabs(view("a", "b", "beside"), tabs, new Set(["b"]), standsAlone)).toEqual({ tabs: [tab("a")], view: view("a", null) });
  });

  it("moves what is beside to the main side when that side closes", () => {
    const tabs = [tab("a"), tab("b", "beside"), tab("c", "beside")];
    const closed = closeSplitTabs(view("a", "c"), tabs, new Set(["a"]), standsAlone);
    expect(closed).toEqual({ tabs: [tab("b"), tab("c")], view: view("c", null) });
  });

  it("keeps searches beside when a document takes the main side", () => {
    const tabs = [tab("a"), tab("b", "beside"), tab("search1", "beside", false)];
    const closed = closeSplitTabs(view("a", "search1"), tabs, new Set(["a"]), standsAlone);
    expect(closed.tabs.map(item => [item.id, item.side])).toEqual([["b", "main"], ["search1", "beside"]]);
    expect(closed.view).toEqual(view("b", "search1"));
  });

  it("leaves the main side empty when only searches remain", () => {
    const tabs = [tab("a"), tab("search1", "beside", false)];
    const closed = closeSplitTabs(view("a", "search1"), tabs, new Set(["a"]), standsAlone);
    expect(closed.tabs).toEqual([tab("search1", "beside", false)]);
    expect(closed.view.shown).toEqual({ main: null, beside: "search1" });
  });

  it("moves a tab across, before the tab it is dropped on", () => {
    const tabs = [tab("a"), tab("b"), tab("x", "beside"), tab("y", "beside")];
    const moved = moveTabToSide(view("a", "x"), tabs, "a", "beside", "y");
    expect(moved.tabs.filter(item => item.side === "beside").map(item => item.id)).toEqual(["x", "a", "y"]);
    expect(moved.view).toEqual(view("b", "a", "beside"));
  });
});
