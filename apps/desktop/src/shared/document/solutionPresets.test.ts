import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { compileChalkLeeBoxStyleCss, compileChalkLeeDesign } from "@chalklee/format";
import { CHALKLEE_HEADING_PRESETS, chalkLeeDesignWithHeadingPreset } from "./headingPresets";
import {
  CHALKLEE_SOLUTION_PRESETS, chalkLeeBoxCssWithSolutionPreset, chalkLeeBoxSolutionPreset, chalkLeeClassSolutionPreset, chalkLeeCurrentSolutionPreset,
  chalkLeeDesignWithClassSolutionPreset, chalkLeeDesignWithSolutionPreset
} from "./solutionPresets";

const look = (id: string) => CHALKLEE_SOLUTION_PRESETS.find(item => item.id === id)!;

describe("answer and analysis looks", () => {
  it("are all valid document CSS", () => {
    for (const preset of CHALKLEE_SOLUTION_PRESETS) expect(() => compileChalkLeeDesign(chalkLeeDesignWithSolutionPreset("", preset), "scope")).not.toThrow();
  });

  it("take each other's place and leave the rest of the document CSS as it is", () => {
    const own = "h2 { color: #c00000; }";
    const tag = chalkLeeDesignWithSolutionPreset(own, look("tag"));
    expect(chalkLeeCurrentSolutionPreset(tag)?.id).toBe("tag");
    const tint = chalkLeeDesignWithSolutionPreset(tag, look("tint"));
    expect(chalkLeeCurrentSolutionPreset(tint)?.id).toBe("tint");
    expect(tint.match(/chalklee-solutions:/g)).toHaveLength(1);
    expect(chalkLeeDesignWithSolutionPreset(tint, look("standard"))).toBe(own);
    expect(chalkLeeCurrentSolutionPreset(own)?.id).toBe("standard");
  });

  it("stay when the headings take another look", () => {
    const tag = chalkLeeDesignWithSolutionPreset("", look("tag"));
    const headings = chalkLeeDesignWithHeadingPreset(tag, CHALKLEE_HEADING_PRESETS[2]);
    expect(chalkLeeCurrentSolutionPreset(headings)?.id).toBe("tag");
  });

  it("take the place of answers ChalkLee AI designed, in its own block or in loose variables", () => {
    const custom = `h2 { color: #c00000; }\n/* chalklee-solutions: custom */\n:root { --design-solution-color: #ad5700; }\n[data-chalklee-region="answer"]::before { content: "【答案】"; }\n/* end chalklee-solutions */`;
    expect(chalkLeeCurrentSolutionPreset(custom)).toBeNull();
    expect(chalkLeeDesignWithSolutionPreset(custom, look("standard"))).toBe("h2 { color: #c00000; }");
    const loose = ":root { --design-primary: #ad5700; --design-solution-background: #fff7ed; }\nh2 { color: #c00000; }";
    expect(chalkLeeCurrentSolutionPreset(loose)).toBeNull();
    const standard = chalkLeeDesignWithSolutionPreset(loose, look("standard"));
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
    expect(tint).toContain("--design-solution-background: var(--design-soft, #ecf4fc);");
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
    const red = chalkLeeDesignWithSolutionPreset("", look("red"));
    expect(chalkLeeClassSolutionPreset(red, 2)).toBe("document");
    const tagged = chalkLeeDesignWithClassSolutionPreset(red, 2, look("tag"));
    expect(() => compileChalkLeeDesign(tagged, "scope")).not.toThrow();
    expect(compileChalkLeeDesign(tagged, "scope")).toContain('[data-chalklee-category="2"]');
    expect(tagged).toContain('[data-chalklee-category="2"]');
    expect(chalkLeeClassSolutionPreset(tagged, 2)).toBe(look("tag"));
    expect(chalkLeeClassSolutionPreset(tagged, 3)).toBe("document");
    // The class's block leaves the document's preset as it is, and the document's leaves the class's.
    expect(chalkLeeCurrentSolutionPreset(tagged)).toBe(look("red"));
    const card = chalkLeeDesignWithSolutionPreset(tagged, look("card"));
    expect(chalkLeeCurrentSolutionPreset(card)).toBe(look("card"));
    expect(chalkLeeClassSolutionPreset(card, 2)).toBe(look("tag"));
    expect(chalkLeeDesignWithClassSolutionPreset(card, 2, null)).toBe(chalkLeeDesignWithSolutionPreset("", look("card")));
  });

  it("put back the application's look for what the class's preset leaves out", () => {
    const css = chalkLeeDesignWithClassSolutionPreset(chalkLeeDesignWithSolutionPreset("", look("red")), 2, look("standard"));
    expect(css).toMatch(/\[data-chalklee-category="2"\] \{[^}]*--design-solution-color: initial;/);
  });

  it("take a class out of the rules ChalkLee AI designed for the whole document, and put it back when it follows again", () => {
    const { document } = parseHTML(`<html><body><div data-chalklee-design="paper"><div class="chalklee-editor-content">
      ${[2, 3].map(category => `<div class="chalklee-question-object" data-chalklee-category="${category}"><div data-chalklee-region="analysis"><p id="p${category}">令 y=0</p></div></div>`).join("")}
    </div></div></body></html>`);
    const designed = `/* chalklee-solutions: custom */
:root { --design-solution-color: #ff0080; }
[data-chalklee-region="analysis"] > p { margin-left: 13pt !important; }
/* end chalklee-solutions */
[data-chalklee-region="analysis"] > p { line-height: 1.5; }`;
    const drawn = (css: string, property: string) => {
      const rules = [...compileChalkLeeDesign(css, "paper").matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(rule => rule[2].includes(property));
      expect(rules).toHaveLength(1);
      return ["p2", "p3"].filter(id => document.getElementById(id)!.matches(rules[0][1].replace(/\/\*[\s\S]*?\*\//g, "").trim()));
    };
    expect(drawn(designed, "margin-left")).toEqual(["p2", "p3"]);
    const own = chalkLeeDesignWithClassSolutionPreset(designed, 3, look("card"));
    expect(drawn(own, "margin-left")).toEqual(["p2"]);
    // What the document says of analyses elsewhere is not their marks'.
    expect(drawn(own, "line-height")).toEqual(["p2", "p3"]);
    expect(drawn(chalkLeeDesignWithClassSolutionPreset(own, 3, null), "margin-left")).toEqual(["p2", "p3"]);
  });
});
