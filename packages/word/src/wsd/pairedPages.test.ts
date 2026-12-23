import { describe, expect, it } from "vitest";
import type { ChalkWordLayout } from "../layout";
import type { WordSection } from "../model";
import { pairPages } from "./pairedPages";

const page = { width: 400, height: 600, left: 20, right: 60, top: 30, bottom: 30 };
const sheet = { ...page, width: 800 };

function section(master?: number): WordSection {
  const printPair = master === undefined ? undefined : { master, gap: 40, mirror: true, sheet };
  return { page, header: [], footer: [], blocks: [], printPair };
}

function layout(sequence: [number, number][]): ChalkWordLayout {
  const pages = sequence.map(([number, sectionIndex], i) => ({
    page, sectionIndex, number, bodyTop: 30 + i, contentHeight: 60,
    html: "text-" + i, header: "", footer: "", blocks: [{ id: String(i), top: 0, bottom: 60 }]
  }));
  const outline = pages.map((_, i) => ({ id: String(i), label: "p" + i, level: 1, target: { page: i + 1 } }));
  return { pages, outline, warnings: [] };
}

describe("twin paper layout", () => {
  it("keeps reading order and outline destinations when leaves span sections", () => {
    const logical = layout([[1, 0], [2, 1], [3, 1], [4, 1], [5, 2]]);
    const before = structuredClone(logical);
    const result = pairPages(logical, [section(0), section(0), section()]);
    expect(result.pages.map(p => p.number)).toEqual([1, 3, 5]);
    expect(result.outline.map(i => i.target.page)).toEqual([1, 1, 2, 2, 3]);
    expect(result.pages[0].sectionIndices).toEqual([0, 1]);
    expect(result.pages[0].blocks).toEqual([{ id: "0", top: 0, bottom: 60 }, { id: "1", top: 1, bottom: 61 }]);
    expect(result.pages[0].contentHeight).toBe(61);
    expect(result.pages[1].page).toMatchObject({ width: 800, left: 60, right: 20 });
    expect(result.pages[2]).toEqual(logical.pages[4]);
    expect(logical).toEqual(before);
  });

  it("leaves unmatched sides blank for an even first page, new master, or odd restart", () => {
    const result = pairPages(layout([[2, 0], [3, 0], [4, 1], [5, 1], [1, 1], [2, 1]]), [section(0), section(1)]);
    expect(result.pages.map(p => p.number)).toEqual([2, 3, 4, 5, 1]);
    expect(result.pages.map(p => p.blocks?.map(b => b.id))).toEqual([["0"], ["1"], ["2"], ["3"], ["4", "5"]]);
    expect(result.outline.map(i => i.target.page)).toEqual([1, 2, 3, 4, 5, 5]);
  });
});
