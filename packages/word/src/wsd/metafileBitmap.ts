import type { WordAsset } from "../model";
import { Binary } from "./binary";

function compressedPng(bytes: Uint8Array) {
  if (bytes.length < 28 + 45) return;
  const d = new Binary(bytes);
  if (d.int(4) !== 1 || d.int(24) !== 1 || d.int(28) !== 0x474e5089 || d.int(32) !== 0x0a1a0a0d ||
      d.int(36) !== 0x0d000000 || d.int(40) !== 0x52444849) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const width = view.getUint32(44), height = view.getUint32(48);
  if (!width || !height || width * height > 4194304) return;
  let p = 36;
  while (p + 12 <= bytes.length) {
    const count = view.getUint32(p), tag = d.int(p + 4);
    p += 12 + count;
    if (tag === 0x444e4549) {
      if (count || p > bytes.length || bytes.length - p > 3 || view.getUint32(p - 4) !== 0xae426082) return;
      return { width, height, png: bytes.subarray(28, p) };
    }
  }
}

/** A dual metafile can store the original alpha image in a sequence of EMF+
 * comments and paint a mask/color pair for older readers. Unwrap only a
 * single, uncropped DrawImagePoints with matching full-frame GDI playback. */
export function metafileBitmap(d: Binary, start: number, size: number): WordAsset | undefined {
  const end = start + size, w = d.int(start + 16) + 1, h = d.int(start + 20) + 1;
  if (d.int(start + 8) || d.int(start + 12) || w <= 0 || h <= 0) return;
  let image: Uint8Array | undefined, key = -1, length = 0, mask = 0;
  let bitmap: ReturnType<typeof compressedPng>, header = false, done = false;
  let sx = 1, sy = 1, tx = 0, ty = 0;
  const paths = new Set<number>();
  const full = (x: number, y: number, right: number, bottom: number) =>
    Math.abs(sx * x + tx) < .5 && Math.abs(sy * y + ty) < .5 &&
    Math.abs(sx * right + tx - w) < .5 && Math.abs(sy * bottom + ty - h) < .5;
  function plus(type: number, flags: number, q: number, n: number) {
    const id = flags & 255;
    if (done) return false;
    if (type === 0x4001 && !header && n === 16 && (flags & 1)) return header = true;
    if (!header) return false;
    if (type === 0x4002 && bitmap) return done = true;
    if (type === 0x402a && n === 24) {
      if (d.float(q + 4) || d.float(q + 8)) return false;
      sx = d.float(q); sy = d.float(q + 12); tx = d.float(q + 16); ty = d.float(q + 20);
      return sx > 0 && sy > 0;
    }
    if (type === 0x402b) { sx = sy = 1; tx = ty = 0; return true; }
    if (type === 0x4030) return id === 2 && n === 4 && d.float(q) === 1;
    if (type === 0x4032 && n === 16) {
      const x = d.float(q), y = d.float(q + 4);
      return full(x, y, x + d.float(q + 8), y + d.float(q + 12));
    }
    if (type === 0x4033) return paths.has(id);
    if (type === 0x4008) {
      const kind = (flags >> 8) & 127;
      if (kind === 3 && n === 48 && d.int(q + 4) === 4 && d.int(q + 8) === 0) {
        const x = d.float(q + 12), y = d.float(q + 16), r = d.float(q + 20), b = d.float(q + 32);
        if (!full(x,y,r,b) || y !== d.float(q + 24) || r !== d.float(q + 28) ||
            x !== d.float(q + 36) || b !== d.float(q + 40) || d.int(q + 44) >>> 0 !== 0x81010100) return false;
        paths.add(id);
        return true;
      }
      if (kind !== 5) return kind === 8 || kind === 4 && !!bitmap;
      const prefix = flags & 0x8000 ? 4 : 0;
      if (n <= prefix || bitmap) return false;
      const total = prefix ? d.int(q) : n;
      if (total < n - prefix || total > size) return false;
      if (!image) { image = new Uint8Array(total); key = id; }
      if (id !== key || total !== image.length || n - prefix > total - length) return false;
      image.set(d.bytes(q + prefix, n - prefix), length);
      length += n - prefix;
      return true;
    }
    if (type === 0x401b) {
      const compact = !!(flags & 0x4000);
      if (bitmap || id !== key || flags & 0xbf00 || !image || image.length !== length ||
          n !== (compact ? 40 : 52) || d.int(q + 4) !== 2 || d.int(q + 24) !== 3) return false;
      bitmap = compressedPng(image);
      if (!bitmap || ![0, -.5].includes(d.float(q + 8)) || ![0, -.5].includes(d.float(q + 12)) ||
          d.float(q + 16) !== bitmap.width || d.float(q + 20) !== bitmap.height) return false;
      const point = (i: number) => compact ? d.signedWord(q + 28 + i * 2) : d.float(q + 28 + i * 4);
      return point(0) === point(4) && point(1) === point(3) && full(point(0),point(1),point(2),point(5));
    }
    return type >= 0x401e && type <= 0x4026 || type === 0x4034 && !!bitmap;
  }

  for (let p = start; p + 8 <= end;) {
    const type = d.int(p), n = d.int(p + 4);
    if (n < 8 || n > end - p) return;
    if (type === 70 && n >= 16) {
      const count = d.int(p + 8), limit = p + 12 + count;
      if (count < 4 || limit > p + n) return;
      if (d.int(p + 12) === 0x2b464d45) {
        for (let m = p + 16; m < limit;) {
          if (m + 12 > limit) return;
          const len = d.int(m + 4), payload = d.int(m + 8);
          if (payload < 0 || len < 12 + payload || len > limit - m ||
              !plus(d.word(m), d.word(m + 2), m + 12, payload)) return;
          m += len;
        }
      }
    } else if (type === 30 && n === 24) {
      if (d.int(p + 8) || d.int(p + 12) || d.int(p + 16) !== w || d.int(p + 20) !== h) return;
    } else if (type === 81) {
      if (!bitmap || mask >= 2 || n < 120 || d.int(p + 24) || d.int(p + 28) || d.int(p + 32) || d.int(p + 36) ||
          d.int(p + 40) !== bitmap.width || d.int(p + 44) !== bitmap.height || d.int(p + 48) !== 80 ||
          d.int(p + 68) !== (mask ? 0x8800c6 : 0xee0086) || d.int(p + 72) !== w || d.int(p + 76) !== h ||
          d.word(p + 94) !== (mask ? 8 : 1)) return;
      mask++;
    } else if (type === 14) {
      if (done && bitmap && mask === 2 && p + n === end) return { bytes: bitmap.png, mime: "image/png" };
      return;
    } else if (!(p === start && type === 1 && n >= 88) && ![21, 33, 34, 98].includes(type) &&
               !(type === 76 && n === 100 && d.int(p + 40) === 0xaa0029)) return;
    p += n;
  }
}
