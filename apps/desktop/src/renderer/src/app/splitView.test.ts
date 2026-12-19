import { describe, expect, it } from "vitest";
import { EMPTY_SPLIT_VIEW, closeSplitTabs, focusSide, moveTabToSide, showTab, tabAfterClosing, type SplitSide, type SplitTab, type SplitView } from "./splitView";

const tab = (id: string, side: SplitSide = "main", editable = true): SplitTab => ({ id, side, editable });
const search = (id: string, side: SplitSide = "main"): SplitTab => ({ id, side, kind: "search", editable: false });
const view = (main: string | null, beside: string | null, focus: SplitSide = "main", current: SplitSide = focus, recent: string[] = []): SplitView => ({ shown: { main, beside }, focus, current, recent });
const shows = (value: SplitView) => ({ shown: value.shown, focus: value.focus, current: value.current });

describe("split view", () => {
  it("makes the document that is pressed current", () => {
    const tabs = [tab("a"), tab("b", "beside")];
    expect(focusSide(view("a", "b"), tabs, "beside")).toEqual(view("a", "b", "beside", "beside", ["b"]));
  });

  it("keeps the document being written current while an original or a search is used", () => {
    for (const other of [tab("other", "beside", false), search("other", "beside")]) {
      expect(shows(showTab(view("a", null), [tab("a"), other], "other"))).toEqual(shows(view("a", "other", "beside", "main")));
    }
  });

  it("takes up an original when nothing next to it can be written in", () => {
    const tabs = [tab("pdf", "main", false), tab("original", "beside", false)];
    expect(shows(focusSide(view("pdf", "original"), tabs, "beside"))).toEqual(shows(view("pdf", "original", "beside")));
  });

  it("stays on the side that shows something", () => {
    expect(shows(focusSide(view("a", null), [tab("a")], "beside"))).toEqual(shows(view("a", null)));
  });

  it("returns the same view when nothing changes", () => {
    const shown = view("a", null, "main", "main", ["a"]);
    expect(showTab(shown, [tab("a")], "a")).toBe(shown);
    expect(showTab(EMPTY_SPLIT_VIEW, [], "missing")).toBe(EMPTY_SPLIT_VIEW);
  });

  it("puts a neighbour from the same side in a closing document's place", () => {
    const tabs = [tab("a"), tab("x", "beside"), tab("b"), tab("c")];
    expect(tabAfterClosing(tabs, new Set(["a"]), "a")).toBe("b");
    expect(tabAfterClosing(tabs, new Set(["c"]), "c")).toBe("b");
    expect(tabAfterClosing(tabs, new Set(["x"]), "x")).toBeNull();
  });

  it("passes over searches for a closing document while another document is open", () => {
    const tabs = [tab("a"), search("s"), tab("b")];
    expect(tabAfterClosing(tabs, new Set(["b"]), "b", ["s", "b"])).toBe("a");
    expect(tabAfterClosing(tabs, new Set(["a", "b"]), "b", ["b"])).toBe("s");
  });

  it("goes back from a closing search to what its side showed before it", () => {
    const tabs = [tab("a"), tab("b"), search("s"), search("t"), tab("x", "beside")];
    expect(tabAfterClosing(tabs, new Set(["t"]), "t", ["a", "s", "x", "t"])).toBe("s");
    expect(tabAfterClosing(tabs, new Set(["s", "t"]), "t", ["a", "s", "x", "t"])).toBe("a");
  });

  it("ends the split when the side beside has no tab left", () => {
    const closed = closeSplitTabs(view("a", "b", "beside", "beside", ["a", "b"]), [tab("a"), tab("b", "beside")], new Set(["b"]));
    expect(closed).toEqual({ tabs: [tab("a")], view: view("a", null, "main", "main", ["a"]) });
  });

  it("moves what is beside to the main side when that side closes", () => {
    const tabs = [tab("a"), tab("b", "beside"), search("s", "beside")];
    const closed = closeSplitTabs(view("a", "s"), tabs, new Set(["a"]));
    expect(closed.tabs).toEqual([tab("b"), search("s")]);
    expect(shows(closed.view)).toEqual(shows(view("s", null)));
  });

  it("moves a tab across, before the tab it is dropped on", () => {
    const tabs = [tab("a"), tab("b"), tab("x", "beside"), tab("y", "beside")];
    const moved = moveTabToSide(view("a", "x"), tabs, "a", "beside", "y");
    expect(moved.tabs.filter(item => item.side === "beside").map(item => item.id)).toEqual(["x", "a", "y"]);
    expect(shows(moved.view)).toEqual(shows(view("b", "a", "beside")));
  });
});
