import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { chalkLeeChineseFamilies, chalkLeeFormulaTextFont, chalkLeeLatinFamily, chalkLeeShownDocument, chalkLeeWordDocument } from "./latinFont";
import { pageStyle } from "./pageView";
import { chalkLeeFontFamilyLabel } from "./toolbar";

describe("Default document font preferences", () => {
  it("shows documents on the standard fonts in the chosen English and Chinese faces", () => {
    const document = createEmptyChalkLeeDocument("数学");
    const cmSong = chalkLeeShownDocument(document, "computer-modern");
    expect(cmSong.appearance.body.fontFamilies).toEqual(["KaTeX_Main", "Songti SC", "SimSun", "Noto Serif SC", "serif"]);
    expect(chalkLeeFormulaTextFont(cmSong.appearance.body.fontFamilies)).toBe("KaTeX_Main");
    expect(pageStyle(cmSong, 1)).toMatchObject({ "--chalklee-formula-text-font": "KaTeX_Main" });

    const timesKaiti = chalkLeeShownDocument(document, "times", "kaiti");
    expect(timesKaiti.appearance.body.fontFamilies).toEqual(["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    expect(chalkLeeFontFamilyLabel(timesKaiti.appearance.body.fontFamilies.join(", "))).toBe("楷体");

    const cmFangsong = chalkLeeShownDocument(document, "computer-modern", "fangsong");
    expect(cmFangsong.appearance.body.fontFamilies).toEqual(["KaTeX_Main", "STFangsong", "FangSong", "serif"]);
    expect(chalkLeeFontFamilyLabel(cmFangsong.appearance.body.fontFamilies.join(", "))).toBe("仿宋");

    // Word export applies the chosen Chinese face while keeping Times New Roman for Latin.
    expect(chalkLeeWordDocument(document, "kaiti").appearance.body.fontFamilies).toEqual(["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    expect(chalkLeeWordDocument(document, "song")).toBe(document);

    // The document itself is untouched, so saving it stores no font.
    expect(document.appearance.body.fontFamilies).toEqual(CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies);
  });

  it("sets letters in the formulas' face under 自动 only when the document has formulas", () => {
    const plain = createEmptyChalkLeeDocument("英语");
    expect(chalkLeeShownDocument(plain, "auto")).toBe(plain);
    const math = createEmptyChalkLeeDocument("数学");
    math.content = { type: "doc", content: [{ type: "paragraph", attrs: { id: "p1" }, content: [{ type: "text", text: "已知 " }, { type: "mathInline", attrs: { latex: "x^2" } }] }] };
    expect(chalkLeeShownDocument(math, "auto").appearance.body.fontFamilies[0]).toBe("KaTeX_Main");
    expect(chalkLeeShownDocument(math, "times")).toBe(math);
  });

  it("keeps standard defaults and fonts a document chose itself", () => {
    const document = createEmptyChalkLeeDocument("英语");
    expect(chalkLeeShownDocument(document, "times", "song")).toBe(document);
    expect(pageStyle(document, 1)).not.toHaveProperty("--chalklee-formula-text-font");
    document.appearance.body.fontFamilies = ["Arial", "Heiti SC", "sans-serif"];
    expect(chalkLeeShownDocument(document, "computer-modern", "kaiti")).toBe(document);
    expect(chalkLeeWordDocument(document, "kaiti")).toBe(document);
  });

  it("takes a face this computer has, named as the system names it", () => {
    const document = createEmptyChalkLeeDocument("数学");
    expect(chalkLeeShownDocument(document, "times", "方正楷体").appearance.body.fontFamilies).toEqual(["Times New Roman", "方正楷体", "serif"]);
    expect(chalkLeeShownDocument(document, "EB Garamond", "song").appearance.body.fontFamilies)
      .toEqual(["EB Garamond", ...CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies.slice(1)]);
    // A name a CSS list would misread is quoted; a face that is not a book face falls back to a sans one.
    expect(chalkLeeChineseFamilies("FZ Shu Ti, B05")).toEqual(['"FZ Shu Ti, B05"', "sans-serif"]);
    expect(chalkLeeLatinFamily("9pt Sans")).toBe('"9pt Sans"');
    expect(chalkLeeWordDocument(document, "方正楷体").appearance.body.fontFamilies).toEqual(["Times New Roman", "方正楷体", "serif"]);
  });
});
