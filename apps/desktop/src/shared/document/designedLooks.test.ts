import { describe, expect, it } from "vitest";
import { chalkLeeDesignNumberRules } from "@chalklee/format";
import { chalkLeeDesignedLooks, chalkLeeDesignedLooksInTemplate, chalkLeeDesignedNow, chalkLeeDesignWithNumberRules, chalkLeeKeepingDesigned } from "./designedLooks";
import { chalkLeeCurrentHeadingLevelPreset, chalkLeeDesignWithHeadingLevelPreset, chalkLeeHeadingLevelPresets } from "./headingPresets";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeCurrentSolutionPreset, chalkLeeDesignWithDesignedSolutions, chalkLeeDesignWithSolutionPreset } from "./solutionPresets";

const CSS = `:root { --design-primary: #1565c0; }
/* chalklee-headings: custom */
h1 { border: 1pt solid #1565c0; }
h1 .chalklee-heading-number { position: absolute; }
h2, h3 { color: #c25e00; }
@media print { h2 { background: #fff3e0; } }
/* end chalklee-headings */
/* chalklee-solutions: custom */
:root { --design-solution-color: #7c3aed; }
/* end chalklee-solutions */
[data-chalklee-category="3"] { --design-number-background: #c25e00; --design-number-color: #fff; letter-spacing: .1em; }
[data-chalklee-category="2"] [data-chalklee-region="stem"]::before, [data-chalklee-category="3"] [data-chalklee-region="stem"]::before { font-style: italic; }`;
const flat = (css: string) => css.replace(/\s+/g, " ").trim();
const back = (css: string, level: number, own: string) => chalkLeeDesignWithHeadingLevelPreset(css, { id: "document", name: "本文档", level, css: own, alike: [], needsBackground: false, numbered: false });

describe("a document's own looks", () => {
  it("puts a heading's look away and draws it again as it was", () => {
    for (const level of [1, 2, 3]) {
      const now = chalkLeeDesignedNow({ css: CSS }, `h${level}`)!;
      expect(now.css, `h${level}`).toBeTruthy();
      const preset = chalkLeeHeadingLevelPresets(level)[1], changed = chalkLeeDesignWithHeadingLevelPreset(CSS, preset);
      expect(chalkLeeCurrentHeadingLevelPreset(changed, level)?.id).toBe(preset.id);
      expect(chalkLeeDesignedNow({ css: changed }, `h${level}`)).toBeNull();
      const kept = chalkLeeKeepingDesigned(undefined, { css: CSS }, [`h${level}`]);
      expect(chalkLeeDesignedLooks(kept, { css: changed }, `h${level}`).map(look => [look.name, look.current])).toEqual([["本文档", false]]);
      const again = back(changed, level, now.css);
      expect(chalkLeeDesignedLooks(kept, { css: again }, `h${level}`).map(look => [look.name, look.current])).toEqual([["本文档", true]]);
    }
  });

  it("keeps rules for print alone in their place", () => {
    const now = chalkLeeDesignedNow({ css: CSS }, "h2")!;
    expect(flat(now.css)).toContain("@media print { h2");
    expect(flat(back(chalkLeeDesignWithHeadingLevelPreset(CSS, chalkLeeHeadingLevelPresets(2)[1]), 2, now.css))).toContain("@media print { h2");
  });

  it("puts the answers' look away and marks them with it again", () => {
    const now = chalkLeeDesignedNow({ css: CSS }, "solutions")!, changed = chalkLeeDesignWithSolutionPreset(CSS, CHALKLEE_SOLUTION_PRESETS[4]);
    expect(chalkLeeDesignedNow({ css: changed }, "solutions")).toBeNull();
    const again = chalkLeeDesignWithDesignedSolutions(changed, now.css);
    expect(chalkLeeCurrentSolutionPreset(again)).toBeNull();
    expect(chalkLeeDesignedNow({ css: again }, "solutions")).toEqual(now);
  });

  it("takes from a class what draws its number, and nothing else", () => {
    const { own, rest } = chalkLeeDesignNumberRules(CSS, 3);
    expect(own).toContain("--design-number-background");
    expect(own).toContain("font-style: italic");
    expect(own).not.toContain("letter-spacing");
    expect(rest).toContain("letter-spacing");
    expect(flat(rest)).toContain('[data-chalklee-category="2"] [data-chalklee-region="stem"]::before { font-style: italic');
    expect(chalkLeeDesignNumberRules(rest, 3).own).toBe("");
    expect(chalkLeeDesignNumberRules(chalkLeeDesignWithNumberRules(rest, 3, own), 3).own).toBe(own);
  });

  it("goes back to the colours a number was designed with", () => {
    const source = { css: CSS, styles: { version: 1 as const, paragraphs: {}, categories: { "3": { color: "#ffffff", label: "练" } } } };
    expect(chalkLeeDesignedNow(source, "number.3")).toMatchObject({ for: "number.3", numbering: { color: "#ffffff" } });
    expect(chalkLeeDesignedNow(source, "number.2")?.css).toContain("font-style: italic");
    expect(chalkLeeDesignedNow(source, "number.1")).toBeNull();
  });

  it("keeps a few for one thing, the latest, and none twice", () => {
    let kept = chalkLeeKeepingDesigned(undefined, { css: CSS }, ["h1"]);
    expect(chalkLeeKeepingDesigned(kept, { css: CSS }, ["h1"])).toBe(kept);
    for (let i = 0; i < 9; i++) kept = chalkLeeKeepingDesigned(kept, { css: CSS.replace("1pt solid", `${i + 2}pt solid`) }, ["h1"]);
    expect(kept).toHaveLength(6);
    expect(kept!.at(-1)!.css).toContain("10pt solid");
  });

  it("offers none the paper would refuse", () => {
    expect(chalkLeeDesignedLooks([{ for: "h1", css: "h1 { background: url(https://example.com/a.png); }" }], { css: "" }, "h1")).toEqual([]);
  });

  it("keeps the document's own through a template, not the last template's", () => {
    expect(chalkLeeDesignedLooksInTemplate(undefined, { css: CSS }, { css: CSS }, undefined)).toBeUndefined();
    expect(chalkLeeDesignedLooksInTemplate(undefined, { css: CSS }, undefined, undefined)?.map(look => look.for)).toEqual(["h1", "h2", "h3", "solutions"]);
    const brought = [{ for: "h1", css: "h1 { color: #000; }" }];
    expect(chalkLeeDesignedLooksInTemplate(undefined, { css: "" }, undefined, brought)).toEqual(brought);
  });
});

