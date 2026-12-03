import { describe, expect, it, vi } from "vitest";
import type { ChalkLeeDocument } from "@chalklee/format";
import type { ImportNotice, ImportRecord } from "../../shared/conversion/types";
import { placeJoinedOriginals } from "./documentImport";

vi.mock("electron", () => ({ nativeImage: {}, app: { getPath: () => "" } }));

const documentOf = (coverage?: "partial") => ({
  provenance: { method: "import", sources: [{ id: "original", type: "pdf", fileName: "期中数学试卷.pdf", relativePath: "高一/期中数学试卷.pdf", sha256: "a".repeat(64), ...(coverage ? { coverage } : {}) }],
    anchors: [
      { nodeId: "stem", sourceId: "original", locator: { kind: "pdf", page: 2, box: [100, 200, 800, 60] } },
      { nodeId: "answer", sourceId: "original", locator: { kind: "pdf", page: 7, box: [100, 300, 800, 40] } },
      { nodeId: "analysis", sourceId: "original", locator: { kind: "pdf", page: 8 } }
    ] }
}) as unknown as ChalkLeeDocument;
const joined = [{ sourcePath: "/w/高一/期中数学答案.pdf", relativePath: "高一/期中数学答案.pdf", sourceHash: "b".repeat(64), firstPage: 7, pageCount: 2 }];

describe("the answer file converted with its paper", () => {
  it("is one of the document's originals, and what was read from its pages points at its own pages", () => {
    const document = documentOf(), notices: ImportNotice[] = [{ message: "第 3 题答案请核对", page: 8 }, { message: "图片请核对", page: 2 }];
    const conversion = { followUp: { questions: ["3"], pages: [8], items: [{ question: "3", page: 8, reason: "答案请核对" }] } } as NonNullable<ImportRecord["conversion"]>;
    placeJoinedOriginals(document, notices, conversion, { joined });
    expect(document.provenance!.sources[1]).toEqual({ id: "joined_1", type: "pdf", fileName: "期中数学答案.pdf", relativePath: "高一/期中数学答案.pdf", sha256: "b".repeat(64) });
    expect(document.provenance!.anchors!.map(anchor => [anchor.nodeId, anchor.sourceId, anchor.locator])).toEqual([
      ["stem", "original", { kind: "pdf", page: 2, box: [100, 200, 800, 60] }],
      ["answer", "joined_1", { kind: "pdf", page: 1, box: [100, 300, 800, 40] }],
      ["analysis", "joined_1", { kind: "pdf", page: 2 }]
    ]);
    expect(notices).toEqual([{ message: "第 3 题答案请核对", page: 2, sourceId: "joined_1" }, { message: "图片请核对", page: 2 }]);
    expect(conversion.followUp!.items).toEqual([{ question: "3", page: 2, sourceId: "joined_1", reason: "答案请核对" }]);
    // Pages kept as their image keep their number among the units, which the next run of the two numbers alike.
    expect(conversion.followUp!.pages).toEqual([8]);
  });

  it("stands in for its file as far as the paper does for the paper's, and is named once when finished again", () => {
    const document = documentOf("partial"), conversion = {} as NonNullable<ImportRecord["conversion"]>;
    placeJoinedOriginals(document, [], conversion, { joined });
    expect(document.provenance!.sources[1].coverage).toBe("partial");
    delete document.provenance!.sources[0].coverage;
    document.provenance!.anchors!.push({ nodeId: "later", sourceId: "original", locator: { kind: "pdf", page: 7 } });
    placeJoinedOriginals(document, [], conversion, { joined });
    expect(document.provenance!.sources.map(source => [source.id, source.coverage])).toEqual([["original", undefined], ["joined_1", undefined]]);
    expect(document.provenance!.anchors!.filter(anchor => anchor.sourceId === "joined_1").map(anchor => [anchor.nodeId, (anchor.locator as { page: number }).page]))
      .toEqual([["answer", 1], ["analysis", 2], ["later", 1]]);
  });
});
