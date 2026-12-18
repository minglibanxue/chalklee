import { bitmap } from "../docImages";
import { brushCost, brushFill, imageSource, readBrush } from "./brush";
import { paperScale } from "./metrics";
import { inkOpacity, printColor } from "./styles";
import { dimension } from "./dimensions";
import { formText, type FrameRow } from "./formText";
import { equationText, readEquation } from "./formula";
import { emfSvg } from "../emf";
import type { TextStyle, WordAsset, WordPageSettings } from "../model";
import { type Binary, escapeXml, frameEnd, readLine } from "./binary";

type Point = [number, number];
export type Matrix = [number, number, number, number, number, number];
const identity: Matrix = [1, 0, 0, 1, 0, 0];
function apply([a, b, c, d, e, f]: Matrix, [x, y]: Point): Point {
  return [a * x + c * y + e, b * x + d * y + f];
}
function compose(m: Matrix, [a, b, c, d, e, f]: Matrix): Matrix {
  return [m[0]*a + m[2]*b, m[1]*a + m[3]*b, m[0]*c + m[2]*d, m[1]*c + m[3]*d, ...apply(m, [e, f])];
}

/** The brush and path map into the same parent coordinate system.
 * SVG paint servers are evaluated inside the path's transform. */
function localPaint([a, b, c, d, e, f]: Matrix, brush: Matrix): Matrix {
  const det = a*d - b*c;
  if (Math.abs(det) < 1e-10) return identity;
  return compose([d/det, -b/det, -c/det, a/det, (c*f-d*e)/det, (b*e-a*f)/det], brush);
}

/** Some image resources wrap a single opaque, uncropped DIB in an EMF.
 * Only unwrap the simple full-source STRETCHBLT form, with no prior or
 * subsequent painting and no source-space transform. */
function bitmapResource(data: Binary, start: number, size: number) {
  const end = start + size;
  let p = start;
  for (const kind of [1, 17, 11, 9]) {
    if (p + 8 > end || data.int(p) !== kind) return;
    const length = data.int(p + 4);
    if (length < 8 || length > end - p) return;
    p += length;
  }
  if (p + 160 > end || data.int(p) !== 77 || data.int(p + 40) !== 0xcc0020 ||
      data.int(p + 44) || data.int(p + 48) || data.float(p + 52) !== 1 || data.float(p + 64) !== 1 ||
      data.int(p + 56) || data.int(p + 60) || data.int(p + 68) || data.int(p + 72) || data.int(p + 80)) return;
  const length = data.int(p + 4), width = data.int(p + 100), height = data.int(p + 104);
  if (width < 1 || height < 1 || width * height > 4194304 || length !== 160 + width * height * 4 ||
      p + length + 8 > end || data.int(p + length) !== 14 || data.int(p + length + 4) !== end - p - length) return;
  if (data.int(p + 148) !== 0xff0000 || data.int(p + 152) !== 0xff00 || data.int(p + 156) !== 0xff) return;
  if (data.int(p + 84) !== 108 || data.int(p + 88) !== 52 || data.int(p + 92) !== 160 || data.int(p + 96) !== length - 160 ||
      data.int(p + 108) !== 40 || data.int(p + 112) !== width || data.int(p + 116) !== height ||
      data.int(p + 120) !== 0x200001 || data.int(p + 124) !== 3 || data.int(p + 140) !== 0) return;
  return bitmap(data.bytes(p + 108, length - 108));
}

/** Indexed image resources precede the style tables. Never display the pool as a gallery:
 * a resource can belong to a master, an unused style, or several different pictures. */
export function pictures(data: Binary, until: number) {
  const images = new Map<number, WordAsset>();
  for (let p = 10; p + 12 < until; p++) {
    if (data.byte(p) !== 137 && data.byte(p) !== 255 && data.byte(p) !== 71 && data.byte(p) !== 1) continue;
    const size = data.int(p - 4);
    if (size < 20 || size > 16 * 1024 * 1024 || p + size > until) continue;
    const png = data.int(p) === 0x474e5089 && data.int(p + 4) === 0x0a1a0a0d && data.int(p + size - 8) === 0x444e4549;
    const gif = data.int(p) === 0x38464947 && data.byte(p + 5) === 97 && data.byte(p + size - 1) === 59;
    const jpg = data.word(p) === 0xd8ff && data.word(p + size - 2) === 0xd9ff;
    if (size >= 88 && data.int(p) === 1 && data.int(p + 40) === 0x464d4520 && data.int(p + 48) === size) {
      const picture = bitmapResource(data, p, size);
      if (picture) images.set(data.word(p - 10), picture);
      else {
        const bytes = emfSvg(data.bytes(p, size));
        if (bytes) images.set(data.word(p - 10), { bytes, mime: "image/svg+xml" });
      }
      p += size - 1;
      continue;
    }
    if (!png && !jpg && !gif) continue;
    images.set(data.word(p - 10), { bytes: data.bytes(p, size), mime: png ? "image/png" : gif ? "image/gif" : "image/jpeg" });
    p += size - 1;
  }
  return images;
}

