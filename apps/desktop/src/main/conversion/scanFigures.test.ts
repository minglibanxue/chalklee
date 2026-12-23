import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OcrLayout, OcrReference } from "./ocrReference";

const page = vi.hoisted(() => ({ width: 1000, height: 1000, pixels: new Uint8Array() }));
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => ({ getSize: () => ({ width: page.width, height: page.height }), toBitmap: () => page.pixels }) } }));
import { placeScanFigures } from "./scanFigures";

beforeEach(() => { page.pixels = new Uint8Array(page.width * page.height * 4).fill(255); });
/** Printed in black, filled or as an outline. */
function print(x: number, y: number, width: number, height: number, outline = 0) {
  for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) {
    if (outline && row >= y + outline && row < y + height - outline && column >= x + outline && column < x + width - outline) continue;
    page.pixels.fill(0, (row * page.width + column) * 4, (row * page.width + column) * 4 + 3);
  }
}
/** A line of words, each letter 12 by 14. */
const words = (x: number, y: number, count: number) => { for (let at = 0; at < count; at++) print(x + at * 16, y, 12, 14, 3); };
const layout = (id: string, type: string, box: number[], text?: string) => ({ id, type, box, ...(text ? { text } : {}) }) as unknown as OcrLayout;
const reading = (layouts: OcrLayout[]) => ({ unitId: "page_1", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]", tables: [], imageCandidates: [], layouts }) as unknown as OcrReference;

describe("a scanned page's pictures placed by its print", () => {
  const stem = layout("l1", "text", [60, 98, 420, 20], "1．如图，下列说法正确的是哪一个，请写出理由并说明"), after = layout("l3", "text", [60, 498, 420, 20], "2．下列各数中，最小的数是哪一个，请写出理由并说明");
  const text = () => { words(64, 100, 25); words(64, 500, 25); words(64, 530, 25); };

  it("makes whole a drawing its box cuts through", () => {
    text(); print(200, 200, 300, 200, 3);
    const placed = placeScanFigures(reading([stem, layout("l2", "image", [195, 260, 310, 145]), after]), "data:image/png;base64,");
    const [x, y, width, height] = placed.layouts.find(item => item.id === "l2")!.box;
    expect(y).toBeLessThanOrEqual(200); expect(y).toBeGreaterThan(130);
    expect(x).toBeLessThanOrEqual(200); expect(x + width).toBeGreaterThanOrEqual(500); expect(y + height).toBeGreaterThanOrEqual(400);
    expect(placed.layouts.map(item => item.id)).toEqual(["l1", "l2", "l3"]);
  });

  it("parts a row of choices' pictures from the letters under them", () => {
    text();
    for (const x of [100, 300]) { print(x, 200, 90, 80, 3); print(x + 38, 300, 12, 14, 3); }
    const boxes = [layout("a", "image", [120, 195, 90, 122]), layout("A", "figure_title", [142, 299, 14, 16], "A"), layout("b", "image", [320, 195, 90, 122]), layout("B", "figure_title", [342, 299, 14, 16], "B")];
    const placed = placeScanFigures(reading([stem, ...boxes, after]), "data:image/png;base64,").layouts.filter(item => item.type === "image").map(item => item.box);
    expect(placed).toHaveLength(2);
    placed.forEach(([x, y, width, height], at) => {
      expect(x).toBeLessThanOrEqual(100 + at * 200); expect(x + width).toBeGreaterThanOrEqual(190 + at * 200);
      expect(y + height).toBeGreaterThanOrEqual(280); expect(y + height).toBeLessThan(300);
    });
  });

  it("leaves a page as it was read where its words are not on its print, or nothing is printed", () => {
    const astray = reading([stem, layout("l2", "image", [195, 260, 310, 145]), ...[600, 700, 800].map(y => layout(`x${y}`, "text", [60, y, 420, 20], "原稿上没有印着的几行文字，识别时多出来的"))]);
    expect(placeScanFigures(astray, "data:image/png;base64,")).toBe(astray);
    text(); print(200, 200, 300, 200, 3);
    expect(placeScanFigures(astray, "data:image/png;base64,")).toBe(astray);
  });
});
