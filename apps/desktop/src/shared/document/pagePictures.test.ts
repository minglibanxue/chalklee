import { describe, expect, it } from "vitest";
import { CHALKLEE_PAGE_DECORATION_LIMIT, CHALKLEE_STANDARD_APPEARANCE, chalkLeePageDecorationIssues, chalkLeePageSize, chalkLeeSchemaErrors, type ChalkLeePageDecoration } from "@chalklee/format";
import { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS } from "./layouts";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { chalkLeePageDecorationsFull, chalkLeePagePictureBox, chalkLeePagePictureOf, chalkLeeWithPageDecoration } from "./pagePictures";
import { chalkLeePaperMarksRedrawn, chalkLeeWatermarkOf, chalkLeeWithPaperMarks } from "./paperMarks";
import { patchAgentDesign } from "../agent/design";

const page = CHALKLEE_STANDARD_APPEARANCE.page;
const image = `data:image/png;base64,${"iVBORw0KGgo".repeat(4)}`;
const drawn: ChalkLeePageDecoration = { place: "left", svg: "<svg viewBox=\"0 0 10 10\"><rect width=\"10\" height=\"10\"/></svg>" };

describe("装饰 pictures", () => {
  it("adds a picture over the whole page, moves, fades and takes it off, reading back what was set", () => {
    const added = chalkLeeWithPageDecoration([drawn], page, null, { image, ratio: .5 });
    expect(added).toHaveLength(2);
    expect(added[1].place).toBe("page");
    expect(chalkLeePagePictureOf(added[1])).toMatchObject({ image, ratio: .5, opacity: 1, pages: "all" });
    expect(chalkLeePagePictureOf(added[0])).toBeNull();
    const moved = chalkLeeWithPageDecoration(added, page, 1, { x: .1, y: .05, size: .2, opacity: .6, pages: "first" });
    expect(chalkLeePagePictureOf(moved[1])).toMatchObject({ x: .1, y: .05, size: .2, opacity: .6, pages: "first" });
    expect(moved[1].pages).toBe("first");
    expect(chalkLeePageDecorationIssues(moved)).toEqual([]);
    expect(chalkLeeSchemaErrors({ ...createEmptyChalkLeeDocument("讲义"), appearance: { ...CHALKLEE_STANDARD_APPEARANCE, pageDecorations: moved } })).toEqual([]);
    // Kept on the paper, and a drawing taken off by its place in the list, a template's as well.
    expect(chalkLeePagePictureOf(chalkLeeWithPageDecoration(moved, page, 1, { x: 4, y: -1 })[1])).toMatchObject({ x: 1, y: 0 });
    expect(chalkLeeWithPageDecoration(moved, page, 0, null)).toEqual([moved[1]]);
    // Not a picture: nothing to set, and nothing added without one.
    expect(chalkLeeWithPageDecoration(moved, page, 0, { x: .5 })).toEqual(moved);
    expect(chalkLeeWithPageDecoration(moved, page, null, { image: "data:text/html;base64,AAAA" })).toEqual(moved);
  });

  it("keeps its place on the sheet when the paper changes, and no more than a page can hold", () => {
    const [picture] = chalkLeeWithPageDecoration([], page, null, { image, ratio: 1, x: .9, y: .1 });
    const a3 = { ...page, size: "A3" as const };
    const [redrawn] = chalkLeePaperMarksRedrawn([picture], a3);
    const { width, height } = chalkLeePageSize(a3);
    expect(redrawn.svg).toContain(`viewBox="0 0 ${Math.round(width * 10) / 10} ${Math.round(height * 10) / 10}"`);
    expect(chalkLeePagePictureBox(a3, chalkLeePagePictureOf(redrawn)!)).toMatchObject({ x: width * .9, y: height * .1 });
    const full = Array.from({ length: CHALKLEE_PAGE_DECORATION_LIMIT }, () => drawn);
    expect(chalkLeePageDecorationsFull(full)).toBe(true);
    expect(chalkLeeWithPageDecoration(full, page, null, { image, ratio: 1 })).toEqual(full);
  });

  it("belongs to the look: taking another template takes its own, while the seal and watermark stay with the paper", () => {
    const [picture] = chalkLeeWithPageDecoration([], page, null, { image, ratio: 1 });
    const marks = chalkLeeWithPaperMarks([picture], page, { seal: true, watermark: "样卷" });
    const document = { ...createEmptyChalkLeeDocument("讲义"), appearance: { ...CHALKLEE_STANDARD_APPEARANCE, pageDecorations: marks } };
    const taken = applyChalkLeeLayout(document, CHALKLEE_BUILTIN_LAYOUTS[0]);
    expect(taken.appearance.pageDecorations?.some(item => chalkLeePagePictureOf(item))).toBe(false);
    expect(chalkLeeWatermarkOf(taken.appearance.pageDecorations)?.text).toBe("样卷");
  });

  it("is kept with the seal and watermark when ChalkLee AI redraws the page's decorations", () => {
    const [picture] = chalkLeeWithPageDecoration([], page, null, { image, ratio: 1 });
    const marks = chalkLeeWithPaperMarks([drawn, picture], page, { seal: true, watermark: "样卷" });
    const document = { ...createEmptyChalkLeeDocument("讲义"), appearance: { ...CHALKLEE_STANDARD_APPEARANCE, pageDecorations: marks } };
    const band: ChalkLeePageDecoration = { place: "page", svg: "<svg viewBox=\"0 0 10 10\"><rect width=\"10\" height=\"1\" fill=\"#3a5ccc\"/></svg>" };
    const next = patchAgentDesign(document, { pageDecorations: [band] });
    expect(next.appearance.pageDecorations?.[0]).toEqual(band);
    expect(next.appearance.pageDecorations?.slice(1)).toEqual(marks.slice(1));
    expect(patchAgentDesign(document, { pageDecorations: null }).appearance.pageDecorations).toEqual(marks.slice(1));
  });
});