const rgb = (data: Binary, p: number) => "#" + [2, 1, 0].map(i => data.byte(p + i).toString(16).padStart(2, "0")).join("");

/** Named theme ink is also resolved in the frame styles, as a BGR color. */
export function drawingTheme(data: Binary, until: number) {
  for (let p = until - 8; p >= 0; p--) {
    if (data.word(p) === 0x4002 && data.byte(p + 2) === 0x1e && data.byte(p + 6) === 255) return rgb(data, p + 3);
  }
  return "#185ca8";
}

export function isCanvas(data: Binary, p: number) {
  return data.int(p) === -57312 && (data.word(p + 4) & ~0x30) === 0;
}

export function nextDrawing(data: Binary, from: number, until: number) {
  for (let p = from; p + 38 < until; p++) {
    const type = data.word(p);
    if (type === 0x3908 && data.word(p + 6) === 0xffff && data.word(p + 8) === 0xa002) {
      // A label can have an embedded icon of its own.
      let q = p + 32;
      for (let mask = data.byte(p + 31); mask; mask >>= 1) if (mask & 1) q += 4;
      try {
        const line = readLine(data, q + 6);
        if (line.text.startsWith("\x08") && line.end + 12 < until && data.word(line.end) === 0x40 && isCanvas(data, line.end + 6)) {
          p = line.end + 6;
          continue;
        }
      } catch { /* A byte sequence inside a path. */ }
    }
    if (type === 0x40 && isCanvas(data, p + 6) || type === 0x81 && isCanvas(data, p + 10)) return p;
  }
}

/** Read text in diagram frames independently of the surrounding paragraph. A
 * presentation placeholder has both a formatting stream and a content stream. */
function frameText(data: Binary, at: number, limit: number, layerEnd: number) {
  const rows: FrameRow[] = [];
  let p = at;
  if (data.word(p) !== 7 && data.word(p + 2) === 7) p += 2;
  for (let stream = 0; stream < 2 && p + 8 < limit && data.word(p) === 7; stream++) {
    const count = data.int(p + 4);
    if (count < 0 || count > 1000) throw new RangeError();
    p += 8;
    for (let row = 0; row < count; row++) {
      const font = data.word(p), line = readLine(data, p);
      const runs = data.byte(8) > 0x32 && !/[\x05\x06\x08]/.test(line.text) ? p + 6 + 2 * line.text.length : undefined;
      p = line.end;
      let label = "", option = 0;
      for (const c of line.text) {
        if (c === "\t" || c === "\n") p += data.controlBytes(c);
        if (c === "\x08") {
          if (data.word(p) === 0x27 && data.word(p + 4) === 0x8000 && option < 26) {
            label += String.fromCharCode(65 + option++) + "．";
            p += 6;
            continue;
          }
          if (data.word(p) === 0x40 && isCanvas(data, p + 6)) {
            // A nested illustration has its own shape records in the layer.
            // Resume the text at a validated paragraph or frame terminator.
            limit = frameEnd(data, p + 38, layerEnd) ?? limit;
            p += 38;
            while (p + 11 <= limit) {
              if (data.word(p) === 0x3908 && data.word(p + 6) === 0xffff && data.word(p + 8) === 0xa004) {
                const end = frameEnd(data, p + 10, limit);
                if (end) { p = end; continue; }
              }
              const spacing = data.word(p + 2);
              const valid = data.trailerLength === 10 ? data.word(p + 6) === 0xffff : !data.int(p + 6);
              if (valid && (spacing === 25 || spacing === 50) && data.word(p) < 4096) {
                try {
                  const next = data.paragraphEnd(p);
                  if (row + 1 === count ? data.word(next) === 0xffff : readLine(data, next).end < limit) break;
                } catch { /* Still inside the illustration. */ }
              }
              p++;
            }
            if (p + 11 > limit) throw new RangeError();
            continue;
          }
          const eq = readEquation(data, p);
          p = eq.end;
          label += equationText(eq);
        } else if (c === "\x05" || c === "\x06") throw new RangeError();
        else label += c;
      }
      rows.push({ text: label, font, runs, trailer: p });
      p = data.paragraphEnd(p);
      if (p > limit) throw new RangeError();
    }
    if (data.word(p) !== 0xffff) throw new RangeError();
    p += data.byte(8) <= 0x30 ? 7 : 8;
    if (!rows.some(r => r.text) && p + 2 < limit && data.word(p) === 7) rows.length = 0;
  }
  return rows;
}

const textUnits = (text: string) => Array.from(text).reduce((n, c) => n + (c.charCodeAt(0) < 128 ? 0.58 : 1), 0);

