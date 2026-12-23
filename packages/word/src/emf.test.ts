import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { emfSvg } from "./emf";
import { parseWord } from "./parse";
import { child, descendants, readXml, text, type XmlNode } from "./xml";

function record(type: number, data = Buffer.alloc(0)) {
  const result = Buffer.alloc(8 + data.length + (4 - data.length % 4) % 4);
  result.writeUInt32LE(type); result.writeUInt32LE(result.length, 4); data.copy(result, 8); return result;
}
const ints = (...values: number[]) => { const b = Buffer.alloc(values.length * 4); values.forEach((n, i) => b.writeInt32LE(n | 0, i * 4)); return b; };
const floats = (...values: number[]) => { const b = Buffer.alloc(values.length * 4); values.forEach((n, i) => b.writeFloatLE(n, i * 4)); return b; };
const shorts = (...values: number[]) => { const b = Buffer.alloc(values.length * 2); values.forEach((n, i) => b.writeInt16LE(n, i * 2)); return b; };
const bounds = ints(0, 0, 0, 0);
/** A 1000×500 px reference device over 100×50 mm, framed to the whole device. */
function emf(records: Buffer[], eof = true) {
  const header = Buffer.alloc(108);
  header.writeUInt32LE(1); header.writeUInt32LE(108, 4); ints(0, 0, 10000, 5000).copy(header, 24);
  header.writeUInt32LE(0x464d4520, 40); header.writeUInt32LE(0x10000, 44);
  ints(1000, 500, 100, 50).copy(header, 72); ints(100000, 50000).copy(header, 100);
  const body = Buffer.concat([...records, ...eof ? [record(14, ints(0, 16, 20))] : []]);
  header.writeUInt32LE(108 + body.length, 48);
  return Buffer.concat([header, body]);
}
const transform = (mode: number, ...xform: number[]) => record(36, Buffer.concat([floats(...xform), ints(mode)]));
const pen = (handle: number, style: number, width: number, color: number) => record(95, ints(handle, 0, 0, 0, 0, style, width, 0, color, 0, 0));
const select = (handle: number) => record(37, ints(handle));
const polyline = (...points: number[]) => record(87, Buffer.concat([bounds, ints(points.length / 2), shorts(...points)]));
function font(handle: number, face: string, height = -17) {
  const data = Buffer.alloc(96); data.writeUInt32LE(handle); data.writeInt32LE(height, 4); data.writeInt32LE(400, 20); data[24] = 1; data.write(face, 32, "utf16le");
  return record(82, data);
}
function textOut(chars: string, dx: number[], x = 0, y = 0) {
  const string = Buffer.from(chars, "utf16le"), length = string.length + (4 - string.length % 4) % 4, data = Buffer.alloc(68 + length + dx.length * 4);
  data.writeUInt32LE(2, 16); data.writeInt32LE(x, 28); data.writeInt32LE(y, 32); data.writeUInt32LE(chars.length, 36); data.writeUInt32LE(76, 40);
  data.writeUInt32LE(dx.length ? 76 + length : 0, 64); string.copy(data, 68); dx.forEach((n, i) => data.writeInt32LE(n, 68 + length + i * 4));
  return record(84, data);
}
function blit(operation: number, bitmap = 0) {
  const data = Buffer.alloc(92); ints(10, 10, 50, 50).copy(data, 16); data.writeUInt32LE(operation, 32); data.writeUInt32LE(bitmap, 80); return record(76, data);
}
const svgOf = (bytes: Uint8Array) => readXml(new TextDecoder().decode(emfSvg(bytes, () => 8)!));
const paths = (svg: XmlNode) => descendants(svg, "path").filter(path => !descendants(svg, "clipPath").some(clip => descendants(clip, "path").includes(path)));

