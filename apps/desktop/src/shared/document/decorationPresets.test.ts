import { describe, expect, it } from "vitest";
import { CHALKLEE_PAGE_DECORATION_LIMIT, CHALKLEE_STANDARD_APPEARANCE, chalkLeePageDecorationIssues, chalkLeePageSize, type ChalkLeePageDecoration } from "@chalklee/format";
import { CHALKLEE_DECORATION_PRESETS, chalkLeeDecorationPresetMirrored, chalkLeeDecorationPresetOf, chalkLeeDecorationPresetSettings, chalkLeeWithDecorationPreset } from "./decorationPresets";
import { chalkLeeWithPageDecoration } from "./pagePictures";
import { CHALKLEE_PALETTES, chalkLeeDocumentInPalette, chalkLeeLookPalette } from "./palettes";
import { chalkLeePaperMarksRedrawn } from "./paperMarks";
import { createEmptyChalkLeeDocument } from "./newDocument";

const page = CHALKLEE_STANDARD_APPEARANCE.page;
const [sky, navy] = [CHALKLEE_PALETTES[0], CHALKLEE_PALETTES[1]];

describe("built-in decorations", () => {
  it("adds each over the whole page in the palette's colours, and takes it off again", () => {
    for (const preset of CHALKLEE_DECORATION_PRESETS) {
      const [drawn] = chalkLeeWithDecorationPreset([], page, preset.id, sky);
      expect(drawn.place).toBe("page");
      expect(chalkLeeDecorationPresetOf(drawn)).toBe(preset.id);
      expect(drawn.svg).toContain(sky.primary.strong);
      expect(chalkLeePageDecorationIssues([drawn])).toEqual([]);
      expect(chalkLeeWithDecorationPreset([drawn], page, preset.id, sky)).toEqual([]);
    }
    const both = chalkLeeWithDecorationPreset(chalkLeeWithDecorationPreset([], page, "corners", sky), page, "waves", sky);
    expect(both.map(chalkLeeDecorationPresetOf)).toEqual(["corners", "waves"]);
    const full = Array.from({ length: CHALKLEE_PAGE_DECORATION_LIMIT }, (): ChalkLeePageDecoration => ({ place: "left", svg: "<svg/>" }));
    expect(chalkLeeWithDecorationPreset(full, page, "waves", sky)).toEqual(full);
  });

  it("faces the other way on a book's even pages, what was drawn by hand staying as written", () => {
    const [drawn] = chalkLeeWithDecorationPreset([], page, "side", sky);
    const mirrored = chalkLeeDecorationPresetMirrored(drawn);
    const { width } = chalkLeePageSize(page);
    expect(mirrored.svg).toContain(`<g transform="matrix(-1 0 0 1 ${Math.round(width * 10) / 10} 0)">`);
    expect(chalkLeeDecorationPresetOf(mirrored)).toBe("side");
    expect(chalkLeePageDecorationIssues([mirrored])).toEqual([]);
    const own: ChalkLeePageDecoration = { place: "page", svg: '<svg viewBox="0 0 100 100"><text x="10" y="20">第一章</text></svg>' };
    expect(chalkLeeDecorationPresetMirrored(own)).toBe(own);
  });

  it("keeps a depth and the pages it shows on, changed like a picture's, through a new paper", () => {
    const [drawn] = chalkLeeWithDecorationPreset([], page, "flows", sky);
    expect(chalkLeeDecorationPresetSettings(drawn)).toEqual({ opacity: 1, pages: "all" });
    const [lighter] = chalkLeeWithPageDecoration([drawn], page, 0, { opacity: .3, pages: "first" });
    expect(chalkLeeDecorationPresetSettings(lighter)).toEqual({ opacity: .3, pages: "first" });
    expect(lighter.svg).toContain('<g opacity="0.3">');
    expect(chalkLeePageDecorationIssues([lighter])).toEqual([]);
    const [redrawn] = chalkLeePaperMarksRedrawn([lighter], { ...page, size: "A3" });
    expect(chalkLeeDecorationPresetSettings(redrawn)).toEqual({ opacity: .3, pages: "first" });
    expect(chalkLeeWithPageDecoration([lighter], page, 0, null)).toEqual([]);
  });

  it("is drawn again to a new paper in its colours, and takes another palette's with the look", () => {
    const [drawn] = chalkLeeWithDecorationPreset([], page, "frame", navy);
    const a3 = { ...page, size: "A3" as const };
    const [redrawn] = chalkLeePaperMarksRedrawn([drawn], a3);
    const { width, height } = chalkLeePageSize(a3);
    expect(redrawn.svg).toContain(`width="${Math.round((width - 28) * 10) / 10}" height="${Math.round((height - 28) * 10) / 10}"`);
    expect(redrawn.svg).toContain(navy.primary.strong);
    const document = { ...createEmptyChalkLeeDocument("讲义"), appearance: { ...CHALKLEE_STANDARD_APPEARANCE, design: { css: `/* chalklee-palette: navy */\n:root { --design-primary: ${navy.primary.strong}; }` }, pageDecorations: [drawn] } };
    expect(chalkLeeLookPalette(document.appearance.design.css).id).toBe("navy");
    const green = CHALKLEE_PALETTES.find(palette => palette.id === "green")!;
    const recoloured = chalkLeeDocumentInPalette(document, green).appearance.pageDecorations![0];
    expect(recoloured.svg).toContain(green.primary.strong);
    expect(recoloured.svg).not.toContain(navy.primary.strong);
    // Drawn again afterwards, it keeps the colours it was given.
    expect(chalkLeePaperMarksRedrawn([recoloured], a3)[0].svg).toContain(green.primary.strong);
  });
});