function labelRows(rows: string[], [x,y]: Point, [x2,y2]: Point) {
  const width = Math.abs(x2-x), height = Math.abs(y2-y);
  if (width && height && rows.some(text => text.length > 24)) {
    const units = rows.reduce((n, row) => n + textUnits(row), 0);
    const wrap = Math.max(12, Math.ceil(Math.sqrt(units * width * 1.2 / height)));
    rows = rows.flatMap(row => {
      const lines = [""];
      let used = 0;
      for (const c of row) {
        const advance = c.charCodeAt(0) < 128 ? 0.58 : 1;
        if (used + advance > wrap && !/[，。！？、：；）】,.!?)”]/.test(c)) { lines.push(""); used = 0; }
        lines[lines.length-1] += c;
        used += advance;
      }
      return lines;
    });
  }
  const step = height / Math.max(1, rows.length);
  const lengths = rows.map(textUnits);
  const size = Math.min(step * 0.83, width / lengths.reduce((max, n) => Math.max(max, n), 1));
  const numbered = rows.length > 1 && rows.every(row => /^\s*\d+[.．、]?\s*$/.test(row));
  const anchor = numbered ? "start" : "middle";
  return rows.map((text, i) => text ? `<text x="${numbered ? Math.min(x,x2) : (x+x2)/2}" y="${Math.min(y,y2)+step*(i+0.5)}" font-size="${size}" dominant-baseline="central" text-anchor="${anchor}">${escapeXml(text)}</text>` : "").join("");
}

export interface Thumbnail { resume: number; asset: WordAsset }
export interface Layer { start: number; end: number }

/** Background pages are stored before the body. Keep the full list of layer
 * boundaries, including empty layers, so artwork never spills across pages. */
export function masterLayers(data: Binary, until: number) {
  const layers: Layer[] = [];
  for (let p = 20; p + 32 <= until; p++) {
    if (!isCanvas(data, p)) continue;
    if (layers.length) layers.at(-1)!.end = Math.min(p, layers.at(-1)!.end);
    if (data.word(p - 2) !== 1 || data.int(p + 28) <= 0) continue;
    const id = data.word(p - 4);
    if (id > 256 && id !== 1200 && id !== 512 && id !== 768) continue;
    if (layers.length >= 256) throw new RangeError();
    layers.push({ start: p, end: until });
  }
  return layers;
}

function coordinateAxes(data: Binary, pts: Point[], pos: number, limit: number, include: (point: Point) => void,
  fonts: Map<number, TextStyle>, color: (offset: number) => string) {
  const [[ox,oy],[x1,y1],[x2,y2]] = pts;
  // The reference before the three label offsets is a document-local
  // font index. The label mask, not that index, determines their presence.
  const axes = pos + 100 <= limit && data.byte(pos + 99) <= 7
    && (!data.byte(pos + 99) || pos + 106 <= limit && data.word(pos + 100) === 8 && data.int(pos + 102) === 1);
  const size = axes ? (fonts.get(data.word(pos + 73))?.size ?? 12) / paperScale : 1400;
  const ink = axes && data.int(pos + 31) ? color(pos + 31) : "#171717";
  const weight = axes ? Math.max(40, Math.min(400, data.word(pos + 27))) : 90;
  let shape = `<path d="M${x1} ${oy}H${x2} M${ox} ${y2}V${y1}" stroke="${ink}" stroke-width="${weight}"/>`;
  if (axes) {
    const arrow = Math.min(1000, weight * 7);
    shape += `<path fill="${ink}" d="M${x2} ${oy}l${-arrow} ${-arrow/3}v${2*arrow/3}Z M${ox} ${y1}l${-arrow/3} ${arrow}h${2*arrow/3}Z"/>`;
  }
  // Offsets are relative to the origin and the two positive tips.
  // In particular the origin label may lie on either side of the axis.
  const offsets = [-400, 400, 900, 0, -400, 0];
  const names = ["O", "x", "y"];
  if (axes) {
    for (let j = 0; j < 6; j++) {
      const delta = data.float(pos + 75 + j * 4);
      if (Number.isFinite(delta) && Math.abs(delta) < 100000) offsets[j] = delta;
    }
    const mask = data.byte(pos + 99);
    let cursor = pos + 100;
    for (let j = 0; j < 3; j++) {
      if (!(mask & (1 << j))) { names[j] = ""; continue; }
      if (cursor + 12 > limit || data.word(cursor) !== 8 || data.int(cursor + 2) !== 1) break;
      let line;
      try { line = readLine(data, cursor + 6); } catch { break; }
      if (line.end + 6 > limit || data.word(line.end + 2) !== 65535) break;
      names[j] = escapeXml(line.text);
      cursor = line.end + 6;
    }
  }
  const [dx, dy, xx, xy, yx, yy] = offsets;
  const labels = [[ox + dx, oy + (Math.abs(dy) <= 1 ? dy * size : dy) + size * .44],
    [x2 + xx, oy + (Math.abs(xy) <= 1 ? xy * size : xy)], [ox + yx, y1 + yy + size * .5]];
  shape += `<g font-size="${size}" dominant-baseline="central" font-style="italic" font-family="Times New Roman, serif">`;
  for (const [j, [lx, ly]] of labels.entries()) {
    if (!names[j]) continue;
    include([lx, ly]);
    shape += `<text x="${lx}" y="${ly}" text-anchor="${offsets[j*2] < 0 ? "end" : "start"}">${names[j]}</text>`;
  }
  shape += "</g>";
  return shape;
}

