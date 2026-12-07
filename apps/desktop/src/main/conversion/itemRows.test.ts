import { expect, it } from "vitest";
import { arrangeItemRows } from "./itemRows";

type Box = [number, number, number, number];
const paragraph = (id: string, latex?: string, text?: string): any => ({ type: "paragraph", attrs: { id },
  content: [latex ? { type: "mathInline", attrs: { latex } } : { type: "text", text: text ?? id }] });
const question = (stem: any[]): any => ({ type: "question", attrs: { id: "question", number: { mode: "fixed", label: "7" } }, content: [{ type: "questionStem", attrs: { id: "stem" }, content: stem }] });
const documentOf = (stem: any[], boxes: Record<string, Box>): any => ({
  appearance: { page: { marginsPt: { top: 45, right: 45, bottom: 45, left: 45 } } },
  content: { type: "doc", content: [question(stem)] },
  provenance: { sources: [{ id: "original", type: "pdf", fileName: "卷.pdf" }],
    anchors: Object.entries(boxes).map(([nodeId, box]) => ({ nodeId, sourceId: "original", locator: { kind: "pdf", page: 1, box } })) }
});
const stemOf = (document: any) => document.content.content[0].content[0].content;
const cells = (table: any) => table.content.map((row: any) => row.content.map((cell: any) => cell.content[0].attrs.id));

it("puts items printed in rows side by side into a table without lines, as the columns are printed", () => {
  const stem = [paragraph("在○里填上“>”“<”或“=”。"), ...["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4"].map(id => paragraph(id, `${id} \\bigcirc 1`))];
  const document = documentOf(stem, {
    "在○里填上“>”“<”或“=”。": [86, 369.4, 337, 13.1],
    a1: [82, 394.9, 125, 14.3], a2: [295, 394.9, 112, 14.3], a3: [508, 391.9, 105, 26.1], a4: [704, 394.9, 165, 15.4],
    // A fraction's box may be no more than its bar, a little above the line.
    b1: [82, 428.7, 148, 14.3], b2: [295, 428.7, 121, 14.3], b3: [522.3, 425.8, 5.9, 2.4], b4: [704, 428.7, 191, 14.3]
  });
  arrangeItemRows(document);
  const [lead, table, ...rest] = stemOf(document);
  expect(lead.attrs.id).toBe("在○里填上“>”“<”或“=”。");
  expect(rest).toEqual([]);
  expect(table.attrs.borderless).toBe(true);
  expect(cells(table)).toEqual([["a1", "a2", "a3", "a4"], ["b1", "b2", "b3", "b4"]]);
  // Columns as far apart as printed, about equal here.
  const widths: number[] = table.attrs.columnWidthsPt;
  expect(widths).toHaveLength(4);
  expect(Math.max(...widths) / Math.min(...widths)).toBeLessThan(1.15);
  // The table shows where the grid is on the original; each item still shows its own place.
  expect(document.provenance.anchors.find((anchor: any) => anchor.nodeId === table.attrs.id)?.locator).toMatchObject({ page: 1, box: [82, 391.9, 813, 51.1] });
  expect(document.provenance.anchors.some((anchor: any) => anchor.nodeId === "b3")).toBe(true);
});

it("fills the columns a shorter last row leaves empty", () => {
  const ids = ["a1", "a2", "a3", "b1", "b2"];
  const document = documentOf(ids.map(id => paragraph(id, `${id} =`)), {
    a1: [83, 476, 120, 10], a2: [377, 476, 120, 10], a3: [642, 476, 120, 10], b1: [83, 504, 120, 10], b2: [365, 504, 120, 10]
  });
  arrangeItemRows(document);
  const [table] = stemOf(document);
  expect(table.content.map((row: any) => row.content.map((cell: any) => cell.content[0].content ? cell.content[0].attrs.id : ""))).toEqual([["a1", "a2", "a3"], ["b1", "b2", ""]]);
});

it("leaves lines of words, a lone bracket, rows that keep to no columns and items without a place as they are", () => {
  const stem = [
    // One line read in two pieces close together.
    paragraph("words1", undefined, "小马虎在做一道加法题时，"), paragraph("words2", undefined, "把一个加数个位上的5错看成2。"),
    // The bracket a choice question prints at the end of its line.
    paragraph("stem", undefined, "下面说法正确的是"), paragraph("bracket", undefined, "（　　）"),
    // A line of words as wide as the page beside a number left of a fraction.
    paragraph("long", undefined, "团长拿出自己赠票的"), paragraph("ten", undefined, "10"),
    // Two rows whose items start in different places.
    paragraph("c1", "1+1"), paragraph("c2", "2+2"), paragraph("d1", "3+3"), paragraph("d2", "4+4"),
    paragraph("unplaced1", "5+5"), paragraph("unplaced2", "6+6")
  ];
  const document = documentOf(stem, {
    words1: [86, 100, 240, 13], words2: [330, 100, 300, 13],
    stem: [86, 130, 300, 13], bracket: [880, 130, 50, 13],
    long: [60, 160, 840, 14], ten: [915, 168, 19, 14],
    c1: [82, 200, 100, 13], c2: [500, 200, 100, 13], d1: [82, 230, 100, 13], d2: [300, 230, 100, 13]
  });
  arrangeItemRows(document);
  expect(stemOf(document).map((block: any) => block.attrs.id)).toEqual(stem.map(block => block.attrs.id));
});
