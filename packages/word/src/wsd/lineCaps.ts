import type { Point, Stroke } from "./geometry";

// A filled tip, hollow marker or bar can hide the shaft. The inset
// is in tenths of the terminal's unit, independent of stroke direction.
// A composite symbol with its own offset keeps the original shaft.
const insetTenths = [
  0, 123, 123, 10, 115, 115, 120, 120, 60, 60, 5, 5, 60, 60, 120, 120,
  32, 32, 27, 27, 37, 37, 0, 20, 0, 0, 0, 0, 0, 0, 50, 50,
  0, 0, 65, 65, 95, 95, 0, 0, 0, 0, 0, 40, 40
];
const capSize = (code: number, weight: number) => Math.max(10, Math.trunc((code >> 8) * weight / 4));

export function shaftEnd(tip: Point, from: Point, code: number, weight: number): Point {
  const metric = insetTenths[code & 255];
  if (!metric) return tip;
  const x = tip[0] - from[0], y = tip[1] - from[1];
  const length = Math.hypot(x, y), inset = Math.trunc(metric * capSize(code, weight) / 10);
  if (length <= inset) return tip;
  return [tip[0] - Math.trunc(inset * x / length), tip[1] - Math.trunc(inset * y / length)];
}

// Find where a cubic leaves the radius of the marker. The distance
// is a chord, not the arc length. A sign change halves the parameter
// step; stop at a turn in the distance or after ten refinements.
function curveParameter([a, b, c, d]: Point[], radius: number) {
  let previous = 0, delta = .1, t = .1;
  for (let i = 0; i < 10; i++) {
    const u = 1 - t;
    const distance = (k: number) => u*u*u*a[k] + 3*u*u*t*b[k] + 3*u*t*t*c[k] + t*t*t*d[k] - a[k];
    const dx = distance(0), dy = distance(1), square = dx*dx + dy*dy;
    if (Math.abs(square - radius*radius) < 400 || (square > previous) !== (delta > 0)) break;
    if ((square > radius*radius) === (delta > 0)) delta /= -2;
    t += delta;
    previous = square;
  }
  return t;
}

// Split before rounding. Rounding the intermediate control points moves
// the visible tip, especially on short curves with a steep tangent.
function remainingCurve(points: Point[], radius: number): Point[] | undefined {
  const t = curveParameter(points, radius);
  if (t < 0 || t > 1) return;
  const mix = (a: Point, b: Point): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const [a,b,c,d] = points, ab = mix(a,b), bc = mix(b,c), cd = mix(c,d);
  const left = mix(ab,bc), right = mix(bc,cd);
  return [mix(left,right),right,cd,d].map(([x,y]): Point => [Math.trunc(x), Math.trunc(y)]);
}

/** Only the ink of a stroke is shortened. Return the two cap directions
 * separately so the fill, outline bounds and marker tips stay put. */
export function bindCaps(path: Stroke, first: number, last: number, weight: number) {
  const { points, commands } = path, n = points.length - 1;
  let body = points;
  const replace = (index: number, value: Point) => {
    if (body === points) body = points.slice();
    body[index] = value;
  };
  function bind(code: number, tail: boolean): Point[] {
    if (n < 1 || !code || path.closed) return points;
    const index = tail ? n : 0, tip = body[index], next = tail ? n - 1 : 1;
    if (commands[tail ? n : 1] === "L") {
      if (n === 1 && tip[0] === body[next][0] && tip[1] === body[next][1]) return [];
      const end = shaftEnd(tip, body[next], code, weight);
      if (end !== tip) replace(index, end);
      return points;
    }
    if (n < 3 || commands[tail ? n - 2 : 1] !== "C") return points;
    const controls = tail ? body.slice(-4).reverse() : body.slice(0,4);
    const kind = code & 255, unit = capSize(code, weight);
    const inset = Math.trunc((insetTenths[kind] ?? 0) * unit / 10);
    const section = inset ? remainingCurve(controls, inset) : undefined;
    if (section) for (let i = 0; i < 3; i++) replace(tail ? n - i : i, section[i]);
    const direction = kind === 3 ? remainingCurve(controls, 6 * unit)?.[0] : section?.[0];
    if (!direction) return points;
    return tail ? [direction, tip] : [tip, direction];
  }
  const head = bind(first, false), tail = bind(last, true);
  return { stroke: body === points ? path : { ...path, points: body }, head, tail };
}

/** The high byte scales the symbol in quarters of a stroke width.
 * Local distances run from the tip back along the segment, so the
 * same construction works at either end, including reflected arcs. */
