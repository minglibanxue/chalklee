import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, chalkLeePageDecorationIssues, type ChalkLeePageDecoration } from "@chalklee/format";
import { chalkLeeDecorationItems, chalkLeeDecorationOnEvenPage, chalkLeeDrawingSettings } from "./pageDrawings";
import { chalkLeeWithPageDecoration } from "./pagePictures";
import { chalkLeePageWithDecorationPreset } from "./decorationPresets";
import { CHALKLEE_PALETTES } from "./palettes";

const page = { ...CHALKLEE_STANDARD_APPEARANCE.page, differentOddEven: true };
const drawing = (pages: ChalkLeePageDecoration["pages"], x: number, place: ChalkLeePageDecoration["place"] = "page", extra = ""): ChalkLeePageDecoration =>
  ({ place, ...(pages ? { pages } : {}), svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 800"><rect x="${x}" y="10" width="80" height="20" fill="#c25e00"/>${extra}</svg>` });

describe("what is drawn on the page", () => {
  it("lists a drawing for odd pages with its even one once, and any other apart", () => {
    const [preset] = chalkLeePageWithDecorationPreset([], page, "frame", CHALKLEE_PALETTES[0]).decorations;
    const all = [drawing("odd", 500), drawing("even", 20, "left"), preset, drawing("even", 20), drawing(undefined, 0)];
    expect(chalkLeeDecorationItems(all).map(({ kind, name, index, evenIndex }) => [kind, name, index, evenIndex])).toEqual([
      ["own", "图案1", 0, 3], ["own", "图案2", 1, null], ["preset", "页框", 2, null], ["own", "图案3", 4, null]
    ]);
  });

  it("changes and takes off both sides together, whichever of them is asked for", () => {
    const all = [drawing("odd", 500), drawing("even", 20)];
    const next = chalkLeeWithPageDecoration(all, page, 1, { color: "#0d74ce", opacity: .4, pages: "first" });
    expect(next.map(item => item.pages)).toEqual(["odd", "even"]);
    for (const item of next) expect(chalkLeeDrawingSettings(item)).toMatchObject({ color: "#0d74ce", opacity: .4 });
    expect(chalkLeePageDecorationIssues(next)).toEqual([]);
    expect(chalkLeeWithPageDecoration(next, page, 0, null)).toEqual([]);
  });

  it("turns one drawing over on even pages only when asked, never one with words", () => {
    const [turned] = chalkLeeWithPageDecoration([drawing(undefined, 500)], page, 0, { even: "mirror" });
    expect(chalkLeeDecorationOnEvenPage(drawing(undefined, 500))).toEqual(drawing(undefined, 500));
    expect(chalkLeeDecorationOnEvenPage(turned).svg).toContain('matrix(-1 0 0 1 600 0)');
    const [words] = chalkLeeWithPageDecoration([drawing(undefined, 500, "page", "<text>初中</text>")], page, 0, { even: "mirror" });
    expect(chalkLeeDecorationOnEvenPage(words)).toEqual(words);
  });

  it("puts a picture on the other side of even pages the right way up", () => {
    const image = `data:image/png;base64,${"iVBORw0KGgo".repeat(4)}`;
    const [picture] = chalkLeeWithPageDecoration([], page, null, { image, ratio: .5, x: .1, y: .1, size: .2, even: "across" });
    const at = (svg: string) => { const tag = /<image[^>]*>/.exec(svg)![0]; return Number(/ x="([-\d.]+)"/.exec(tag)![1]) + Number(/ width="([\d.]+)"/.exec(tag)![1]) / 2; };
    const width = Number(/viewBox="0 0 ([\d.]+)/.exec(picture.svg)![1]);
    expect(at(picture.svg) + at(chalkLeeDecorationOnEvenPage(picture).svg)).toBeCloseTo(width, 0);
  });
});
