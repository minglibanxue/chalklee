import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, chalkLeePageDecorationIssues, type ChalkLeePageDecoration } from "@chalklee/format";
import { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS } from "./layouts";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { chalkLeePaperDecorationShows, chalkLeePaperMarks, chalkLeePaperMarksRedrawn, chalkLeeWithPaperMarks } from "./paperMarks";

const page = CHALKLEE_STANDARD_APPEARANCE.page;
const strip: ChalkLeePageDecoration = { place: "right", svg: "<svg viewBox=\"0 0 54 700\"><rect width=\"8\" height=\"700\"/></svg>" };

describe("密封线 and 水印", () => {
  it("are drawn beside what else is on the page, and taken off alone", () => {
    const marked = chalkLeeWithPaperMarks([strip], page, { seal: true, watermark: " 育才中学 <初二> " });
    expect(marked).toHaveLength(3);
    expect(chalkLeePageDecorationIssues(marked)).toEqual([]);
    expect(chalkLeePaperMarks(marked)).toEqual({ seal: true, watermark: "育才中学 <初二>" });
    expect(marked.find(item => item.place === "left")).toMatchObject({ pages: "first" });
    expect(chalkLeeWithPaperMarks(marked, page, { seal: false, watermark: "" })).toEqual([strip]);
  });

  it("shows the seal once after the cover and contents without shifting odd and even decorations", () => {
    const [seal] = chalkLeeWithPaperMarks(undefined, page, { seal: true });
    for (const front of [0, 1, 2]) {
      const sheets = [1, 2, 3, 4];
      expect(sheets.filter(n => chalkLeePaperDecorationShows(seal, n, front))).toEqual([front + 1]);
      expect(sheets.filter(n => chalkLeePaperDecorationShows({ ...strip, pages: "odd" }, n, front))).toEqual(front ? [3] : [1, 3]);
    }
  });

  it("stay inside a narrow margin", () => {
    const [seal] = chalkLeeWithPaperMarks(undefined, { ...page, marginsPt: { ...page.marginsPt, left: 30 } }, { seal: true });
    expect(Number(/viewBox="0 0 ([\d.]+)/.exec(seal.svg)![1])).toBe(46);
  });

  it("are drawn again when the page changes", () => {
    const marked = chalkLeeWithPaperMarks([strip], page, { seal: true, watermark: "育才中学" });
    const wide = { ...page, orientation: "landscape" as const };
    expect(chalkLeePaperMarksRedrawn(marked, wide)).toEqual(chalkLeeWithPaperMarks([strip], wide, { seal: true, watermark: "育才中学" }));
    expect(chalkLeePaperMarksRedrawn([strip], wide)).toEqual([strip]);
  });

  it("stay on the paper when its template changes", () => {
    const document = createEmptyChalkLeeDocument("期中测试");
    document.appearance.pageDecorations = chalkLeeWithPaperMarks([strip], page, { seal: true });
    const after = applyChalkLeeLayout(document, CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "斜标")!);
    expect(chalkLeePaperMarks(after.appearance.pageDecorations)).toEqual({ seal: true, watermark: "" });
    expect(after.appearance.pageDecorations).toHaveLength(1);
  });
});
