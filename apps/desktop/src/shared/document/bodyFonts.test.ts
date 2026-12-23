import { describe, expect, it } from "vitest";
import { chalkLeeChosenSpanFontFamily, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, chalkLeeDocumentLatinFont, chalkLeeShownFontFamilies, chalkLeePaperFontFamilies, chalkLeePaperFontStyle, documentFontParts, quoteCssFontFamily } from "./bodyFonts";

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

  it("sets letters and digits picked by themselves in a Chinese face", () => {
    const kaiti = chalkLeeChosenSpanFontFamily(null, KAITI, "letters");
    expect(kaiti).toBe(`ChalkLee Same As Chinese, ${KAITI}`);
    expect(chalkLeeChosenSpanFontFamily(ARIAL, KAITI, "letters")).toBe(kaiti);
    // They stay in the span's Chinese face when it changes, and a Latin face takes them back.
    expect(chalkLeeChosenSpanFontFamily(kaiti, "Heiti SC, SimHei, sans-serif", "chinese")).toBe("ChalkLee Same As Chinese, Heiti SC, SimHei, sans-serif");
    expect(chalkLeeChosenSpanFontFamily(kaiti, ARIAL, "latin")).toBe(`Arial, Liberation Sans, ${KAITI}`);
    expect(chalkLeeChosenSpanFontFamily(kaiti, null, "latin")).toBe(KAITI);
    expect(chalkLeeChosenSpanFontFamily(kaiti, null, "letters")).toBe("ChalkLee Same As Chinese");
  });

  it("puts one script back on the document's font, keeping the other", () => {
    const both = "Arial, Liberation Sans, Kaiti SC, KaiTi, STKaiti, serif";
    expect(chalkLeeChosenSpanFontFamily(both, null, "chinese")).toBe("Arial, Liberation Sans");
    expect(chalkLeeChosenSpanFontFamily(both, null, "latin")).toBe(KAITI);
    expect(chalkLeeChosenSpanFontFamily(KAITI, null, "chinese")).toBeNull();
    expect(chalkLeeChosenSpanFontFamily(null, null, "latin")).toBeNull();
  });

  it("tells the Latin faces of a body list from its Chinese ones however many there are", () => {
    expect(documentFontParts(["Times New Roman", "Liberation Serif", "Songti SC", "serif"])).toEqual({ latin: ["Times New Roman", "Liberation Serif"], chinese: ["Songti SC", "serif"], latinFollows: false });
    expect(documentFontParts(["Times New Roman", "Songti SC", "SimSun", "Noto Serif SC", "serif"]).latinFollows).toBe(true);
  });

  it("sets a document's letters in its Chinese face, whichever that is", () => {
    const standard = ["Times New Roman", "Songti SC", "SimSun", "Noto Serif SC", "serif"];
    const same = chalkLeeDocumentFontFamilies(standard, { latin: "chinese" });
    expect([chalkLeeDocumentLatinFont(same), chalkLeeDocumentChineseFont(same)]).toEqual(["chinese", null]);
    // Chinese text still follows this computer's default, and letters go with it, formulas or not.
    expect(chalkLeeShownFontFamilies(same, "auto", "kaiti", true)).toEqual(["ChalkLee Same As Chinese", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    const kaiti = chalkLeeDocumentFontFamilies(same, { chinese: "kaiti" });
    expect([chalkLeeDocumentLatinFont(kaiti), chalkLeeDocumentChineseFont(kaiti)]).toEqual(["chinese", "kaiti"]);
    expect(chalkLeePaperFontStyle(kaiti)["--chalklee-latin-font"]).toBe("ChalkLee Same As Chinese");
    expect(chalkLeeDocumentFontFamilies(same, { latin: null })).toEqual(standard);
  });

  it("sets the paper in a :root font that takes effect", () => {
    const body = ["KaTeX_Main", "Songti SC", "serif"];
    expect(chalkLeePaperFontFamilies(body, ':root { font-family: Georgia, "Kaiti SC", serif !important; }')).toEqual(["Georgia", '"Kaiti SC"', "serif"]);
    expect(chalkLeePaperFontFamilies(body, ':root { font-family: "Kaiti SC", serif !important; }')).toEqual(["KaTeX_Main", '"Kaiti SC"', "serif"]);
    expect(chalkLeePaperFontFamilies(body, ':root { font-family: Georgia; }')).toBe(body);
  });

  it("names the paper's faces for each script", () => {
    expect(chalkLeePaperFontStyle(["KaTeX_Main", "Kaiti SC", "KaiTi", "STKaiti", "serif"])).toEqual({
      fontFamily: "KaTeX_Main, Kaiti SC, KaiTi, STKaiti, serif",
      "--chalklee-latin-font": "KaTeX_Main",
      "--chalklee-chinese-font": "Kaiti SC, KaiTi, STKaiti, serif"
    });
  });
});
