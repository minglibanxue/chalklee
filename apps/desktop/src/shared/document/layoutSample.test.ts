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
      expect(back.questionStyles ?? {}, layout.name).toEqual(layout.questionStyles ?? {});
      expect(back.headerFooter, layout.name).toEqual(layout.headerFooter);
      expect(back.questionNumbering, layout.name).toEqual(layout.questionNumbering);
      expect(back.page, layout.name).toMatchObject(layout.page ?? {});
    }
  });

  it("frames its example and practice question with the layout's frames", () => {
    const layout = CHALKLEE_BUILTIN_LAYOUTS.find(item => Object.keys(item.questionStyles ?? {}).length >= 2)!;
    const document = chalkLeeLayoutSampleDocument(layout);
    const framed = document.content.content.filter(node => node.type === "question" && node.attrs.styleRef).map(node => node.type === "question" ? node.attrs.styleRef : null);
    expect(framed).toHaveLength(2);
    expect(new Set(framed).size).toBe(2);
  });
});
