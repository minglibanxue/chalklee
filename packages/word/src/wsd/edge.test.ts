import { describe, expect, it } from "vitest";
import { Binary } from "./binary";
import { drawEdge, edgeStyles } from "./edge";
import { paragraphDetails } from "./metrics";
import { bullets } from "./styles";

const word = (n: number) => [n & 255, n >>> 8 & 255];
const int = (n: number) => [...word(n), ...word(n >>> 16)];
const float = (n: number) => [...new Uint8Array(new Float32Array([n]).buffer)];
const path = [0, 0, 100, 0, 150, 200, 400, 300].flatMap(int);
const paint = [1, 255, ...int(0xff03)];
function entry(brush = paint, points = path) {
  return [1, ...word(1), 1, ...word(1), 2, ...word(0x2000), ...word(20), ...brush,
    ...word(4), ...points, 0, 3, 3, 131, 48, ...float(-50), ...float(20),
    ...word(0x402), ...int(1200), ...word(0), ...[100, 80, 120, 180, 380, 0, 0, 400, 300].flatMap(int),
    ...word(9), ...word(8), ...word(1), ...int(40)];
}
const colors = { theme: "#444444", palette: ["#000000", "#ffffff", "#168456"], fonts: new Map() };
const svg = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("WSD print decorations", () => {
  it("preserves a zero edge key and applies the number matrix independently of the path", () => {
    const refs = new Binary(Uint8Array.from([...word(1), ...word(0), ...word(0), 128, ...word(0)]));
    expect(bullets(refs, refs.byteLength).markers.get(0)?.edge).toBe(0);
    const data = new Binary(Uint8Array.from([0, ...word(1), ...word(3), ...word(3), ...Array(20).fill(0),
      ...word(1), ...word(0), ...word(0), ...entry()]));
    const edge = edgeStyles(data, 1, data.byteLength).get(0)!;
    expect(edge).toMatchObject({ size: 16, width: 400, height: 300, labelX: 50, labelY: 100, full: true, align: 2 });
    const output = svg(drawEdge(edge, colors).bytes);
    expect(output).toContain("M 0 0 C 100 0 150 200 400 300 Z");
    expect(output).toContain("#168456");
    expect(edgeStyles(data, 1, data.byteLength - 1).size).toBe(0);
  });

  it("paints a protruding ornament without changing the text rectangle or the baseline", () => {
    const raised = [-8, -72, 100, -50, 250, 240, 422, 318].flatMap(int);
    const data = new Binary(Uint8Array.from([0, ...word(1), ...word(2), ...word(2), ...entry(paint, raised)]));
    const edge = edgeStyles(data, 1, data.byteLength).get(2)!;
    expect(edge).toMatchObject({ width: 400, height: 300, baseline: 120, labelX: 50, labelY: 100,
      outset: { left: 8, top: 72, right: 22, bottom: 18 } });
    expect(svg(drawEdge(edge, colors).bytes)).toContain('viewBox="-8 -72 430 390"');
  });

  it("renders explicit gradient colors and paired blends, rejecting invalid stops locally", () => {
    const gradient = (pair: boolean, end: number) => entry([19, 255, 0, ...word(pair ? 0x50 : 0x20), ...word(0x101),
      ...int(2), ...int(0xff03), ...int(0xff02), ...float(0), ...float(end), ...(pair ? [...float(.5), ...float(1)] : []),
      ...Array(26).fill(0)]);
    const data = new Binary(Uint8Array.from([...Array(8).fill(0), ...int(0x02000837), ...word(3), ...word(9),
      ...word(2), ...gradient(true, 1), ...word(6), ...gradient(false, 1), ...word(9), ...gradient(true, NaN)]));
    const edges = edgeStyles(data, 12, data.byteLength);
    expect([...edges.keys()]).toEqual([2, 6]);
    expect(svg(drawEdge(edges.get(2)!, colors).bytes)).toContain("rgb(139,194,171)");
    expect(svg(drawEdge(edges.get(6)!, colors).bytes)).toContain("rgb(22,132,86)");
  });

  it("skips a picture brush without losing the next sparse frame", () => {
    const data = new Binary(Uint8Array.from([0, ...word(2), ...word(8),
      ...word(0), ...entry([22, 255, 0, ...word(8), ...Array(8).fill(0)]), ...word(8), ...entry()]));
    const bytes = data.bytes(0, data.byteLength);
    const file = new Binary(Uint8Array.from([...Array(8).fill(0), 0x37, ...bytes]));
    expect([...edgeStyles(file, 10, file.byteLength).keys()]).toEqual([8]);
    const images = new Map([[8, { mime: "image/png", bytes: Uint8Array.of(1, 2, 3) }]]);
    const edges = edgeStyles(file, 10, file.byteLength, images);
    expect([...edges.keys()]).toEqual([0, 8]);
    expect(svg(drawEdge(edges.get(0)!, colors, images).bytes)).toContain("data:image/png;base64,AQID");
  });

  it("decodes tab leaders and distinguishes a fill from a stroked frame", () => {
    const data = new Binary(Uint8Array.from([0,
      ...word(1), ...word(4), ...word(4), 1, ...int(0x21000000 + 50800),
      ...word(1), ...word(0), ...word(0), ...Array(6).fill(0),
      ...word(4), ...word(17), ...word(3), ...word(1), ...int(0xff05),
      ...word(6), ...word(0xa02), ...int(0xff04), ...word(0), 2,
      ...word(9), ...word(0x600), ...word(400), ...word(800),
      ...word(17), ...word(0x1f0), 0x21, ...word(4), ...word(0), ...word(127), ...int(0xff08)]));
    const parsed = paragraphDetails(data, 1, data.byteLength)!;
    expect(parsed.tabs.get(4)).toEqual([{ position: 480, align: "right", leader: "dot" }]);
    expect(parsed.frames.get(3)).toMatchObject({ fill: 0xff05, width: 0 });
    expect(parsed.frames.get(6)).toBeUndefined();
    expect(parsed.rowRules.get(6)).toEqual({ ink: 0xff04, dash: 2 });
    expect(parsed.frames.has(9)).toBe(true);
    expect(parsed.frames.get(9)).toBeUndefined();
    expect(parsed.frames.get(17)).toMatchObject({ ink: 0xff08, width: 1.2, dash: 4, rounded: true });
    expect(paragraphDetails(data, 1, data.byteLength - 1)).toBeUndefined();
  });
});
