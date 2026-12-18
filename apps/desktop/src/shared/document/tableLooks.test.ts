import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { chalkLeeTableLook, chalkLeeTableStyleSettled } from "./tableLooks";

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

  it("is a valid part of a document and of its schema", () => {
    const document = createEmptyChalkLeeDocument("表格");
    document.appearance.tableStyle = { look: "frame", color: "#113264", header: "column" };
    expect(chalkLeeSchemaErrors(document)).toEqual([]);
    document.appearance.tableStyle = { look: "dotted" } as never;
    expect(chalkLeeSchemaErrors(document)).not.toEqual([]);
  });
});
