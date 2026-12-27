import { describe, expect, it, vi } from "vitest";
vi.mock("pdfjs-dist", () => ({ OPS: Object.fromEntries([
  "save", "restore", "transform", "setFillRGBColor", "setTextRenderingMode", "beginText", "endText", "setTextMatrix", "moveText",
  "setLeadingMoveText", "nextLine", "setLeading", "setTextRise", "showText", "showSpacedText", "setFont",
  "setGState", "constructPath", "stroke", "fill", "eoFill", "fillStroke", "eoFillStroke", "closeStroke", "closeFillStroke", "closeEOFillStroke", "endPath"
].map((name, index) => [name, index + 1])) }));
import { OPS } from "pdfjs-dist";
import type { PDFPageProxy, TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
import { withoutHiddenText, type DrawnPage } from "./pdfHiddenText";
import { pdfNativeGeometry } from "./pdfNativeText";

// A page 100 by 100 points drawn at 2 pixels a point, white, with the page's y running up as in a PDF.
const W = 200, H = 200;
function drawn(paint: (x: number, y: number) => [number, number, number] | undefined = () => undefined): DrawnPage {
  const pixels = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const colour = paint(x, y);
    if (colour) pixels.set([...colour, 255], (y * W + x) * 4);
  }
  return { pixels, width: W, height: H, toPixels: (x, y) => [x * 2, (100 - y) * 2] };
}
const words = (str: string, x: number, y: number, width: number, size = 10, hasEOL = false): TextItem =>
  ({ str, dir: "ltr", transform: [size, 0, 0, size, x, y], width, height: size, fontName: "f", hasEOL });
const page = (...items: TextItem[]): TextContent => ({ items, styles: {}, lang: null });
const read = (content: TextContent) => content.items.map(item => "str" in item ? item.str : "");
const CODE = "{#{QQABAYq4xgiYgBTACZ6KEUWwCUuYsoOhJIgMwQAYOAxKSBFAFAA=}#}";

describe("words set in white or invisibly that leave no mark", () => {
  it("leaves out a code in white type in a corner, each line still ending where it did", () => {
    // "答案" is printed in black: 20–40 points across, its type 50–60 points up.
    const printed = drawn((x, y) => x >= 44 && x < 76 && y >= 82 && y < 98 ? [0, 0, 0] : undefined);
    const result = withoutHiddenText(page(words("答案", 20, 50, 20, 10, true), words(CODE, 0, 0, 60, 5, true)), [[0, 0]], printed);
    expect(read(result)).toEqual(["答案", ""]);
    expect(result.items[1]).toMatchObject({ hasEOL: true, width: 0 });
  });

  it("keeps words in black the page does not draw, as a symbol in a font the renderer lacks", () => {
    const content = page(words("∵", 20, 50, 10));
    expect(withoutHiddenText(content, [[0, 0]], drawn())).toBe(content);
  });

  it("keeps white words on a coloured band, which show", () => {
    const band = drawn((x, y) => y >= 80 && y < 100 ? (x >= 50 && x < 60 ? [255, 255, 255] : [30, 90, 200]) : undefined);
    expect(read(withoutHiddenText(page(words("一、选择题", 20, 50, 30)), [[20, 50]], band))).toEqual(["一、选择题"]);
  });

  it("leaves out white words off the paper or under a plain shape, and keeps those whose length is not known", () => {
    const covered = drawn((x, y) => y >= 60 && y < 120 ? [240, 240, 240] : undefined);
    const content = page(words("页外", 150, 50, 20), words("盖住的答案", 20, 50, 40), words("不知多宽", 20, 20, 0));
    expect(read(withoutHiddenText(content, [[150, 50], [20, 50], [20, 20]], covered))).toEqual(["", "", "不知多宽"]);
  });

  it("returns the page's text as it was when nothing is set in white", () => {
    const content = page(words(CODE, 0, 0, 60, 5));
    expect(withoutHiddenText(content, [], drawn())).toBe(content);
    expect(withoutHiddenText(content, undefined, drawn())).toBe(content);
  });
});

describe("where words in white or drawn invisibly begin", () => {
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
  const pageOf = (ops: [keyof typeof OPS, unknown[]?][]) => ({
    getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600, height: 800 }),
    getOperatorList: async () => ({ fnArray: ops.map(([name]) => OPS[name]), argsArray: ops.map(([, args]) => args ?? []) })
  }) as unknown as PDFPageProxy;

  it("follows the text position as words are placed, moved and set on new lines, within saved states and transforms", async () => {
    const found = await pdfNativeGeometry(pageOf([
      ["beginText"], ["setTextMatrix", [1, 0, 0, 1, 50, 700]], ["showText", [[]]], ["endText"],
      ["save"], ["setFillRGBColor", ["#ffffff"]], ["beginText"], ["setTextMatrix", [5, 0, 0, 5, 0, 0]], ["showText", [[]]],
      // After words are shown the position has moved on by their width, which is not worked out: the next run is not placed.
      ["showText", [[]]],
      ["moveText", [10, 2]], ["showText", [[]]],
      ["setLeadingMoveText", [0, -4]], ["nextLine"], ["setTextRise", [1]], ["showText", [[]]], ["endText"],
      ["transform", [1, 0, 0, 1, 100, 100]], ["beginText"], ["showText", [[]]], ["endText"],
      ["restore"],
      ["beginText"], ["setTextRenderingMode", [3]], ["setTextMatrix", [1, 0, 0, 1, 30, 40]], ["showText", [[]]], ["endText"]
    ]));
    // The matrix is moved in its own units: 10 and 2 at five times are 50 and 10 on the page. The rise stays set for
    // later text until the state is restored.
    expect(found.hiddenText).toEqual([[0, 0], [50, 10], [50, -30 + 5], [100, 101], [30, 40]]);
    expect(found.invisibleText).toBe(true);
  });

  it("ignores transparent paths without losing visible fills or later strokes", async () => {
    const box = [null, [100, 100, 160, 150]];
    const found = await pdfNativeGeometry(pageOf([
      ["save"], ["setGState", [[["CA", 0], ["ca", .5]]]], ["constructPath", [OPS.stroke, ...box]],
      ["constructPath", [OPS.stroke, null, [20, 30, 80, 30]]], ["constructPath", [OPS.fill, null, [10, 10, 40, 40]]], ["restore"],
      ["constructPath", [OPS.stroke, null, [200, 100, 260, 150]]]
    ]));
    expect(found.paths).toEqual([[10, 760, 30, 30], [200, 650, 60, 50]]);
    expect(found.rules).toEqual([]);
  });
});
