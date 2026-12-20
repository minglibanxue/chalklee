import { describe, expect, it } from "vitest";
import { chalkLeeCssDeclarations, chalkLeeCssPlacesPictures, chalkLeeCssValue } from "./cssDeclarations";

describe("reading what a document's CSS declares", () => {
  it("takes the rules written for the element alone, later and important ones first", () => {
    const css = `:root { --design-primary: #1f2d5c; }
      h2 { color: var(--design-primary) !important; margin: 16pt 0 8pt; background: transparent; }
      h2 { color: #ffffff; background-color: #edf2fe; }
      h2.special { color: #ff0000; }
      @media screen { h2 { font-size: 40pt; } }
      @media print { h2 { font-size: 12pt; } }
      h1, h2>.chalklee-heading-text { letter-spacing: .06em; }`;
    const look = chalkLeeCssDeclarations(css, ["h2"]);
    expect(Object.fromEntries(look)).toEqual({ color: "#1f2d5c", "margin-top": "16pt", "margin-right": "0", "margin-bottom": "8pt", "margin-left": "0", background: "#edf2fe", "font-size": "12pt" });
    expect(chalkLeeCssDeclarations(css, ["h2 > .chalklee-heading-text"]).get("letter-spacing")).toBe(".06em");
    expect(chalkLeeCssDeclarations("h2 { color: ", ["h3"]).size).toBe(0);
  });

  it("fills variables in, falls back where the sheet declares none, and leaves the paper's own alone", () => {
    const variables = new Map([["--a", "#111111"], ["--loop", "var(--loop)"]]);
    expect(chalkLeeCssValue("1pt solid var(--a)", variables)).toBe("1pt solid #111111");
    expect(chalkLeeCssValue("var(--b, rgba(0, 0, 0, .5)) var(--a)", variables)).toBe("rgba(0, 0, 0, .5) #111111");
    expect(chalkLeeCssValue("var(--chalklee-latin-font, serif)", variables)).toBe("var(--chalklee-latin-font, serif)");
    expect(chalkLeeCssValue("var(--loop)", variables)).toContain("--loop");
  });
});

describe("CSS that decides where pictures stand", () => {
  it.each([
    "[data-chalklee-image] { margin: 6pt auto !important; }",
    "p:has([data-chalklee-image]) { text-align: center !important; }",
    "p[data-node-id] { text-align: justify; }",
    '[data-chalklee-region="stem"] { text-align: center; }'
  ])("finds it in %s", css => expect(chalkLeeCssPlacesPictures(css)).toBe(true));
  it.each([
    "h1, h2 { text-align: center; }",
    "[data-chalklee-table] td { text-align: center; }",
    "[data-chalklee-image] { border: 1pt solid #ccc; }",
    '[data-chalklee-question]::before { text-align: center; }',
    "p { color: #333; }", "h1 { text-align"
  ])("leaves out %s", css => expect(chalkLeeCssPlacesPictures(css)).toBe(false));
});
