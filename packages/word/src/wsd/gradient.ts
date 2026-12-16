import { bitmap } from "../docImages";

export interface ColorStop { position: number; rgb: number[]; opacity: number }

// EE defines these fields in normalized distances from the focal point.
// Mode 6 instead measures the clockwise angle from the positive x-axis.
function position(mode: number, x: number, y: number) {
  const pi = Math.PI;
  switch (mode) {
    case 3: return Math.max(x, y);
    case 4: return x * y;
    case 5: return Math.sqrt(x * y);
    case 6: return (Math.atan2(y, x) / (2 * pi) + 1) % 1;
    case 7: return Math.min(x, y);
    case 8: return Math.abs(x - y);
    case 9: return Math.abs(Math.cos(pi * (x + y)));
    case 10: return Math.abs(Math.sin(pi * (x + y)));
    case 11: return Math.abs(Math.cos(pi * x) + Math.cos(pi * y)) / 2;
    case 12: return Math.abs(Math.sin(2 * pi * x) + Math.sin(2 * pi * y)) / 2;
    case 13: return (x + y) / 2;
    case 14: return x || y ? (Math.min(x, y) / Math.max(x, y)) ** 2 : 0;
    default: return (x * x + y * y) / 2;
  }
}

function distance(v: number, center: number) {
  if (v === center) return 0;
  return v < center ? (center - v) / center : (v - center) / (1 - center);
}

/** SVG has no native conic or product gradients. Sample only the fill
 * into a bounded, top-down BGRA bitmap. The outline stays vector. */
export function gradientTile(mode: number, cx: number, cy: number, stops: ColorStop[]) {
  const ramp = new Uint32Array(1025);
  let index = 0;
  for (let i = 0; i < ramp.length; i++) {
    const t = i / 1024;
    while (index + 1 < stops.length && stops[index + 1].position <= t) index++;
    const a = stops[index], b = stops[index + 1] ?? a;
    const mix = t <= a.position || a.position === b.position ? 0 : (t - a.position) / (b.position - a.position);
    const channel = (u: number, v: number) => Math.round(u + (v - u) * mix);
    ramp[i] = channel(a.opacity * 255, b.opacity * 255) << 24 | channel(a.rgb[0], b.rgb[0]) << 16
      | channel(a.rgb[1], b.rgb[1]) << 8 | channel(a.rgb[2], b.rgb[2]);
  }
  const size = 96, header = 108;
  const bytes = new Uint8Array(header + size * size * 4);
  const out = new DataView(bytes.buffer);
  [header, size, -size, 0x200001, 3, bytes.length - header, 0, 0, 0, 0,
    0xff0000, 0xff00, 0xff, 0xff000000, 0x73524742].forEach((v, i) => out.setUint32(4 * i, v, true));
  for (let row = 0; row < size; row++) {
    const v = (row + .5) / size;
    const y = mode === 6 ? v - cy : distance(v, cy);
    for (let col = 0; col < size; col++) {
      const u = (col + .5) / size;
      const x = mode === 6 ? u - cx : distance(u, cx);
      const t = Math.round(1024 * position(mode, x, y));
      out.setUint32(header + 4 * (row * size + col), ramp[t], true);
    }
  }
  return bitmap(bytes)!;
}
