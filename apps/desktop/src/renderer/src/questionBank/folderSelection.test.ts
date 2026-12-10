import { describe, expect, it } from "vitest";
import { buildQuestionFolderTree, folderSelectionStates, soloFolderPath, toggleFolderPath } from "./folderSelection";

const tree = buildQuestionFolderTree([
  { value: "初三", count: 10 },
  { value: "初三/数学", count: 5 },
  { value: "初三/数学/一模", count: 2 },
  { value: "初三/物理", count: 3 },
  { value: "高一", count: 4 }
]);

describe("folderSelection", () => {
  it("builds a sorted nested folder tree and fills missing ancestors for stale picks", () => {
    expect(tree.map(node => node.name)).toEqual(["初三", "高一"]);
    expect(tree[0].children.map(node => node.name)).toEqual(["数学", "物理"]);
    expect(tree[0].children[0].children.map(node => node.name)).toEqual(["一模"]);

    const stale = buildQuestionFolderTree([{ value: "旧文件夹/子目录", count: 0 }]);
    expect(stale[0]).toMatchObject({ path: "旧文件夹", count: 0 });
    expect(stale[0].children[0]).toMatchObject({ path: "旧文件夹/子目录", count: 0 });
  });

  it("supports solo toggle by name click", () => {
    expect(soloFolderPath([], "初三/数学")).toEqual(["初三/数学"]);
    expect(soloFolderPath(["初三/数学"], "初三/数学")).toEqual([]);
    expect(soloFolderPath(["初三/数学", "高一"], "初三/数学")).toEqual(["初三/数学"]);
  });

  it("tracks checked and mixed states across ancestors and descendants", () => {
    const partial = folderSelectionStates(tree, ["初三/数学/一模"]);
    expect(partial.get("初三/数学/一模")).toBe("checked");
    expect(partial.get("初三/数学")).toBe("mixed");
    expect(partial.get("初三")).toBe("mixed");
    expect(partial.get("高一")).toBeUndefined();

    const whole = folderSelectionStates(tree, ["初三"]);
    expect(whole.get("初三")).toBe("checked");
    expect(whole.get("初三/数学")).toBe("checked");
    expect(whole.get("初三/数学/一模")).toBe("checked");
    expect(whole.get("初三/物理")).toBe("checked");
  });

  it("toggles checkboxes: parent replaces descendants, unpicking inside parent splits siblings, children do not fold into parent", () => {
    // Picking parent replaces descendant picks.
    expect(toggleFolderPath(tree, ["初三/数学/一模", "高一"], "初三")).toEqual(["高一", "初三"]);
    // Unpicking a child inside a picked parent keeps its sibling branches.
    expect(toggleFolderPath(tree, ["初三"], "初三/物理")).toEqual(["初三/数学"]);
    // Picking every subfolder does not fold into the parent because the parent may hold direct documents.
    expect(toggleFolderPath(tree, ["初三/数学"], "初三/物理")).toEqual(["初三/数学", "初三/物理"]);
    // Unpicking a directly picked folder removes it.
    expect(toggleFolderPath(tree, ["初三/数学", "高一"], "初三/数学")).toEqual(["高一"]);
  });
});
