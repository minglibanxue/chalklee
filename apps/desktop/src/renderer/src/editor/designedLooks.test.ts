import { getSchema } from "@tiptap/core";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { chalkLeeDesignNumberRules, type ChalkLeeQuestionNumbering, type ChalkLeeStyleTable } from "@chalklee/format";
import { describe, expect, it } from "vitest";
import { CHALKLEE_HEADING_PRESETS, chalkLeeCurrentHeadingLevelPreset, chalkLeeHeadingLevelPresets } from "../../../shared/document/headingPresets";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeCurrentSolutionPreset } from "../../../shared/document/solutionPresets";
import {
  chalkLeeDesignedLooksIn, chalkLeeDesignedSolutionTransaction, chalkLeeHeadingLevelPresetTransaction, chalkLeeHeadingPresetTransaction, chalkLeeNumberColourTransaction, chalkLeeNumberLookTransaction, chalkLeeSolutionPresetTransaction, chalkLeeSubNumberTransaction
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
  it("switches part and paper numbers independently without rolling back spacing or frames", () => {
    const css = `:root { --design-number-color: #145432; }
[data-chalklee-subquestions] { --design-number-background: #f1f5fa; row-gap: 3pt; }
@media print { [data-chalklee-subquestions] { --design-number-border: .5pt solid currentColor; } }`;
    const numbering = { style: "comma", subStyle: "dot", subColor: "#274565", subGapPt: 6, subFrame: "line" } as const;
    const start = paper(css, undefined, numbering);
    const disc = after(start, chalkLeeSubNumberTransaction(start, "disc"));
    expect(looks(disc, "number.1")).toEqual(["本文档*"]);
    expect(looks(disc, "subNumbers")).toEqual(["本文档"]);
    expect(cssOf(disc)).toContain("row-gap: 3pt");
    expect(chalkLeeDesignNumberRules(cssOf(disc), "subNumbers").own).toBe("");
    const change = after(disc, chalkLeeQuestionNumberingTransaction(disc, { style: "circle", subLook: "disc", subFrame: "tint", subGapPt: 9 }));
    const main = after(change, chalkLeeNumberLookTransaction(change, 1, chalkLeeDesignedLooksIn(change, "number.1")[0].look));
    expect(layoutOf(main).questionNumbering).toEqual({ style: "comma", subLook: "disc", subFrame: "tint", subGapPt: 9 });
    const back = after(main, chalkLeeSubNumberTransaction(main, chalkLeeDesignedLooksIn(main, "subNumbers")[0].look));
    expect(layoutOf(back).questionNumbering).toEqual({ ...numbering, subFrame: "tint", subGapPt: 9 });
    expect(chalkLeeDesignNumberRules(cssOf(back), "subNumbers").own).toEqual(chalkLeeDesignNumberRules(css, "subNumbers").own);
    expect(looks(back, "subNumbers")).toEqual(["本文档*"]);
  });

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

  it("take a heading's settings with them, and bring them back", () => {
    const words: ChalkLeeStyleTable = { version: 1, paragraphs: { h2: { id: "h2", name: "标题 1", look: { fontSizePt: 22, number: { color: "#ff0080" } } }, body: { id: "body", name: "正文", look: { fontSizePt: 11 } } } };
    const start = paper(CSS, words);
    const changed = after(start, chalkLeeHeadingLevelPresetTransaction(start, chalkLeeHeadingLevelPresets(2)[1]));
    // 22 磅 was drawn for the look put away; the body's words are its own.
    expect(layoutOf(changed).styles?.paragraphs).toEqual({ body: words.paragraphs.body });
    const { look } = chalkLeeDesignedLooksIn(changed, "h2")[0];
    expect(look.look).toEqual(words.paragraphs.h2.look);
    const back = after(changed, chalkLeeHeadingLevelPresetTransaction(changed, { id: "document-1", name: "本文档", level: 2, css: look.css, designed: look, alike: [], needsBackground: false, numbered: false }));
    expect(layoutOf(back).styles?.paragraphs.h2.look).toEqual(words.paragraphs.h2.look);
    expect(looks(back, "h2")).toEqual(["本文档*"]);
    const every = after(start, chalkLeeHeadingPresetTransaction(start, CHALKLEE_HEADING_PRESETS.find(preset => preset.css)!));
    expect(layoutOf(every).styles?.paragraphs).toEqual({ body: words.paragraphs.body });
  });

  it("take a heading's number with them", () => {
    const start = paper(`h1 { color: #c25e00; }\nh1 [data-chalklee-heading-number]::before { content: ""; border: 2pt solid #c25e00; }\nh3 { color: #333333; }\nh2 + h3 { margin-top: 2pt; }`);
    const changed = after(start, chalkLeeHeadingLevelPresetTransaction(start, chalkLeeHeadingLevelPresets(1)[1]));
    expect(cssOf(changed)).not.toContain("2pt solid");
    // One of the application's looks takes the number it draws along as well.
    const square = chalkLeeHeadingLevelPresets(2).find(look => look.name === "方块")!, capsule = chalkLeeHeadingLevelPresets(2).find(look => look.name === "双线")!;
    const one = after(changed, chalkLeeHeadingLevelPresetTransaction(changed, square));
    expect(cssOf(one)).toContain("h2 .chalklee-heading-number");
    const two = after(one, chalkLeeHeadingLevelPresetTransaction(one, capsule));
    expect(cssOf(two)).not.toContain("h2 .chalklee-heading-number");
    expect(chalkLeeCurrentHeadingLevelPreset(cssOf(two), 2)?.id).toBe(capsule.id);
    // Rules that stand in another order once back are the look they were.
    const plain = after(start, chalkLeeHeadingLevelPresetTransaction(start, chalkLeeHeadingLevelPresets(3)[1])), { look } = chalkLeeDesignedLooksIn(plain, "h3")[0];
    expect(looks(after(plain, chalkLeeHeadingLevelPresetTransaction(plain, { id: "document-1", name: "本文档", level: 3, css: look.css, designed: look, alike: [], needsBackground: false, numbered: false })), "h3")).toEqual(["本文档*"]);
  });

  it("leave what is set over one of the application's looks", () => {
    const [first, second] = chalkLeeHeadingLevelPresets(2).filter(look => look.css), plain = paper("");
    const styles: ChalkLeeStyleTable = { version: 1, paragraphs: { h2: { id: "h2", name: "标题 1", look: { fontSizePt: 20 } } } };
    const start = paper(cssOf(after(plain, chalkLeeHeadingLevelPresetTransaction(plain, first))), styles);
    expect(layoutOf(after(start, chalkLeeHeadingLevelPresetTransaction(start, second))).styles).toEqual(styles);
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
