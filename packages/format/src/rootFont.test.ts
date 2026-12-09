import { describe, expect, it } from "vitest";
import { chalkLeeRootFontFaces, chalkLeeRootValue, chalkLeeWithoutRootProperty } from "./rootFont";

describe("what :root says of the body text", () => {
  it("counts what takes effect over the paper's own style: the last important declaration", () => {
    // Without !important the paper's own body font wins, so :root says nothing that shows.
    expect(chalkLeeRootFontFaces(":root { font-family: Georgia, serif; }")).toBeNull();
    expect(chalkLeeRootFontFaces(':root { font-family: Georgia, "Kaiti SC", serif !important; }')).toEqual(["Georgia", '"Kaiti SC"', "serif"]);
    // A font shorthand after the longhand sets the family, and the other way round.
    expect(chalkLeeRootValue(":root { font-family: Georgia !important; font: 12pt/1.6 Arial !important; }", "font-family")).toBe("Arial");
    expect(chalkLeeRootValue(":root { font: 12pt/1.6 Arial !important; font-family: Georgia !important; }", "font-family")).toBe("Georgia");
    expect(chalkLeeRootValue(":root { font: 12pt/1.6 Arial !important; }", "line-height")).toBe("1.6");
  });

  it("reads comments as comments", () => {
    expect(chalkLeeRootFontFaces(":root { /* font-family: Georgia !important; */ color: #222; }")).toBeNull();
    expect(chalkLeeRootValue(":root { color: #222 /* note */ font-family: Georgia !important; }", "font-family")).toBeNull();
    expect(chalkLeeRootValue(":root { color: #222; /* note */ font-family: Georgia !important; }", "font-family")).toBe("Georgia");
  });

  it("takes one property off, keeping the rest of a shorthand and of the sheet", () => {
    const css = ":root { --design-accent: #1565c0; font: italic 700 12pt/1.6 Georgia, serif !important; }\nh1 { color: var(--design-accent); }";
    const left = chalkLeeWithoutRootProperty(css, "font-family");
    expect(chalkLeeRootValue(left, "font-family")).toBeNull();
    expect(chalkLeeRootValue(left, "font-size")).toBe("12pt");
    expect(left).toContain("font-style: italic !important");
    expect(left).toContain("font-weight: 700 !important");
    expect(left).toContain("--design-accent: #1565c0");
    expect(left).toContain("h1 { color: var(--design-accent); }");
  });
});
