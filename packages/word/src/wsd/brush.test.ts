import { describe, expect, it } from "vitest";
import { Binary } from "./binary";
import { brushFill, readBrush } from "./brush";
import { draw, pictures } from "./drawing";
import { gradientTile } from "./gradient";
import { inkOpacity, printColor } from "./styles";

const word = (v: number) => [v & 255, v >>> 8 & 255];
const int = (v: number) => [...word(v), ...word(v >>> 16)];
const float = (v: number) => [...new Uint8Array(new Float32Array([v]).buffer)];
const styles = { fonts: new Map(), theme: "#2080ff", palette: ["#000000", "#ffffff", "#008000"] };
function read(type: number, payload: number[], version = 0x02000037) {
  const data = new Binary(Uint8Array.from([...Array(8).fill(0), ...int(version), ...payload]));
  let p = 12;
  const brush = readBrush(data, type, n => {
    if (p + n > data.byteLength) throw new RangeError();
    p += n;
    return p - n;
  });
  expect(p).toBe(data.byteLength);
  return brush;
}
function render(type: number, payload: number[]) {
  const svg: string[] = [];
  brushFill(read(type, payload), "a", styles, svg, () => undefined);
  return svg.join("");
}

describe("EE canvas paint", () => {
  it("keeps literal ARGB distinct from the palette, including light and dark shades", () => {
    expect(printColor(0xffffc000, styles)).toBe("#ffc000");
    expect(printColor(0x80ffff01, styles)).toBe("#ffff01");
    expect(printColor(0x32ff01, styles)).toBe("#7f7f7f");
    expect(printColor(0xb2ff02, styles)).toBe("#7f7f7f");
    expect(printColor(0x008003, styles)).toBe("#008000");
    expect(inkOpacity(0x008003)).toBeCloseTo(128 / 255);
  });
  it("uses independent gradient bounds, focal points, and per-stop transparency", () => {
    const ramp = [...word(0), ...int(2), ...int(0xffffc000), ...int(0x8000ffff), ...float(0), ...float(1),
      ...float(.25), ...float(.75), ...word(0), ...[10, 20, 210, 100].flatMap(int)];
    const linear = render(19, [0, ...word(32), ...ramp]);
    expect(linear).toContain('x1="0" y1="0.5" x2="1" y2="0.5"');
    expect(linear).toContain("translate(10 20) scale(200 80)");
    expect(linear).toContain("rgb(255,192,0)");
    expect(linear).toContain('stop-opacity="0.50196');
    const radial = render(19, [0, ...word(1), ...ramp]);
    expect(radial).toContain("radialGradient");
    expect(radial).toContain('cx="0.25" cy="0.75"');
    expect(radial).not.toContain("userSpaceOnUse");
    expect(() => read(19, [0, ...word(0), ...ramp.slice(0, -1)])).toThrow(RangeError);
  });
  it("aligns a fixed gradient with the parent of a scaled and translated path", () => {
    const paint = [...word(0), ...int(2), ...int(0xffffffff), ...int(0xff000000), ...float(0), ...float(1),
      ...float(.5), ...float(.5), ...word(0), ...[40, 0, 240, 100].flatMap(int)];
    const path = [...word(0x330f), 207, 16, 7, 4, ...word(65535), ...int(0), ...int(0), ...int(80),
      16, ...word(1), ...int(1), ...word(0x4701), 17, ...float(2), ...float(40), ...word(2),
      ...[0, 0, 100, 100].flatMap(int), 19, 255, 16, ...float(10), ...word(32), ...paint];
    const bytes = Uint8Array.from([...Array(8).fill(0), ...int(0x02000037), ...Array(16).fill(0), ...int(1), ...path]);
    const result = draw(new Binary(bytes), 0, bytes.length, new Map(), styles)!;
    expect(result.incomplete).toBe(false);
    expect(new TextDecoder().decode(result.asset.bytes)).toContain("matrix(0.5 0 0 1 -15 0) translate(40 0) scale(200 100)");
    const flat = [...paint.slice(0, -16), ...[40, 0, 40, 100].flatMap(int)];
    expect(render(19, [0, ...word(32), ...flat])).not.toContain("userSpaceOnUse");
  });
  it("draws crossed hatching with independent foreground and background inks", () => {
    const hatch = render(20, [0, ...word(0), ...int(0xff03), ...int(0xffffc000), 4]);
    expect(hatch).toContain('stroke="#008000"');
    expect(hatch).toContain('fill="#ffc000"');
    expect(hatch).toContain("M0 400H800M400 0V800");
  });
  it("reads keyed pictures after legacy modifiers and before modern adjustments", () => {
    expect(read(22, [0, 4, ...int(0), ...word(0)], 0x0106070b)).toMatchObject({ key: 0 });
    expect(read(22, [0, ...word(6), ...Array(8).fill(0)], 0x0106080c)).toMatchObject({ key: 6 });
    const texture = [0, ...word(5), ...Array(8).fill(0), ...float(25), ...float(-12)];
    expect(read(21, [...texture, ...float(.25)])).toMatchObject({ key: 5, texture: { x: 25, y: -12, zoom: .25 } });
    expect(() => read(21, [...texture, ...float(NaN)])).toThrow(RangeError);
  });
  it("keeps the texture anchored at the specified offset and scales its native pixel grid", () => {
    const texture = read(21, [0, ...word(5), ...Array(8).fill(0), ...float(12), ...float(20), ...float(.25)]);
    const bytes = Uint8Array.from([71, 73, 70, 56, 57, 97, ...word(3), ...word(2)]);
    const svg: string[] = [];
    brushFill(texture, "texture", styles, svg, () => ({ bytes, mime: "image/gif" }));
    expect(svg.join("")).toContain('x="12" y="20" width="75" height="50"');
  });
  it("follows the angle in a conic fill and uses both axes for product fills", () => {
    const tile = (mode: number) => {
      const image = gradientTile(mode, .5, .5, [{ position: 0, rgb: [0, 0, 0], opacity: 1 }, { position: 1, rgb: [255, 255, 255], opacity: 1 }]);
      const bmp = new DataView(image.bytes.buffer, image.bytes.byteOffset);
      const width = bmp.getUint32(18, true), start = bmp.getUint32(10, true);
      return (x: number, y: number) => image.bytes[start + 4 * (Math.floor(y * width) * width + Math.floor(x * width))];
    };
    const angle = tile(6);
    expect(angle(.5, .9)).toBeGreaterThan(angle(.9, .5));
    expect(angle(.5, .1)).toBeGreaterThan(angle(.1, .5));
    const product = tile(4);
    expect(product(.5, 0)).toBeLessThan(5);
    expect(product(0, 0)).toBeGreaterThan(240);
  });
  it("keeps transformed holes, contour references and the following paint in a legacy path", () => {
    const contour = (x: number, key: number) => [...int(1), ...word(0x4281), 16, ...float(x), ...word(2),
      ...[0, 0, 300, 200].flatMap(int), ...Array(5).fill(0), ...word(key)];
    const path = [...word(0x330f), 207, 16, 7, 4, ...word(42), ...int(0), ...int(0), ...int(80),
      16, ...word(2), ...contour(20, 65535), ...contour(500, 40), 1, 255, ...int(0xff03)];
    const bytes = Uint8Array.from([...Array(8).fill(0), ...int(0x0106070b), ...int(0), ...int(1), ...path]);
    const result = draw(new Binary(bytes), 0, bytes.length, new Map(), styles)!;
    const svg = new TextDecoder().decode(result.asset.bytes);
    expect(svg).toContain("M20,0L320,0");
    expect(svg).toContain("M500,0L800,0");
    expect(svg).toContain('fill="#008000"');
    expect(result.incomplete).toBe(false);
  });
  it("scales dashes with pen width, keeps marker radii, and isolates an incomplete fill", () => {
    const marker = [...word(0x3109), 7, 0, 2, 4, ...word(65535), ...word(0x6001), 0, ...word(1), ...int(300), ...int(800),
      ...int(0xff03), ...int(0), ...int(220)];
    const path = [...word(0x330f), 207, 16, 7, 4, ...word(65535), ...int(0xffffc000), ...int(7), ...int(120),
      16, ...word(1), ...int(1), ...word(0x4701), 0, ...word(2), ...[0, 0, 5000, -2200].flatMap(int), 19, 255, 0];
    const bytes = Uint8Array.from([...Array(8).fill(0), ...int(0x02000037), ...Array(16).fill(0), ...int(2), ...path, ...marker]);
    const result = draw(new Binary(bytes), 0, bytes.length, new Map(), styles)!;
    const svg = new TextDecoder().decode(result.asset.bytes);
    expect(result.incomplete).toBe(true);
    expect(svg).toContain('stroke-dasharray="1200 360 240 360"');
    expect(svg).toContain('stroke="#ffc000"');
    expect(svg).toContain('r="220" fill="#008000"');
  });
});

