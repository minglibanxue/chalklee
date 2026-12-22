import { away, cross, dot, minus, plus, times, unit, type Path, type Place } from "./geometry";

/** A smooth curve through some places, bending as evenly as it can. */
export function curveThrough(through: readonly Place[], closed: boolean): Path {
  const spots = through.filter((spot, i) => !i || away(spot, through[i - 1]) > 0.01);
  if (closed && spots.length > 2 && away(spots[0], spots[spots.length - 1]) < 0.01) spots.pop();
  const n = spots.length;
  if (n < 3) return spots.map((to, i) => ({ type: i ? "L" : "M", to }));
  const count = closed ? n : n - 1, next = (i: number) => spots[(i + 1) % n], step = Array.from({ length: count }, (_, i) => Math.sqrt(away(spots[i], next(i)))), slope = step.map((h, i) => times(minus(next(i), spots[i]), 1 / h));
  // Directions at each place so that the bend goes on from one stretch to the next; the first and the last bend evenly.
  const rows = spots.map((_, i) => {
    const row = new Array<number>(n).fill(0);
    if (!closed && (i === 0 || i === n - 1)) { row[i] = 1; row[i ? n - 2 : 1] = 1; const end = times(slope[i ? n - 2 : 0], 2); return [...row, end.x, end.y]; }
    const before = (i + count - 1) % count, a = step[before], b = step[i % count];
    row[(i + n - 1) % n] += b; row[i] += 2 * (a + b); row[(i + 1) % n] += a;
    const right = plus(times(slope[before], 3 * b), times(slope[i % count], 3 * a));
    return [...row, right.x, right.y];
  });
  for (let i = 0; i < n; i++) {
    const best = rows.slice(i).reduce((k, row, j) => Math.abs(row[i]) > Math.abs(rows[k][i]) ? i + j : k, i);
    [rows[i], rows[best]] = [rows[best], rows[i]];
    for (let j = 0; j < n; j++) if (j !== i && rows[j][i]) { const by = rows[j][i] / rows[i][i]; for (let k = i; k < n + 2; k++) rows[j][k] -= by * rows[i][k]; }
  }
  const way = rows.map((row, i): Place => ({ x: row[n] / row[i], y: row[n + 1] / row[i] }));
  const path: Path = [{ type: "M", to: spots[0] }];
  for (let i = 0; i < count; i++) path.push({ type: "C", c1: plus(spots[i], times(way[i], step[i] / 3)), c2: minus(next(i), times(way[(i + 1) % n], step[i] / 3)), to: next(i) });
  return closed ? [...path, { type: "Z", to: spots[0] }] : path;
}

type Cubic = [Place, Place, Place, Place];
const onCubic = ([a, b, c, d]: Cubic, t: number): Place => { const s = 1 - t; return plus(plus(times(a, s * s * s), times(b, 3 * s * s * t)), plus(times(c, 3 * s * t * t), times(d, t * t * t))); };

/** The cubic with these directions at its ends that runs closest along the places. */
function closest(spots: readonly Place[], at: readonly number[], out: Place, back: Place): Cubic {
  const a = spots[0], d = spots[spots.length - 1];
  let aa = 0, ab = 0, bb = 0, ra = 0, rb = 0;
  spots.forEach((spot, i) => {
    const t = at[i], s = 1 - t, one = times(out, 3 * s * s * t), other = times(back, 3 * s * t * t), rest = minus(spot, plus(times(a, s * s * s + 3 * s * s * t), times(d, t * t * t + 3 * s * t * t)));
    aa += dot(one, one); ab += dot(one, other); bb += dot(other, other); ra += dot(rest, one); rb += dot(rest, other);
  });
  const turn = aa * bb - ab * ab, far = away(a, d), usual = far / 3;
  let first = turn > 1e-9 ? (ra * bb - rb * ab) / turn : usual, last = turn > 1e-9 ? (rb * aa - ra * ab) / turn : usual;
  if (first < 0.05 * far || last < 0.05 * far || first > 3 * far || last > 3 * far) first = last = usual;
  return [a, plus(a, times(out, first)), plus(d, times(back, last)), d];
}
/** Moves the place on the curve that belongs to each spot closer to it. */
const nearer = (cubic: Cubic, spots: readonly Place[], at: readonly number[]) => at.map((t, i) => {
  if (!i || i === at.length - 1) return t;
  const [a, b, c, d] = cubic, s = 1 - t, off = minus(onCubic(cubic, t), spots[i]);
  const speed = plus(plus(times(minus(b, a), 3 * s * s), times(minus(c, b), 6 * s * t)), times(minus(d, c), 3 * t * t)), bend = plus(times(plus(minus(c, times(b, 2)), a), 6 * s), times(plus(minus(d, times(c, 2)), b), 6 * t));
  const under = dot(speed, speed) + dot(off, bend);
  return Math.abs(under) < 1e-9 ? t : Math.max(0, Math.min(1, t - dot(off, speed) / under));
});

