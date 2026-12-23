import { escapeXml } from "./svg";
import { byteCharacters, codepages, symbolFontText } from "./wmf";
import { measureWmfAverageWidth, type WmfAverageWidth } from "./wmfFont";

/** x' = a·x + c·y + e, y' = b·x + d·y + f, in the order of an EMF XForm. */
type Matrix = [number, number, number, number, number, number];
interface Pen { kind: "pen"; hidden: boolean; hairline: boolean; width: number; color: string; cap: string; join: string; dash: number[]; dashUnit: "device" | "width" | "logical"; unsupported?: boolean }
interface Brush { kind: "brush"; hidden: boolean; color: string; unsupported?: boolean; pattern?: boolean }
interface Font { kind: "font"; height: number; width: number; weight: number; italic: boolean; underline: boolean; strike: boolean; charset: number; face: string; rotated: boolean }
type GdiObject = Pen | Brush | Font | { kind: "other" };
interface Figure { d: string; closed: boolean }
interface State {
  pen: Pen; brush: Brush; font?: Font; textColor: string; backColor: string; opaque: boolean; align: number; fillRule: string; rop: number;
  mapMode: number; windowOrg: number[]; windowExt: number[]; viewportOrg: number[]; viewportExt: number[]; world: Matrix;
  clip: string[]; meta: string[]; position?: number[]; miter: number; clockwise: boolean;
}

const identity: Matrix = [1, 0, 0, 1, 0, 0];
/** Apply p first, then q. */
const then = (p: Matrix, q: Matrix): Matrix => [
  p[0] * q[0] + p[1] * q[2], p[0] * q[1] + p[1] * q[3], p[2] * q[0] + p[3] * q[2], p[2] * q[1] + p[3] * q[3],
  p[4] * q[0] + p[5] * q[2] + q[4], p[4] * q[1] + p[5] * q[3] + q[5],
];
// GDI dash patterns as played back by Wine: cosmetic pens in device pixels, geometric pens in pen widths.
const cosmeticDashes = [[18, 6], [3, 3], [9, 6, 3, 6], [9, 3, 3, 3, 3, 3]];
const geometricDashes = [[3, 1], [1, 1], [3, 1, 1, 1], [3, 1, 1, 1, 1, 1]];
const hairlinePen = (color: string, hidden = false, dash: number[] = []): Pen => ({ kind: "pen", hidden, hairline: true, width: 0, color, cap: "round", join: "round", dash, dashUnit: "device" });
const solidBrush = (color: string, hidden = false): Brush => ({ kind: "brush", hidden, color });
const stockBrushes = ["#ffffff", "#c0c0c0", "#808080", "#404040", "#000000"];

/**
 * Vector EMF pictures (lines, curves, paths, fills, clipping and positioned text) as SVG.
 * Records that cannot be reproduced faithfully reject the picture so the caller keeps a placeholder.
 */
