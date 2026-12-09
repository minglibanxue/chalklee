import { describe, expect, it } from "vitest";
import { chalkLeeChosenSpanFontFamily, chalkLeeDocumentChineseFont, chalkLeePaperFontStyle, quoteCssFontFamily } from "./bodyFonts";

const KAITI = "Kaiti SC, KaiTi, STKaiti, serif";
const ARIAL = "Arial, Liberation Sans, sans-serif";

describe("face names and body lists", () => {
  it("quotes a face name CSS would not read as written", () => {
    expect(quoteCssFontFamily("Source Sans 3")).toBe('"Source Sans 3"');
    expect(quoteCssFontFamily("HYQiHei 55S")).toBe('"HYQiHei 55S"');
    expect(quoteCssFontFamily("Songti SC")).toBe("Songti SC");
  });

  it("follows the default Chinese face where a body list names none", () => {
    expect(chalkLeeDocumentChineseFont(["Times New Roman", "serif"])).toBeNull();
  });
});

describe("fonts the toolbar sets on spans", () => {
  it("changes only the part of the script it is for, as Word does", () => {
    expect(chalkLeeChosenSpanFontFamily(null, KAITI, "chinese")).toBe(KAITI);
    expect(chalkLeeChosenSpanFontFamily(null, ARIAL, "latin")).toBe(ARIAL);
    // A span in 楷体 given Arial for its letters keeps 楷体 for its Chinese, and the other way round.
    expect(chalkLeeChosenSpanFontFamily(KAITI, ARIAL, "latin")).toBe("Arial, Liberation Sans, Kaiti SC, KaiTi, STKaiti, serif");
    expect(chalkLeeChosenSpanFontFamily(ARIAL, KAITI, "chinese")).toBe("Arial, Liberation Sans, Kaiti SC, KaiTi, STKaiti, serif");
    // Another face for the same script replaces it.
    expect(chalkLeeChosenSpanFontFamily("Arial, Liberation Sans, Kaiti SC, KaiTi, STKaiti, serif", "Heiti SC, SimHei, sans-serif", "chinese"))
      .toBe("Arial, Liberation Sans, Heiti SC, SimHei, sans-serif");
  });

  it("puts one script back on the document's font, keeping the other", () => {
    const both = "Arial, Liberation Sans, Kaiti SC, KaiTi, STKaiti, serif";
    expect(chalkLeeChosenSpanFontFamily(both, null, "chinese")).toBe("Arial, Liberation Sans");
    expect(chalkLeeChosenSpanFontFamily(both, null, "latin")).toBe(KAITI);
    expect(chalkLeeChosenSpanFontFamily(KAITI, null, "chinese")).toBeNull();
    expect(chalkLeeChosenSpanFontFamily(null, null, "latin")).toBeNull();
  });

  it("names the paper's faces for each script", () => {
    expect(chalkLeePaperFontStyle(["KaTeX_Main", "Kaiti SC", "KaiTi", "STKaiti", "serif"])).toEqual({
      fontFamily: "KaTeX_Main, Kaiti SC, KaiTi, STKaiti, serif",
      "--chalklee-latin-font": "KaTeX_Main",
      "--chalklee-chinese-font": "Kaiti SC, KaiTi, STKaiti, serif"
    });
  });
});