/** As few smooth pieces as run along all of these places within `loose`. The places are close together. */
export function curveAlong(places: readonly Place[], loose: number, closed: boolean): Path {
  const spots = closed ? [...places, places[0]] : [...places], n = spots.length;
  if (n < 4) return curveThrough(places, closed);
  const lengths = spots.reduce<number[]>((sum, spot, i) => [...sum, i ? sum[i - 1] + away(spots[i - 1], spot) : 0], []), reach = Math.max(2.5 * loose, lengths[n - 1] * 0.03);
  /** Which way it goes at a place, from what is around it. */
  const heading = (i: number): Place => {
    let from = i, to = i;
    if (closed && (i === 0 || i === n - 1)) { from = n - 1; to = 0; while (from > 1 && lengths[n - 1] - lengths[from] < reach) from--; while (to < n - 2 && lengths[to] < reach) to++; return unit(spots[from], spots[to]); }
    while (from > 0 && lengths[i] - lengths[from] < reach) from--;
    while (to < n - 1 && lengths[to] - lengths[i] < reach) to++;
    if (i > 0 && i < n - 1) return unit(spots[from], spots[to]);
    // At an end the bend goes on: twice the way to the near place less that to the far one.
    const near = i ? spots[from] : spots[to];
    let k = i ? from : to;
    while (k > 0 && k < n - 1 && Math.abs(lengths[k] - lengths[i]) < 2 * reach) k += i ? -1 : 1;
    const a = minus(near, spots[i]), b = minus(spots[k], spots[i]), way = minus(times(a, 2), times(b, 0.5)), steady = Math.abs(cross(unit({ x: 0, y: 0 }, a), unit({ x: 0, y: 0 }, b))) < 0.5 && Math.hypot(way.x, way.y) > 1e-6 ? way : a;
    return times(unit({ x: 0, y: 0 }, steady), i ? -1 : 1);
  };
  const path: Path = [{ type: "M", to: spots[0] }];
  const fit = (from: number, to: number, out: Place, back: Place, deep: number) => {
    const some = spots.slice(from, to + 1), whole = lengths[to] - lengths[from];
    let at = some.map((_, i) => (lengths[from + i] - lengths[from]) / (whole || 1)), cubic = closest(some, at, out, back), worst = 0, where = 0;
    for (let turn = 0; turn < 5; turn++) {
      worst = 0;
      some.forEach((spot, i) => { const off = away(onCubic(cubic, at[i]), spot); if (off > worst) { worst = off; where = i; } });
      if (worst < loose) break;
      at = nearer(cubic, some, at);
      cubic = closest(some, at, out, back);
    }
    if (worst < loose || some.length < 8 || deep > 5) { path.push({ type: "C", c1: cubic[1], c2: cubic[2], to: cubic[3] }); return; }
    const cut = from + Math.max(3, Math.min(some.length - 4, where)), way = heading(cut);
    fit(from, cut, out, times(way, -1), deep + 1);
    fit(cut, to, way, back, deep + 1);
  };
  const start = heading(0);
  fit(0, n - 1, start, times(closed ? start : heading(n - 1), -1), 0);
  return closed ? [...path, { type: "Z", to: spots[0] }] : path;
}

/** Without the shaking of a hand: places evenly apart, each taken together with those around it. */
export function steadied(stroke: readonly Place[], reach: number, closed: boolean): Place[] {
  const even = spread(closed ? [...stroke, stroke[0]] : stroke, reach / 3), n = closed ? even.length - 1 : even.length;
  return Array.from({ length: n }, (_, i) => {
    // Fewer towards the ends, which stay where they are.
    const wide = closed ? 4 : Math.min(4, i, n - 1 - i);
    let sum = { x: 0, y: 0 }, weight = 0;
    for (let k = -wide; k <= wide; k++) { const share = 1 - Math.abs(k) / (wide + 1); sum = plus(sum, times(even[(i + k + n) % n], share)); weight += share; }
    return times(sum, 1 / weight);
  });
}
/** Places along these, evenly apart. */
export function spread(spots: readonly Place[], step: number): Place[] {
  const whole = spots.reduce((sum, spot, i) => sum + (i ? away(spots[i - 1], spot) : 0), 0), count = Math.max(2, Math.min(400, Math.round(whole / step))), out = [spots[0]];
  let done = 0;
  for (let i = 1; i < spots.length; i++) {
    const length = away(spots[i - 1], spots[i]);
    while (out.length < count && whole * out.length / count <= done + length) { const t = length ? (whole * out.length / count - done) / length : 0; out.push(plus(spots[i - 1], times(minus(spots[i], spots[i - 1]), t))); }
    done += length;
  }
  return [...out, spots[spots.length - 1]];
}
