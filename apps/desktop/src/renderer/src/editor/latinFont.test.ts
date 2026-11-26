import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { chalkLeeFormulaTextFont, chalkLeeShownDocument } from "./latinFont";
import { pageStyle } from "./pageView";

describe("Latin font preference", () => {
  it("shows documents on the standard fonts in Computer Modern, with Chinese still in Song", () => {
    const document = createEmptyChalkLeeDocument("数学");
    const shown = chalkLeeShownDocument(document, "computer-modern");
    expect(shown.appearance.body.fontFamilies).toEqual(["KaTeX_Main", "Songti SC", "SimSun", "Noto Serif SC", "serif"]);
    expect(chalkLeeFormulaTextFont(shown.appearance.body.fontFamilies)).toBe("KaTeX_Main");
    expect(pageStyle(shown, 1)).toMatchObject({ "--chalklee-formula-text-font": "KaTeX_Main" });
    // The document itself is untouched, so saving it stores no font.
    expect(document.appearance.body.fontFamilies).toEqual(CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies);
  });

  it("keeps Times and fonts a document chose itself", () => {
    const document = createEmptyChalkLeeDocument("英语");
    expect(chalkLeeShownDocument(document, "times")).toBe(document);
    expect(pageStyle(document, 1)).not.toHaveProperty("--chalklee-formula-text-font");
    document.appearance.body.fontFamilies = ["Arial", "Heiti SC", "sans-serif"];
    expect(chalkLeeShownDocument(document, "computer-modern")).toBe(document);
  });
});
