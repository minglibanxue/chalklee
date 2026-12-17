import { describe, expect, it } from "vitest";
import { compileChalkLeeBoxStyleCss, compileChalkLeeDesign } from "@chalklee/format";
import { CHALKLEE_HEADING_PRESETS, chalkLeeDesignWithHeadingPreset } from "./headingPresets";
import {
  CHALKLEE_SOLUTION_PRESETS, chalkLeeBoxCssWithSolutionPreset, chalkLeeBoxSolutionPreset, chalkLeeClassSolutionPreset, chalkLeeCurrentSolutionPreset,
  chalkLeeDesignWithClassSolutionPreset, chalkLeeDesignWithSolutionPreset
} from "./solutionPresets";

describe("answer and analysis looks", () => {
  it("are all valid document CSS", () => {
    for (const preset of CHALKLEE_SOLUTION_PRESETS) expect(() => compileChalkLeeDesign(chalkLeeDesignWithSolutionPreset("", preset), "scope")).not.toThrow();
  });

  it("take each other's place and leave the rest of the document CSS as it is", () => {
    const own = "h2 { color: #c00000; }";
    const tag = chalkLeeDesignWithSolutionPreset(own, CHALKLEE_SOLUTION_PRESETS[1]);
    expect(chalkLeeCurrentSolutionPreset(tag)?.id).toBe("tag");
    const tint = chalkLeeDesignWithSolutionPreset(tag, CHALKLEE_SOLUTION_PRESETS[2]);
    expect(chalkLeeCurrentSolutionPreset(tint)?.id).toBe("tint");
    expect(tint.match(/chalklee-solutions:/g)).toHaveLength(1);
    expect(chalkLeeDesignWithSolutionPreset(tint, CHALKLEE_SOLUTION_PRESETS[0])).toBe(own);
    expect(chalkLeeCurrentSolutionPreset(own)?.id).toBe("standard");
  });

  it("stay when the headings take another look", () => {
    const tag = chalkLeeDesignWithSolutionPreset("", CHALKLEE_SOLUTION_PRESETS[1]);
    const headings = chalkLeeDesignWithHeadingPreset(tag, CHALKLEE_HEADING_PRESETS[2]);
    expect(chalkLeeCurrentSolutionPreset(headings)?.id).toBe("tag");
  });

  it("take the place of answers ChalkLee AI designed, in its own block or in loose variables", () => {
    const custom = `h2 { color: #c00000; }\n/* chalklee-solutions: custom */\n:root { --design-solution-color: #ad5700; }\n[data-chalklee-region="answer"]::before { content: "【答案】"; }\n/* end chalklee-solutions */`;
    expect(chalkLeeCurrentSolutionPreset(custom)).toBeNull();
    expect(chalkLeeDesignWithSolutionPreset(custom, CHALKLEE_SOLUTION_PRESETS[0])).toBe("h2 { color: #c00000; }");
    const loose = ":root { --design-primary: #ad5700; --design-solution-background: #fff7ed; }\nh2 { color: #c00000; }";
    expect(chalkLeeCurrentSolutionPreset(loose)).toBeNull();
    const standard = chalkLeeDesignWithSolutionPreset(loose, CHALKLEE_SOLUTION_PRESETS[0]);
    expect(standard).toBe(":root { --design-primary: #ad5700; }\nh2 { color: #c00000; }");
    expect(chalkLeeCurrentSolutionPreset(standard)?.id).toBe("standard");
  });

  it("are not claimed for answers a document designs itself", () => {
    expect(chalkLeeCurrentSolutionPreset("[data-chalklee-region=\"answer\"] { color: #0d74ce; }")).toBeNull();
  });
});

describe("answer and analysis looks of a box style", () => {
  const decoration = "[data-chalklee-box] > [data-chalklee-frame-label] { letter-spacing: .1em; }";

  it("are valid box CSS that leave the box's decoration as it is", () => {
    for (const preset of CHALKLEE_SOLUTION_PRESETS) {
      const css = chalkLeeBoxCssWithSolutionPreset(decoration, preset);
      expect(() => compileChalkLeeBoxStyleCss(css, "box.example", ".paper")).not.toThrow();
      expect(chalkLeeBoxSolutionPreset(css)).toBe(preset);
      expect(chalkLeeBoxCssWithSolutionPreset(css, null)).toBe(decoration);
    }
    expect(chalkLeeBoxSolutionPreset(decoration)).toBe("document");
  });

  it("put back the application's look for what a preset leaves out, so the document's preset does not show through", () => {
    const tint = chalkLeeBoxCssWithSolutionPreset("", CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === "tint")!);
    expect(tint).toContain("--design-solution-background: var(--design-soft, #f1f7fd);");
    expect(tint).toContain("--design-solution-label-background: initial;");
    expect(tint.match(/chalklee-solutions:/g)).toHaveLength(1);
  });

  it("take the place of a look ChalkLee AI designed for the box", () => {
    const custom = "[data-chalklee-box] { --design-solution-color: #ad5700; }";
    expect(chalkLeeBoxSolutionPreset(custom)).toBeNull();
    expect(chalkLeeBoxCssWithSolutionPreset(custom, null)).toBe("");
  });
});

describe("answer and analysis looks of a class of question", () => {
  const preset = (id: string) => CHALKLEE_SOLUTION_PRESETS.find(item => item.id === id)!;

  it("follow 一类题 until the class takes one of its own, and go back to it", () => {
    const red = chalkLeeDesignWithSolutionPreset("", preset("red"));
    expect(chalkLeeClassSolutionPreset(red, 2)).toBe("document");
    const tagged = chalkLeeDesignWithClassSolutionPreset(red, 2, preset("tag"));
    expect(() => compileChalkLeeDesign(tagged, "scope")).not.toThrow();
    expect(compileChalkLeeDesign(tagged, "scope")).toContain('[data-chalklee-category="2"]');
    expect(tagged).toContain('[data-chalklee-category="2"]');
    expect(chalkLeeClassSolutionPreset(tagged, 2)).toBe(preset("tag"));
    expect(chalkLeeClassSolutionPreset(tagged, 3)).toBe("document");
    // The class's block leaves the document's preset as it is, and the document's leaves the class's.
    expect(chalkLeeCurrentSolutionPreset(tagged)).toBe(preset("red"));
    const card = chalkLeeDesignWithSolutionPreset(tagged, preset("card"));
    expect(chalkLeeCurrentSolutionPreset(card)).toBe(preset("card"));
    expect(chalkLeeClassSolutionPreset(card, 2)).toBe(preset("tag"));
    expect(chalkLeeDesignWithClassSolutionPreset(card, 2, null)).toBe(chalkLeeDesignWithSolutionPreset("", preset("card")));
  });

  it("put back the application's look for what the class's preset leaves out", () => {
    const css = chalkLeeDesignWithClassSolutionPreset(chalkLeeDesignWithSolutionPreset("", preset("red")), 2, preset("standard"));
    expect(css).toMatch(/\[data-chalklee-category="2"\] \{[^}]*--design-solution-color: initial;/);
  });
});
