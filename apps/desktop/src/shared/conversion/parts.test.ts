import { describe, expect, it } from "vitest";
import type { ChalkLeeProvenance } from "@chalklee/format";
import { countPages, joinPageRanges, neighbouringPages, nextPart, pageRangeProblem, pageRangesText, partlyConverted, MAX_PART_PAGES, PART_PAGES, remainingPages } from "./parts";

describe("converting an original in parts", () => {
  it("finds what is left whatever order the parts were converted in", () => {
    const parts = [{ from: 60, to: 67 }, { from: 1, to: 10 }, { from: 9, to: 12 }];
    expect(joinPageRanges(parts)).toEqual([{ from: 1, to: 12 }, { from: 60, to: 67 }]);
    expect(remainingPages(195, parts)).toEqual([{ from: 13, to: 59 }, { from: 68, to: 195 }]);
    expect(countPages(parts)).toBe(20);
    expect(pageRangesText([{ from: 3, to: 3 }, ...parts])).toBe("1–12、60–67");
    expect(remainingPages(12, [{ from: 1, to: 12 }])).toEqual([]);
  });

  it("reaches every page exactly once, without a last part of a page or two", () => {
    let converted = [{ from: 60, to: 67 }];
    const sizes: number[] = [];
    for (let part = nextPart(195, converted, PART_PAGES); part; part = nextPart(195, converted, PART_PAGES)) {
      expect(converted.some(done => part!.from <= done.to && part!.to >= done.from)).toBe(false);
      sizes.push(part.to - part.from + 1);
      converted = [...converted, part];
    }
    expect(countPages(converted)).toBe(195);
    expect(remainingPages(195, converted)).toEqual([]);
    expect(Math.min(...sizes)).toBeGreaterThan(5);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(25);
  });

  it("takes no more pages than one conversion can, however many are asked for", () => {
    expect(nextPart(195, [], MAX_PART_PAGES)).toEqual({ from: 1, to: 195 });
    expect(nextPart(230, [], MAX_PART_PAGES)).toEqual({ from: 1, to: 200 });
    expect(nextPart(230, [{ from: 1, to: 200 }], MAX_PART_PAGES)).toEqual({ from: 201, to: 230 });
    expect(nextPart(195, [], 500)).toEqual({ from: 1, to: 195 });
  });

  it("reads a part together with the converted pages on either side", () => {
    expect(neighbouringPages({ from: 11, to: 59 }, [{ from: 1, to: 10 }, { from: 60, to: 67 }])).toEqual([10, 60]);
    expect(neighbouringPages({ from: 1, to: 10 }, [])).toEqual([]);
    expect(neighbouringPages({ from: 20, to: 30 }, [{ from: 1, to: 10 }])).toEqual([]);
  });

  it("explains pages that can't be converted", () => {
    expect(pageRangeProblem({ from: 1, to: 10 }, 195)).toBeUndefined();
    expect(pageRangeProblem({ from: 5, to: 2 }, 195)).toContain("开始页");
    expect(pageRangeProblem({ from: 190, to: 200 }, 195)).toContain("195");
    expect(pageRangeProblem({ from: 1, to: 195 }, 195)).toBeUndefined();
    expect(pageRangeProblem({ from: 1, to: 201 }, 260)).toContain("200");
    expect(pageRangeProblem({ from: 0, to: 4 })).toContain("页码");
    expect(pageRangeProblem({ from: 1.5, to: 4 })).toContain("页码");
  });

  it("counts a part only while the document still has content from its pages", () => {
    const provenance = (pages: number[]): ChalkLeeProvenance => ({ method: "import",
      sources: [{ id: "original", type: "pdf", fileName: "书.pdf", sha256: "a".repeat(64), coverage: "partial", pageCount: 195,
        convertedParts: [{ from: 1, to: 10 }, { from: 11, to: 12, empty: true }, { from: 60, to: 67 }] }],
      anchors: pages.map((page, index) => ({ nodeId: `n${index}`, sourceId: "original", locator: { kind: "pdf", page } })) });
    expect(partlyConverted(provenance([3, 61]))?.parts).toHaveLength(3);
    // The second run was undone: its pages are to be converted, while those that were blank stay done.
    expect(partlyConverted(provenance([3]))).toEqual({ sourceId: "original", pageCount: 195, parts: [{ from: 1, to: 10 }, { from: 11, to: 12, empty: true }] });
    expect(partlyConverted(provenance([3]), "b".repeat(64))).toBeUndefined();
    expect(partlyConverted({ method: "import", sources: [{ id: "original", type: "pdf", fileName: "卷.pdf" }] })).toBeUndefined();
  });
});
