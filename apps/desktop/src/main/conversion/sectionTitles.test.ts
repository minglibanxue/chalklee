import { describe, expect, it } from "vitest";
import { importAppearance, importText } from "../../shared/conversion/importDocument";
import { makeDocument } from "./documentImport";
import { referencePlanRanges, type PlanEntry } from "./referencePlan";
import { settleSectionTitles } from "./sectionTitles";

let next = 0;
const id = () => `node_${++next}`;
const line = (value: string) => ({ type: "paragraph", attrs: { id: id() }, content: [{ type: "text", text: value }] });
const heading = (value: string, level: number) => ({ type: "heading", attrs: { id: id(), level }, content: [{ type: "text", text: value }] });
const group = (passage: string) => ({ type: "questionGroup", attrs: { id: id(), kind: "composite", number: { mode: "none" } }, content: [
  { type: "questionMaterial", attrs: { id: id() }, content: [line(passage)] },
  { type: "subQuestionList", attrs: { id: id() }, content: [{ type: "question", attrs: { id: id(), kind: "free-response", number: { mode: "fixed", label: "1" } }, content: [{ type: "questionStem", attrs: { id: id() }, content: [line("____")] }] }] }] });
const TITLE = "深圳九上英语阅读理解（短文还原 6 选 5）50 天打卡练习";

/** Blocks, each with the page it was printed on, or none for a document of no pages. */
function settled(blocks: [object, number?][]) {
  const document = makeDocument("练习", { sourcePath: "/w/book.pdf", sourceHash: "a".repeat(64), warnings: [], page: importAppearance().page, units: [] } as never, "/w/book.pdf");
  document.content.content = blocks.map(([block]) => block) as any;
  document.provenance = { ...document.provenance!, anchors: blocks.flatMap(([block, page]) => page ? [{ nodeId: (block as any).attrs.id, sourceId: "original", locator: { kind: "pdf", page } } as any] : []) };
  settleSectionTitles(document);
  return document.content.content.map((block: any) => `${block.type === "heading" ? `H${block.attrs.level} ` : block.type === "paragraph" ? "" : "[题] "}${importText(block)}`);
}

describe("the titles of a paper once it is organized", () => {
  it("lose the paper's title printed again at the top of its pages and the pages' numbers, and a series of titles is titles all", () => {
    expect(settled([[heading(TITLE, 1), 1], [heading("第 1 天打卡练习", 2), 1], [group("Imagine…"), 1],
      [line(TITLE), 2], [line("第 2 天打卡练习"), 2], [group("Which university…"), 2], [line("第 2 页"), 2],
      [heading(TITLE, 1), 3], [heading("第 3 天打卡练习", 1), 3], [group("Emotional toughness…"), 3], [line("第 4 天打卡练习"), 4], [group("Restaurants…"), 4]])).toEqual([
      `H1 ${TITLE}`, "H2 第 1 天打卡练习", "[题] Imagine… ____", "H2 第 2 天打卡练习", "[题] Which university… ____", "H2 第 3 天打卡练习", "[题] Emotional toughness… ____", "H2 第 4 天打卡练习", "[题] Restaurants… ____"]);
  });

  it("lose the title printed at the top of a page among answers out of the printed order, and keep it lower down a page", () => {
    const at = (page: number, top: number) => ({ kind: "pdf", page, box: [200, top, 300, 16] });
    const document = makeDocument("练习", { sourcePath: "/w/book.pdf", sourceHash: "a".repeat(64), warnings: [], page: importAppearance().page, units: [] } as never, "/w/book.pdf");
    const blocks = [heading(TITLE, 1), group("Imagine…"), line("答案"), line(TITLE), line("11．D；12．C"), line(TITLE)];
    const places = [at(1, 25), at(1, 60), at(53, 300), at(53, 25), at(53, 50), at(54, 400)];
    document.content.content = blocks as any;
    document.provenance = { ...document.provenance!, anchors: blocks.flatMap((block, index) => [{ nodeId: block.attrs.id, sourceId: "original", locator: places[index] } as any,
      ...index === 5 ? [{ nodeId: id(), sourceId: "original", locator: at(54, 30) } as any] : []]) };
    settleSectionTitles(document);
    expect(document.content.content.map((block: any) => importText(block))).toEqual([TITLE, "Imagine… ____", "答案", "11．D；12．C", TITLE]);
  });

  it("lose the title printed at the top of a page a passage runs onto, and keep an answer that reads as a page's number", () => {
    const at = (page: number, top: number) => ({ kind: "pdf", page, box: [200, top, 300, 16] });
    const document = makeDocument("练习", { sourcePath: "/w/book.pdf", sourceHash: "a".repeat(64), warnings: [], page: importAppearance().page, units: [] } as never, "/w/book.pdf");
    const passage = group("Imagine…"), material = passage.content[0] as any;
    const reprinted = line(TITLE), going = line("…the next day.");
    material.content.push(reprinted, going);
    const answer = line("1/3"), only = line(TITLE);
    (passage.content[1] as any).content[0].content.push({ type: "questionAnalysis", attrs: { id: id() }, content: [only] });
    document.content.content = [heading(TITLE, 1), passage, line("答案"), answer, line("第 3 页")] as any;
    const places: [string, object][] = [[(document.content.content[0] as any).attrs.id, at(1, 25)], [material.content[0].attrs.id, at(1, 60)],
      [reprinted.attrs.id, at(2, 25)], [going.attrs.id, at(2, 60)], [(document.content.content[2] as any).attrs.id, at(3, 25)],
      [answer.attrs.id, at(3, 300)], [(document.content.content[4] as any).attrs.id, at(3, 800)], [only.attrs.id, at(4, 25)], ["node_elsewhere", at(4, 90)]];
    document.provenance = { ...document.provenance!, anchors: places.map(([nodeId, locator]) => ({ nodeId, sourceId: "original", locator }) as any) };
    settleSectionTitles(document);
    expect(document.content.content.map((block: any) => importText(block))).toEqual([TITLE, "Imagine… …the next day. ____", "答案", "1/3"]);
    expect(JSON.stringify(document.content.content)).not.toContain("questionAnalysis");
  });

  it("keep a title printed again where the original has no pages, as a Word document's sections of one name", () => {
    expect(settled([[heading("被动语态：", 2)], [line("1. 一般现在时的被动语态")], [heading("被动语态：", 2)], [line("1. 一般过去时的被动语态")]]))
      .toEqual(["H2 被动语态：", "1. 一般现在时的被动语态", "H2 被动语态：", "1. 一般过去时的被动语态"]);
  });
});

describe("the parts of a long paper of no printed titles", () => {
  it("are cut where its title is printed again or a series of titles goes on, not in the middle of a day", () => {
    const entries: PlanEntry[] = [];
    for (let day = 1; day <= 40; day++) {
      entries.push({ ref: `t${day}`, text: TITLE, role: "body" }, { ref: `d${day}`, text: `第 ${day} 天打卡练习`, role: "body" });
      for (let at = 0; at < 9; at++) entries.push({ ref: `p${day}_${at}`, text: `${"A passage goes on. ".repeat(21)}${day}-${at}`, role: "body" });
    }
    const ranges = referencePlanRanges(entries, () => false, true);
    expect(ranges.length).toBeGreaterThan(1);
    for (const range of ranges.slice(1)) expect(entries[range.from].ref).toMatch(/^[td]\d+$/);
  });
});