export function emfSvg(bytes: Uint8Array, measureAverage: WmfAverageWidth = measureWmfAverageWidth): Uint8Array | undefined {
  if (bytes.length < 88 || bytes.length > 16 * 1024 * 1024) return;
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u32 = (at: number) => view.getUint32(at, true), i32 = (at: number) => view.getInt32(at, true), i16 = (at: number) => view.getInt16(at, true);
    const headerSize = u32(4), end = u32(48);
    if (u32(0) !== 1 || u32(40) !== 0x464d4520 || end > bytes.length || headerSize < 88 || headerSize % 4 || headerSize > end) return;
    let millimetersX = i32(80), millimetersY = i32(84);
    // A legacy 88-byte header can be longer than 108 bytes solely because
    // the creator's UTF-16 description follows the device dimensions.
    const fieldsEnd = u32(60) && u32(64) ? Math.min(headerSize, u32(64)) : headerSize;
    if (fieldsEnd >= 108 && i32(100) > 0 && i32(104) > 0) { millimetersX = i32(100) / 1000; millimetersY = i32(104) / 1000; }
    const pxPerMmX = i32(72) / millimetersX, pxPerMmY = i32(76) / millimetersY;
    if (!(pxPerMmX > 0 && pxPerMmY > 0 && Number.isFinite(pxPerMmX) && Number.isFinite(pxPerMmY))) return;
    // rclFrame (0.01 mm) is the picture area that Word scales into the document.
    const left = i32(24) / 100 * pxPerMmX, top = i32(28) / 100 * pxPerMmY;
    const width = (i32(32) - i32(24)) / 100 * pxPerMmX, height = (i32(36) - i32(28)) / 100 * pxPerMmY;
    if (!(width > 0 && height > 0)) return;

    const num = (n: number) => { if (!Number.isFinite(n)) throw Error("EMF coordinate"); return String(Math.round(n * 1000) / 1000); };
    const color = (at: number) => `#${[0, 1, 2].map(i => bytes[at + i]!.toString(16).padStart(2, "0")).join("")}`;
    const objects = new Map<number, GdiObject>(), stack: State[] = [], output: string[] = [], clips = new Map<string, string>();
    // Clip ids stay distinct even if several converted pictures share one document.
    let hash = 0x811c9dc5; for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
    const prefix = `emf${(hash >>> 0).toString(36)}-`;
    let s: State = {
      pen: hairlinePen("#000000"), brush: solidBrush("#ffffff"), textColor: "#000000", backColor: "#ffffff", opaque: true, align: 0, fillRule: "evenodd", rop: 13,
      mapMode: 1, windowOrg: [0, 0], windowExt: [1, 1], viewportOrg: [0, 0], viewportExt: [1, 1], world: identity, clip: [], meta: [], position: [0, 0], miter: 10, clockwise: false,
    };
    let building: Figure[] | undefined, figure: string | undefined, path: Figure[] | undefined;

    const matrix = (): Matrix => {
      let sx = 1, sy = 1;
      if (s.mapMode === 7 || s.mapMode === 8) {
        sx = s.viewportExt[0]! / s.windowExt[0]!; sy = s.viewportExt[1]! / s.windowExt[1]!;
        if (s.mapMode === 7) { const k = Math.min(Math.abs(sx), Math.abs(sy)); sx = Math.sign(sx) * k; sy = Math.sign(sy) * k; }
      } else if (s.mapMode !== 1) {
        const mm = [0, 0, 0.1, 0.01, 0.254, 0.0254, 25.4 / 1440][s.mapMode]!;
        sx = mm * pxPerMmX; sy = -mm * pxPerMmY;
      }
      return then(s.world, [sx, 0, 0, sy, s.viewportOrg[0]! - s.windowOrg[0]! * sx, s.viewportOrg[1]! - s.windowOrg[1]! * sy]);
    };
    const point = (m: Matrix, x: number, y: number) => `${num(m[0] * x + m[2] * y + m[4])} ${num(m[1] * x + m[3] * y + m[5])}`;
    const polyline = (m: Matrix, points: number[][]) => points.map((q, i) => `${i ? "L" : "M"} ${point(m, q[0]!, q[1]!)}`).join(" ");
    const curveTo = (m: Matrix, points: number[][]) => {
      if (points.length % 3) throw Error("EMF Bézier");
      let d = ""; for (let i = 0; i < points.length; i += 3) d += ` C ${points.slice(i, i + 3).map(q => point(m, q[0]!, q[1]!)).join(" ")}`;
      return d.trim();
    };
    const box = (m: Matrix, l: number, t: number, r: number, b: number) => `M ${point(m, l, t)} L ${point(m, r, t)} L ${point(m, r, b)} L ${point(m, l, b)} Z`;

    // A dual metafile can encode a translucent polygon twice. Use its
    // solid EMF+ fill only if the GDI playback confirms the same polygon
    // between two matching PATINVERT transfers and no other ink.
    let polygon: { color: string; alpha: number; count: number; points: number } | undefined;
    let transfer: { bounds: string; ink?: string } | undefined;
    const paint = (ink: string) => {
      if (transfer) throw Error("EMF raster operation");
      polygon = undefined;
      if (output.length >= 100000) throw Error("EMF output");
      let result = ink;
      for (const shape of [...s.meta, ...s.clip]) {
        let id = clips.get(shape); if (id === undefined) { id = `${prefix}${clips.size}`; clips.set(shape, id); }
        result = `<g clip-path="url(#${id})">${result}</g>`;
      }
      output.push(result);
    };
    const strokeAttributes = () => {
      const pen = s.pen, m = matrix(), scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])), stroke = pen.hairline ? 1 : pen.width * scale;
      let result = ` stroke="${pen.color}" stroke-width="${num(stroke)}"`;
      result += pen.hairline ? ' vector-effect="non-scaling-stroke"'
        : ` stroke-linecap="${pen.cap}" stroke-linejoin="${pen.join}"${pen.join === "miter" ? ` stroke-miterlimit="${num(s.miter)}"` : ""}`;
      const unit = pen.dashUnit === "device" ? 1 : pen.dashUnit === "width" ? stroke : scale;
      if (pen.dash.length) result += ` stroke-dasharray="${pen.dash.map(n => num(n * unit)).join(" ")}"`;
      return result;
    };
    const draw = (figures: Figure[], fill: boolean, stroke: boolean, closeAll = false) => {
      if (s.rop === 11) return; // R2_NOP
      if (s.rop !== 13) throw Error("EMF raster operation");
      const fills = fill && !s.brush.hidden, strokes = stroke && !s.pen.hidden;
      if (!fills && !strokes || !figures.length) return;
      if (fills && s.brush.unsupported || strokes && s.pen.unsupported) throw Error("EMF pen or brush");
      const d = figures.map(f => closeAll && !f.closed ? `${f.d} Z` : f.d).join(" ");
      paint(`<path d="${d}" fill="${fills ? s.brush.color : "none"}"${fills ? ` fill-rule="${s.fillRule}"` : ""}${strokes ? strokeAttributes() : ""}/>`);
    };
    const flush = () => { if (figure !== undefined) { building!.push({ d: figure, closed: false }); figure = undefined; } };
    /** Self-contained figures join an open path, or are painted with the current pen and brush. */
    const shapes = (figures: Figure[], fill: boolean) => {
      if (building) { flush(); building.push(...figures); } else draw(figures, fill, true);
    };
    /** Segments that continue from the current position. */
    const extend = (m: Matrix, segments: string, last: number[]) => {
      if (!s.position) throw Error("EMF current position");
      const start = `M ${point(m, s.position[0]!, s.position[1]!)}`;
      if (building) figure = `${figure ?? start} ${segments}`; else draw([{ d: `${start} ${segments}`, closed: false }], false, true);
      s.position = last;
    };
    const arc = (l: number, t: number, r: number, b: number, xs: number, ys: number, xe: number, ye: number) => {
      const cx = (l + r) / 2, cy = (t + b) / 2, rx = Math.abs(r - l) / 2, ry = Math.abs(b - t) / 2;
      if (!(rx > 0 && ry > 0)) throw Error("EMF ellipse");
      // Visually counterclockwise as the angle grows, with the y axis pointing down.
      const angle = (x: number, y: number) => Math.atan2(-(y - cy) / ry, (x - cx) / rx), at = (a: number) => [cx + rx * Math.cos(a), cy - ry * Math.sin(a)];
      const start = angle(xs, ys); let sweep = angle(xe, ye) - start;
      if (s.clockwise) while (sweep >= 0) sweep -= 2 * Math.PI; else while (sweep <= 0) sweep += 2 * Math.PI;
      const parts = Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9), step = sweep / parts, k = 4 / 3 * Math.tan(step / 4), points: number[][] = [];
      for (let i = 0; i < parts; i++) {
        const a0 = start + i * step, a1 = a0 + step, [x0, y0] = at(a0), [x1, y1] = at(a1);
        points.push([x0! - k * rx * Math.sin(a0), y0! - k * ry * Math.cos(a0)], [x1! + k * rx * Math.sin(a1), y1! + k * ry * Math.cos(a1)], [x1!, y1!]);
      }
      return { start: at(start), end: points[points.length - 1]!, points };
    };

    let ended = false, records = 0;
    for (let at = headerSize; !ended;) {
      if (++records > 200000 || at + 8 > end) return;
      const type = u32(at), size = u32(at + 4), p = at + 8, length = size - 8;
      if (size < 8 || size % 4 || at + size > end) return;
      const need = (n: number) => { if (length < n) throw Error("EMF record"); };
      const points = (offset: number, count: number, short: boolean) => {
        if (count > 100000 || offset - p + count * (short ? 4 : 8) > length) throw Error("EMF points");
        return Array.from({ length: count }, (_, i) => short ? [i16(offset + i * 4), i16(offset + i * 4 + 2)] : [i32(offset + i * 8), i32(offset + i * 8 + 4)]);
      };
      const rect = (offset: number) => {
        const l = i32(offset), t = i32(offset + 4), r = i32(offset + 8), b = i32(offset + 12);
        return [Math.min(l, r), Math.min(t, b), Math.max(l, r), Math.max(t, b)] as const;
      };
      switch (type) {
        case 14: ended = true; break;
        case 70: { // EMR_COMMENT_EMFPLUS, one solid, absolute EmfPlusFillPolygon
          if (length < 8 || u32(p + 4) !== 0x2b464d45) break;
          if (transfer) return;
          polygon = undefined;
          if (length < 52 || u32(p) !== length - 4 || u32(p + 8) !== 0x8000400c ||
              u32(p + 12) !== length - 8 || u32(p + 16) !== length - 20) break;
          const count = u32(p + 24), argb = u32(p + 20);
          if (count >= 3 && count <= 100000 && count * 8 === length - 28) {
            polygon = { color: "#" + (argb & 0xffffff).toString(16).padStart(6, "0"), alpha: (argb >>> 24) / 255,
              count, points: p + 28 };
          }
          break;
        }
        case 13: case 16: case 21: case 23: case 48: case 50: case 51: case 52: case 98: case 100: case 101: case 109: case 111: case 112: case 113: case 120: break; // State without visible effect here.
        case 49: case 99: case 122: need(4); objects.set(u32(p), { kind: "other" }); break; // Palettes and colour spaces.
        case 115: need(4); if (u32(p) & 1) return; break; // Right-to-left layout.
        case 17: need(4); if (u32(p) < 1 || u32(p) > 8) return; s.mapMode = u32(p); break;
        case 9: case 11: {
          need(8); const ext = [i32(p), i32(p + 4)]; if (!ext[0] || !ext[1]) return;
          if (type === 9) s.windowExt = ext; else s.viewportExt = ext; break;
        }
        case 31: case 32: {
          need(16); if (!i32(p + 4) || !i32(p + 12)) return;
          const old = type === 32 ? s.windowExt : s.viewportExt, ext = [old[0]! * i32(p) / i32(p + 4), old[1]! * i32(p + 8) / i32(p + 12)];
          if (!ext[0] || !ext[1]) return;
          if (type === 32) s.windowExt = ext; else s.viewportExt = ext; break;
        }
        case 10: need(8); s.windowOrg = [i32(p), i32(p + 4)]; break;
        case 12: need(8); s.viewportOrg = [i32(p), i32(p + 4)]; break;
        case 35: case 36: {
          need(type === 35 ? 24 : 28);
          const x = Array.from({ length: 6 }, (_, i) => view.getFloat32(p + i * 4, true)) as Matrix;
          if (!x.every(Number.isFinite)) return;
          const mode = type === 35 ? 4 : u32(p + 24);
          s.world = mode === 1 ? identity : mode === 2 ? then(x, s.world) : mode === 3 ? then(s.world, x) : mode === 4 ? x : (() => { throw Error("EMF transform"); })();
          break;
        }
        case 33: if (stack.length >= 1024) return; stack.push({ ...s, clip: [...s.clip], meta: [...s.meta] }); break;
        case 34: {
          need(4); const n = i32(p), index = n < 0 ? stack.length + n : n - 1;
          if (index < 0 || index >= stack.length) return;
          s = stack[index]!; stack.length = index; break;
        }
        case 18: need(4); if (u32(p) !== 1 && u32(p) !== 2) return; s.opaque = u32(p) === 2; break;
        case 19: need(4); if (u32(p) !== 1 && u32(p) !== 2) return; s.fillRule = u32(p) === 1 ? "evenodd" : "nonzero"; break;
        case 20: need(4); s.rop = u32(p); break;
        case 22: need(4); s.align = u32(p); break;
        case 24: need(4); s.textColor = color(p); break;
        case 25: need(4); s.backColor = color(p); break;
        case 57: need(4); if (u32(p) !== 1 && u32(p) !== 2) return; s.clockwise = u32(p) === 2; break;
        case 58: {
          need(4); const integer = u32(p), float = view.getFloat32(p, true);
          s.miter = integer >= 1 && integer <= 1000 ? integer : float >= 1 && float <= 1000 ? float : 10; break;
        }
        case 38: { // CREATEPEN
          need(20); const style = u32(p + 4), dash = style & 15, size = i32(p + 8);
          if (dash > 6) { objects.set(u32(p), { ...hairlinePen("#000000"), unsupported: true }); break; }
          objects.set(u32(p), dash >= 1 && dash <= 4 || size <= 0 ? hairlinePen(color(p + 16), dash === 5, dash >= 1 && dash <= 4 ? cosmeticDashes[dash - 1] : [])
            : { kind: "pen", hidden: dash === 5, hairline: false, width: size, color: color(p + 16), cap: "round", join: "round", dash: [], dashUnit: "width" });
          break;
        }
        case 95: { // EXTCREATEPEN
          need(44);
          const style = u32(p + 20), size = u32(p + 24), brush = u32(p + 28), dash = style & 15, geometric = (style & 0xf0000) === 0x10000;
          const cap = ({ 0: "round", 0x100: "square", 0x200: "butt" } as Record<number, string>)[style & 0xf00], join = ({ 0: "round", 0x1000: "bevel", 0x2000: "miter" } as Record<number, string>)[style & 0xf000];
          const entries = u32(p + 40), userDash = dash === 7 && entries <= 16 && length >= 44 + entries * 4 ? Array.from({ length: entries }, (_, i) => u32(p + 44 + i * 4)) : undefined;
          const pattern = dash >= 1 && dash <= 4 ? (geometric ? geometricDashes : cosmeticDashes)[dash - 1]! : dash === 8 ? [1, 1] : userDash?.some(n => n > 0) ? userDash : [];
          const supported = !u32(p + 8) && (brush === 0 || brush === 1) && cap && join && (dash <= 6 || dash === 8 || userDash);
          objects.set(u32(p), {
            kind: "pen", hidden: dash === 5 || brush === 1, hairline: !geometric || size === 0, width: size, color: color(p + 32), cap: cap ?? "round", join: join ?? "round",
            dash: pattern, dashUnit: !geometric || dash === 8 ? "device" : dash === 7 ? "logical" : "width", ...(supported ? {} : { unsupported: true }),
          });
          break;
        }
        case 39: { // CREATEBRUSHINDIRECT: solid and hollow only.
          need(16); const style = u32(p + 4);
          objects.set(u32(p), style === 0 || style === 1 ? solidBrush(color(p + 8), style === 1) : { ...solidBrush("#000000"), unsupported: true }); break;
        }
        case 93: case 94: {
          need(4);
          const pattern = type === 94 && length >= 24 && u32(p + 8) >= 32 && u32(p + 12) >= 40 &&
            u32(p + 8) + u32(p + 12) <= size && u32(p + 16) >= u32(p + 8) + u32(p + 12) &&
            u32(p + 20) > 0 && u32(p + 16) + u32(p + 20) <= size;
          objects.set(u32(p), { ...solidBrush("#000000"), unsupported: true, pattern });
          break;
        }
        case 82: { // EXTCREATEFONTINDIRECTW
          need(96); const lf = p + 4, name = new TextDecoder("utf-16le").decode(bytes.subarray(lf + 28, lf + 92));
          objects.set(u32(p), {
            kind: "font", height: i32(lf), width: i32(lf + 4), rotated: !!i32(lf + 8) || !!i32(lf + 12), weight: i32(lf + 16), italic: !!bytes[lf + 20], underline: !!bytes[lf + 21],
            strike: !!bytes[lf + 22], charset: bytes[lf + 23]!, face: name.slice(0, name.indexOf("\0") < 0 ? name.length : name.indexOf("\0")).replace(/[\u0000-\u001f]/g, ""),
          });
          break;
        }
        case 37: { // SELECTOBJECT
          need(4); const id = u32(p);
          if (id & 0x80000000) {
            const stock = id & 0x7fffffff;
            if (stock <= 5) s.brush = solidBrush(stockBrushes[stock] ?? "#000000", stock === 5);
            else if (stock <= 8) s.pen = hairlinePen(stock === 6 ? "#ffffff" : "#000000", stock === 8);
            else if (stock >= 10 && stock <= 17 && stock !== 15) s.font = undefined; // Stock fonts have no recorded face.
            else if (stock === 18) s.brush = { ...solidBrush("#000000"), unsupported: true };
            else if (stock === 19) s.pen = { ...hairlinePen("#000000"), unsupported: true };
            else if (stock !== 15) return;
            break;
          }
          const object = objects.get(id);
          if (!object) return;
          if (object.kind === "pen") s.pen = object; else if (object.kind === "brush") s.brush = object; else if (object.kind === "font") s.font = object;
          break;
        }
        case 40: need(4); objects.delete(u32(p)); break;
        case 27: need(8); if (building) flush(); s.position = [i32(p), i32(p + 4)]; break;
        case 54: { need(8); const x = i32(p), y = i32(p + 4); extend(matrix(), `L ${point(matrix(), x, y)}`, [x, y]); break; }
        case 2: case 3: case 4: case 85: case 86: case 87: { // POLYBEZIER, POLYGON, POLYLINE
          need(20); const short = type > 80, kind = short ? type - 83 : type, list = points(p + 20, u32(p + 16), short), m = matrix();
          if (transfer) {
            if (kind !== 3 || building || !polygon || transfer.ink || s.rop !== 9 || !s.pen.hidden ||
                !s.brush.pattern || list.length !== polygon.count) return;
            const coords = [];
            for (const [i, q] of list.entries()) {
              const offset = polygon.points + i * 8;
              const x = view.getFloat32(offset, true), y = view.getFloat32(offset + 4, true);
              // The fallback is quantized on a finer logical grid.
              if (!(Math.abs(m[0] * q[0]! + m[2] * q[1]! + m[4] - x) <= 1 &&
                    Math.abs(m[1] * q[0]! + m[3] * q[1]! + m[5] - y) <= 1)) return;
              coords.push([x, y]);
            }
            transfer.ink = `<path d="${polyline(identity, coords)} Z" fill="${polygon.color}" fill-opacity="${num(polygon.alpha)}" fill-rule="evenodd"/>`;
            break;
          }
          if (kind === 2) { if (list.length && (list.length - 1) % 3 === 0) shapes([{ d: `M ${point(m, list[0]![0]!, list[0]![1]!)} ${curveTo(m, list.slice(1))}`, closed: false }], false); }
          else if (list.length >= 2) shapes([{ d: kind === 3 ? `${polyline(m, list)} Z` : polyline(m, list), closed: kind === 3 }], kind === 3);
          break;
        }
        case 5: case 6: case 88: case 89: { // POLYBEZIERTO, POLYLINETO
          need(20); const short = type > 80, kind = short ? type - 83 : type, list = points(p + 20, u32(p + 16), short), m = matrix();
          if (list.length) extend(m, kind === 5 ? curveTo(m, list) : list.map(q => `L ${point(m, q[0]!, q[1]!)}`).join(" "), list[list.length - 1]!);
          break;
        }
        case 7: case 8: case 90: case 91: { // POLYPOLYLINE, POLYPOLYGON
          need(24); const short = type > 80, kind = short ? type - 83 : type, count = u32(p + 16), total = u32(p + 20);
          if (count > 10000 || 24 + count * 4 > length) return;
          const sizes = Array.from({ length: count }, (_, i) => u32(p + 24 + i * 4));
          if (sizes.reduce((sum, n) => sum + n, 0) !== total) return;
          const list = points(p + 24 + count * 4, total, short), m = matrix(), figures: Figure[] = [];
          let first = 0;
          for (const n of sizes) {
            const part = list.slice(first, first += n);
            if (part.length >= 2) figures.push({ d: kind === 8 ? `${polyline(m, part)} Z` : polyline(m, part), closed: kind === 8 });
          }
          shapes(figures, kind === 8);
          break;
        }
        case 42: case 43: case 44: { // ELLIPSE, RECTANGLE, ROUNDRECT
          need(type === 44 ? 24 : 16); const [l, t, r, b] = rect(p), m = matrix();
          if (type === 43 || r === l || b === t) { shapes([{ d: box(m, l, t, r, b), closed: true }], true); break; }
          if (type === 42) {
            const full = arc(l, t, r, b, r, (t + b) / 2, r, (t + b) / 2);
            shapes([{ d: `M ${point(m, full.start[0]!, full.start[1]!)} ${curveTo(m, full.points)} Z`, closed: true }], true); break;
          }
          const rx = Math.min(Math.abs(i32(p + 16)), r - l) / 2, ry = Math.min(Math.abs(i32(p + 20)), b - t) / 2, k = 0.5522847498;
          if (!rx || !ry) { shapes([{ d: box(m, l, t, r, b), closed: true }], true); break; }
          const corner = (x0: number, y0: number, x1: number, y1: number, horizontal: boolean) =>
            horizontal ? [[x0 + (x1 - x0) * k, y0], [x1, y1 - (y1 - y0) * k], [x1, y1]] : [[x0, y0 + (y1 - y0) * k], [x1 - (x1 - x0) * k, y1], [x1, y1]];
          const d = `M ${point(m, l + rx, t)} L ${point(m, r - rx, t)} ${curveTo(m, corner(r - rx, t, r, t + ry, true))} L ${point(m, r, b - ry)} ${curveTo(m, corner(r, b - ry, r - rx, b, false))}`
            + ` L ${point(m, l + rx, b)} ${curveTo(m, corner(l + rx, b, l, b - ry, true))} L ${point(m, l, t + ry)} ${curveTo(m, corner(l, t + ry, l + rx, t, false))} Z`;
          shapes([{ d, closed: true }], true);
          break;
        }
        case 45: case 46: case 47: case 55: { // ARC, CHORD, PIE, ARCTO
          need(32); const [l, t, r, b] = rect(p), m = matrix();
          // Arc direction is defined for an unmirrored y-down space.
          if (!(m[0] * m[3] - m[1] * m[2] > 0)) return;
          const curve = arc(l, t, r, b, i32(p + 16), i32(p + 20), i32(p + 24), i32(p + 28)), start = point(m, curve.start[0]!, curve.start[1]!), segments = curveTo(m, curve.points);
          if (type === 55) { extend(m, `L ${start} ${segments}`, curve.end); break; }
          if (type === 45) { shapes([{ d: `M ${start} ${segments}`, closed: false }], false); break; }
          shapes([{ d: `${type === 47 ? `M ${point(m, (l + r) / 2, (t + b) / 2)} L` : "M"} ${start} ${segments} Z`, closed: true }], true);
          break;
        }
        case 59: building = []; figure = undefined; path = undefined; break;
        case 60: if (building) { flush(); path = building; building = undefined; } break;
        case 61: if (building && figure !== undefined) { building.push({ d: `${figure} Z`, closed: true }); figure = undefined; } break;
        case 68: building = undefined; figure = undefined; path = undefined; break;
        case 65: break; // Curves already play back exactly.
        case 62: case 63: case 64: if (path) draw(path, type !== 64, type !== 62, type === 63); path = undefined; break;
        case 67: { // SELECTCLIPPATH
          need(4); if (!path) break;
          const shape = `<path d="${path.map(f => f.d).join(" ")}" clip-rule="${s.fillRule}"/>`;
          if (u32(p) === 5) s.clip = [shape]; else if (u32(p) === 1) s.clip = [...s.clip, shape]; else return;
          path = undefined; break;
        }
        case 30: case 29: { // INTERSECTCLIPRECT, EXCLUDECLIPRECT
          need(16); const [l, t, r, b] = rect(p), outline = box(matrix(), l, t, r, b);
          s.clip = [...s.clip, type === 30 ? `<path d="${outline}"/>` : `<path d="M -10000000 -10000000 H 10000000 V 10000000 H -10000000 Z ${outline}" clip-rule="evenodd"/>`];
          break;
        }
        case 75: { // EXTSELECTCLIPRGN
          need(8); const data = u32(p), mode = u32(p + 4);
          if (!data) { if (mode !== 5) return; s.clip = []; break; }
          if (data < 32 || 8 + data > length) return;
          const count = u32(p + 16); if (count > 100000 || 32 + count * 16 > data) return;
          // Region rectangles are already in device units.
          const shape = Array.from({ length: count }, (_, i) => { const [l, t, r, b] = rect(p + 40 + i * 16); return r > l && b > t ? `<rect x="${l}" y="${t}" width="${r - l}" height="${b - t}"/>` : ""; }).join("");
          if (mode === 5 || mode === 2 && !s.clip.length) s.clip = [shape]; else if (mode === 1) s.clip = [...s.clip, shape]; else return;
          break;
        }
        case 28: s.meta = [...s.meta, ...s.clip]; s.clip = []; break; // SETMETARGN
        case 76: case 77: { // BITBLT, STRETCHBLT without a source bitmap
          need(92); const operation = u32(p + 32);
          if (u32(p + 80) || building) return;
          if (operation === 0x00aa0029) break; // Leaves the destination unchanged.
          if (operation === 0x005a0049) {
            if (!polygon || s.brush.hidden || s.brush.unsupported || s.brush.color !== polygon.color) return;
            const x = i32(p + 16), y = i32(p + 20);
            const bounds = box(matrix(), x, y, x + i32(p + 24), y + i32(p + 28));
            if (!transfer) transfer = { bounds };
            else {
              if (transfer.bounds !== bounds || !transfer.ink) return;
              const ink = transfer.ink;
              transfer = undefined;
              paint(ink);
            }
            break;
          }
          const fill = operation === 0x00f00021 ? s.brush : operation === 0x42 ? solidBrush("#000000") : operation === 0x00ff0062 ? solidBrush("#ffffff") : undefined;
          if (!fill || fill.unsupported) return;
          const x = i32(p + 16), y = i32(p + 20);
          if (!fill.hidden) paint(`<path d="${box(matrix(), x, y, x + i32(p + 24), y + i32(p + 28))}" fill="${fill.color}"/>`);
          break;
        }
        case 83: case 84: { // EXTTEXTOUTA, EXTTEXTOUTW
          need(48); if (building) return;
          const compatible = u32(p + 16) === 1, t = p + 28, count = u32(t + 8), offString = u32(t + 12), options = u32(t + 16);
          const hasRect = !(options & 0x100); need(hasRect ? 68 : 52);
          const offDx = u32(t + (hasRect ? 36 : 20)), pdy = !!(options & 0x2000);
          // Clipped to an empty rectangle without a background fill, the run leaves no mark whatever its glyphs are.
          // Some drawing programs emit one before each label, as a glyph-index space.
          if (hasRect && (options & 6) === 4 && (i32(t + 28) <= i32(t + 20) || i32(t + 32) <= i32(t + 24))) {
            if (s.align & 1) { // It still moves the current position by its advances.
              if (s.align & 6 || !s.position || count > 8192 || offDx && offDx + count * (pdy ? 8 : 4) > size) return;
              let dx = 0, dy = 0;
              for (let i = 0; offDx && i < count; i++) { dx += i32(at + offDx + i * (pdy ? 8 : 4)); if (pdy) dy += i32(at + offDx + i * 8 + 4); }
              s.position = offDx ? [s.position[0]! + dx, s.position[1]! + dy] : undefined;
            }
            break;
          }
          // Glyph indices, right-to-left reading and reversed index maps need shaping data the file doesn't carry.
          if (options & 0x10090 || count > 8192) return;
          if (!count) break;
          const small = type === 83 || !!(options & 0x200), raw = bytes.subarray(at + offString, at + offString + count * (small ? 1 : 2));
          if (offString + raw.length > size || raw.length !== count * (small ? 1 : 2) || offDx && offDx + count * (pdy ? 8 : 4) > size) return;
          const font = s.font;
          if (!font || font.rotated || font.height >= 0 || font.width < 0 || s.opaque) return;
          const symbolFont = symbolFontText(font.face);
          if (symbolFont === null || !symbolFont && font.charset === 2) return;
          let chars: { char: string; units: number }[];
          if (symbolFont) {
            const codes = Uint8Array.from({ length: count }, (_, i) => { const c = small ? raw[i]! : raw[i * 2]! | raw[i * 2 + 1]! << 8; return c >= 0xf020 && c <= 0xf0ff ? c & 0xff : c < 0x100 ? c : 0; });
            const label = symbolFont(codes); if (label === undefined || codes.includes(0)) return;
            chars = [...label].map(char => ({ char, units: 1 }));
          } else if (type === 83) {
            const encoding = codepages[font.charset]; if (!encoding) return;
            chars = byteCharacters(raw, encoding).map(c => ({ char: c.char, units: c.bytes }));
          } else {
            const text = small ? String.fromCharCode(...raw) : new TextDecoder("utf-16le", { fatal: true }).decode(raw);
            chars = [...text].map(char => ({ char, units: char.length }));
          }
          const label = chars.map(c => c.char).join("");
          if (/[\u0000-\u001f�-]/.test(label)) return;
          const align = s.align, horizontal = align & 6, vertical = align & 24, update = !!(align & 1);
          if (align & ~31 || horizontal === 4 || vertical === 16 || update && (horizontal || !s.position)) return;
          // Positions follow the transform, glyphs stay upright: compatible mode keeps them so even on a y-up mapping.
          const m = matrix();
          if (Math.abs(m[1]) > Math.abs(m[0]) * 1e-6 || Math.abs(m[2]) > Math.abs(m[3]) * 1e-6 || !(m[0] > 0) || !(compatible ? m[3] !== 0 : m[3] > 0)) return;
          let entry = 0;
          const advances = offDx ? chars.map(c => {
            let dx = 0, dy = 0;
            for (let i = 0; i < c.units; i++, entry++) { dx += i32(at + offDx + entry * (pdy ? 8 : 4)); if (pdy) dy += i32(at + offDx + entry * 8 + 4); }
            return [dx, dy];
          }) : undefined;
          const family = symbolFont ? "Cambria Math, STIX Two Math, serif" : font.face || "serif", weight = Math.max(100, Math.min(900, font.weight || 400));
          const em = -font.height, average = font.width ? measureAverage(family, em, weight, font.italic) : undefined;
          const widthScale = font.width ? font.width / (average ?? 0) * m[0] / Math.abs(m[3]) : compatible ? 1 : m[0] / Math.abs(m[3]);
          if (!(widthScale > 0 && Number.isFinite(widthScale))) return;
          const k = Number(widthScale.toFixed(6)), [x, y] = update ? s.position! : [i32(t), i32(t + 4)];
          const total = advances ? advances.reduce((sum, a) => sum + a[0]!, 0) : 0;
          let cx = x! - (advances ? horizontal === 2 ? total : horizontal === 6 ? total / 2 : 0 : 0), cy = y!;
          const content = advances ? chars.map(({ char }, i) => {
            const span = `<tspan x="${num((m[0] * cx + m[4]) / k)}" y="${num(m[3] * cy + m[5])}">${escapeXml(char)}</tspan>`;
            cx += advances[i]![0]!; cy += advances[i]![1]!; return span;
          }).join("") : escapeXml(label);
          if (hasRect && options & 2) {
            const [l, top, r, b] = rect(t + 20);
            paint(`<path d="${box(m, l, top, r, b)}" fill="${s.backColor}"/>`);
          }
          const baseline = vertical === 24 ? "alphabetic" : vertical === 8 ? "text-after-edge" : "text-before-edge";
          const anchor = advances ? "start" : horizontal === 2 ? "end" : horizontal === 6 ? "middle" : "start";
          const saved = s.clip;
          if (hasRect && options & 4) { const [l, top, r, b] = rect(t + 20); s.clip = [...s.clip, `<path d="${box(m, l, top, r, b)}"/>`]; }
          paint(`<text x="${num((m[0] * x! + m[4]) / k)}" y="${num(m[3] * y! + m[5])}"${k === 1 ? "" : ` transform="scale(${k} 1)"`} fill="${s.textColor}" font-family="${escapeXml(family)}" font-size="${num(em * Math.abs(m[3]))}" font-weight="${weight}" font-style="${font.italic ? "italic" : "normal"}" text-decoration="${[font.underline ? "underline" : "", font.strike ? "line-through" : ""].join(" ").trim()}" dominant-baseline="${baseline}" text-anchor="${anchor}">${content}</text>`);
          s.clip = saved;
          if (update) s.position = advances ? [x! + total, y!] : undefined;
          break;
        }
        default: return;
      }
      at += size;
    }
    if (transfer || !output.length) return;
    const defs = [...clips].map(([shape, id]) => `<clipPath id="${id}">${shape}</clipPath>`).join("");
    return new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none" viewBox="${num(left)} ${num(top)} ${num(width)} ${num(height)}" width="${num(width)}" height="${num(height)}">${defs ? `<defs>${defs}</defs>` : ""}${output.join("")}</svg>`);
  } catch { return; }
}
