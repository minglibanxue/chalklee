import { getSchema } from "@tiptap/core";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeDesignHeadingLevelRules } from "@chalklee/format";
import { chalkLeeHeadingLevelColour } from "../../../shared/document/headingPresets";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeCurrentSolutionPreset, chalkLeeDesignWithSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeSubNumberTransaction } from "./documentLooks";
import { chalkLeeExtensions } from "./editorSchema";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { classPartTransaction, headingPart, headingPartTransaction, numberPart, solutionPart, subNumberPart } from "./partStyles";

const schema = getSchema(chalkLeeExtensions);
const paper = (layout: Partial<ChalkLeeEditorLayout>, css = "") => EditorState.create({
  schema, plugins: [history()], doc: schema.nodeFromJSON({ type: "doc",
    attrs: { runtimeLayout: { boxStyles: {}, ...layout }, runtimeDesign: { css } },
    content: [{ type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "练习" }] }]
  })
});
const layout = (state: EditorState) => state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
function apply(state: EditorState, tr: Transaction | null) {
  expect(tr).not.toBeNull();
  const next = state.apply(tr!);
  expect(next.doc.content.eq(state.doc.content)).toBe(true);
  expect(undo(next, back => expect(next.apply(back).doc.eq(state.doc)).toBe(true))).toBe(true);
  return next;
}

describe("saved parts", () => {
  it("copies one number drawing without borrowing a prefix, question frame or spacing", () => {
    const from = paper({ styles: { version: 1, paragraphs: {}, categories: { "3": {
      kind: "例题", label: "例", numberLook: "pill", color: "#125678", numberStyle: "chinese", words: { fontSizePt: 14 }, solutionFill: "#444444"
    } } } });
    const dest = paper({ styles: { version: 1, paragraphs: {}, categories: { "2": { label: "练", boxStyleRef: "box.old", spaceBeforePt: 6 } } } });
    const saved = numberPart(from, 3);
    expect(JSON.stringify(saved)).not.toContain("例");
    const next = apply(dest, classPartTransaction(dest, saved, 2));
    expect(layout(next).styles?.categories?.[2]).toEqual({
      label: "练", boxStyleRef: "box.old", spaceBeforePt: 6, numberLook: "pill", color: "#125678", numberStyle: "chinese", words: { fontSizePt: 14 }
    });
  });

  it("restores paper numbers and part numbers independently of the list layout", () => {
    const from = paper({ questionNumbering: { subColor: "#765432", subLook: "disc", style: "circle", color: "#012345", subGapPt: 3, slotPt: 36 } });
    const dest = paper({ questionNumbering: { subLook: "text", style: "paren", subFrame: "line", subGapPt: 9, subIndent: true, slotPt: 24 } });
    expect(layout(apply(dest, chalkLeeSubNumberTransaction(dest, subNumberPart(from)))).questionNumbering)
      .toEqual({ subLook: "disc", subColor: "#765432", style: "paren", subFrame: "line", subGapPt: 9, subIndent: true, slotPt: 24 });
    expect(layout(apply(dest, classPartTransaction(dest, numberPart(from, 1), 1))).questionNumbering)
      .toEqual({ subLook: "text", style: "circle", color: "#012345", subFrame: "line", subGapPt: 9, subIndent: true, slotPt: 24 });
  });

  it("applies heading text and colour together, keeping other levels and the previous drawing", () => {
    const from = paper({ styles: { version: 1, paragraphs: { h2: { id: "h2", name: "标题", look: { fontSizePt: 18 } } } } },
      "h2 { border-bottom: 1pt solid #000000; }\n/* chalklee-heading-colour: 2 */\nh2 { --design-primary: #aabbcc; }\n/* end chalklee-heading-colour */");
    const dest = paper({}, "h2 { color: #112233; } h3 { color: #445566; }");
    const next = apply(dest, headingPartTransaction(dest, headingPart(from, 2)));
    expect(layout(next).styles?.paragraphs.h2.look?.fontSizePt).toBe(18);
    expect(chalkLeeHeadingLevelColour(next.doc.attrs.runtimeDesign.css, 2)).toBe("#aabbcc");
    expect(chalkLeeDesignHeadingLevelRules(next.doc.attrs.runtimeDesign.css, 3)).toContain("#445566");
    expect(layout(next).designedLooks?.[0].css).toContain("#112233");
    const levels = [1, 2, 3, 4, 5, 6].map(level => headingPart(from, level));
    const whole = apply(dest, headingPartTransaction(dest, { for: "headings", css: "", levels }));
    expect(chalkLeeDesignHeadingLevelRules(whole.doc.attrs.runtimeDesign.css, 3)).toBe("");
    expect(headingPart(whole, 2)).toEqual(headingPart(from, 2));
  });

  it("restores label, fill and spacing together without changing the question's number", () => {
    const preset = CHALKLEE_SOLUTION_PRESETS[2];
    const from = paper({ styles: { version: 1, paragraphs: {}, categories: { "1": { solutionSpacePt: 9, solutionFill: "#eeeeee" } } } },
      chalkLeeDesignWithSolutionPreset("", preset));
    const dest = paper({ styles: { version: 1, paragraphs: {}, categories: { "1": { color: "#102030" } } } });
    const next = apply(dest, classPartTransaction(dest, solutionPart(from)!));
    expect(chalkLeeCurrentSolutionPreset(next.doc.attrs.runtimeDesign.css)?.id).toBe(preset.id);
    expect(layout(next).styles?.categories?.[1]).toEqual({ color: "#102030", solutionSpacePt: 9, solutionFill: "#eeeeee" });
  });
});
