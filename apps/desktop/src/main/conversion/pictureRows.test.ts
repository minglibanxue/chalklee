import type { ChalkLeeDocument } from "@chalklee/format";
import { describe, expect, it } from "vitest";
import { importText } from "../../shared/conversion/importDocument";
import type { PreparedImport } from "../../shared/conversion/types";
import { arrangePictureRows } from "./pictureRows";

let next = 0;
const id = () => `node_${++next}`;
type Bounds = [number, number, number, number];
/** "p1" is a picture; anything else is a line of words. */
const block = (line: string, widthPt = 100) => ({ type: "paragraph", attrs: { id: id() }, content: /^p\d+$/.test(line) ? [{ type: "imageInline", attrs: { id: id(), assetId: line, widthPt } }] : [{ type: "text", text: line }] });

function arranged(lines: string[], places: Record<string, Bounds | { page: string; bounds: Bounds }>, { widthPt = 100, columnCount = 1 } = {}) {
  const stem = { type: "questionStem", attrs: { id: id() }, content: lines.map(line => block(line, widthPt)) };
  const document = { content: { type: "doc", content: [{ type: "question", attrs: { id: id() }, content: [stem] }] },
    appearance: { page: { size: "A4", orientation: "portrait", marginsPt: { top: 50, right: 50, bottom: 50, left: 50 }, columnCount } },
    provenance: { sources: [], anchors: stem.content.map(item => ({ nodeId: item.attrs.id, sourceId: "original", locator: { kind: "pdf", page: 3 } })) } } as unknown as ChalkLeeDocument;
  const units = new Map<string, { id: string; images: object[] }>();
  for (const [image, place] of Object.entries(places)) {
    const { page, bounds } = Array.isArray(place) ? { page: "page_1", bounds: place } : place;
    if (!units.has(page)) units.set(page, { id: page, images: [] });
    units.get(page)!.images.push({ id: image, pageBounds: bounds });
  }
  const count = document.provenance!.anchors!.length;
  arrangePictureRows(document, { units: [...units.values()] } as unknown as PreparedImport);
  const show = (node: any): unknown => node.type === "table" ? node.content.map((row: any) => row.content.map((cell: any) => show(cell.content[0])))
    : node.content.find((item: any) => item.type === "imageInline")?.attrs.assetId ?? importText(node);
  return { lines: stem.content.map(show), stem: stem.content as any[], anchors: document.provenance!.anchors!, added: document.provenance!.anchors!.length - count };
}
const row = (y: number, ...xs: number[]) => xs.map((x): Bounds => [x, y, 150, 100]);
const [a, b, c] = row(100, 100, 350, 600), [d, e, f] = row(300, 100, 350, 600);

describe("pictures printed side by side with their labels under them", () => {
  it("go on one line for each printed row, each over its label", () => {
    const { lines, stem, anchors, added } = arranged(["哪些图形能一笔画成？", "p1", "(1)", "p2", "(2)", "p3", "(3)", "p4", "(4)", "p5", "(5)", "p6", "(6)", "图5-1"], { p1: a, p2: b, p3: c, p4: d, p5: e, p6: f });
    expect(lines).toEqual(["哪些图形能一笔画成？", [["p1", "p2", "p3"], ["(1)", "(2)", "(3)"]], [["p4", "p5", "p6"], ["(4)", "(5)", "(6)"]], "图5-1"]);
    expect(stem[1].attrs.borderless).toBe(true);
    expect(stem[1].content[0].content[0].content[0].attrs.textAlign).toBe("center");
    // The caption of all six, and not the question.
    expect([stem[0].attrs.textAlign, stem[3].attrs.textAlign]).toEqual([undefined, "center"]);
    expect(arranged(["p1", "(1)", "p2", "(2)", "如图5-1所示"], { p1: a, p2: b }).stem[1].attrs.textAlign).toBeUndefined();
    // The tables can be found in the original as well, where their first pictures are.
    expect(added).toBe(2);
    expect(anchors.filter(anchor => anchor.nodeId === stem[1].attrs.id)).toMatchObject([{ locator: { page: 3 } }]);
  });

  it("are known by other labels too, and a row of one stays as it is", () => {
    expect(arranged(["p1", "图6-12", "p2", "图 6-13"], { p1: a, p2: b }).lines).toEqual([[["p1", "p2"], ["图6-12", "图 6-13"]]]);
    expect(arranged(["p1", "(a)；", "p2", "(b)．".replace("．", "。"), "p4", "(c)"], { p1: a, p2: b, p4: d }).lines).toEqual([[["p1", "p2"], ["(a)；", "(b)。"]], "p4", "(c)"]);
  });

  it("stay as they are where it is not plain whose a label is", () => {
    const same = (lines: string[], places: Parameters<typeof arranged>[1] = { p1: a, p2: b, p3: c }) => expect(arranged(lines, places).lines).toEqual(lines);
    // Labels before their pictures, one left out, or words that are no label.
    same(["(1)", "p1", "(2)", "p2"]);
    same(["(1)", "p1", "(2)", "p2", "(3)"]);
    same(["p1", "(1)", "p2"]);
    same(["p1", "(1)", "p2", "(2)", "p3"]);
    same(["p1", "(1) 有几个三角形？", "p2", "(2) 有几个正方形？"]);
  });

  it("stay as they are where they are not printed side by side", () => {
    const same = (places: Parameters<typeof arranged>[1]) => expect(arranged(["p1", "(1)", "p2", "(2)"], places).lines).toEqual(["p1", "(1)", "p2", "(2)"]);
    same({ p1: a, p2: d });
    same({ p1: b, p2: a });
    same({ p1: a, p2: { page: "page_2", bounds: b } });
    same({ p1: a });
    // Hardly level with each other.
    same({ p1: a, p2: [350, 170, 150, 100] });
  });

  it("are made smaller together to fit, but not so small that they are hard to read", () => {
    const widths = (widthPt: number, columnCount = 1) => {
      const { stem } = arranged(["p1", "(1)", "p2", "(2)", "p3", "(3)"], { p1: a, p2: b, p3: c }, { widthPt, columnCount });
      return stem[0].type === "table" ? stem[0].content[0].content.map((cell: any) => Math.round(cell.content[0].content[0].attrs.widthPt)) : stem.length;
    };
    expect(widths(100)).toEqual([100, 100, 100]);
    expect(widths(170)).toEqual([143, 143, 143]);
    expect(widths(240)).toBe(6);
    expect(widths(100, 2)).toBe(6);
  });
});
