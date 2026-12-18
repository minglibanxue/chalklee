import { describe, expect, it, vi } from "vitest";
import type { ImportImage, ImportUnit } from "../../shared/conversion/types";
import type { ImportBox, ImportTranscript } from "./transcript";

const shown = vi.hoisted(() => ({ boxes: [] as number[][] }));
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => ({ getSize: () => ({ width: 1000, height: 1000 }), toBitmap: () => {
  const pixels = Buffer.alloc(1000 * 1000 * 4, 255);
  for (const [x, y, width, height] of shown.boxes) for (let row = y; row < y + height; row++) pixels.fill(Buffer.from([0, 0, 0, 255]), (row * 1000 + x) * 4, (row * 1000 + x + width) * 4);
  return pixels;
} }) } }));
const { drawingsOfFigures, usePdfDrawings } = await import("./pdfDrawingFigures");
const { completePdfFigureStrokes, inspectPdfTranscriptFigures, trimOptionLetters } = await import("./pdfFigureFidelity");

const drawing = (id: string, pageBounds: ImportBox): ImportImage => ({ id: `pdf_image_3_drawing_${id}`, dataUrl: `data:image/png;base64,${id}`, widthPt: 100, heightPt: 80, pageBounds });
// Figures 17 and 18 of a paper reach into each other: no rectangle has all of one and nothing of the other.
const left = drawing("1", [61, 121, 216, 101]), right = drawing("2", [251, 125, 240, 96]);

describe("which object a figure's crop stands for", () => {
  it("is the one that fills it, also where its neighbour reaches into the crop", () => {
    const found = drawingsOfFigures([{ id: "a", bounds: [58, 118, 230, 108] }, { id: "b", bounds: [245, 120, 250, 106] }], [left, right]);
    expect([...found].map(([id, image]) => [id, image.id])).toEqual(expect.arrayContaining([["a", left.id], ["b", right.id]]));
  });

  it("is none for a crop with two in it, a crop of something else, or a small formula in a large crop", () => {
    expect(drawingsOfFigures([{ id: "a", bounds: [55, 115, 445, 115] }], [left, right]).size).toBe(0);
    expect(drawingsOfFigures([{ id: "a", bounds: [600, 600, 200, 200] }], [left, right]).size).toBe(0);
    expect(drawingsOfFigures([{ id: "a", bounds: [100, 100, 400, 300] }], [drawing("3", [120, 120, 90, 40])]).size).toBe(0);
  });

  it("is used for one figure only, the one it fits best", () => {
    const found = drawingsOfFigures([{ id: "a", bounds: [40, 110, 260, 130] }, { id: "b", bounds: [60, 120, 218, 103] }], [left]);
    expect([...found.keys()]).toEqual(["b"]);
  });
});