describe("EMF pictures", () => {
  it("keeps the device scale when a legacy description overlaps the optional dimensions", () => {
    const bytes = emf([polyline(20, 100, 400, 300)]);
    ints(10, 88).copy(bytes, 60);
    bytes.write("Illustrate", 88, "utf16le");
    expect(new TextDecoder().decode(emfSvg(bytes))).toContain('viewBox="0 0 1000 500"');
  });

  it("plays back a Visio figure: scaled geometric lines, filled Bézier arrowheads and clipped labels placed by the world transform", () => {
    const source = emf([
      record(33), transform(2, 0.0625, 0, 0, 0.0625, 0, 0), pen(1, 0x12200, 32, 0x00332211), select(1), polyline(160, 1600, 4800, 1600),
      record(39, ints(2, 0, 0, 0)), select(2), select(0x80000008),
      record(59), record(27, ints(4960, 1600)), record(54, ints(4800, 1700)), record(88, Buffer.concat([bounds, ints(3), shorts(4840, 1640, 4840, 1560, 4800, 1500)])),
      record(61), record(60), record(62, bounds), record(34, ints(-1)),
      record(33), record(28), record(75, ints(48, 5, 32, 1, 1, 16, 0, 0, 1000, 500, 0, 0, 1000, 500)), transform(2, 1, 0, 0, 1, 310, 104),
      font(3, "Times New Roman"), select(3), record(22, ints(24)), record(18, ints(1)), textOut("x", [8]), record(34, ints(-1)),
      polyline(0, 0, 5, 5),
    ]);
    const before = Buffer.from(source), svg = svgOf(source), root = child(svg, "svg")!;
    expect(source.equals(before)).toBe(true);
    expect(root.attrs).toMatchObject({ viewBox: "0 0 1000 500", preserveAspectRatio: "none" });
    expect(paths(svg).map(path => path.attrs)).toEqual([
      { d: "M 10 100 L 300 100", fill: "none", stroke: "#112233", "stroke-width": "2", "stroke-linecap": "butt", "stroke-linejoin": "miter", "stroke-miterlimit": "10" },
      { d: "M 310 100 L 300 106.25 C 302.5 102.5 302.5 97.5 300 93.75 Z", fill: "#000000", "fill-rule": "evenodd" },
      { d: "M 0 0 L 5 5", fill: "none", stroke: "#000000", "stroke-width": "1", "vector-effect": "non-scaling-stroke" },
    ]);
    const label = descendants(svg, "text")[0]!;
    expect(label.attrs).toMatchObject({ x: "310", y: "104", "font-family": "Times New Roman", "font-size": "17", "font-style": "italic", "dominant-baseline": "alphabetic" });
    expect(text(label)).toBe("x");
    const clip = descendants(svg, "clipPath")[0]!;
    expect(descendants(clip, "rect")[0]!.attrs).toMatchObject({ x: "0", y: "0", width: "1000", height: "500" });
  });

  it("draws ellipses through their bounding box and dashed cosmetic pens as screen-width dashes", () => {
    const svg = svgOf(emf([record(38, ints(1, 1, 0, 0, 0x000000ff)), select(1), select(0x80000005), record(42, ints(100, 50, 300, 250)), record(43, ints(10, 10, 20, 30))]));
    const [ellipse, box] = paths(svg);
    for (const extreme of ["300 150", "200 50", "100 150", "200 250"]) expect(ellipse!.attrs.d).toContain(extreme);
    expect(box!.attrs).toMatchObject({ d: "M 10 10 L 20 10 L 20 30 L 10 30 Z", fill: "none", stroke: "#ff0000", "stroke-dasharray": "18 6", "vector-effect": "non-scaling-stroke" });
  });

  it("uses a solid translucent polygon only for a matching pair of masked transfers", () => {
    const polygon = record(70, Buffer.concat([ints(48, 0x2b464d45, 0x8000400c, 44, 32, 0x7f1266cc, 3),
      floats(10, 10, 42.25, 12, 42, 40)]));
    const mask = record(94, ints(2, 0, 32, 48, 80, 4, 40, 2, 1, 0x10001, 0, 4, 0, 0, 0, 0, 0, 0xffffff, 0x80));
    const invert = blit(0x005a0049), brush = record(39, ints(1, 0, 0xcc6612, 0));
    const first = [brush, select(1), polygon, invert, mask, select(2), select(0x80000008), record(20, ints(9))];
    const shape = (x: number) => record(86, Buffer.concat([bounds, ints(3), shorts(10, 10, x, 12, 42, 40)]));
    const tail = [record(20, ints(13)), select(1), invert];
    const bytes = emf([...first, shape(42), ...tail]);
    expect(paths(svgOf(bytes)).map(p => p.attrs)).toMatchObject([
      { fill: "#1266cc", "fill-opacity": "0.498", d: "M 10 10 L 42.25 12 L 42 40 Z" }
    ]);
    expect(emfSvg(emf([...first, shape(37), ...tail]))).toBeUndefined();
    expect(emfSvg(emf([polyline(0, 0, 5, 5), ...first, shape(42)]))).toBeUndefined();
    expect(emfSvg(emf([...first, shape(42), shape(42), ...tail]))).toBeUndefined();
  });

  it("rejects pictures it cannot reproduce: raster operations, bitmaps, opaque text, unsupported fills and broken files", () => {
    const line = polyline(0, 0, 10, 10);
    expect(emfSvg(emf([line, blit(0x00aa0029)]))).toBeDefined(); // A no-op transfer.
    expect(emfSvg(emf([line, blit(0x005a0049)]))).toBeUndefined(); // Gradient emulation by XOR with the destination.
    expect(emfSvg(emf([line, blit(0x00cc0020, 40)]))).toBeUndefined();
    expect(emfSvg(emf([font(1, "Arial"), select(1), textOut("A", [8])]), () => 8)).toBeUndefined(); // Opaque background by default.
    // Glyph indices cannot be read back without the font, unless an empty clip rectangle hides the run.
    const glyphs = (options: number, rect: number[]) => { const r = textOut("\u0003", [8]); r.writeUInt32LE(options, 8 + 44); ints(...rect).copy(r, 8 + 48); return r; };
    const label = [font(1, "Times New Roman"), select(1), record(18, ints(1))];
    expect(emfSvg(emf([...label, glyphs(0x10, [0, 0, 0, 0]), line]), () => 8)).toBeUndefined();
    expect(emfSvg(emf([...label, glyphs(0x14, [0, 0, 20, 20]), line]), () => 8)).toBeUndefined();
    expect(emfSvg(emf([...label, glyphs(0x16, [0, 0, 0, 0]), line]), () => 8)).toBeUndefined(); // Still fills the background.
    const hidden = svgOf(emf([...label, glyphs(0x14, [0, 0, 0, 0]), textOut("O", [8], 20, 20), line]));
    expect(descendants(hidden, "text").map(text)).toEqual(["O"]);
    // Drawn at the current position, the hidden run still advances it.
    const moved = svgOf(emf([...label, record(27, ints(100, 50)), record(22, ints(1)), glyphs(0x14, [0, 0, 0, 0]), record(54, ints(200, 50))]));
    expect(paths(moved).map(path => path.attrs.d)).toEqual(["M 108 50 L 200 50"]);
    const hatched = record(39, ints(1, 2, 0, 3)), triangle = record(86, Buffer.concat([bounds, ints(3), shorts(0, 0, 10, 0, 0, 10)]));
    expect(emfSvg(emf([hatched, line]))).toBeDefined();
    expect(emfSvg(emf([hatched, select(1), triangle]))).toBeUndefined();
    expect(emfSvg(emf([line, record(81, Buffer.alloc(80))]))).toBeUndefined();
    expect(emfSvg(emf([line], false))).toBeUndefined();
    const unsigned = emf([line]); unsigned.writeUInt32LE(0, 40);
    expect(emfSvg(unsigned)).toBeUndefined();
    expect(emfSvg(emf([]))).toBeUndefined();
  });

  it("shows an EMF picture in a Word document at its display size instead of a placeholder", async () => {
    const zip = new JSZip();
    zip.file("word/document.xml", '<w:document xmlns:w="w" xmlns:a="a" xmlns:r="r" xmlns:wp="wp"><w:body><w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="457200"/><a:blip r:embed="figure"/></wp:inline></w:drawing></w:r></w:p></w:body></w:document>');
    zip.file("word/_rels/document.xml.rels", '<Relationships><Relationship Id="figure" Target="media/image1.emf"/></Relationships>');
    zip.file("word/media/image1.emf", emf([polyline(0, 0, 10, 10)]));
    const model = await parseWord(await zip.generateAsync({ type: "uint8array" }));
    const p = model.sections[0]!.blocks[0]!; if (p.kind !== "paragraph") throw Error("missing paragraph");
    expect(p.inlines).toMatchObject([{ kind: "image", width: 96, height: 48 }]);
    expect(model.assets.map(asset => asset.mime)).toEqual(["image/svg+xml"]);
    expect(model.warnings).toEqual([]);
  });
});