describe("EE image pool", () => {
  it("unwraps a single full-source bitmap without changing its pixels or accepting a crop", () => {
    const header = 88 + 12 + 16 + 16, size = header + 164 + 20;
    const bytes = Buffer.alloc(10 + size);
    bytes.writeUInt16LE(7, 0);
    bytes.writeUInt32LE(size, 6);
    const record = (pos: number, type: number, length: number) => {
      bytes.writeUInt32LE(type, 10 + pos);
      bytes.writeUInt32LE(length, 14 + pos);
    };
    record(0, 1, 88); record(88, 17, 12); record(100, 11, 16); record(116, 9, 16);
    record(header, 77, 164); record(header + 164, 14, 20);
    bytes.writeUInt32LE(0x464d4520, 50);
    bytes.writeUInt32LE(size, 58);
    const blt = bytes.subarray(10 + header);
    blt.writeUInt32LE(0xcc0020, 40);
    blt.writeFloatLE(1, 52); blt.writeFloatLE(1, 64);
    blt.set([108, 52, 160, 4, 1, 1, 40, 1, 1, 0x200001, 3].flatMap(int), 84);
    blt.set([0xff0000, 0xff00, 0xff, 0x00123456].flatMap(int), 148);
    const copy = Buffer.from(bytes);
    const image = pictures(new Binary(bytes), bytes.length).get(7)!;
    expect(image.mime).toBe("image/bmp");
    expect([...image.bytes.slice(-4)]).toEqual([0x56, 0x34, 0x12, 0]);
    expect(bytes).toEqual(copy);
    expect(pictures(new Binary(bytes), bytes.length - 1).size).toBe(0);
    blt.writeUInt32LE(1, 44);
    expect(pictures(new Binary(bytes), bytes.length).get(7)?.mime).not.toBe("image/bmp");
  });
});
