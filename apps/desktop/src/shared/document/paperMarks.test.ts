import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, chalkLeePageDecorationIssues, type ChalkLeePageDecoration } from "@chalklee/format";
import { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS } from "./layouts";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { CHALKLEE_SEAL_STANDARD, chalkLeePaperDecorationShows, chalkLeePaperMarks, chalkLeePaperMarksRedrawn, chalkLeeSealOf, chalkLeeWithPaperMarks, chalkLeeWithSeal } from "./paperMarks";
import { patchAgentDesign } from "../agent/design";
import { chalkLeePageDecorationCss } from "../../renderer/src/editor/printRoot";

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

  it("keep a seal's look, fields, colour and pages through saving, a new page and turning it on again", () => {
    const seal = { look: "notice" as const, fields: ["姓名", "座位号", "准考证号"], color: "#B42318", pages: "odd" as const };
    const marked = chalkLeeWithSeal([strip], page, seal);
    expect(chalkLeePageDecorationIssues(marked)).toEqual([]);
    expect(chalkLeeSealOf(marked)).toEqual({ ...seal, color: "#b42318" });
    const drawn = marked.find(item => item.place === "left")!;
    expect(drawn.pages).toBe("odd");
    expect(drawn.svg).toContain("准考证号");
    expect([..."密封线内不要答题"].every(word => drawn.svg.includes(`>${word}</text>`))).toBe(true);
    const archived = JSON.parse(JSON.stringify(marked));
    const wider = { ...page, marginsPt: { ...page.marginsPt, left: 60 } };
    expect(chalkLeeSealOf(chalkLeePaperMarksRedrawn(archived, wider))).toEqual(chalkLeeSealOf(marked));
    expect(chalkLeeSealOf(chalkLeeWithPaperMarks(marked, page, { seal: true }))).toEqual(chalkLeeSealOf(marked));
    // Only what is asked changes, and what cannot be drawn is left as it was.
    expect(chalkLeeSealOf(chalkLeeWithSeal(marked, page, { look: "solid", color: "red", fields: ["", "班 级", "班级"] })))
      .toEqual({ ...seal, look: "solid", color: "#b42318", fields: ["班级"] });
  });

  it("reads a seal drawn before it had settings as the standard one", () => {
    const old: ChalkLeePageDecoration = { place: "left", pages: "first", svg: '<svg id="chalklee-seal" viewBox="0 0 46 700"><path d="M0 35H700"/></svg>' };
    expect(chalkLeeSealOf([old])).toEqual(CHALKLEE_SEAL_STANDARD);
    expect(chalkLeeSealOf([strip])).toBeNull();
  });

  it("prints a seal on the odd pages of questions after a cover", () => {
    const document = createEmptyChalkLeeDocument("期中");
    document.appearance.pageDecorations = chalkLeeWithSeal(undefined, page, { pages: "odd" });
    const css = chalkLeePageDecorationCss(document, 1);
    // The cover is the first sheet, so the first page of questions is a left-hand one.
    expect(css).toMatch(/@page :left \{ @left-middle \{ content: url/);
    expect(css).toMatch(/@page :right \{ @left-middle \{ content: none/);
    expect(chalkLeePageDecorationCss(document, 0)).toMatch(/@page :right \{ @left-middle \{ content: url/);
  });

  it("are set by ChalkLee AI as described, keeping what it does not describe", () => {
    let document = patchAgentDesign(createEmptyChalkLeeDocument("期中"), { sealLine: { look: "binding", fields: ["班级", "姓名"] } });
    expect(chalkLeeSealOf(document.appearance.pageDecorations)).toMatchObject({ look: "binding", fields: ["班级", "姓名"], pages: "first" });
    document = patchAgentDesign(document, { sealLine: { pages: "all" } });
    expect(chalkLeeSealOf(document.appearance.pageDecorations)).toMatchObject({ look: "binding", fields: ["班级", "姓名"], pages: "all" });
    document = patchAgentDesign(document, { sealLine: false });
    expect(chalkLeeSealOf(document.appearance.pageDecorations)).toBeNull();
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
