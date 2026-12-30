import { describe, expect, it } from "vitest";
import { chalkLeeDesignHeadingLevelRules, chalkLeeDesignHeadingsId, chalkLeeDesignWithHeadingLevel, chalkLeeDesignWithHeadings, chalkLeeDesignWithoutVariables, compileChalkLeeDesignStyles, validateChalkLeeDesign } from "./design";

describe("heading looks in document CSS", () => {
  it("measures heading bands and bylines locally but keeps sibling-dependent layout on the whole paper", () => {
    const local = 'h2 { background: var(--design-primary); padding: 3pt; } [data-role="byline"] { margin-bottom: 5pt; }';
    expect(compileChalkLeeDesignStyles(local, "paper").measurementCss).toContain("byline");
    expect(compileChalkLeeDesignStyles(local + " h2 + p { margin-top: 8pt; }", "paper").measurementCss).toBeNull();
    expect(compileChalkLeeDesignStyles("p:nth-child(2) { font-size: 18pt; }", "paper").measurementCss).toBeNull();
  });

  it("distinguishes local colours from colours that depend on other blocks even when neither changes geometry", () => {
    const local = compileChalkLeeDesignStyles("h3 { color: blue; }", "paper");
    const contextual = compileChalkLeeDesignStyles("p:nth-child(2) { color: blue; }", "paper");
    expect(local.measurementCss).toBe("");
    expect(local.needsContext).toBeFalsy();
    expect(contextual.measurementCss).toBe("");
    expect(contextual.needsContext).toBe(true);
  });

  it("keeps heading ornaments with their block and rejects layouts that need the rest of the paper", () => {
    const local = `h2 { position: relative; }
      h2 > .chalklee-heading-number { display: inline-block; min-width: 2em; }
      h2::after { content: ""; position: absolute; left: 0; width: 100%; }`;
    expect(compileChalkLeeDesignStyles(local, "paper").measurementCss).toBeTruthy();
    for (const rule of [
      'h2::before { content: counter(chapter); }', 'h2 { position: absolute; }',
      'h2 + p { display: inline-block; }', 'h2:nth-child(2)::after { width: 3em; }',
      'h2, p { display: table; }', 'h2::before { left: anchor(right); }'
    ]) expect(compileChalkLeeDesignStyles(local + rule, "paper").measurementCss, rule).toBeNull();
  });

  const css = `:root { --design-primary: #123456; }
h1 { color: red; }
h2, [data-role="subtitle"] { color: blue; }
h2::after { content: "*"; }
h1 span { font-size: inherit !important; }
@media print { h3 { color: green; } p { orphans: 3; } }`;

  it("takes out what styles headings themselves and keeps the rest", () => {
    const next = chalkLeeDesignWithHeadings(css, { id: "band", css: "h2 { color: white; }" });
    expect(next).toContain("--design-primary: #123456");
    expect(next).toContain('[data-role="subtitle"] { color: blue; }');
    expect(next).toContain("h1 span");
    expect(next).toContain("orphans: 3");
    expect(next).not.toMatch(/h1 \{ color: red|h2::after|h3 \{/);
    expect(chalkLeeDesignHeadingsId(next)).toBe("band");
    expect(() => validateChalkLeeDesign(next)).not.toThrow();
  });

  it("replaces a marked look and can leave headings to the application", () => {
    const first = chalkLeeDesignWithHeadings(css, { id: "band", css: "h2 { color: white; }" });
    const second = chalkLeeDesignWithHeadings(first, { id: "bar", css: "h2 { border-left: 4pt solid; }" });
    expect(second.match(/chalklee-headings:/g)).toHaveLength(1);
    expect(second).not.toContain("color: white");
    expect(chalkLeeDesignHeadingsId(second)).toBe("bar");
    const none = chalkLeeDesignWithHeadings(second, null);
    expect(chalkLeeDesignHeadingsId(none)).toBeNull();
    expect(none).not.toMatch(/border-left|chalklee-headings/);
    expect(chalkLeeDesignWithHeadings(undefined, null)).toBe("");
  });
});

describe("one level of the heading look", () => {
  const band = { id: "band", css: "h1 { color: navy; }\nh2 { color: white; background: navy; }\nh3 { border-bottom: 1pt dashed navy; }" };
  const bar = { id: "bar", css: "h1 { color: navy; }\nh2 { border-left: 4pt solid navy; }\nh3 { color: navy; }" };
  const presets = [band, bar];
  const css = `:root { --design-primary: navy; }\n${chalkLeeDesignWithHeadings("", band)}\n/* chalklee-heading-level: 3 */\nh3 { color: red; }\n/* end chalklee-heading-level */`;

  it("draws the level by the new rules alone and leaves the others and what follows the look", () => {
    const next = chalkLeeDesignWithHeadingLevel(css, 2, "h2 { border-left: 4pt solid navy; }", presets);
    expect(chalkLeeDesignHeadingLevelRules(next, 2)).toBe("h2 { border-left: 4pt solid navy }");
    expect(chalkLeeDesignHeadingLevelRules(next, 1)).toBe("h1 { color: navy }");
    expect(next).toContain("--design-primary: navy");
    // The look stays where it was, so the level look written after it still wins.
    expect(next.indexOf("end chalklee-headings")).toBeLessThan(next.indexOf("h3 { color: red; }"));
    expect(chalkLeeDesignHeadingsId(next)).toBe("custom");
    expect(() => validateChalkLeeDesign(next)).not.toThrow();
  });

  it("is a preset's look again once every level is drawn as the preset draws it", () => {
    const mixed = chalkLeeDesignWithHeadingLevel(chalkLeeDesignWithHeadings("", band), 2, "h2 { border-left: 4pt solid navy; }", presets);
    const bars = chalkLeeDesignWithHeadingLevel(mixed, 3, "h3 { color: navy; }", presets);
    expect(chalkLeeDesignHeadingsId(bars)).toBe("bar");
    expect(bars.indexOf("h2 {")).toBeLessThan(bars.indexOf("h3 {"));
    const back = chalkLeeDesignWithHeadingLevel(mixed, 2, "h2 { color: white; background: navy; }", presets);
    expect(chalkLeeDesignHeadingsId(back)).toBe("band");
  });

  it("takes out the words' look and other rules for the level, and leaves what follows a heading", () => {
    const own = "h2, .note { color: blue; }\nh2 > .chalklee-heading-text { background: navy; }\nh2 + p { margin-top: 0; }\nh1 { color: red; }";
    const next = chalkLeeDesignWithHeadingLevel(own, 2, "h2 { color: green; }");
    expect(next).toContain(".note { color: blue; }");
    expect(next).toContain("h2 + p { margin-top: 0; }");
    expect(next).not.toContain(".chalklee-heading-text");
    expect(chalkLeeDesignHeadingLevelRules(next, 2)).toBe("h2 { color: green }");
    expect(chalkLeeDesignHeadingLevelRules(next, 1)).toBe("h1 { color: red }");
    expect(chalkLeeDesignHeadingsId(next)).toBe("custom");
  });

  it("leaves headings to the application when no level has a look left", () => {
    const one = chalkLeeDesignWithHeadings(":root { --design-primary: navy; }", { id: "x", css: "h2 { color: white; }" });
    const none = chalkLeeDesignWithHeadingLevel(one, 2, "");
    expect(none).toBe(":root { --design-primary: navy; }");
    expect(chalkLeeDesignWithHeadingLevel(undefined, 1, "")).toBe("");
  });

  it("reads a level alike however it was typed", () => {
    expect(chalkLeeDesignHeadingLevelRules("h2{color:red;margin:0   4pt}", 2)).toBe(chalkLeeDesignHeadingLevelRules("h2 { color: red; margin: 0 4pt; }", 2));
    expect(chalkLeeDesignHeadingLevelRules("h2 + p { margin: 0; }", 2)).toBe("");
  });
});

describe("variables taken out of document CSS", () => {
  it("drops one part's variables and the rules left empty, and keeps everything else", () => {
    const css = `:root { --design-primary: #ad5700; --design-number-color: #123; }
/* end chalklee-headings */
[data-chalklee-subquestions] { --design-number-radius: 2pt; }
h1 { color: red; }
@media print { :root { --design-number-color: #000; } }`;
    expect(chalkLeeDesignWithoutVariables(css, "--design-number-")).toBe(`:root { --design-primary: #ad5700; }
/* end chalklee-headings */
h1 { color: red; }`);
    expect(chalkLeeDesignWithoutVariables(css, "--design-solution-")).toBe(css);
    expect(chalkLeeDesignWithoutVariables(":root { --design-number-color: red", "--design-number-")).toBe(":root { --design-number-color: red");
  });
});