export interface DrawingStyles {
  fonts: Map<number, TextStyle>;
  palette: string[];
  theme: string;
}
type MasterSheet = { page: WordPageSettings } & (
  | { fields: { x: number; y: number; color: string; size: number }[] }
  | { number: number; centered: ReadonlySet<number> }
);

/** A closed primitive in a compound path contributes a contour, including
 * holes. Apply its transform to the control points as well as the vertices. */
function closedBox(x: number, y: number, right: number, bottom: number, rx: number, ry: number,
  project: (point: Point) => Point, paths: Point[][]) {
  const pts: Point[] = [];
  paths.push(pts);
  const point = (a: number, b: number) => {
    const p = project([a, b]);
    pts.push(p);
    return p;
  };
  if (!rx || !ry) return `M${point(x, y)}L${point(right, y)}L${point(right, bottom)}L${point(x, bottom)}Z`;
  const k = 1 - 4 * (Math.SQRT2 - 1) / 3, dx = k * rx, dy = k * ry;
  return `M${point(x + rx, y)}L${point(right - rx, y)}C${point(right - dx, y)} ${point(right, y + dy)} ${point(right, y + ry)}`
    + `L${point(right, bottom - ry)}C${point(right, bottom - dy)} ${point(right - dx, bottom)} ${point(right - rx, bottom)}`
    + `L${point(x + rx, bottom)}C${point(x + dx, bottom)} ${point(x, bottom - dy)} ${point(x, bottom - ry)}`
    + `L${point(x, y + ry)}C${point(x, y + dy)} ${point(x + dx, y)} ${point(x + rx, y)}Z`;
}

// The dash lengths and gaps in an EE pen are multiples of its width.
// The low byte selects the pattern. Other bits describe the pen caps.
const dashLengths = [
  [], [1, 2], [1, 4], [4, 3], [8, 3.3], [12, 3.6], [16, 4],
  [10, 3, 2, 3], [20, 3.5, 2.5, 3.5], [40, 4, 3, 4], [80, 4.5, 3.5, 4.5], [160, 5, 4, 5],
  [20, 3, 2, 3, 2, 3], [40, 4, 3, 4, 3, 4], [80, 5, 4, 5, 4, 5]
];
function pen(style: number, width: number) {
  const weight = Math.max(1, Math.min(10000, width));
  const dash = dashLengths[style & 255];
  return `stroke-width="${weight}"` + (dash?.length ? ` stroke-dasharray="${dash.map(n => n * weight).join(" ")}"` : "");
}

/** Only emit locally generated SVG primitives.
 * Paths with multiple contours carry their transform last. */
