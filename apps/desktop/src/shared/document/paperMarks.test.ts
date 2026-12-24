import { describe, expect, it } from "vitest";
import {
  CHALKLEE_STANDARD_APPEARANCE, chalkLeePageDecorationArea, chalkLeePageDecorationIssues, chalkLeePageSize, chalkLeeSchemaErrors, type ChalkLeePageDecoration
} from "@chalklee/format";
import { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS } from "./layouts";
import { createEmptyChalkLeeDocument } from "./newDocument";
import {
  CHALKLEE_SEAL_STANDARD, CHALKLEE_WATERMARK_IMAGE_MAX_LENGTH, chalkLeePaperDecorationShows, chalkLeePaperMarks, chalkLeePaperMarksRedrawn, chalkLeeSealOf, chalkLeeWatermarkOf,
  chalkLeeWithPaperMarks, chalkLeeWithSeal, chalkLeeWithWatermark, isChalkLeeWatermark
} from "./paperMarks";
import { patchAgentDesign } from "../agent/design";
import { chalkLeePageDecorationCss } from "../../renderer/src/editor/printRoot";

const page = CHALKLEE_STANDARD_APPEARANCE.page;
const strip: ChalkLeePageDecoration = { place: "right", svg: "<svg viewBox=\"0 0 54 700\"><rect width=\"8\" height=\"700\"/></svg>" };