export function lineCap(code: number, points: Point[], tail: boolean, weight: number, ink: string,
  paper: string, include: (point: Point) => void) {
  const kind = code & 255;
  if (!kind || ink === "none" || !points.length) return "";
  if (kind > 47) return;
  const i = tail ? points.length - 1 : 0, [x, y] = points[i];
  const size = capSize(code, weight);
  let adjacent = i, distance = 0;
  while (!distance) {
    adjacent += tail ? -1 : 1;
    if (!points[adjacent]) break;
    distance = Math.hypot(x - points[adjacent][0], y - points[adjacent][1]);
  }
  // Two coincident direction points on a cubic mean zero rotation.
  // The unrotated marker extends down from the tip.
  if (!distance && points.length !== 2 && ![16, 17, 23, 41].includes(kind)) return "";
  const dx = distance ? (points[adjacent][0] - x) * size / distance : 0;
  const dy = distance ? (points[adjacent][1] - y) * size / distance : size;
  const at = (along: number, side = 0): Point => {
    const point: Point = [x + along * dx - side * dy, y + along * dy + side * dx];
    include(point);
    return point;
  };
  const thin = kind >= 5 && kind <= 15;
  const stroke = `stroke="${ink}" stroke-width="${thin ? weight * .65 : weight}" stroke-linecap="round" stroke-linejoin="round"`;
  const open = (d: string) => `<path d="${d}" fill="none" ${stroke}/>`;
  const polygon = (path: Point[], solid: boolean, outline = true) =>
    `<path d="M${path.join("L")}Z" fill="${solid ? ink : paper}"${outline ? " " + stroke : ""}/>`;
  const dot = (along: number, small: boolean, solid: boolean) => {
    const [u, v] = at(along), r = Math.floor(size * (small ? 2 : 3.5));
    include([u - r, v - r]);
    include([u + r, v + r]);
    return `<circle cx="${u}" cy="${v}" r="${r}" fill="${solid ? ink : paper}" stroke="${ink}" stroke-width="${weight}"/>`;
  };
  const segment = (a: Point, b: Point) => "M" + a + "L" + b;
  if (kind <= 2) return polygon([at(0), at(13, kind + 2), at(13, -kind - 2)], true, false);
  if (kind === 3 || kind === 10 || kind === 11 || kind === 29) {
    const length = kind === 3 ? 12 : kind === 29 ? 5 : 6, half = kind === 29 ? 5 : 4;
    return open(`M${at(length, -half)}L${at(0)}L${at(length, half)}`);
  }
  if (kind <= 5) return polygon([at(0), at(16, 4), at(12), at(16, -4)], kind === 4, kind === 5);
  if (kind <= 15) {
    const path = [at(0), at(6, 4), at(6, -4)];
    if (kind === 6 || kind === 7 || kind >= 14) path.splice(2, 0, at(6), at(12, 4), at(12, -4), at(6));
    return polygon(path, !(kind & 1));
  }
  if (kind === 16 || kind === 17 || kind === 23 || kind === 41) return dot(0, kind === 23, kind === 16 || kind === 23);
  if (kind <= 19) return polygon([at(-3, 3), at(3, 3), at(3, -3), at(-3, -3)], kind === 18);
  if (kind <= 21) return polygon([at(-4), at(0, 4), at(4), at(0, -4)], kind === 20);
  if (kind === 22) return open(segment(at(3, 3), at(-3, -3)) + segment(at(-3, 3), at(3, -3)));
  if (kind <= 26) {
    const slope = kind === 24 ? 0 : kind === 25 ? 5 : -5;
    return open(segment(at(slope, 5), at(-slope, -5)));
  }
  if (kind <= 28) return open(segment(at(5, kind === 27 ? -5 : 5), at(0)));
  if (kind <= 31) return open(`M${at(0, 5)}L${at(5)}L${at(0, -5)}`) + (kind === 31 ? dot(0, true, true) : "");
  if (kind <= 33) return open(segment(at(0, kind === 32 ? -5 : 5), at(0)));
  if (kind <= 35) return polygon([at(7), at(0, 5), at(0, -5)], kind === 34);
  if (kind <= 37) return polygon([at(0), at(5, kind === 36 ? -6 : 6), at(10)], false);
  if (kind <= 39) {
    const end = at(-8, kind === 38 ? 8 : -8);
    return open(`M${at(0)}C${at(-8)} ${end} ${end}`);
  }
  // Composite markers have independently positioned bars and heads.
  const bar = (along: number) => segment(at(along, 4), at(along, -4));
  if (kind === 40 || kind === 42) {
    return open(bar(0) + segment(at(-4), at(0))) + (kind === 40 ? dot(8, false, false) : "");
  }
  if (kind <= 44) return open(bar(0) + bar(4) + (kind === 43 ? segment(at(-4), at(4)) : ""));
  const rays = segment(at(0), at(-8, -5)) + segment(at(0), at(-9)) + segment(at(0), at(-8, 5));
  return open(rays + (kind === 46 ? bar(3) : "")) + (kind === 47 ? dot(4, false, false) : "");
}
