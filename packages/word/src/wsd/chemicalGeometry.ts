import type { Point } from "./geometry";

/** Distances are in em. An atom's origin is its connection character
 * on the baseline, not necessarily the middle of the row of text. */
export interface Atom {
  left: number;
  right: number;
  above: number;
  below: number;
  x: number;
  y: number;
}

type Sites = Map<number, Atom>;
type Stroke = { path: string; dashed?: boolean };
const point = (x: number, y: number) => x.toFixed(4) + "," + y.toFixed(4);
const axis = .32;

function diagram(sites: Sites) {
  const strokes: Stroke[] = [];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  function include(x: number, y: number) {
    left = Math.min(x, left);
    right = Math.max(x, right);
    top = Math.min(y, top);
    bottom = Math.max(y, bottom);
  }
  function line(a: number, b: number, c: number, d: number, order = 1) {
    const length = Math.hypot(c-a, d-b) || 1;
    let path = "";
    for (let k = 0; k < order; k++) {
      const offset = (k - (order-1)/2) * .13 / length, dx = offset*(b-d), dy = offset*(c-a);
      path += `M${point(a+dx, b+dy)}L${point(c+dx, d+dy)}`;
      include(a+dx, b+dy);
      include(c+dx, d+dy);
    }
    strokes.push({ path });
  }
  function circle(x: number, y: number, r: number) {
    strokes.push({ path: `M${point(x-r,y)}a${r} ${r} 0 1 1 ${2*r} 0a${r} ${r} 0 1 1 ${-2*r} 0` });
    include(x-r, y-r);
    include(x+r, y+r);
  }
  function finish(baseline = 0) {
    for (const atom of sites.values()) {
      include(atom.x - atom.left, atom.y - atom.above);
      include(atom.x + atom.right, atom.y + atom.below);
    }
    return { left: left - .06, right: right + .06, top: Math.min(top - .06, baseline),
      bottom: Math.max(bottom + .06, baseline), baseline, strokes };
  }
  return { line, circle, include, strokes, finish };
}

function molecule(sites: Sites, flags: number, bonds: number[]) {
  const plot = diagram(sites);
  // Every other row/column is a bond. Adjacent atoms share the same
  // baseline; vertically aligned sites share the same link position.
  function centers(size: number, vertical: boolean) {
    const before = Array<number>(size).fill(0), after = before.slice();
    for (const [key, atom] of sites) {
      const i = vertical ? key >> 4 : key & 15;
      before[i] = Math.max(before[i], vertical ? atom.above : atom.left);
      after[i] = Math.max(after[i], vertical ? atom.below : atom.right);
    }
    const result = [0];
    for (let i = 2; i <= size; i += 2) {
      result[i] = result[i-2] + after[i-2] + 1 + (before[i] ?? 0);
      result[i-1] = (result[i-2] + result[i]) / 2;
    }
    return result;
  }
  const xs = centers(flags >> 4 & 15, false), ys = centers(flags >> 8 & 15, true);
  for (const [key, atom] of sites) {
    atom.x = xs[key & 15];
    atom.y = ys[key >> 4];
  }
  function edge(key: number, dx: number, dy: number): Point {
    const item = sites.get(key);
    if (!item) return [xs[key & 15], ys[key >> 4] - axis];
    const x = item.x + (dx > 0 ? item.right + .08 : dx < 0 ? -item.left - .08 : 0);
    const y = item.y + (dy > 0 ? item.below + .1 : dy < 0 ? -item.above - .1 : -axis);
    return [x, y];
  }
  for (const record of bonds) {
    const site = record >> 8, kind = record & 255, order = kind > 3 ? 7-kind : kind;
    const dx = site & 1, dy = site & 16 ? kind > 3 ? -1 : 1 : 0;
    const step = dy*16 + dx;
    const [a,b] = edge(site-step, dx, dy), [c,d] = edge(site+step, -dx, -dy);
    plot.line(a, b, c, d, order);
  }
  return plot.finish(ys[flags & 15]);
}

