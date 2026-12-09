import { describe, expect, it } from "vitest";
import { compileChalkLeeBoxStyleCss, compileChalkLeeDesign } from "./design";
import { chalkLeeFamiliesWithLatin, chalkLeeFontFamilyWithLatin, chalkLeeSpanFontFamily, isChineseFontFamily, chalkLeeChosenFamilies, chalkLeeFontShorthandParts } from "./fontFamilies";

const LATIN = 'var(--chalklee-latin-font, "Times New Roman")';

describe("letters keep the document's Latin face", () => {
  it("puts the Latin face before a Chinese face that would set letters in its own glyphs", () => {
    expect(chalkLeeFontFamilyWithLatin('"Songti SC", serif')).toBe(`${LATIN}, "Songti SC", serif`);
    expect(chalkLeeFontFamilyWithLatin("宋体")).toBe(`${LATIN}, 宋体`);
    expect(chalkLeeFontFamilyWithLatin("SimHei, sans-serif")).toBe(`${LATIN}, SimHei, sans-serif`);
    expect(chalkLeeFontFamilyWithLatin("STKaiti")).toBe(`${LATIN}, STKaiti`);
    // On Windows the generic serif of a Chinese page is 宋体.
    expect(chalkLeeFontFamilyWithLatin("serif")).toBe(`${LATIN}, serif`);
  });

  it("leaves lists that already start with a Latin face, and Chinese faces whose letters go with Latin text", () => {
    for (const value of ['"Times New Roman", "Songti SC"', "KaTeX_Main, serif", "Arial", '"PingFang SC", "Microsoft YaHei", sans-serif', "LXGW WenKai", "sans-serif", "inherit", "var(--design-font)"]) {
      expect(chalkLeeFontFamilyWithLatin(value)).toBe(value);
    }
    expect(isChineseFontFamily("STIX Two Math")).toBe(false);
    expect(isChineseFontFamily("Microsoft YaHei")).toBe(true);
  });

  it("applies to document CSS, the font shorthand and box styles", () => {
    const css = compileChalkLeeDesign(':root { font-family: "Songti SC", serif !important; } h2 { font: 700 12pt/1.5 SimHei; } p { font-family: Arial; }', "doc");
    expect(css).toContain(`font-family: ${LATIN}, "Songti SC", serif !important`);
    expect(css).toContain(`font: 700 12pt/1.5 ${LATIN}, SimHei`);
    // A Latin face alone sets Chinese text in the document's Chinese face, as in Word; text inside keeps the rule's faces.
    expect(css).toContain("font-family: Arial, var(--chalklee-chinese-font, serif); --chalklee-latin-font: Arial;");
    expect(css).toContain("--chalklee-chinese-font: SimHei;");
    expect(css).toContain('--chalklee-chinese-font: "Songti SC", serif !important;');
    // A designer's sans-serif list keeps its own Chinese face.
    expect(compileChalkLeeDesign("h3 { font-family: Arial, sans-serif; }", "doc")).toContain("font-family: Arial, sans-serif;");
    // A face kept in a variable is read for what it holds.
    const named = compileChalkLeeDesign(':root { --design-font: "Songti SC", serif; --design-title: Arial; } h1 { font-family: var(--design-font); } h2 { font-family: var(--design-title); }', "doc");
    expect(named).toContain(`font-family: ${LATIN}, var(--design-font)`);
    expect(named).toContain("font-family: var(--design-title), var(--chalklee-chinese-font, serif);");
    expect(compileChalkLeeBoxStyleCss('[data-chalklee-box] { font-family: var(--unknown, "Songti SC", serif); }', "x", "[data-paper]")).toContain(`font-family: ${LATIN}, var(--unknown`);
    const box = compileChalkLeeBoxStyleCss('[data-chalklee-box] > [data-chalklee-frame-label] { font-family: "Songti SC", "STSong", "SimSun", serif; }', "label", "[data-paper]");
    expect(box).toContain(`font-family: ${LATIN}, "Songti SC"`);
  });

  it("quotes a face typed in the font box that CSS would not read as written", () => {
    expect(chalkLeeSpanFontFamily("Source Sans 3")).toBe('"Source Sans 3", var(--chalklee-chinese-font, serif)');
    expect(chalkLeeSpanFontFamily("Cambria")).toBe("Cambria, var(--chalklee-chinese-font, serif)");
  });

  it("keeps the document's face for the other script in a span set for one", () => {
    // Arial from the toolbar: Chinese in it in the document's Chinese face, not whatever sans-serif is.
    expect(chalkLeeSpanFontFamily("Arial, Liberation Sans, sans-serif")).toBe("Arial, Liberation Sans, var(--chalklee-chinese-font, sans-serif)");
    expect(chalkLeeSpanFontFamily('"Courier New"')).toBe('"Courier New", var(--chalklee-chinese-font, serif)');
    // 楷体 alone: letters in the document's Latin face; both named: as named.
    expect(chalkLeeSpanFontFamily("Kaiti SC, KaiTi, STKaiti, serif")).toBe(`${LATIN}, Kaiti SC, KaiTi, STKaiti, serif`);
    expect(chalkLeeSpanFontFamily("Arial, Kaiti SC, serif")).toBe("Arial, Kaiti SC, serif");
    // 微软雅黑 the teacher picks sets Chinese alone too, as in Word, whatever letters it has.
    expect(chalkLeeSpanFontFamily("Microsoft YaHei, sans-serif")).toBe(`${LATIN}, Microsoft YaHei, sans-serif`);
  });

  it("sets each script in the faces chosen for it, the other in the faces given", () => {
    expect(chalkLeeChosenFamilies(["Kaiti SC", "serif"], ["Arial"], ["Songti SC"])).toEqual(["Arial", "Kaiti SC", "serif"]);
    expect(chalkLeeChosenFamilies(["Georgia", "serif"], ["Arial"], ["Songti SC"])).toEqual(["Georgia", "Songti SC", "serif"]);
    expect(chalkLeeChosenFamilies(["PingFang SC"], ["Times New Roman"], [])).toEqual(["Times New Roman", "PingFang SC"]);
    expect(chalkLeeChosenFamilies(["Georgia", "Kaiti SC"], ["Arial"], ["Songti SC"])).toEqual(["Georgia", "Kaiti SC"]);
  });

  it("reads the parts of a font shorthand", () => {
    const value = 'italic bold 12pt/1.6 "Songti SC", serif';
    const parts = chalkLeeFontShorthandParts(value)!;
    expect(parts).toMatchObject({ before: ["italic", "bold"], size: "12pt", lineHeight: "1.6" });
    expect(value.slice(parts.familyStart).trim()).toBe('"Songti SC", serif');
    expect(chalkLeeFontShorthandParts("caption")).toBeNull();
  });

  it("gives a list of faces the Latin faces in front", () => {
    expect(chalkLeeFamiliesWithLatin(["Songti SC", "SimSun"], ["Times New Roman"])).toEqual(["Times New Roman", "Songti SC", "SimSun"]);
    expect(chalkLeeFamiliesWithLatin(["Arial"], ["Times New Roman"])).toEqual(["Arial"]);
  });
});
