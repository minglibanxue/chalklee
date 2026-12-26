import { getSchema } from "@tiptap/core";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { chalkLeeDesignNumberRules, type ChalkLeeQuestionNumbering, type ChalkLeeStyleTable } from "@chalklee/format";
import { describe, expect, it } from "vitest";
import { chalkLeeCurrentHeadingLevelPreset, chalkLeeHeadingLevelPresets } from "../../../shared/document/headingPresets";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeCurrentSolutionPreset } from "../../../shared/document/solutionPresets";
import {
  chalkLeeDesignedLooksIn, chalkLeeDesignedSolutionTransaction, chalkLeeHeadingLevelPresetTransaction, chalkLeeNumberColourTransaction, chalkLeeNumberLookTransaction, chalkLeeSolutionPresetTransaction
} from "./documentLooks";
import { chalkLeeExtensions } from "./editorSchema";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeQuestionNumberingTransaction } from "./paperElements";

const CSS = `/* chalklee-headings: custom */
h2 { border-left: 4pt solid #c25e00; }
/* end chalklee-headings */
/* chalklee-solutions: custom */
:root { --design-solution-color: #7c3aed; }
/* end chalklee-solutions */
[data-chalklee-category="3"] { --design-number-background: linear-gradient(90deg, #8d8d8d, #f76b15); --design-number-color: #ffffff; }
[data-chalklee-category="3"] [data-chalklee-region="stem"]::before { font-style: italic !important; }`;
const schema = getSchema(chalkLeeExtensions);
const paper = (css = CSS, styles?: ChalkLeeStyleTable, questionNumbering?: ChalkLeeQuestionNumbering) => EditorState.create({ schema, doc: schema.nodeFromJSON({
  type: "doc", attrs: { runtimeLayout: { boxStyles: {}, ...(styles ? { styles } : {}), ...(questionNumbering ? { questionNumbering } : {}) }, runtimeDesign: { css } }, content: [{ type: "paragraph", attrs: { id: "p" } }]
}) });
const after = (state: EditorState, transaction: Transaction | null) => { expect(transaction).not.toBeNull(); return state.apply(transaction!); };
const cssOf = (state: EditorState) => (state.doc.attrs.runtimeDesign as { css: string } | null)?.css ?? "";
const layoutOf = (state: EditorState) => state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
const looks = (state: EditorState, target: string) => chalkLeeDesignedLooksIn(state, target).map(look => `${look.name}${look.current ? "*" : ""}`);
const WHITE: ChalkLeeStyleTable = { version: 1, paragraphs: {}, categories: { "3": { label: "练", color: "#ffffff" } } };

describe("the document's own looks on the panel", () => {
  it("are there to go back to once a heading takes another", () => {
    const start = paper();
    expect(looks(start, "h2")).toEqual(["本文档*"]);
    const changed = after(start, chalkLeeHeadingLevelPresetTransaction(start, chalkLeeHeadingLevelPresets(2)[1]));
    expect(chalkLeeCurrentHeadingLevelPreset(cssOf(changed), 2)?.id).toBe(chalkLeeHeadingLevelPresets(2)[1].id);
    expect(looks(changed, "h2")).toEqual(["本文档"]);
    const { look } = chalkLeeDesignedLooksIn(changed, "h2")[0];
    const back = after(changed, chalkLeeHeadingLevelPresetTransaction(changed, { id: "document-1", name: "本文档", level: 2, css: look.css, alike: [], needsBackground: false, numbered: false }));
    expect(looks(back, "h2")).toEqual(["本文档*"]);
    expect(layoutOf(back).designedLooks).toHaveLength(1);
  });

  it("are there for answers", () => {
    const start = paper(), changed = after(start, chalkLeeSolutionPresetTransaction(start, CHALKLEE_SOLUTION_PRESETS[4]));
    expect(chalkLeeCurrentSolutionPreset(cssOf(changed))?.id).toBe(CHALKLEE_SOLUTION_PRESETS[4].id);
    expect(looks(changed, "solutions")).toEqual(["本文档"]);
    expect(looks(after(changed, chalkLeeDesignedSolutionTransaction(changed, chalkLeeDesignedLooksIn(changed, "solutions")[0].look)), "solutions")).toEqual(["本文档*"]);
  });

  it("are given up whole by numbers drawn another way, with the colour meant for them", () => {
    for (const badge of ["filled", null] as const) {
      const start = paper(CSS, WHITE), changed = after(start, chalkLeeNumberLookTransaction(start, 3, badge));
      expect(chalkLeeDesignNumberRules(cssOf(changed), 3).own).toBe("");
      expect(layoutOf(changed).styles?.categories?.["3"]).toEqual({ label: "练", ...(badge ? { numberLook: badge } : {}) });
      expect(looks(changed, "number.3")).toEqual(["本文档"]);
      const back = after(changed, chalkLeeNumberLookTransaction(changed, 3, chalkLeeDesignedLooksIn(changed, "number.3")[0].look));
      expect(layoutOf(back).styles?.categories?.["3"]).toEqual({ label: "练", color: "#ffffff" });
      expect(looks(back, "number.3")).toEqual(["本文档*"]);
    }
  });

  it("take a colour chosen for the figures, the rest staying", () => {
    const start = paper(CSS, WHITE), changed = after(start, chalkLeeNumberColourTransaction(start, 3, "#1565c0"));
    expect(layoutOf(changed).styles?.categories?.["3"]?.color).toBe("#1565c0");
    expect(cssOf(changed)).not.toContain("--design-number-color");
    expect(cssOf(changed)).toContain("--design-number-background");
  });

  it("leave another kind's numbers alone when the paper's are drawn another way", () => {
    const own = ':root { --design-number-background: #ffe7d1; }', start = paper(`${own}\n${CSS}`);
    const changed = after(start, chalkLeeQuestionNumberingTransaction(start, { style: "circle" }));
    expect(chalkLeeDesignNumberRules(cssOf(changed), 1).own).toBe("");
    expect(chalkLeeDesignNumberRules(cssOf(changed), 3).own).toContain("linear-gradient");
    expect(looks(changed, "number.1")).toEqual(["本文档"]);
  });
});
