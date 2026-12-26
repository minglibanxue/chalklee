import { describe, expect, it } from "vitest";
import { CHALKLEE_PAGE_DECORATION_LIMIT, CHALKLEE_STANDARD_APPEARANCE, chalkLeePageDecorationIssues, chalkLeePageSize, type ChalkLeePageDecoration } from "@chalklee/format";
import { CHALKLEE_DECORATION_PRESETS, CHALKLEE_NOTE_MARGIN_PT, chalkLeeDecorationPresetMirrored, chalkLeeDecorationPresetOf, chalkLeeDecorationPresetSettings, chalkLeeDecorationPresetsReplaced, chalkLeePageWithDecorationPreset } from "./decorationPresets";
import { chalkLeeWithPageDecoration } from "./pagePictures";
import { CHALKLEE_PALETTES, chalkLeeDocumentInPalette, chalkLeeLookPalette } from "./palettes";
import { chalkLeePaperMarksRedrawn } from "./paperMarks";
import { createEmptyChalkLeeDocument } from "./newDocument";

const page = CHALKLEE_STANDARD_APPEARANCE.page;
const [sky, navy] = [CHALKLEE_PALETTES[0], CHALKLEE_PALETTES[1]];
const chalkLeeWithDecorationPreset = (...args: Parameters<typeof chalkLeePageWithDecorationPreset>) => chalkLeePageWithDecorationPreset(...args).decorations;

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

  it("fills the outer margin with notes, widening it while the body keeps its columns, and gives it back", () => {
    const { width } = chalkLeePageSize(page);
    const added = chalkLeePageWithDecorationPreset([], page, "note-lines", sky);
    expect(added.page.marginsPt).toEqual({ ...page.marginsPt, right: CHALKLEE_NOTE_MARGIN_PT });
    const xs = [...added.decorations[0].svg.matchAll(/[MH]([\d.]+)/g)].map(match => Number(match[1]));
    expect(Math.min(...xs)).toBeGreaterThan(width - CHALKLEE_NOTE_MARGIN_PT);
    expect(Math.max(...xs)).toBeLessThan(width);
    // Squares take the lines' place, and through a new paper still give back the margin the lines widened.
    const squares = chalkLeePageWithDecorationPreset(chalkLeePaperMarksRedrawn(added.decorations, added.page), added.page, "note-squares", sky);
    expect(squares.page).toBe(added.page);
    expect(squares.decorations.map(chalkLeeDecorationPresetOf)).toEqual(["note-squares"]);
    expect(chalkLeePageWithDecorationPreset(squares.decorations, squares.page, "note-squares", sky)).toEqual({ page, decorations: [] });
    // A margin changed since, or wide enough already, stays as it is.
    const changed = { ...added.page, marginsPt: { ...added.page.marginsPt, right: 90 } };
    expect(chalkLeePageWithDecorationPreset(chalkLeePaperMarksRedrawn(added.decorations, changed), changed, "note-lines", sky).page).toBe(changed);
    const wide = { ...page, marginsPt: { ...page.marginsPt, right: 150 } }, own = chalkLeePageWithDecorationPreset([], wide, "note-lines", sky);
    expect(own.page).toBe(wide);
    expect(chalkLeePageWithDecorationPreset(own.decorations, wide, "note-lines", sky).page).toBe(wide);
    // Where the body would lose a column it is drawn in the margin there is.
    const five = { ...page, columnCount: 5 };
    expect(chalkLeePageWithDecorationPreset([], five, "note-squares", sky).page).toBe(five);
  });

  it("puts one drawn where others are in their place, and lets those in different places go together", () => {
    const ids = (decorations: readonly ChalkLeePageDecoration[]) => decorations.map(chalkLeeDecorationPresetOf);
    const workbook = chalkLeePageWithDecorationPreset(chalkLeeWithDecorationPreset([], page, "header-band", sky), page, "note-squares", sky);
    expect(ids(workbook.decorations)).toEqual(["header-band", "note-squares"]);
    // A band along the top would lie over the header band: it takes the header band's place, the note column stays.
    expect(chalkLeeDecorationPresetsReplaced(workbook.decorations, "band")).toEqual(["header-band"]);
    const banded = chalkLeePageWithDecorationPreset(workbook.decorations, workbook.page, "band", sky);
    expect([ids(banded.decorations), banded.page]).toEqual([["band", "note-squares"], workbook.page]);
    expect(ids(chalkLeeWithDecorationPreset(workbook.decorations, workbook.page, "header-tab", sky))).toEqual(["header-tab", "note-squares"]);
    // One corner pattern at a time; a frame takes the note column off too, and gives back the margin it widened.
    expect(ids(chalkLeeWithDecorationPreset(chalkLeeWithDecorationPreset([], page, "flowers", sky), page, "stars", sky))).toEqual(["stars"]);
    expect(chalkLeePageWithDecorationPreset(workbook.decorations, workbook.page, "frame", sky)).toMatchObject({ page, decorations: [expect.anything()] });
    // Dotted paper goes under the rest, beside the header band.
    expect(ids(chalkLeeWithDecorationPreset(workbook.decorations.slice(0, 1), page, "dot-grid", sky))).toEqual(["dot-grid", "header-band"]);
    expect(chalkLeeDecorationPresetsReplaced(workbook.decorations, "dot-grid")).toEqual(["note-squares"]);
    // On a page as full as it can be, one that takes another's place still goes on.
    const full = [...workbook.decorations, ...Array.from({ length: CHALKLEE_PAGE_DECORATION_LIMIT - 2 }, (): ChalkLeePageDecoration => ({ place: "left", svg: "<svg/>" }))];
    expect(ids(chalkLeeWithDecorationPreset(full, workbook.page, "band", sky)).slice(0, 2)).toEqual(["band", "note-squares"]);
    expect(chalkLeeWithDecorationPreset(full, workbook.page, "side", sky)).toEqual(full);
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
    expect(chalkLeeDecorationPresetSettings(drawn)).toEqual({ opacity: 1, pages: "all", color: sky.primary.strong });
    const [lighter] = chalkLeeWithPageDecoration([drawn], page, 0, { opacity: .3, pages: "even", color: "#c25e00" });
    expect(chalkLeeDecorationPresetSettings(lighter)).toEqual({ opacity: .3, pages: "even", color: "#c25e00" });
    expect(lighter.svg).toContain('<g opacity="0.3">');
    expect(chalkLeePageDecorationIssues([lighter])).toEqual([]);
    const [redrawn] = chalkLeePaperMarksRedrawn([lighter], { ...page, size: "A3" });
    expect(chalkLeeDecorationPresetSettings(redrawn)).toEqual({ opacity: .3, pages: "even", color: "#c25e00" });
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
