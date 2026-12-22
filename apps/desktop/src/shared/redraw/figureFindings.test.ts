import { describe, expect, it } from "vitest";
import { closerPlacement, findingsOf, type FigurePart } from "./figureFindings";
import { strokesOf } from "./figureStrokes";

type Spot = [number, number];
const W = 800, H = 600, LETTER = 24;
/** Lines on white paper, 5 px wide. */
function inkOf(lines: readonly { from: Spot; to: Spot; dashed?: boolean }[]) {
  const ink = new Uint8Array(W * H);
  for (const { from: [ax, ay], to: [bx, by], dashed } of lines) {
    const length = Math.hypot(bx - ax, by - ay);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const along = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length, off = Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / length;
      if (along >= 0 && along <= length && off <= 2.5 && (!dashed || along % 22 < 13)) ink[y * W + x] = 1;
    }
  }
  return strokesOf(ink, W, H, LETTER);
}
const drawn = (key: string, from: Spot, to: Spot, dashed = false): FigurePart => ({ key, dashed, label: false, outlines: [{ filled: false, spots: [from, to].map(([x, y]) => ({ x: x / 2 + 10, y: y / 2 + 20 })) }] });
const exactly = { x: 10, y: 20, across: 0.5, down: 0.5 };
const A: Spot = [100, 100], B: Spot = [100, 500], C: Spot = [700, 500], D: Spot = [400, 500];
const all = [{ from: A, to: B }, { from: B, to: C }, { from: A, to: C }, { from: A, to: D, dashed: true }];

describe("what differs from the original", () => {
  it("is nothing when both show the same", () => {
    const { found, lacking, covered } = findingsOf(inkOf(all), [drawn("ab", A, B), drawn("bc", B, C), drawn("ac", A, C), drawn("ad", A, D, true)], exactly, LETTER);
    expect([found, lacking]).toEqual([[], []]);
    expect(covered).toBeGreaterThan(0.95);
  });

  it("is a line that is missing, with its kind, and one that is too many", () => {
    const { found } = findingsOf(inkOf(all), [drawn("ab", A, B), drawn("bc", B, C), drawn("ac", A, C), drawn("wrong", B, [450, 200])], exactly, LETTER);
    expect(found.map(({ kind }) => kind).sort()).toEqual(["extra", "missing"]);
    const missing = found.find(one => one.kind === "missing");
    expect(missing).toMatchObject({ line: { dashed: true, straight: true } });
    expect(found).toContainEqual({ kind: "extra", key: "wrong" });
  });

  it("is a line that ends in the wrong place, and one drawn solid instead of dashed", () => {
    const parts = [drawn("ab", A, B), drawn("bc", B, C), drawn("ac", A, C)];
    expect(findingsOf(inkOf(all), [...parts, drawn("ad", A, [440, 500], true)], exactly, LETTER).found).toMatchObject([{ kind: "moved", key: "ad" }]);
    expect(findingsOf(inkOf(all), [...parts, drawn("ad", A, D)], exactly, LETTER).found).toEqual([{ kind: "dashes", key: "ad", dashed: true }]);
  });

  it("is not told when the two can hardly be compared", () => {
    expect(findingsOf(inkOf(all), [drawn("other", [50, 50], [750, 60])], exactly, LETTER).found).toEqual([]);
  });
});

describe("laying the original over the drawing", () => {
  const parts = [drawn("ab", A, B), drawn("bc", B, C), drawn("ac", A, C)];

  it("becomes exact along the lines both have, whatever is in another place", () => {
    const closer = closerPlacement(inkOf(all), [...parts, drawn("ad", A, [440, 500], true)], { x: 13, y: 16.5, across: 0.496, down: 0.506 });
    for (const [x, y] of [A, B, C]) expect(Math.hypot(closer.x + x * closer.across - (10 + x / 2), closer.y + y * closer.down - (20 + y / 2))).toBeLessThan(1.5);
  });

  it("stays as it is without lines to go by", () => {
    const far = { x: 200, y: 200, across: 0.5, down: 0.5 };
    expect(closerPlacement(inkOf(all), parts, far)).toBe(far);
  });
});
