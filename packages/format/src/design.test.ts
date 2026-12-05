import { describe, expect, it } from "vitest";
import { chalkLeeDesignHeadingsId, chalkLeeDesignWithHeadings, chalkLeeDesignWithoutVariables, validateChalkLeeDesign } from "./design";

describe("heading looks in document CSS", () => {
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
