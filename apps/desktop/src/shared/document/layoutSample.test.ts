import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors, normalizeChalkLeeDocument, validateChalkLeeSemantics } from "@chalklee/format";
import { CHALKLEE_BUILTIN_LAYOUTS, chalkLeeLayoutFromDocument } from "./layouts";
import { chalkLeeLayoutSampleDocument } from "./layoutSample";

describe("a layout's sample paper", () => {
  it("is a valid paper in every built-in layout", () => {
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) {
      const document = chalkLeeLayoutSampleDocument(layout);
      expect(chalkLeeSchemaErrors(document), layout.name).toEqual([]);
      expect(validateChalkLeeSemantics(normalizeChalkLeeDocument(document), { assets: [] } as never), layout.name).toEqual([]);
    }
  });

  it("gives back the layout it was made in", () => {
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) {
      const back = chalkLeeLayoutFromDocument(chalkLeeLayoutSampleDocument(layout), layout.name);
      expect(back.design?.css ?? "", layout.name).toBe(layout.design?.css ?? "");
      expect(back.boxStyles ?? {}, layout.name).toEqual(layout.boxStyles ?? {});
      expect(back.headerFooter, layout.name).toEqual(layout.headerFooter);
      expect(back.questionNumbering, layout.name).toEqual(layout.questionNumbering);
      expect(back.page, layout.name).toMatchObject(layout.page ?? {});
    }
  });

  it("puts its example and practice in the layout's 例题 and 变式训练 boxes", () => {
    const layout = CHALKLEE_BUILTIN_LAYOUTS.find(item => item.boxStyles?.["box.example"] && item.boxStyles["box.practice"])!;
    const document = chalkLeeLayoutSampleDocument(layout);
    const boxes = document.content.content.filter(node => node.type === "box" && node.content.some(child => child.type === "question"));
    expect(boxes.map(node => node.type === "box" ? node.attrs.styleRef : null)).toEqual(["box.example", "box.practice"]);
  });
});