export function draw(data: Binary, start: number, end: number, images: Map<number, WordAsset>, styles: DrawingStyles, sheet?: { width: number; height: number; left?: number; top?: number }, background?: Layer, thumbnails?: Map<number, Thumbnail>, master?: MasterSheet) {
  const { fonts } = styles;
  const records: Layer[] = [];
  const svg: string[] = [];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, incomplete = false;
  let budget = 100_000, pictureBytes = 0;
  let glyph: string | undefined;
  for (const layer of background ? [background, { start, end }] : [{ start, end }]) {
    const from = records.length;
    const header = data.firstSlides ? 20 : data.byte(8) === 0x18 ? 26 : 32;
    for (let p = layer.start + header; p + 12 < layer.end; p++) {
      const child = thumbnails?.get(p);
      if (child) {
        if (records.length > from) records.at(-1)!.end = p;
        records.push({ start: p, end: child.resume });
        p = child.resume - 1;
        continue;
      }
      const annotation = data.word(p) === 0x3e00 && data.word(p + 6) === 0xffff && (data.word(p + 8) & 0xff00) === 0x8000;
      if (!annotation) {
        if (data.byte(p) < 8 || data.byte(p) > 15 || data.byte(p + 1) < 0x30 || data.byte(p + 1) > 0x3a) continue;
        if (data.word(p + 6) !== 0xffff && data.byte(8) > 0x18 || (data.byte(p + 5) & ~0x8c)) continue;
      }
      if (records.length > from) records.at(-1)!.end = p;
      records.push({ start: p, end: layer.end });
      if (records.length > 5000) throw new RangeError();
    }
    if (records.length - from < data.int(layer.start + header - 4)) incomplete = true;
  }
  let pos = 0, limit = 0;
  const take = (n: number) => {
    if (n < 0 || pos + n > limit) throw new RangeError();
    pos += n; return pos - n;
  };
  const byte = () => data.byte(take(1)), word = () => data.word(take(2)), int = () => data.int(take(4));
  const matrix = () => {
    const mask = byte(), values: Matrix = [...identity];
    if (mask > 63) throw new RangeError();
    for (let i = 0; i < 6; i++) if (mask & (1 << i)) {
      const value = data.float(take(4));
      if (!Number.isFinite(value) || Math.abs(value) > (i < 4 ? 100 : 1e7)) throw new RangeError();
      values[i] = value;
    }
    return values;
  };
  const points = () => {
    const n = word();
    if (!n || n * 8 > limit - pos || (budget -= n) < 0) throw new RangeError();
    return Array.from({ length: n }, (): Point => [int(), int()]);
  };
  const include = (m: Matrix, point: Point) => {
    const [x, y] = apply(m, point);
    if (!Number.isFinite(x + y) || Math.abs(x) > 1e7 || Math.abs(y) > 1e7) throw new RangeError();
    left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
  };
  const color = (p: number) => printColor(data.int(p), styles);
  const picture = (key: number) => {
    const asset = images.get(key);
    if (!asset || pictureBytes + asset.bytes.length > 16 * 1024 * 1024) return;
    pictureBytes += asset.bytes.length;
    return asset;
  };
  // In a form a short label may follow its own outlined cell. Keep
  // only the immediately preceding box, in common page coordinates.
  let cell: { center: Point; width: number; height: number } | undefined;
  const groups: { remaining: number; transform: Matrix }[] = [];
  for (const { start: at, end: until } of records) {
    const previousCell = cell;
    cell = undefined;
    pos = at + 10; limit = until;
    if (at >= start && background) { groups.length = 0; background = undefined; }
    while (groups.length && !groups.at(-1)!.remaining) groups.pop();
    const group = groups.at(-1), parent = group?.transform ?? identity;
    if (group) group.remaining--;
    const tag = data.word(at + 8);
    try {
      let shape = "", m: Matrix;
      // Constraint handles have no ink. Their positions are already reflected
      // in the vertices of the associated paths.

      if (data.word(at) === 0x3a08 && (tag & 0xfe00) === 0x7000) continue;
      if (data.word(at) === 0x330f) {
        pos = at + (data.byte(at + 2) === 255 ? 24 : 20);
        const flags = byte(), fill = !!(flags & 16), compound = !!(flags & 8);
        // Early paths can store a single contour or segment without its count.
        const compact = data.byte(8) <= 0x18 ? flags & 3 : 0;
        const contours = compact ? 1 : word();
        if (!contours || contours > 4096) throw new RangeError();
        const paths: Point[][] = [];
        let pathMatrix = identity;
        for (let j = 0; j < contours; j++) {
          const segments = compact === 2 ? 1 : int();
          if (segments < 1 || segments > 4096) throw new RangeError();
          for (let i = 0; i < segments; i++) {
            if (--budget < 0) throw new RangeError();
            const kind = word();
            const local = compound ? identity : matrix();
            if (!compound && segments === 1 && contours === 1) pathMatrix = local;
            const separate = !compound && (segments > 1 || contours > 1);
            const project = (point: Point) => separate ? apply(local, point) : point;
            if (kind === 0x4284 || kind === 0x4286) {
              const circle = kind === 0x4284;
              const vertices = circle ? word() : byte();
              const r = circle ? data.float(take(4)) : 0;
              const cx = circle ? data.float(take(4)) : int(), cy = circle ? data.float(take(4)) : int();
              const angle = data.float(take(4));
              const radius = circle ? r : int();
              if (!Number.isFinite(cx + cy + radius) || radius <= 0 || radius > 1e6) throw new RangeError();
              // The regular polygon count includes the repeated closing point.
              if (!circle && vertices >= 4 && vertices <= 129 && Number.isFinite(angle)) {
                if ((budget -= vertices) < 0) throw new RangeError();
                const pts = Array.from({ length: vertices - 1 }, (_, i): Point => {
                  const a = angle + (i * 2 + 1) * Math.PI / (vertices - 1);
                  return project([cx + radius * Math.cos(a), cy + radius * Math.sin(a)]);
                });
                paths.push(pts);
                shape += "M" + pts.join("L") + "Z";
                continue;
              }
              if (contours > 1 || segments > 1) {
                if ((budget -= 17) < 0) throw new RangeError();
                shape += closedBox(cx - radius, cy - radius, cx + radius, cy + radius, radius, radius, project, paths);
              } else {
                paths.push([[cx-radius,cy-radius],[cx+radius,cy+radius]]);
                shape = `<circle cx="${cx}" cy="${cy}" r="${radius}"/>`;
              }
              continue;
            }
            if (kind === 0x4087) {
              const sides = byte(), x = int(), y = int(), angle = data.float(take(4)), radius = int();
              take(4);
              const inner = int();
              if (sides < 3 || sides > 128 || !Number.isFinite(angle)) throw new RangeError();
              const vertices = Array.from({ length: sides * 2 }, (_, i): Point => {
                const r = i % 2 ? inner : radius, a = i*Math.PI/sides - Math.PI/2 + angle;
                return project([x + r*Math.cos(a), y + r*Math.sin(a)]);
              });
              paths.push(vertices);
              shape += "M" + vertices.join("L") + "Z";
              continue;
            }
            const pts = points();
            if (kind === 0x4306 || kind === 0x4307 || kind === 0x4282 || kind === 0x42c1) {
              // Circular segments store a point on the arc as well as both
              // endpoints. Equal endpoints represent a complete circle.
              const [a,,c] = pts;
              const sweep = int(), radius = data.float(take(4));
              take(8);
              const cx = int(), cy = int();
              if (!Number.isFinite(radius) || radius <= 0 || radius > 1e7) throw new RangeError();
              const start = Math.atan2(a[1] - cy, a[0] - cx);
              const finish = Math.atan2(c[1] - cy, c[0] - cx);
              const turn = 2 * Math.PI;
              const angle = sweep ? (finish - start + turn) % turn || turn : -((start - finish + turn) % turn || turn);
              const steps = Math.ceil(Math.abs(angle) / (Math.PI / 16));
              const curve: Point[] = [];
              for (let step = 0; step <= steps; step++) {
                const theta = start + angle * step / steps;
                const point: Point = step === 0 ? a : step === steps ? c : [cx + radius*Math.cos(theta), cy + radius*Math.sin(theta)];
                curve.push(separate ? apply(local, point) : point);
              }
              paths.push(curve);
              shape += (i ? "" : "M" + curve[0]) + "L" + curve.slice(1).join(" ");
              continue;
            }

            if (kind === 0x4283 || kind === 0x4281 || kind === 0x4285 || kind === 0x410b || kind === 0x410c) {
              const [[x, y], [x2, y2]] = pts;
              const w = Math.abs(x2 - x), h = Math.abs(y2 - y);
              const radius = kind === 0x4283 || kind === 0x410b ? Math.abs(int()) : 0;
              if (kind === 0x4283) take(12);
              else if (kind === 0x4281) take(5);
              if (segments > 1 || contours > 1) {
                if ((budget -= 17) < 0) throw new RangeError();
                const rx = kind === 0x4285 ? w / 2 : Math.min(radius, w / 2);
                const ry = kind === 0x4285 ? h / 2 : Math.min(radius, h / 2);
                shape += closedBox(Math.min(x, x2), Math.min(y, y2), Math.max(x, x2), Math.max(y, y2), rx, ry, project, paths);
                continue;
              }
              paths.push(pts);
              shape = kind === 0x4285 ? `<ellipse cx="${(x + x2)/2}" cy="${(y + y2)/2}" rx="${w/2}" ry="${h/2}"/>`
                : `<rect x="${Math.min(x,x2)}" y="${Math.min(y,y2)}" width="${w}" height="${h}" rx="${radius}"/>`;
              continue;
            }
            if (separate) for (const [index, pt] of pts.entries()) pts[index] = project(pt);
            paths.push(pts);
            if (kind === 0x4488) {
              take(4);
              shape += "M" + pts.join("L") + "Z";
            } else if (kind === 0x4489 || kind === 0x4a8a) {
              if (kind === 0x4489) take(8);
              shape += "M" + pts.join("L");
            } else if (kind >= 0x4701 && kind <= 0x4705 || kind === 0x4708) {
              if (kind === 0x4705) take(4);
              shape += (i ? "" : "M" + pts[0]) + (pts.length > 1 ? (kind === 0x4703 ? "C" : "L") + pts.slice(1).join(" ") : "");
            } else throw new RangeError();
          }
          // In the first slide format each contour in a multi-contour
          // object has a link ID. The last ID need not be the null marker.
          if (data.firstSlides && contours > 1) take(2);
          else if (data.byte(8) <= 0x18 && (compound || j + 1 < contours) && pos + 2 <= limit && data.word(pos) === 0xffff) take(2);
        }
        if (compound) pathMatrix = matrix();
        m = compose(parent, pathMatrix);
        for (const pts of paths) for (const pt of pts) include(m, pt);
        const ink = data.int(at + 8) ? color(at + 8) : "none";
        let paint = "none", opacity = 1;
        if (fill) {
          const type = byte();
          opacity = byte() / 255;
          // Isolate unknown paint records from the already decoded outline.
          try {
            const brush = readBrush(data, type, take);
            if (typeof brush === "number") opacity *= inkOpacity(brush);
            else {
              if ((budget -= brushCost(brush)) < 0) throw new RangeError();
              brush.matrix = localPaint(pathMatrix, brush.matrix);
            }
            paint = brushFill(brush, "b" + at, styles, svg, picture);
            if (paint === "none") incomplete = true;
          } catch { incomplete = true; }
        }
        if (!shape.startsWith("<")) shape = `<path d="${shape}" fill-rule="evenodd"/>`;
        if (master && "number" in master && shape.startsWith("<rect ") && paint === "none" &&
            ink !== "none" && !m[1] && !m[2]) {
          const [[x1, y1], [x2, y2]] = paths[0];
          const strokeWidth = Math.abs(data.int(at + 16));
          cell = { center: apply(m, [(x1 + x2) / 2, (y1 + y2) / 2]),
            width: (Math.abs(x2 - x1) - strokeWidth) * Math.abs(m[0]),
            height: (Math.abs(y2 - y1) - strokeWidth) * Math.abs(m[3]) };
        }
        const stroke = pen(data.byte(at + 12), data.int(at + 16));
        const alpha = inkOpacity(data.int(at + 8));
        shape = `<g fill="${paint}" fill-opacity="${opacity}" stroke="${ink}" stroke-opacity="${alpha}" ${stroke}>${shape}</g>`;
      } else if (tag === 0xa002) {
        const x = data.int(at + 15), y = data.int(at + 19);
        const ax = data.float(at + 23), ay = data.float(at + 27);
        pos = at + 31;
        m = compose(parent, matrix());
        const font = fonts.get(data.word(pos + 6));
        const line = readLine(data, pos + 6);
        pos = line.end;
        let pageField = false;
        const text = line.text.replace(/[\x05\x06\x08]/g, () => {
          if (data.word(pos) === 0x40 && isCanvas(data, pos + 6)) return "";
          if (data.word(pos) === 0x24) { pos += 10; pageField = true; return "#"; }
          const eq = readEquation(data, pos);
          pos = eq.end;
          return equationText(eq);
        });
        // Labels store an anchor point and fractions of their own bounds.
        const width = Math.max(1, textUnits(text)) * 2100;
        const tx = x - width * (ax >= 0 && ax <= 1 ? ax : 0);
        const ty = y - 2100 * (ay >= 0 && ay <= 1 ? ay : 0);
        include(m, [tx,ty]); include(m, [tx+width,ty+2100]);
        if ((master || sheet && font) && !ax && !ay) {
          const size = font?.size ?? 16, color = font?.color ?? "#171717";
          if (master && "fields" in master && pageField && text === "#") {
            const [fx, fy] = apply(m, [x, y]);
            master.fields.push({ x: fx * paperScale + master.page.left, y: fy * paperScale + master.page.top, color, size });
            continue;
          }
          const label = master && "number" in master && pageField && text === "#" ? String(master.number) : text;
          let cx = x, cy = y, em = size / paperScale;
          let family = font?.font === "微软雅黑" ? "sans-serif" : "serif";
          if (previousCell && !m[1] && !m[2] && m[0] && m[3] && /^[A-Z0-9]$/.test(label)) {
            const { center: [mx, my], width, height } = previousCell;
            const [px, py] = apply(m, [x, y]);
            if (Math.abs(mx - px) < width / 4 && Math.abs(my - py) < height / 4) {
              cx += (mx - px) / m[0];
              cy += (my - py) / m[3];
              em = Math.min(em, width / Math.abs(m[0]), height / Math.abs(m[3]));
              if (font?.latinFont === "Times New Roman") family = "Times New Roman, serif";
            }
          }
          shape = `<text x="${cx}" y="${cy}" fill="${color}" text-anchor="middle" dominant-baseline="central" font-size="${em}" font-family="${family}">${escapeXml(label)}</text>`;
        } else shape = `<text x="${tx}" y="${ty+1670}" font-size="2100">${escapeXml(text)}</text>`;
      } else {
        m = compose(parent, matrix());
        if (data.word(at) === 0x3e00) {
          shape = dimension(data, tag, pos, limit, point => include(m, point));
          svg.push(`<g transform="matrix(${m.join(" ")})">${shape}</g>`);
          continue;
        }
        const pts = points();
        // The last pair of an image is reserved, not a third vertex.
        for (const pt of tag === 0xa010 ? pts.slice(0, 2) : pts) include(m, pt);
        const [[x,y], second] = pts;
        if (tag === 0x6002 && data.word(at) === 0x3109 && second) {
          take(5);
          const cols = byte(), rows = byte(), ink = word(), weight = int();
          if (!cols || !rows || (budget -= cols + rows + 2) < 0) throw new RangeError();
          const [x2, y2] = second;
          let path = "";
          for (let c = 0; c <= cols; c++) path += `M${x + (x2-x)*c/cols} ${y}V${y2}`;
          for (let r = 0; r <= rows; r++) path += `M${x} ${y + (y2-y)*r/rows}H${x2}`;
          shape = `<path d="${path}" fill="none" stroke="${printColor(ink, styles)}" stroke-width="${Math.max(1, Math.min(800, weight))}"/>`;
        } else if (tag === 0xb001) {
          if (groups.length >= 16) throw new RangeError();
          groups.push({ remaining: data.word(limit - 2), transform: m }); continue;
        } else if (tag === 0xa001) {
          // A diagram node contains a grid. Use the cell stream in reading order.
          const count = data.int(pos + 13);
          if (count < 1 || count > 128) throw new RangeError();
          pos += 21;
          const cells: string[] = [];
          for (let cell = 0; cell < count; cell++) {
            const rows = data.int(pos + 2);
            if (rows < 1 || rows > 100) throw new RangeError();
            pos += 6;
            const lines: string[] = [];
            for (let i = 0; i < rows; i++) {
              const line = readLine(data, pos);
              if (/[\x05\x06\x08]/.test(line.text)) throw new RangeError();
              lines.push(line.text);
              const tabs = data.tabReferences ? 2 * (line.text.split("\t").length - 1) : 0;
              pos = data.paragraphEnd(line.end + tabs);
            }
            if (pos > limit || data.word(pos) !== 0xffff) throw new RangeError();
            pos += data.byte(8) <= 0x30 ? 17 : 18;
            cells.push(lines.join(" "));
          }
          shape = labelRows(cells, pts[0], second);
        } else if (tag === 0xa004 || tag === 0xa008 || tag === 0xafff) {
          const rows = frameText(data, pos + 5, limit, background?.end ?? end);
          if (!rows.length && tag !== 0xafff) throw new RangeError();
          const formatted = master && "number" in master
            ? formText(data, rows, pts[0], second, fonts, master.centered) : undefined;
          shape = formatted ?? labelRows(rows.map(r => r.text), pts[0], second);
          if (!shape) continue;
        } else if (tag === 0x600d) {
          const font = fonts.get(word());
          const size = Math.min(6400, (font?.size ?? 16) / paperScale);
          take(2);
          const n = byte(), sup = byte(), sub = byte();
          take(10);
          const text = escapeXml(data.text(take(n*2), n)), prime = escapeXml(data.text(take(sup*2), sup)), suffix = escapeXml(data.text(take(sub*2), sub));
          include(m, [x + size, y - size/2]);
          const subscript = suffix ? `<tspan dy="${size*0.24}" font-size="70%">${suffix}</tspan>` : "";
          shape = `<text x="${x}" y="${y}" font-size="${size}" fill="${font?.color ?? "#171717"}" text-anchor="middle" dominant-baseline="central" font-family="Times New Roman, serif" font-style="${font && !font.italic ? "normal" : "italic"}">${text}${prime}${subscript}</text>`;
        } else if (tag === 0x6006) {
          take(10);
          const n = byte();
          const text = data.text(take(n*2), n);
          shape = labelRows([text], pts[0], second);
        } else if (tag === 0x6001) {
          const ink = int();
          int();
          const radius = Math.min(100000, Math.max(50, int()));
          include(m, [x - radius, y - radius]); include(m, [x + radius, y + radius]);
          shape = `<circle cx="${x}" cy="${y}" r="${radius}" fill="${printColor(ink, styles)}" fill-opacity="${inkOpacity(ink)}"/>`;
        } else if ([0x6005, 0x6007, 0x6009, 0x600a, 0x600b, 0x5001, 0x5002, 0x5004, 0x5005].includes(tag)) {
          const [x2,y2] = second;
          const line = tag === 0x5001 && pts.length === 3 ? "M" + pts[1] + "L" + pts[0] + "L" + pts[2] : tag === 0x5002 ? `M${x},${y}V${y2}H${x2}` : "M" + pts.join("L");
          shape = `<path d="${line}" fill="none" stroke="#171717" stroke-width="80"/>`;
        } else if (tag === 0x5006) {
          shape = coordinateAxes(data, pts, pos, limit, point => include(m, point), fonts, color);
        } else if (tag === 0xa010 || (tag === 0xa020 && thumbnails)) {
          if (tag === 0xa010) take(data.firstSlides ? 9 : 8);
          const asset = tag === 0xa020 ? thumbnails?.get(at)?.asset : images.get(word());
          if (!asset || (pictureBytes += asset.bytes.length) > 16 * 1024 * 1024) throw new RangeError();
          // Some imports store even an option's punctuation as a one-glyph
          // metafile. Only unwrap a plain text record with no other artwork.
          if (records.length === 1 && asset.mime === "image/svg+xml" && asset.bytes.length <= 2048) {
            const source = new TextDecoder().decode(asset.bytes);
            glyph = source.match(/^<svg [^>]+><text [^>]+><tspan [^>]+>([\p{L}\p{N}\p{P}])<\/tspan><\/text><\/svg>$/u)?.[1];
          }
          shape = `<image${master ? ' preserveAspectRatio="none"' : ""} x="${x}" y="${y}" width="${second[0]-x}" height="${second[1]-y}" href="${imageSource(asset)}"/>`;
        } else throw new RangeError();
      }
      svg.push(`<g transform="matrix(${m.join(" ")})">${shape}</g>`);
    } catch { incomplete = true; }
  }
  if (groups.some(group => group.remaining)) incomplete = true;
  if (!svg.length || !Number.isFinite(left)) return null;
  // A standalone canvas retains the paper bounds, even if only a small area is inked.
  const pad = master ? 0 : sheet ? 2000 : 1050;
  const w = master ? master.page.width / paperScale : sheet?.width ?? right - left + pad * 2;
  const h = master ? master.page.height / paperScale : sheet?.height ?? bottom - top + pad * 2;
  if (master) { left = -master.page.left / paperScale; top = -master.page.top / paperScale; }
  else if (sheet) { left = pad - (sheet.left ?? pad); top = pad - (sheet.top ?? pad); }
  const scale = Math.min(sheet ? 600/w : 1/145, 600/w, 780/h);
  const width = Math.max(1, Math.round(w*scale)), height = Math.max(1, Math.round(h*scale));
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width*3}" height="${height*3}" viewBox="${left-pad} ${top-pad} ${w} ${h}" stroke-linejoin="round">${svg.join("")}</svg>`;
  return { asset: { bytes: new TextEncoder().encode(source), mime: "image/svg+xml" }, width, height, incomplete, glyph: height <= 32 ? glyph : undefined };
}