describe("密封线 and 水印", () => {
  it("are drawn beside what else is on the page, and taken off alone", () => {
    const marked = chalkLeeWithPaperMarks([strip], page, { seal: true, watermark: " 育才中学 <初二> " });
    expect(marked).toHaveLength(3);
    expect(chalkLeePageDecorationIssues(marked)).toEqual([]);
    expect(chalkLeePaperMarks(marked)).toEqual({ seal: true, watermark: "育才中学 <初二>", watermarkImage: false });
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

  it("keep a watermark's words or picture, place, size, angle, depth, colour and pages through saving and a new page", () => {
    const words = chalkLeeWithWatermark([strip], page, { text: "育才中学", x: .8, y: .2, size: .6, angle: 0, opacity: .2, color: "#B91C1C", pages: "first" });
    expect(chalkLeePageDecorationIssues(words)).toEqual([]);
    const kept = { kind: "text", text: "育才中学", image: null, x: .8, y: .2, size: .6, angle: 0, opacity: .2, color: "#b91c1c", pages: "first" };
    expect(chalkLeeWatermarkOf(JSON.parse(JSON.stringify(words)))).toMatchObject(kept);
    const wide = { ...page, orientation: "landscape" as const };
    expect(chalkLeeWatermarkOf(chalkLeePaperMarksRedrawn(words, wide))).toMatchObject(kept);
    // Other words keep where and how it is drawn.
    expect(chalkLeeWatermarkOf(chalkLeeWithPaperMarks(words, page, { watermark: "内部资料" }))).toMatchObject({ ...kept, text: "内部资料" });

    const image = `data:image/webp;base64,${"A".repeat(400)}`;
    const picture = chalkLeeWithWatermark(words, page, { kind: "image", image, ratio: .5 });
    expect(chalkLeePageDecorationIssues(picture)).toEqual([]);
    // A picture has its own size and angle; the place, depth and pages stay.
    expect(chalkLeeWatermarkOf(picture)).toMatchObject({ kind: "image", image, ratio: .5, x: .8, y: .2, size: .5, angle: 0, opacity: .2, pages: "first" });
    expect(chalkLeePaperMarks(picture)).toEqual({ seal: false, watermark: "", watermarkImage: true });
    expect(chalkLeeWatermarkOf(chalkLeePaperMarksRedrawn(picture, wide))).toMatchObject({ kind: "image", image, x: .8, y: .2 });
    // Empty words take a picture off as well.
    expect(chalkLeeWithPaperMarks(picture, page, { watermark: "" })).toEqual([strip]);
  });

  it("tiles a watermark over the whole sheet and keeps it tiled through saving, a new page and a picture", () => {
    const one = chalkLeeWithWatermark([strip], page, { text: "内部资料", size: .8 });
    const tiled = chalkLeeWithWatermark(one, page, { tile: true, gap: .05 });
    expect(chalkLeePageDecorationIssues(tiled)).toEqual([]);
    const drawn = tiled.find(isChalkLeeWatermark)!;
    expect(drawn.place).toBe("page");
    expect(drawn.svg.match(/<use\b/g)!.length).toBeGreaterThan(8);
    // Tiling starts at its own size, and going back to one at the size of one.
    expect(chalkLeeWatermarkOf(JSON.parse(JSON.stringify(tiled)))).toMatchObject({ text: "内部资料", tile: true, gap: .05, size: .3 });
    expect(chalkLeeWatermarkOf(chalkLeeWithWatermark(tiled, page, { tile: false }))).toMatchObject({ tile: false, size: 1 });
    const wide = { ...page, orientation: "landscape" as const };
    expect(chalkLeeWatermarkOf(chalkLeePaperMarksRedrawn(tiled, wide))).toMatchObject({ tile: true, gap: .05 });
    // A picture stays tiled, and a large one is spaced out to fit in a drawing.
    const image = `data:image/webp;base64,${"A".repeat(CHALKLEE_WATERMARK_IMAGE_MAX_LENGTH - 30)}`;
    const picture = chalkLeeWithWatermark(tiled, { ...page, size: "A3" }, { kind: "image", image, ratio: 1, size: .05 });
    expect(chalkLeePageDecorationIssues(picture)).toEqual([]);
    expect(picture.find(isChalkLeeWatermark)!.svg.length).toBeLessThanOrEqual(60_000);
    expect(chalkLeeWatermarkOf(picture)).toMatchObject({ kind: "image", image, tile: true });
    expect(picture.find(isChalkLeeWatermark)!.svg.match(/<use\b/g)!.length).toBeGreaterThan(1);
  });

  it("takes only a small picture as a watermark", () => {
    expect(chalkLeeWithWatermark([], page, { kind: "image", image: `data:image/png;base64,${"A".repeat(CHALKLEE_WATERMARK_IMAGE_MAX_LENGTH)}`, ratio: 1 })).toEqual([]);
    expect(chalkLeeWithWatermark([], page, { kind: "image", image: "https://example.com/logo.png", ratio: 1 })).toEqual([]);
    expect(chalkLeeWithWatermark([], page, { kind: "image", image: "data:text/html;base64,PGI+", ratio: 1 })).toEqual([]);
  });

  it("reads a watermark drawn before it had settings as slanted words in the middle", () => {
    const old: ChalkLeePageDecoration = { place: "content", svg: `<svg id="chalklee-watermark" viewBox="0 0 481.89 697.89"><text x="240.94" y="348.94" transform="rotate(-32 240.94 348.94)" text-anchor="middle" dominant-baseline="middle" font-family="'PingFang SC', 'Microsoft YaHei', sans-serif" font-size="76" letter-spacing="9.12" fill="#8b8d98" fill-opacity=".13">育才 &amp; 中学</text></svg>` };
    expect(chalkLeeWatermarkOf([old])).toMatchObject({ kind: "text", text: "育才 & 中学", x: .5, y: .5, size: 1, angle: -32, opacity: .13, color: "#8b8d98", pages: "all" });
    expect(chalkLeePaperMarks([old])).toEqual({ seal: false, watermark: "育才 & 中学", watermarkImage: false });
  });

  it("draws a watermark moved into the header, a margin or the footer over the whole page, kept on the paper", () => {
    const body = chalkLeePageDecorationArea(page, "content"), sheet = chalkLeePageDecorationArea(page, "page");
    expect(sheet).toEqual({ x: 0, y: 0, ...chalkLeePageSize(page) });
    const [middle] = chalkLeeWithWatermark([], page, { text: "样卷" });
    expect(middle.place).toBe("content");
    const [header] = chalkLeeWithWatermark([], page, { text: "样卷", angle: 0, size: .4, y: -.02 });
    expect(header.place).toBe("page");
    expect(header.svg).toContain(`viewBox="0 0 ${Math.round(sheet.width * 10) / 10} ${Math.round(sheet.height * 10) / 10}"`);
    // Drawn where it was, from the body's corner: the words' centre is the body's left edge plus half its width.
    expect(header.svg).toContain(`x="${Math.round((body.x + body.width / 2) * 10) / 10}"`);
    expect(chalkLeeWatermarkOf([header])).toMatchObject({ y: -.02, angle: 0 });
    expect(chalkLeePageDecorationIssues([header])).toEqual([]);
    expect(chalkLeeSchemaErrors({ ...createEmptyChalkLeeDocument("期中测试"), appearance: { ...CHALKLEE_STANDARD_APPEARANCE, pageDecorations: [header] } })).toEqual([]);
    // Not past the paper's edge.
    const far = chalkLeeWatermarkOf(chalkLeeWithWatermark([], page, { text: "样卷", x: 3, y: -2 }))!;
    expect(far.x * body.width + body.x).toBeCloseTo(sheet.width, 0);
    expect(far.y * body.height + body.y).toBeCloseTo(0, 0);
    // Shown on the first page of questions as a body drawing is.
    const [first] = chalkLeeWithWatermark([], page, { text: "样卷", y: -.02, angle: 0, size: .4, pages: "first" });
    expect([1, 2, 3].filter(n => chalkLeePaperDecorationShows(first, n, 1))).toEqual([2]);
    // One kept to odd pages counts them from there too.
    const odd: ChalkLeePageDecoration = { ...header, pages: "odd" };
    expect(chalkLeePageDecorationIssues([odd])).toEqual([]);
    expect([1, 2, 3, 4].filter(n => chalkLeePaperDecorationShows(odd, n, 1))).toEqual([2, 4]);
  });

  it("puts a first-page watermark on the first page of questions, after a cover and contents", () => {
    const [watermark] = chalkLeeWithWatermark([], page, { text: "样卷", pages: "first" });
    for (const front of [0, 1, 2]) expect([1, 2, 3, 4].filter(n => chalkLeePaperDecorationShows(watermark, n, front))).toEqual([front + 1]);
  });

  it("are moved and faded by ChalkLee AI, which cannot start one without words", () => {
    const document = createEmptyChalkLeeDocument("期中测试");
    const started = patchAgentDesign(document, { watermark: "育才中学" });
    const moved = patchAgentDesign(started, { watermark: { x: 1, y: 1, opacity: .08, angle: 0 } });
    expect(chalkLeeWatermarkOf(moved.appearance.pageDecorations)).toMatchObject({ kind: "text", text: "育才中学", x: 1, y: 1, opacity: .08, angle: 0 });
    expect(() => patchAgentDesign(document, { watermark: { x: .2 } })).toThrow("text");
    expect(chalkLeeWatermarkOf(patchAgentDesign(document, { watermark: { text: "样卷", size: 9 } }).appearance.pageDecorations)).toMatchObject({ text: "样卷", size: 1.6 });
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
    expect(chalkLeePaperMarks(after.appearance.pageDecorations)).toEqual({ seal: true, watermark: "", watermarkImage: false });
    expect(after.appearance.pageDecorations).toHaveLength(1);
  });
});
