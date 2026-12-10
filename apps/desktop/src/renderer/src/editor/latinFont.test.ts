import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { chalkLeeChineseFamilies, chalkLeeChineseFont, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, chalkLeeDocumentLatinFont, chalkLeeShownLatinLabel, chalkLeeLatinFamily, chalkLeeShownDocument, chalkLeeWordDocument, setChalkLeeChineseFont } from "./latinFont";
import { chalkLeeRunningPageCss } from "./printRoot";
import { pageStyle } from "./pageView";
import { chalkLeeFontFamilyLabel } from "./toolbar";

describe("Default document font preferences", () => {
  it("prints a header in a Latin face of its own with the Chinese default face the paper shows", () => {
    const document = createEmptyChalkLeeDocument("期中");
    document.appearance.headerFooter = { header: { left: "期中" }, fontFamilies: ["Arial", "Liberation Sans", "sans-serif"] };
    const before = chalkLeeChineseFont();
    setChalkLeeChineseFont("kaiti");
    try { expect(chalkLeeRunningPageCss(document)).toContain("font-family: Arial, Liberation Sans, Kaiti SC, KaiTi, STKaiti, serif, sans-serif"); }
    finally { setChalkLeeChineseFont(before); }
  });

  it("shows documents on the standard fonts in the chosen English and Chinese faces", () => {
    const document = createEmptyChalkLeeDocument("数学");
    const cmSong = chalkLeeShownDocument(document, "computer-modern");
    expect(cmSong.appearance.body.fontFamilies).toEqual(["KaTeX_Main", "Songti SC", "SimSun", "Noto Serif SC", "serif"]);
    // The paper names its faces for spans set for one script: letters in Computer Modern, Chinese in 宋体.
    expect(pageStyle(cmSong, 1)).toMatchObject({ "--chalklee-latin-font": "KaTeX_Main", "--chalklee-chinese-font": "Songti SC, SimSun, Noto Serif SC, serif" });

    const timesKaiti = chalkLeeShownDocument(document, "times", "kaiti");
    expect(timesKaiti.appearance.body.fontFamilies).toEqual(["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    expect(chalkLeeFontFamilyLabel(timesKaiti.appearance.body.fontFamilies.join(", "))).toBe("楷体");

    const cmFangsong = chalkLeeShownDocument(document, "computer-modern", "fangsong");
    expect(cmFangsong.appearance.body.fontFamilies).toEqual(["KaTeX_Main", "STFangsong", "FangSong", "serif"]);
    expect(chalkLeeFontFamilyLabel(cmFangsong.appearance.body.fontFamilies.join(", "))).toBe("仿宋");

    // Word export applies the chosen Chinese face while keeping Times New Roman for Latin.
    expect(chalkLeeWordDocument(document, "kaiti").appearance.body.fontFamilies).toEqual(["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    expect(chalkLeeWordDocument(document, "song")).toBe(document);

    // A face of this computer's chosen as the default goes into Word as chosen; Computer Modern and 自动 write Times New Roman.
    expect(chalkLeeWordDocument(document, "song", "Arial").appearance.body.fontFamilies).toEqual(["Arial", "Songti SC", "SimSun", "Noto Serif SC", "serif"]);
    expect(chalkLeeWordDocument(document, "song", "computer-modern")).toBe(document);
    // Applied twice, as the window and the export each do, it stays the same.
    const once = chalkLeeWordDocument(document, "kaiti", "Arial");
    expect(chalkLeeWordDocument(once, "kaiti", "Arial")).toBe(once);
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

  it("follows formulas the open editor has now, not only those the file had", () => {
    const blank = createEmptyChalkLeeDocument("新建");
    expect(chalkLeeShownDocument(blank, "auto", "song").appearance.body.fontFamilies[0]).toBe("Times New Roman");
    expect(chalkLeeShownDocument(blank, "auto", "song", true).appearance.body.fontFamilies[0]).toBe("KaTeX_Main");
    expect(chalkLeeShownDocument(blank, "times", "song", true).appearance.body.fontFamilies[0]).toBe("Times New Roman");
  });

  it("keeps standard defaults and fonts a document chose itself", () => {
    const document = createEmptyChalkLeeDocument("英语");
    expect(chalkLeeShownDocument(document, "times", "song")).toBe(document);
    document.appearance.body.fontFamilies = ["Arial", "Heiti SC", "sans-serif"];
    expect(chalkLeeShownDocument(document, "computer-modern", "kaiti")).toBe(document);
    expect(chalkLeeWordDocument(document, "kaiti")).toBe(document);
  });

  it("keeps the Chinese face a document chose in 正文 whatever this computer's default, the Latin one following it", () => {
    const math = createEmptyChalkLeeDocument("数学");
    math.content = { type: "doc", content: [{ type: "paragraph", attrs: { id: "p1" }, content: [{ type: "mathInline", attrs: { latex: "x^2" } }] }] };
    math.appearance.body.fontFamilies = chalkLeeDocumentFontFamilies(math.appearance.body.fontFamilies, { chinese: "kaiti" });
    expect(chalkLeeDocumentChineseFont(math.appearance.body.fontFamilies)).toBe("kaiti");
    expect(chalkLeeShownDocument(math, "auto", "song").appearance.body.fontFamilies).toEqual(["KaTeX_Main", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    expect(chalkLeeWordDocument(math, "fangsong").appearance.body.fontFamilies).toEqual(["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    // 宋体 chosen on purpose stays 宋体 where the default is 楷体; set back to 默认, the document follows the default again.
    const song = createEmptyChalkLeeDocument("试卷");
    song.appearance.body.fontFamilies = chalkLeeDocumentFontFamilies(song.appearance.body.fontFamilies, { chinese: "song" });
    expect(chalkLeeDocumentChineseFont(song.appearance.body.fontFamilies)).toBe("song");
    expect(chalkLeeShownDocument(song, "times", "kaiti").appearance.body.fontFamilies.slice(1)).toContain("Songti SC");
    song.appearance.body.fontFamilies = chalkLeeDocumentFontFamilies(song.appearance.body.fontFamilies, { chinese: null });
    expect(song.appearance.body.fontFamilies).toEqual(CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies);
    expect(chalkLeeDocumentChineseFont(song.appearance.body.fontFamilies)).toBeNull();
    expect(chalkLeeShownDocument(song, "times", "kaiti").appearance.body.fontFamilies[1]).toBe("Kaiti SC");
  });

  it("reads a list starting with a Chinese face, as older documents may have, as letters following the default", () => {
    const old = createEmptyChalkLeeDocument("旧文档");
    old.content = { type: "doc", content: [{ type: "paragraph", attrs: { id: "p1" }, content: [{ type: "mathInline", attrs: { latex: "x^2" } }] }] };
    old.appearance.body.fontFamilies = ["Songti SC", "SimSun", "serif"];
    expect(chalkLeeDocumentLatinFont(old.appearance.body.fontFamilies)).toBeNull();
    expect(chalkLeeDocumentChineseFont(old.appearance.body.fontFamilies)).toBe("Songti SC");
    expect(chalkLeeShownDocument(old, "auto", "song").appearance.body.fontFamilies).toEqual(["KaTeX_Main", "Songti SC", "SimSun", "serif"]);
    // Choosing 楷体 replaces the Chinese faces, not adds to them.
    expect(chalkLeeDocumentFontFamilies(old.appearance.body.fontFamilies, { chinese: "kaiti" })).toEqual(["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    // Only serif: both parts follow the defaults.
    old.appearance.body.fontFamilies = ["serif"];
    expect(chalkLeeDocumentChineseFont(old.appearance.body.fontFamilies)).toBeNull();
    expect(chalkLeeShownDocument(old, "times", "kaiti").appearance.body.fontFamilies).toEqual(["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
  });

  it("keeps the Latin face a document chose in 正文, each part following its own default until chosen", () => {
    const english = createEmptyChalkLeeDocument("Unit 1");
    expect(chalkLeeDocumentLatinFont(english.appearance.body.fontFamilies)).toBeNull();
    english.appearance.body.fontFamilies = chalkLeeDocumentFontFamilies(english.appearance.body.fontFamilies, { latin: "Arial" });
    expect(english.appearance.body.fontFamilies).toEqual(["Arial", ...CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies.slice(1)]);
    expect(chalkLeeDocumentLatinFont(english.appearance.body.fontFamilies)).toBe("Arial");
    expect(chalkLeeDocumentChineseFont(english.appearance.body.fontFamilies)).toBeNull();
    // Its Chinese still follows this computer's default, and Word gets the face it chose.
    expect(chalkLeeShownDocument(english, "computer-modern", "kaiti").appearance.body.fontFamilies).toEqual(["Arial", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    expect(chalkLeeWordDocument(english, "kaiti").appearance.body.fontFamilies[0]).toBe("Arial");
    // Choosing the Chinese face keeps the Latin one, and the other way round.
    english.appearance.body.fontFamilies = chalkLeeDocumentFontFamilies(english.appearance.body.fontFamilies, { chinese: "heiti" });
    expect(chalkLeeDocumentLatinFont(english.appearance.body.fontFamilies)).toBe("Arial");
    english.appearance.body.fontFamilies = chalkLeeDocumentFontFamilies(english.appearance.body.fontFamilies, { latin: null });
    expect(chalkLeeDocumentLatinFont(english.appearance.body.fontFamilies)).toBeNull();
    expect(chalkLeeDocumentChineseFont(english.appearance.body.fontFamilies)).toBe("heiti");
    expect(chalkLeeShownDocument(english, "computer-modern", "song").appearance.body.fontFamilies[0]).toBe("KaTeX_Main");
    english.appearance.body.fontFamilies = chalkLeeDocumentFontFamilies(english.appearance.body.fontFamilies, { chinese: null });
    expect(english.appearance.body.fontFamilies).toEqual(CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies);
  });

  it("keeps Times New Roman chosen on purpose where the default would set formulas' face", () => {
    const math = createEmptyChalkLeeDocument("数学");
    math.content = { type: "doc", content: [{ type: "paragraph", attrs: { id: "p1" }, content: [{ type: "mathInline", attrs: { latex: "x^2" } }] }] };
    const shownDefault = chalkLeeShownDocument(math, "auto", "song").appearance.body.fontFamilies;
    expect(chalkLeeShownLatinLabel(shownDefault)).toBe("Computer Modern");
    math.appearance.body.fontFamilies = chalkLeeDocumentFontFamilies(math.appearance.body.fontFamilies, { latin: "times" });
    expect(chalkLeeDocumentLatinFont(math.appearance.body.fontFamilies)).toBe("times");
    const shown = chalkLeeShownDocument(math, "auto", "song").appearance.body.fontFamilies;
    expect(shown[0]).toBe("Times New Roman");
    expect(chalkLeeShownLatinLabel(shown)).toBe("Times New Roman");
    // Computer Modern chosen on purpose stays where the default is Times New Roman.
    math.appearance.body.fontFamilies = chalkLeeDocumentFontFamilies(math.appearance.body.fontFamilies, { latin: "computer-modern" });
    expect(chalkLeeDocumentLatinFont(math.appearance.body.fontFamilies)).toBe("computer-modern");
    expect(chalkLeeShownDocument(math, "times", "song").appearance.body.fontFamilies[0]).toBe("KaTeX_Main");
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