describe("figures drawn as objects", () => {
  const strokes = [[65, 125, 200, 3], [265, 130, 3, 80]], neighbour = [[258, 180, 220, 3]];
  function use(options: { shown?: number[][]; lines?: { text: string; box: ImportBox }[]; crop?: ImportBox; assetId?: string; figure?: object; repaired?: boolean } = {}) {
    shown.boxes = [...strokes, ...neighbour, ...options.shown ?? []];
    const unit = { id: "page_3", label: "第3页", page: 3, blocks: [], images: [{ id: "page_3", dataUrl: "data:image/png;base64,eA==", widthPt: 513, heightPt: 726 }, drawing("embedded", [700, 700, 100, 100])],
      drawings: [left, right], pdfText: { candidate: true, reason: "", blocks: [], omittedMargins: [], lines: (options.lines ?? []).map((line, index) => ({ ref: `l${index}`, ...line })) } } as unknown as ImportUnit;
    const transcript: ImportTranscript = { markdown: "17. 如图\n[[figure_1]]", uncertainties: [], warnings: [],
      figures: [{ id: "figure_1", alt: "题图", questionNumber: "17", ...(options.assetId ? { assetId: options.assetId } : { crop: options.crop ?? [58, 118, 230, 108] }), ...options.figure }] };
    return { figure: usePdfDrawings(transcript, unit, options.repaired).figures[0], unit };
  }

  it("take the place of their crops", () => {
    const { figure, unit } = use();
    expect(figure).toEqual({ id: "figure_1", alt: "题图", questionNumber: "17", assetId: left.id });
    expect(unit.images.map(image => image.id)).toContain(left.id);
    expect(unit.images.map(image => image.id)).not.toContain(right.id);
  });

  it("take it also beside a line of words and a caption, which are no part of them", () => {
    expect(use({ shown: [[70, 121, 100, 3]], lines: [{ text: "则∠BGF=____°．", box: [60, 112, 300, 14] }] }).figure.assetId).toBe(left.id);
    expect(use({ lines: [{ text: "第17题图", box: [120, 226, 60, 10] }], crop: [58, 118, 230, 120] }).figure.assetId).toBe(left.id);
  });

  it("leave a crop alone that has a point's letter set as text, or strokes that no object has", () => {
    expect(use({ lines: [{ text: "P", box: [100, 228, 8, 10] }], crop: [58, 118, 230, 125] }).figure.crop).toEqual([58, 118, 230, 125]);
    expect(use({ shown: [[100, 230, 40, 3]], crop: [58, 118, 230, 125] }).figure.assetId).toBeUndefined();
  });

  it("are used again for a repaired crop that holds all of them, not for one that had a part taken off", () => {
    expect(use({ crop: [61, 121, 216, 101], repaired: true }).figure.assetId).toBe(left.id);
    expect(use({ crop: [61, 121, 216, 85], repaired: true }).figure.assetId).toBeUndefined();
    expect(use({ crop: [61, 121, 216, 85] }).figure.assetId).toBe(left.id);
  });

  it("leave what a repair erased, and an option's letter masked inside them, as they are", () => {
    expect(use({ figure: { eraseInk: [[260, 181]] } }).figure).toMatchObject({ crop: [58, 118, 230, 108], eraseInk: [[260, 181]] });
    expect(use({ figure: { optionLabel: "A", prefixMask: [62, 190, 10, 10] } }).figure.assetId).toBeUndefined();
    // Outside the object, the letter is not in it.
    expect(use({ figure: { optionLabel: "A", prefixMask: [58, 118, 2, 2] } }).figure).toEqual({ id: "figure_1", alt: "题图", questionNumber: "17", optionLabel: "A", assetId: left.id });
  });

  it("have no edge a neighbour's stroke could be cut at, and are never made a crop for one", () => {
    const { unit } = use();
    const transcript = (figure: object): ImportTranscript => ({ markdown: "[[figure_1]]", uncertainties: [], warnings: [], figures: [{ id: "figure_1", alt: "题图", ...figure }] });
    expect(inspectPdfTranscriptFigures(transcript({ crop: left.pageBounds }), unit)).toMatchObject([{ id: "figure_1" }]);
    expect(inspectPdfTranscriptFigures(transcript({ assetId: left.id }), unit)).toEqual([]);
    // A short one, which a crop is made larger for.
    shown.boxes = [...strokes, [270, 150, 14, 3]];
    expect(completePdfFigureStrokes(transcript({ crop: left.pageBounds }), unit).figures[0].crop).not.toEqual(left.pageBounds);
    expect(completePdfFigureStrokes(transcript({ assetId: left.id }), unit).figures[0]).toEqual({ id: "figure_1", alt: "题图", assetId: left.id });
  });

  it("are not used inside another figure's rectangle, where they would be taken for its copy", () => {
    shown.boxes = strokes;
    const unit = { id: "page_3", page: 3, blocks: [], images: [{ id: "page_3", dataUrl: "data:image/png;base64,eA==", widthPt: 513, heightPt: 726 }], drawings: [left] } as unknown as ImportUnit;
    const figures = [{ id: "figure_1", alt: "", crop: [58, 118, 230, 108] as ImportBox }, { id: "figure_2", alt: "", crop: [40, 60, 600, 400] as ImportBox }];
    expect(usePdfDrawings({ markdown: "", uncertainties: [], warnings: [], figures }, unit).figures).toEqual(figures);
  });

  it("leave a figure alone that is already a picture of the PDF, or is another one", () => {
    expect(use({ assetId: "pdf_image_3_drawing_embedded" }).figure.assetId).toBe("pdf_image_3_drawing_embedded");
    expect(use({ crop: [600, 300, 100, 100] }).figure.assetId).toBeUndefined();
  });
});

describe("an option's letter printed under its drawing", () => {
  const unit = { id: "page_2", page: 2, blocks: [], images: [{ id: "page_2", dataUrl: "data:image/png;base64,eA==", widthPt: 595, heightPt: 842 }] } as unknown as ImportUnit;
  // A drawing's frame with a letter, 14 pixels tall, 12 below it.
  const option = (x: number) => [[x, 100, 200, 2], [x, 238, 200, 2], [x, 100, 2, 140], [x + 198, 100, 2, 140], [x + 94, 252, 12, 14]];
  const figures = (labels: (string | undefined)[]) => labels.map((optionLabel, index) => ({ id: `figure_${index + 1}`, alt: "", crop: [40 + index * 240, 90, 220, 190] as ImportBox, questionNumber: "4", ...optionLabel ? { optionLabel } : {} }));
  const transcript = (labels: (string | undefined)[]): ImportTranscript => ({ markdown: "", uncertainties: [], warnings: [], figures: figures(labels) });

  it("is left out of each option's crop, where the question's options all have one", () => {
    shown.boxes = [...option(50), ...option(290)];
    const result = trimOptionLetters(transcript(["A", "B"]), unit).figures;
    // The crop ends halfway between the drawing (to row 240) and its letter (from row 252).
    expect(result.map(figure => figure.crop![3])).toEqual([156, 156]);
    expect(result.map(figure => [figure.crop![0], figure.crop![1], figure.crop![2]])).toEqual([[40, 90, 220], [280, 90, 220]]);
  });

  it("stays where it may be the drawing's own: one option alone, or figures that are no options", () => {
    shown.boxes = [...option(50), ...option(290)];
    expect(trimOptionLetters(transcript(["A", undefined]), unit).figures).toEqual(figures(["A", undefined]));
    expect(trimOptionLetters(transcript([undefined, undefined]), unit).figures).toEqual(figures([undefined, undefined]));
  });
});
