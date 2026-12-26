import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { CHALKLEE_TABLE_STYLES, chalkLeeTableLook, chalkLeeTableOwnStyle, chalkLeeTableStyleChoice, chalkLeeTableStyleAttributes, chalkLeeTableStylePatched, chalkLeeTableStyleSettled, chalkLeeTableStyleShown, chalkLeeTableStyleVariables, chalkLeeTableStyleWith } from "./tableLooks";

describe("table looks", () => {
  it("keeps only what can be drawn and nothing for the standard grid headed by its first row", () => {
    expect(chalkLeeTableStyleSettled({ look: "grid", header: "row" })).toBeUndefined();
    expect(chalkLeeTableStyleSettled({ look: "threeLine", color: "#1D4ED8", header: "both" })).toEqual({ look: "threeLine", color: "#1d4ed8", header: "both" });
    expect(chalkLeeTableStyleSettled({ look: "wavy" as never, color: "red", header: "middle" as never })).toBeUndefined();
  });

  it("colours lines near-black, and a header or stripes on pale shades of the template's colour unless given one", () => {
    expect(chalkLeeTableLook(undefined)).toMatchObject({ look: "grid", line: "#2f3237", headerFill: null, bold: false, headerRow: true });
    expect(chalkLeeTableLook({ look: "header" }, "#0d74ce")).toMatchObject({ accent: "#0d74ce", headerFill: "#ddecf8", bold: true });
    expect(chalkLeeTableLook({ look: "stripes", color: "#e5484d", header: "none" })).toMatchObject({ accent: "#e5484d", headerRow: false, headerColumn: false });
  });

  it("has a header in white on its colour, and lines between a three-line table's rows, where a look has them", () => {
    expect(chalkLeeTableStyleSettled({ look: "header", filled: true, ruled: true })).toEqual({ look: "header", filled: true });
    expect(chalkLeeTableStyleSettled({ look: "threeLine", filled: true, ruled: true })).toEqual({ look: "threeLine", ruled: true });
    expect(chalkLeeTableStyleSettled({ look: "frame", filled: true, ruled: true })).toEqual({ look: "frame" });
    expect(chalkLeeTableLook({ look: "stripes", color: "#e5484d", filled: true })).toMatchObject({ filled: true, headerFill: "#e5484d", bold: true });
    expect(chalkLeeTableOwnStyle({ look: "header", filled: true }, { look: "header" })).toEqual({ look: "header", header: "row", filled: true });
    // Every look to choose from is told from the others, keeps the colour and the header's place, and drops what was the last one's.
    for (const item of CHALKLEE_TABLE_STYLES) {
      const style = chalkLeeTableStyleWith({ look: "header", filled: true, color: "#113264", header: "both" }, item);
      expect([chalkLeeTableStyleChoice(style), style.color, style.header]).toEqual([item, "#113264", "both"]);
    }
    expect(chalkLeeTableStyleChoice(undefined).id).toBe("grid");
  });

  it("writes the header's words their own way and sets cells in the middle, part by part", () => {
    const style = { look: "header" as const, headerWords: { fontFamilies: ["KaiTi"], color: "#FF7242" }, cellAlign: "all" as const };
    expect(chalkLeeTableStyleSettled(style)).toEqual({ ...style, headerWords: { fontFamilies: ["KaiTi"], color: "#ff7242" } });
    expect(chalkLeeTableStyleAttributes(style)).toMatchObject({ "data-table-words": "face color", "data-table-align": "all" });
    expect(chalkLeeTableStyleVariables(style)["--chalklee-table-head-color"]).toBe("#ff7242");
    // One table drawn its own way shows none of the paper's.
    expect(chalkLeeTableStyleVariables({ look: "grid" }, true)["--chalklee-table-head-face"]).toBe("initial");
    // What a change does not mention stays, null takes one off, and with nothing left there are none.
    expect(chalkLeeTableStylePatched(style, { headerWords: { fontWeight: "normal" } }).headerWords).toEqual({ ...style.headerWords, fontWeight: "normal" });
    expect(chalkLeeTableStyleSettled(chalkLeeTableStylePatched(style, { headerWords: { fontFamilies: null, color: null } as never }))).toEqual({ look: "header", cellAlign: "all" });
    // With no header there are no words of it to write or to centre.
    expect(chalkLeeTableStyleSettled({ header: "none", headerWords: { color: "#ff7242" }, cellAlign: "header" })).toEqual({ header: "none" });
    const document = createEmptyChalkLeeDocument("表格");
    document.appearance.tableStyle = style;
    expect(chalkLeeSchemaErrors(document)).toEqual([]);
  });

  it("keeps a table's own look whole, and none where it is the document's", () => {
    expect(chalkLeeTableOwnStyle({ look: "stripes" }, { look: "stripes" })).toBeUndefined();
    expect(chalkLeeTableOwnStyle({}, undefined)).toBeUndefined();
    // The standard grid is a look of its own where the document draws its tables otherwise.
    expect(chalkLeeTableOwnStyle({}, { look: "threeLine" })).toEqual({ look: "grid", header: "row" });
    expect(chalkLeeTableStyleShown({ look: "frame", color: "#113264", header: "row" }, { look: "stripes" })).toEqual({ look: "frame", color: "#113264" });
    expect(chalkLeeTableStyleShown(undefined, { look: "stripes" })).toEqual({ look: "stripes" });
  });

  it("leaves out the outer lines of a grid, and gives cells the room they are set to", () => {
    expect(chalkLeeTableStyleSettled({ outline: false, cellPaddingPt: 1.5 })).toEqual({ outline: false, cellPaddingPt: 1.5 });
    expect(chalkLeeTableLook({ outline: false })).toMatchObject({ open: true });
    // A heavy frame is its outer lines: there is nothing to leave out.
    expect(chalkLeeTableStyleSettled({ look: "frame", outline: false })).toEqual({ look: "frame" });
  });

  it("is a valid part of a document and of its schema", () => {
    const document = createEmptyChalkLeeDocument("表格");
    document.appearance.tableStyle = { look: "header", color: "#113264", header: "column", filled: true, cellPaddingPt: 2, outline: false };
    document.content.content.push({ type: "table", attrs: { id: "t", style: { look: "threeLine", header: "both" } }, content: [{ type: "tableRow", attrs: { id: "r" }, content: [{ type: "tableCell", attrs: { id: "c" }, content: [{ type: "paragraph", attrs: { id: "p" } }] }] }] });
    expect(chalkLeeSchemaErrors(document)).toEqual([]);
    document.appearance.tableStyle = { look: "dotted" } as never;
    expect(chalkLeeSchemaErrors(document)).not.toEqual([]);
  });
});

