import { OPS } from "pdfjs-dist";
import { describe, expect, it, vi } from "vitest";
import { pdfFontName, readPageDrawing } from "./pdfMeasure";

vi.mock("pdfjs-dist", async () => {
  const names = ["save", "restore", "transform", "constructPath", "clip", "eoClip", "endPath", "stroke", "closeStroke", "fill", "eoFill", "fillStroke", "eoFillStroke", "closeFillStroke", "closeEOFillStroke", "shadingFill",
    "paintFormXObjectBegin", "paintFormXObjectEnd", "setGState", "setLineWidth", "setFillRGBColor", "setStrokeRGBColor", "setFillColorN", "setStrokeColorN", "paintImageXObject", "paintInlineImageXObject", "paintImageMaskXObject",
    "paintSolidColorImageMask", "beginText", "setFont", "setCharSpacing", "setWordSpacing", "setHScale", "setLeading", "setTextRise", "setTextRenderingMode", "setTextMatrix", "moveText", "setLeadingMoveText", "nextLine",
    "showText", "showSpacedText", "nextLineShowText", "nextLineSetSpacingShowText"];
  return { OPS: Object.fromEntries(names.map((name, index) => [name, index + 1])) };
});

const read = (...steps: [number, unknown[]?][]) => readPageDrawing({ fnArray: steps.map(([op]) => op), argsArray: steps.map(([, args]) => args ?? null) }, { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] },
  { font: () => ({ name: "ABCDEF+SimHei", fontMatrix: [.001, 0, 0, .001, 0, 0] }), shading: () => ["RadialAxial", "axial", null, [[0, "#ED9043"], [1, "#ffffff"]]] });
const glyphs = (text: string) => [...text].map(unicode => ({ unicode, width: 1000 }));

describe("a page read from its drawing steps", () => {
  it("gives words where they are, at the size and in the colour they show", () => {
    const { runs } = read([OPS.setFillRGBColor, ["#ff0000"]], [OPS.setGState, [[["ca", .5]]]], [OPS.transform, [.5, 0, 0, .5, 0, 0]], [OPS.beginText], [OPS.setFont, ["f1", 20]], [OPS.setTextMatrix, [[1, 0, 0, 1, 200, 1000]]],
      [OPS.showText, [glyphs("解析")]], [OPS.showText, [glyphs("略")]]);
    expect(runs).toEqual([expect.objectContaining({ text: "解析", x: 100, right: 120, y: 300, size: 10, font: "SimHei", color: "#ff8080" }), expect.objectContaining({ text: "略", x: 120, right: 130 })]);
  });

  it("leaves out words a clip hides or that are drawn invisibly", () => {
    const at = (x: number): [number, unknown[]] => [OPS.setTextMatrix, [[1, 0, 0, 1, x, 700]]];
    const { runs } = read([OPS.setFont, ["f1", 10]], [OPS.save], [OPS.clip], [OPS.constructPath, [OPS.endPath, [], [0, 0, 100, 800]]], [OPS.beginText], at(20), [OPS.showText, [glyphs("见")]], at(200), [OPS.showText, [glyphs("隐")]], [OPS.restore],
      [OPS.beginText], at(200), [OPS.showText, [glyphs("外")]], [OPS.setTextRenderingMode, [3]], at(300), [OPS.showText, [glyphs("无")]]);
    expect(runs.map(run => run.text)).toEqual(["见", "外"]);
  });

  it("gives shapes with their line, gradient and place inside a form, and pictures", () => {
    const { shapes } = read([OPS.setFillColorN, ["Shading", "p1"]], [OPS.constructPath, [OPS.fill, [], [10, 700, 110, 720]]], [OPS.paintFormXObjectBegin, [[2, 0, 0, 2, 50, 60], null]], [OPS.setStrokeRGBColor, ["#22a2c3"]], [OPS.setLineWidth, [.5]],
      [OPS.constructPath, [OPS.stroke, [], [0, 0, 30, 10]]], [OPS.paintFormXObjectEnd], [OPS.transform, [40, 0, 0, 30, 500, 100]], [OPS.paintImageXObject, ["i"]]);
    expect(shapes).toEqual([{ box: [10, 80, 110, 100], fill: { color: "#ed9043", gradient: ["#ed9043", "#ffffff"] } }, { box: [50, 720, 110, 740], stroke: { color: "#22a2c3" }, lineWidth: 1 }, { box: [500, 670, 540, 700], picture: true }]);
  });

  it("reads a Chinese font name some PDFs keep in GBK", () => { expect(pdfFontName("FKGOBL+Î¢ÈíÑÅºÚ")).toBe("微软雅黑"); });
});