function ring(sites: Sites, flags: number, symbol: number) {
  const plot = diagram(sites);
  const code = symbol & 0xfff, base = symbol >> 12, upright = code < 0x75;
  const r = code === 0x75 ? .95 : 1.07;
  const vertex = (i: number, distance = r): Point => {
    const angle = (upright ? -Math.PI / 2 : -Math.PI) + i * Math.PI / 3;
    return [Math.cos(angle) * distance, Math.sin(angle) * distance];
  };
  if (code === 0x75) plot.circle(0, 0, r);
  else {
    const corners = Array.from({ length: 6 }, (_, i) => vertex(i));
    for (const [x,y] of corners) plot.include(x,y);
    plot.strokes.push({ path: "M" + corners.map(([x,y]) => point(x,y)).join("L") + "Z" });
  }
  if (code === 0x74 || code === 0x79) plot.circle(0, 0, r*.56);
  if ([0x72, 0x73, 0x77, 0x78].includes(code)) {
    for (let i = code === 0x72 || code === 0x78 ? 1 : 0; i < 6; i += 2) {
      const [a,b] = vertex(i, r*.81), [c,d] = vertex(i+1, r*.81);
      plot.line(a*.92+c*.08, b*.92+d*.08, c*.92+a*.08, d*.92+b*.08);
    }
  }
  for (let i = 0; i < 6; i++) {
    const [x,y] = vertex(i), item = sites.get(i);
    const vertical = upright ? i % 3 === 0 : i % 3 !== 0;
    const length = flags & (1 << i) ? .95 : 0;
    const a = x + (vertical ? 0 : Math.sign(x)*length);
    const b = y + (vertical ? Math.sign(y)*length : 0);
    if (length) plot.line(x, y, a, b);
    if (!item) continue;
    item.x = a + (vertical ? 0 : x > 0 ? item.left + .08 : -item.right - .08);
    item.y = b + (!vertical ? axis : y > 0 ? item.above + .1 : -item.below - .1);
  }
  // Upright rings may also sit on either of the two lateral bonds.
  if (upright && base === 1) return plot.finish(axis - .23*2.2);
  if (upright && base === 2) return plot.finish(axis + .26*2.2);
  if (base === (upright ? 4 : 1)) return plot.finish(sites.values().next().value?.y);
  if (base === (upright ? 8 : 2)) return plot.finish(Array.from(sites.values()).at(-1)?.y);
  return plot.finish(axis);
}

function shells(sites: Sites) {
  const plot = diagram(sites), [center, ...layers] = sites.values();
  const width = center.left + center.right, height = center.above + center.below;
  const r = Math.max(.95, Math.hypot(width, height) / 2 + .05);
  center.x = center.left - width / 2;
  const cy = (center.below - center.above) / 2;
  plot.circle(0, cy, r);
  const step = Math.max(.5, ...layers.map(layer => layer.left + layer.right));
  let radius = r + .25 + step/2;
  for (const layer of layers) {
    layer.x = radius + (layer.left - layer.right) / 2;
    layer.y = cy + (layer.above - layer.below) / 2;
    const gap = (layer.above + layer.below) / 2 + .12;
    const end = Math.max(gap + .15, radius * .52);
    const x = (y: number) => Math.sqrt(Math.max(0, radius*radius - y*y));
    for (const side of [-1, 1]) {
      plot.strokes.push({ path: `M${point(x(gap),cy + side*gap)}A${radius} ${radius} 0 0 ${side > 0 ? 1 : 0} ${point(x(end),cy + side*end)}` });
      plot.include(x(end), cy + side*end);
    }
    radius += step + .25;
  }
  return plot.finish();
}

function transfer(sites: Sites, flags: number) {
  const plot = diagram(sites);
  let right = 0, top = 0, bottom = 0;
  for (const [i, atom] of sites) {
    if (i >= 4) continue;
    atom.x = right + atom.left;
    right = atom.x + atom.right;
    top = Math.min(top, -atom.above);
    bottom = Math.max(bottom, atom.below);
  }
  for (const side of [-1, 1]) {
    const above = side < 0, caption = sites.get(above ? 4 : 5);
    if (!caption) continue;
    const ends = flags >> (above ? 4 : 8) & 15;
    const from = sites.get(ends >> 2)!, to = sites.get(ends & 3)!;
    const level = above ? top - .65 : bottom + .65;
    const a = from.x, b = to.x;
    const start = above ? -from.above - .09 : from.below + .09;
    const end = above ? -to.above - .09 : to.below + .09;
    caption.x = (a + b + caption.left - caption.right) / 2;
    caption.y = level + (above ? -caption.below - .15 : caption.above + .15);
    plot.strokes.push({ path: `M${point(a,start)}L${point(a,level)}L${point(b,level)}L${point(b,end)}`,
      dashed: !!(flags & (above ? 1 : 2)) });
    if (!(flags & 4)) plot.strokes.push({
      path: `M${point(b-.12,end + side*.3)}L${point(b,end)}L${point(b+.12,end + side*.3)}`
    });
  }
  return plot.finish();
}

export function chemicalGeometry(kind: string, flags: number, sites: Sites, records: number[]) {
  switch (kind) {
    case "molecule": return molecule(sites, flags, records);
    case "ring": return ring(sites, flags, records[0]);
    case "shells": return shells(sites);
    case "transfer": return transfer(sites, flags);
    default: throw new RangeError();
  }
}
