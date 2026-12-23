import { pictures } from "./pictures";
import { StyleReader } from "./styleReader";
import { readPageFills } from "./styleSheet";
import { describe, expect, it } from "vitest";
import { Binary } from "./binary";
import { brushFill, imageSource, readBrush } from "./brush";
import { draw } from "./drawing";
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
  it("embeds exactly the image bytes within a shared document buffer", () => {
    const source = Uint8Array.from({ length: 8200 }, (_, i) => i & 255);
    for (const length of [1, 2, 3, 8193, 8194, 8195]) {
      const bytes = source.subarray(2, 2 + length);
      const url = imageSource({ bytes, mime: "image/png" });
      expect(url).toBe("data:image/png;base64," + Buffer.from(bytes).toString("base64"));
    }
  });

  it("migrates early brush inks and preserves the opacity of tagged palette entries", () => {
    const hatch = (version: number, first: number, last: number) =>
      read(2, [...word(7), ...int(first), ...int(last)], version);
    expect(hatch(0x01050005, 0, 0xffffff)).toMatchObject({ foreground: 0xff01, background: 0xff02 });
    expect(hatch(0x01060007, 0x123456, 0x012f01)).toMatchObject({ foreground: 0xff123456 | 0, background: 0x2f01 });
    expect(hatch(0x01060308, 0x123456, 0x02fe02)).toMatchObject({ foreground: 0, background: 0xfe02 });
    expect(hatch(0x0106060a, 0xff000000, 0xffffffff)).toMatchObject({ foreground: 0xff01, background: 0xff02 });
    expect(hatch(0x0106070b, 0xff000000, 0xffffffff)).toMatchObject({ foreground: 0xff000000 | 0, background: -1 });
    expect(hatch(0x01070310, 0xff0c, 0xff0d)).toMatchObject({ foreground: 0xff0c, background: 0 });
    expect(hatch(0x01070511, 0xff00, 0xff0d)).toMatchObject({ foreground: 0xff00, background: 0xff0d });
  });

  it("keeps literal ARGB distinct from the palette, including light and dark shades", () => {
    expect(printColor(0xffffc000, styles)).toBe("#ffc000");
    expect(printColor(0x80ffff01, styles)).toBe("#ffff01");
    expect(printColor(0x32ff01, styles)).toBe("#7f7f7f");
    expect(printColor(0xb2ff02, styles)).toBe("#7f7f7f");
    expect(printColor(0x008003, styles)).toBe("#008000");
    expect(inkOpacity(0x008003)).toBeCloseTo(128 / 255);
  });
  it("reads early gradient offsets without consuming the focal point as a stop", () => {
    const colors = [0xff204060, 0xff0000ff, 0xff00ff00].flatMap(int);
    const end = [...float(.25), ...float(.5), ...word(45), ...[10, 20, 100, 120].flatMap(int)];
    expect(read(19, [0, ...int(3), ...int(3), ...colors, ...int(50), ...end], 0x0106070b)).toMatchObject({
      kind: "gradient", flags: 2, angle: 45, focus: [.25, .5],
      stops: [{ position: 0, first: 0xff00ff00 | 0 }, { position: .75 }, { position: 1, first: 0xff204060 | 0 }]
    });
    expect(read(19, [0, ...int(16), ...int(2), ...colors.slice(0, 8), ...int(90), ...int(25), ...end], 0x0106070b)).toMatchObject({
      flags: 16, stops: [{ position: 0, mix: expect.closeTo(.1) }, { position: 1, mix: .75 }]
    });
  });
  it("migrates both generations of early gradients and preserves the tile counts", () => {
    const colors = [0xff000000, 0x80707070, 0xffffffff].flatMap(int);
    const end = [...float(.25), ...float(.5), ...word(30), ...[10, 20, 100, 120].flatMap(int)];
    const old = [0, ...int(0x04020303), ...int(3), ...colors, ...int(50), ...end];
    for (const version of [0x01060308, 0x01060509, 0x0106060a]) {
      expect(read(19, old, version)).toMatchObject({
        flags: 0x04020323, stops: [{ first: 0xff02 }, { position: .75 }, { first: 0xff01 }], angle: 30
      });
      expect(() => read(19, old.slice(0, -1), version)).toThrow(RangeError);
    }
    expect(read(19, old, 0x0106070b)).toMatchObject({ flags: 0x04020302 });
    const current = [0, ...int(0x04020303), ...int(3), ...colors, ...[0, .25, 1].flatMap(float), ...end];
    expect(read(19, current, 0x0106080c)).toMatchObject({ flags: 0x04020302, stops: [{}, { position: .25 }, {}] });
    expect(read(19, current, 0x0107000d)).toMatchObject({ flags: 0x04020303 });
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
  it("distinguishes an absent page fill from the default solid brush", () => {
    const color = 0xff56ab78;
    for (const type of [0, 3, 18, 23, 255]) {
      expect(read(type, int(color))).toBe(color | 0);
      expect(() => read(type, int(color).slice(0, 3))).toThrow(RangeError);
    }
    const bytes = Uint8Array.from([...word(3), ...word(9), ...word(1), 0, ...word(3), 255, 170, ...int(color),
      ...word(8), 1, 255, ...int(0xff01), ...word(0x2001)]);
    const reader = new StyleReader(new Binary(bytes), 0, bytes.length);
    const fills = readPageFills(reader);
    expect([...fills.entries()]).toEqual([[1, undefined], [3, { alpha: 170 / 255, brush: color | 0 }], [8, { alpha: 1, brush: 0xff01 }]]);
    expect(reader.word()).toBe(0x2001);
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
    const light = render(2, [...word(19), ...int(0xff03), ...int(0xff02)]);
    expect(light).toContain('stroke="#008000"');
    expect(light).toContain('width="400" height="400"');
    expect(light).toContain('fill="#ffffff"');
    expect(() => read(2, [...word(1), ...int(0xff01), ...word(0)])).toThrow(RangeError);
    const hatch = render(20, [0, ...word(4), ...int(0xff03), ...int(0xffffc000), 2]);
    expect(hatch).toContain('stroke="#008000"');
    expect(hatch).toContain('fill="#ffc000"');
    expect(hatch).toContain('width="800" height="800"');
  });

  it("keeps extended hatch orientation independent of the pitch, and doubles compound cells", () => {
    const fill = (style: number, pitch: number) => render(20, [0, ...word(style), ...int(0xff01), ...int(0xff02), pitch]);
    const up = fill(0, 2), down = fill(1, 2);
    const path = (svg: string) => svg.match(/<path d="([^"]+)"/)?.[1];
    expect(path(up)).not.toBe(path(down));
    expect(path(up)).toBe(path(fill(0, 6)));
    for (const [pitch, period] of [[0,400], [2,800], [5,1400], [6,1600], [7,2000]]) {
      expect(fill(0, pitch)).toContain(`width="${period}" height="${period}"`);
      expect(fill(18, pitch)).toContain(`width="${2 * period}" height="${2 * period}"`);
    }
    const shapes = Array.from({ length: 40 }, (_, i) => path(fill(i, 4)));
    expect(shapes.every(Boolean)).toBe(true);
    expect(new Set(shapes).size).toBe(40);
    expect(() => read(20, [0, ...word(1), ...int(0xff01), ...int(0xff02)])).toThrow(RangeError);
  });

  it("retains both inks, including percentages, and falls back to foreground outside the compact style range", () => {
    const fill = (style: number) => render(2, [...word(style), ...int(0x80010203), ...int(0xff02)]);
    const shapes = Array.from({ length: 53 }, (_, i) => fill(i));
    for (const shape of shapes) {
      expect(shape).toMatch(/<path d="[^"]+" [^>]*#010203/);
      expect(shape).toContain('fill="#ffffff"');
    }
    expect(new Set(shapes).size).toBe(53);
    expect(shapes).not.toContain(fill(53));
  });
  it("reads keyed pictures after legacy modifiers and before modern adjustments", () => {
    expect(read(22, [0, 4, ...int(0), ...word(0)], 0x0106070b)).toMatchObject({ key: 0 });
    expect(read(22, [0, ...word(6), ...Array(8).fill(0)], 0x0106080c)).toMatchObject({ key: 6 });
    const texture = [0, ...word(5), ...Array(8).fill(0), ...float(25), ...float(-12)];
    expect(read(21, [...texture, ...float(.25)])).toMatchObject({ key: 5, texture: { x: 25, y: -12, zoom: .25 } });
    for (const wrap of [0, 1, 2, 3, 4]) {
      const mixed = [0, ...word(8), (wrap << 5) | 3, 128, 155, 0, ...int(0), ...[25, -12, .25].flatMap(float)];
      expect(read(21, mixed, 0x0106080c)).toMatchObject({
        key: 8, texture: { wrap, x: 25, y: -12, zoom: .25 }, adjustments: { options: 3, brightness: 155 }
      });
    }
    expect(() => read(21, [...texture, ...float(NaN)])).toThrow(RangeError);
  });
  it("reads the packed texture adjustment after its image key only in the intermediate format", () => {
    const texture = [0, 3, ...float(5), ...float(-12), ...word(7)];
    const packed = int(0x6e8c21);
    const previous = read(21, texture, 0x0106060a);
    expect(previous).toMatchObject({ key: 7, texture: { x: 5, y: -12, zoom: 1, wrap: 3 } });
    expect(read(21, [...texture, ...packed], 0x0106070b)).toMatchObject({
      key: 7, adjustments: { brightness: 140, contrast: 110, tint: 0xff01, options: 2 }
    });
    expect(() => read(21, [...texture, ...packed.slice(0, 3)], 0x0106070b)).toThrow(RangeError);
    expect(read(22, [0, 7, ...int(1), ...int(154), ...packed, ...word(5)], 0x0106070b)).toMatchObject({
      key: 5, adjustments: { filter: 1, brightness: 140, contrast: 110, tint: 0xff01, options: 2 }
    });
    expect(read(22, [0, ...word(5), 2,110,140,1, ...int(0xff01)])).toMatchObject({
      key: 5, adjustments: { filter: 1, brightness: 140, contrast: 110, tint: 0xff01, options: 2 }
    });
  });
  it("keeps the texture anchored at the specified offset and scales its native pixel grid", () => {
    const texture = read(21, [0, ...word(5), ...Array(8).fill(0), ...float(12), ...float(20), ...float(.25)]);
    const bytes = Uint8Array.from([71, 73, 70, 56, 57, 97, ...word(3), ...word(2)]);
    const svg: string[] = [];
    brushFill(texture, "texture", styles, svg, () => ({ bytes, mime: "image/gif" }));
    expect(svg.join("")).toContain('x="12" y="20"');
    expect(svg.join("")).toContain('width="75" height="50"');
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
  it("uses the point label's outside distance, relative alignment and nine-position anchor", () => {
    const label = (value: string, anchor: number, x: number, y: number) => [
      ...word(0x3109), 7, 16, 0, 4, ...word(65535), ...word(0x600d), 0, ...word(1), ...int(5000), ...int(4000),
      ...word(0), ...word(0), 1, 0, 0, 0x84, anchor, ...float(x), ...float(y), ...word(value.charCodeAt(0))
    ];
    const bytes = Uint8Array.from([...Array(8).fill(0), ...int(0x02000837), ...Array(16).fill(0), ...int(3),
      ...label("A", 0x94, .5, 400), ...label("B", 0x74, 250, .5), ...label("C", 4, 0, 0)]);
    const result = draw(new Binary(bytes), 0, bytes.length, new Map(), styles)!;
    const svg = new TextDecoder().decode(result.asset.bytes);
    const [a, b, c] = Array.from(svg.matchAll(/<text x="([^"]+)" y="([^"]+)"/g), m => [Number(m[1]), Number(m[2])]);
    expect(a[0]).toBe(5000);
    expect(a[1]).toBeLessThan(3600);
    expect(b[0]).toBeGreaterThan(5250);
    expect(b[1]).toBe(4000);
    expect(c).toEqual([5000, 4000]);
  });
  it("keeps the next resource aligned when the PNG has one byte after IEND", () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    const image = (key: number, pad: number[]) => [...word(key), ...int(0), ...int(png.length + pad.length), ...png, ...pad];
    const bytes = Uint8Array.from([...image(1, [0xff]), ...image(2, [])]);
    const assets = pictures(new Binary(bytes), bytes.length);
    expect([...assets.keys()]).toEqual([1, 2]);
    for (const item of assets.values()) expect(item.bytes).toEqual(Uint8Array.from(png));
  });
  it("anchors Roman labels by the advances of the letters, spaces and operators", () => {
    function start(value: string, italic?: boolean) {
      const fonts = new Map([[1, { font: "Times New Roman", size: 12, italic }]]);
      const payload = [...Array(8).fill(0), ...int(0x02000837), ...Array(16).fill(0), ...int(1),
        ...word(0x3109), 7, 16, 0, 4, ...word(65535), ...word(0x600d), 0, ...word(1), ...int(5000), ...int(4000),
        ...word(1), ...word(0), value.length, 0, 0, 0x84, 0x30, ...float(0), ...float(0),
        ...Array.from(value).flatMap(c => word(c.charCodeAt(0)))];
      const result = draw(new Binary(Uint8Array.from(payload)), 0, payload.length, new Map(), { ...styles, fonts })!;
      expect(result.incomplete).toBe(false);
      const svg = new TextDecoder().decode(result.asset.bytes);
      return Number(/<text x="([^"]+)"/.exec(svg)![1]);
    }
    expect(start("Wi")).toBeCloseTo(5000 + (0.944 + 0.278) * 1270 / 2);
    expect(start("a + b", true) - start("ab", true)).toBeCloseTo((0.25 + 0.675 + 0.25) * 1270 / 2);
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
