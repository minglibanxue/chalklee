/** A line as it is on a picture: the places it goes through in pixels, how wide it is, and whether it is dashed. */
export interface FigureStroke { points: [number, number][]; width: number; dashed: boolean; straight: boolean; closed: boolean }
/** Something small that is no line, such as a letter, as the box around it. */
export interface FigureSpeck { x: number; y: number; width: number; height: number }

/** Instead of a knot, where a line was cut at its corner. */
const CORNER = -2;
type Chain = { points: number[]; from: number; to: number };

/** Lines one pixel wide where the ink is, by taking off its border until nothing more can go (Zhang and Suen). */
function thinned(ink: Uint8Array, width: number, height: number): Uint8Array {
  const out = ink.slice();
  for (let x = 0; x < width; x++) out[x] = out[(height - 1) * width + x] = 0;
  for (let y = 0; y < height; y++) out[y * width] = out[y * width + width - 1] = 0;
  let left: number[] = [];
  for (let i = 0; i < out.length; i++) if (out[i]) left.push(i);
  const around = [-width, -width + 1, 1, width + 1, width, width - 1, -1, -width - 1];
  for (let again = true; again;) {
    again = false;
    for (const turn of [0, 1]) {
      const gone: number[] = [];
      for (const i of left) {
        // Inside, nothing goes.
        if (out[i - width] && out[i + 1] && out[i + width] && out[i - 1]) continue;
        const p = around.map(step => out[i + step]);
        const count = p[0] + p[1] + p[2] + p[3] + p[4] + p[5] + p[6] + p[7];
        if (count < 2 || count > 6) continue;
        let changes = 0;
        for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) changes++;
        if (changes !== 1) continue;
        if (turn ? p[0] && p[2] && p[6] || p[0] && p[4] && p[6] : p[0] && p[2] && p[4] || p[2] && p[4] && p[6]) continue;
        gone.push(i);
      }
      if (gone.length) { again = true; for (const i of gone) out[i] = 0; left = left.filter(i => out[i]); }
    }
  }
  // What is left of slanted lines has steps two pixels wide, which would look like places where lines meet.
  for (const i of left) {
    const p = around.map(step => out[i + step]);
    let gaps = 0;
    for (let k = 0; k < 8; k += 2) if (!p[k] && (p[k + 1] || p[(k + 2) % 8])) gaps++;
    if (gaps === 1 && p.reduce((sum, one) => sum + one, 0) > 1) out[i] = 0;
  }
  return out;
}

/** How far each inked pixel is from the paper, roughly, by a two-pass chamfer. */
function depthOf(ink: Uint8Array, width: number, height: number): Float32Array {
  const depth = new Float32Array(ink.length);
  const at = (i: number, x: number, y: number, step: number, cost: number) => x < 0 || y < 0 || x >= width || y >= height ? cost : depth[i + step] + cost;
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) if (ink[i]) depth[i] = Math.min(
    at(i, x - 1, y, -1, 1), at(i, x, y - 1, -width, 1), at(i, x - 1, y - 1, -width - 1, 1.414), at(i, x + 1, y - 1, -width + 1, 1.414));
  for (let y = height - 1, i = ink.length - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--, i--) if (ink[i]) depth[i] = Math.min(depth[i],
    at(i, x + 1, y, 1, 1), at(i, x, y + 1, width, 1), at(i, x + 1, y + 1, width + 1, 1.414), at(i, x - 1, y + 1, width - 1, 1.414));
  return depth;
}

/** The connected pieces of ink: which one each pixel belongs to, and the box around each. */
function piecesOf(ink: Uint8Array, width: number, height: number) {
  const of = new Int32Array(ink.length).fill(-1), boxes: { x0: number; y0: number; x1: number; y1: number; count: number }[] = [], stack: number[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || of[start] >= 0) continue;
    const id = boxes.length, box = { x0: width, y0: height, x1: 0, y1: 0, count: 0 };
    boxes.push(box); of[start] = id; stack.push(start);
    while (stack.length) {
      const i = stack.pop()!, x = i % width, y = (i - x) / width;
      box.count++; box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, n = ny * width + nx;
        if (nx >= 0 && ny >= 0 && nx < width && ny < height && ink[n] && of[n] < 0) { of[n] = id; stack.push(n); }
      }
    }
  }
  return { of, boxes };
}

/** The thin lines as chains of pixels between the places where lines end or meet. */
function chainsOf(thin: Uint8Array, width: number): { chains: Chain[]; knots: number[][] } {
  const around = [-width, 1, width, -1, -width + 1, width + 1, width - 1, -width - 1];
  const near = (i: number) => around.filter(step => thin[i + step]).map(step => i + step);
  /** How many separate ways lead on from here. */
  const ways = (i: number) => { const ring = [-width, -width + 1, 1, width + 1, width, width - 1, -1, -width - 1].map(step => thin[i + step]); let n = 0; for (let k = 0; k < 8; k++) if (!ring[k] && ring[(k + 1) % 8]) n++; return n; };
  const knot = new Int32Array(thin.length).fill(-1), knots: number[][] = [];
  const pixels: number[] = [];
  for (let i = 0; i < thin.length; i++) if (thin[i]) pixels.push(i);
  const special = pixels.filter(i => { const n = ways(i); return n >= 3; });
  const isSpecial = new Set(special);
  for (const i of special) {
    if (knot[i] >= 0) continue;
    const id = knots.length, all = [i];
    knot[i] = id;
    for (let k = 0; k < all.length; k++) for (const n of near(all[k])) if (isSpecial.has(n) && knot[n] < 0) { knot[n] = id; all.push(n); }
    knots.push(all);
  }
  const used = new Uint8Array(thin.length), chains: Chain[] = [];
  const walk = (start: number, first: number, from: number) => {
    const points = from >= 0 ? [start, first] : [first];
    let last = start, at = first, to = -1;
    used[first] = 1;
    for (;;) {
      const next = near(at).filter(n => n !== last && !used[n] || knot[n] >= 0 && n !== last && !(points.length <= 2 && knot[n] === from));
      const end = next.find(n => knot[n] >= 0);
      if (end !== undefined) { points.push(end); to = knot[end]; break; }
      if (!next.length) break;
      last = at; at = next[0]; used[at] = 1; points.push(at);
    }
    chains.push({ points, from, to });
  };
  knots.forEach((all, id) => { for (const i of all) for (const n of near(i)) if (knot[n] < 0 && !used[n]) walk(i, n, id); });
  // Lines that end freely at both ends, then closed ones.
  for (const i of pixels) if (!used[i] && knot[i] < 0 && near(i).length === 1) walk(-1, i, -1);
  for (const i of pixels) if (!used[i] && knot[i] < 0) walk(-1, i, -1);
  return { chains, knots };
}

type Spot = [number, number];
const away = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const offLine = (p: Spot, a: Spot, b: Spot) => { const length = away(a, b); return length < 1e-6 ? away(p, a) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / length; };

/** The corners of a chain, so that no place on it is farther than `slack` from the straight lines between them. */
function simplified(points: readonly Spot[], slack: number): number[] {
  const keep = [0], split = (from: number, to: number) => {
    let far = 0, at = -1;
    for (let i = from + 1; i < to; i++) { const d = offLine(points[i], points[from], points[to]); if (d > far) { far = d; at = i; } }
    if (far > slack && at > 0) { split(from, at); split(at, to); } else keep.push(to);
  };
  split(0, points.length - 1);
  return keep;
}
/** The ends of a straight line by where most of it runs: where others join it at a sharp angle, its own end is drawn towards them. */
function alongMiddle(points: readonly Spot[], wide: number): [Spot, Spot] {
  const from = points[0], to = points[points.length - 1], skip = 3 * wide, some = points.filter(p => away(p, from) > skip && away(p, to) > skip), n = some.length;
  if (n < 12) return [from, to];
  const x = some.reduce((sum, p) => sum + p[0], 0) / n, y = some.reduce((sum, p) => sum + p[1], 0) / n;
  let a = 0, b = 0, c = 0;
  for (const p of some) { a += (p[0] - x) ** 2; b += (p[1] - y) ** 2; c += (p[0] - x) * (p[1] - y); }
  const angle = Math.atan2(2 * c, a - b) / 2, dx = Math.cos(angle), dy = Math.sin(angle), on = (p: Spot): Spot => { const t = (p[0] - x) * dx + (p[1] - y) * dy; return [x + t * dx, y + t * dy]; };
  const ends: [Spot, Spot] = [on(from), on(to)];
  return away(ends[0], from) < skip && away(ends[1], to) < skip ? ends : [from, to];
}
const turnBetween = (a: Spot, b: Spot) => { const d = Math.abs(Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1])); return d; };
const towards = (a: Spot, b: Spot): Spot => { const length = away(a, b) || 1; return [(b[0] - a[0]) / length, (b[1] - a[1]) / length]; };

export interface FigureInk { width: number; height: number; strokes: FigureStroke[]; specks: FigureSpeck[]; lineWidth: number; ink: Uint8Array }

/** `letter` is about how tall letters are, in pixels: what is smaller and not straight is one of them. */
export function strokesOf(ink: Uint8Array, width: number, height: number, letter: number): FigureInk {
  const { of, boxes } = piecesOf(ink, width, height), thin = thinned(ink, width, height), depth = depthOf(ink, width, height), { chains, knots } = chainsOf(thin, width);
  const spot = (i: number): Spot => [i % width + 0.5, Math.floor(i / width) + 0.5];
  // Most of what is drawn long is as wide as its lines.
  const depths: number[] = [];
  for (const { points } of chains) if (points.length > letter) for (const i of points) depths.push(depth[i]);
  depths.sort((a, b) => a - b);
  const lineWidth = Math.max(1.5, 2 * (depths[depths.length >> 1] ?? 1) - 1);

  // Two wide lines that cross leave two meeting places close together, and wide ones short spikes.
  const same = knots.map((_, i) => i), root = (i: number): number => same[i] === i ? i : same[i] = root(same[i]);
  const kept = chains.filter(({ points, from, to }) => {
    if (from >= 0 && to >= 0 && points.length <= 1.6 * lineWidth + 1) { same[root(from)] = root(to); return false; }
    return !((from >= 0) !== (to >= 0) && points.length <= lineWidth + 1);
  });
  const together = new Map<number, Spot[]>();
  knots.forEach((all, i) => together.set(root(i), [...(together.get(root(i)) ?? []), ...all.map(spot)]));
  const knotSpots = knots.map((_, i) => { const spots = together.get(root(i))!; return [spots.reduce((s, p) => s + p[0], 0) / spots.length, spots.reduce((s, p) => s + p[1], 0) / spots.length] as Spot; });
  for (const chain of kept) { if (chain.from >= 0) chain.from = root(chain.from); if (chain.to >= 0) chain.to = root(chain.to); }

  /** Straight or smooth pieces of chains, with the knots at their ends. */
  type Run = { points: Spot[]; from: number; to: number; width: number };
  /** A short straight piece that may be one of a dashed line: its ends, and whether it is long enough to have a direction. */
  type Dash = { a: Spot; b: Spot; length: number; run?: Run; box?: number };
  const runs: Run[] = [], dashes: Dash[] = [], small = boxes.map(box => Math.max(box.x1 - box.x0, box.y1 - box.y0) + 1 <= 1.5 * letter);
  const sums = boxes.map(() => [0, 0, 0, 0, 0]);
  for (let i = 0; i < of.length; i++) if (of[i] >= 0 && small[of[i]]) { const x = i % width, y = (i - x) / width, sum = sums[of[i]]; sum[0] += x; sum[1] += y; sum[2] += x * x; sum[3] += y * y; sum[4] += x * y; }
  const inDash = new Set<number>();
  boxes.forEach((box, id) => {
    if (!small[id] || box.count < 0.3 * lineWidth * lineWidth) return;
    const [sx, sy, xx, yy, xy] = sums[id], n = box.count, x = sx / n, y = sy / n, a = xx / n - x * x, b = yy / n - y * y, c = xy / n - x * y;
    const root = Math.sqrt((a - b) ** 2 / 4 + c * c), long = (a + b) / 2 + root, short = Math.max(0, (a + b) / 2 - root), angle = Math.atan2(2 * c, a - b) / 2;
    // The spread of an even bar tells how long and wide it is.
    const length = Math.sqrt(12 * long), across = Math.max(1, Math.sqrt(12 * short));
    if (across > 1.8 * lineWidth || n < 0.6 * length * across || length > 1.5 * letter) return;
    const dx = Math.cos(angle) * length / 2, dy = Math.sin(angle) * length / 2;
    dashes.push({ a: [x + 0.5 - dx, y + 0.5 - dy], b: [x + 0.5 + dx, y + 0.5 + dy], length, box: id });
  });
  for (const { points: pixels, from, to } of kept) {
    if (pixels.length < 2) continue;
    const id = of[pixels[pixels.length >> 1]], points = pixels.map(spot), deep = pixels.map(i => depth[i]).sort((a, b) => a - b)[pixels.length >> 1];
    if (small[id]) continue;
    if (from >= 0) points[0] = knotSpots[from];
    if (to >= 0) points[points.length - 1] = knotSpots[to];
    // What is much wider than a line is an area.
    if (2 * deep - 1 > 3 * lineWidth) continue;
    let rest = points, start = from;
    // Only where two straight arms meet is a corner; anything rounder is a curve.
    const skip = Math.max(2, Math.round(0.8 * lineWidth)), arm = skip + Math.max(8, Math.round(2.2 * lineWidth)), turns = new Float32Array(points.length);
    for (let i = arm; i < points.length - arm; i++) {
      const a = points[i - arm], b = points[i - skip], c = points[i + skip], d = points[i + arm], turn = turnBetween(towards(a, b), towards(c, d));
      if (turn < 0.5) continue;
      let bent = 0;
      for (let k = skip; k <= arm; k++) bent = Math.max(bent, offLine(points[i - k], a, b), offLine(points[i + k], c, d));
      if (bent < 1.3) turns[i] = turn;
    }
    let cutAt = 0;
    for (let i = 0; i < turns.length; i++) {
      if (!turns[i]) continue;
      let top = i, last = i;
      for (let k = i; k < turns.length && k - last <= skip; k++) if (turns[k]) { last = k; if (turns[k] > turns[top]) top = k; }
      const p = points[top - arm], q = points[top - skip], r = points[top + skip], t = points[top + arm], cross = (q[0] - p[0]) * (t[1] - r[1]) - (q[1] - p[1]) * (t[0] - r[0]);
      const share = cross ? ((r[0] - p[0]) * (t[1] - r[1]) - (r[1] - p[1]) * (t[0] - r[0])) / cross : 0, meets: Spot = [p[0] + share * (q[0] - p[0]), p[1] + share * (q[1] - p[1])];
      const corner = away(meets, points[top]) < 3 * lineWidth ? meets : points[top];
      runs.push({ points: [...rest.slice(0, Math.max(1, top - cutAt - skip + 1)), corner], from: start, to: CORNER, width: 2 * deep - 1 });
      rest = [corner, ...points.slice(top + skip)];
      cutAt = top + skip - 1;
      start = CORNER;
      i = last;
    }
    if (rest.length > 1) runs.push({ points: rest, from: start, to, width: 2 * deep - 1 });
  }

  // Lines go straight on where they meet others.
  const endDirection = (run: Run, atStart: boolean): Spot => {
    const n = run.points.length, reach = Math.min(n - 1, Math.max(8, Math.round(4 * lineWidth))), skip = Math.min(n - 1, Math.round(1.5 * lineWidth));
    const a = run.points[atStart ? Math.min(skip, reach - 1) : n - 1 - Math.min(skip, reach - 1)], b = run.points[atStart ? reach : n - 1 - reach];
    return towards(b, a);
  };
  const live = new Set(runs);
  const ends = new Map<number, { run: Run; start: boolean }[]>();
  for (const run of runs) for (const start of [true, false]) { const id = start ? run.from : run.to; if (id >= 0) ends.set(id, [...(ends.get(id) ?? []), { run, start }]); }
  /** Which run something became part of. */
  const became = new Map<Run, Run>();
  const now = (run: Run): Run => { while (became.has(run)) run = became.get(run)!; return run; };
  for (const [id, all] of ends) {
    const pairs: { a: typeof all[number]; b: typeof all[number]; turn: number }[] = [];
    all.forEach((a, i) => all.slice(i + 1).forEach(b => {
      if (a.run === b.run) return;
      const da = endDirection(a.run, a.start), db = endDirection(b.run, b.start);
      pairs.push({ a, b, turn: turnBetween(da, [-db[0], -db[1]]) });
    }));
    const done = new Set<object>();
    for (const { a, b, turn } of pairs.sort((x, y) => x.turn - y.turn)) {
      if (turn > 0.3 || done.has(a) || done.has(b)) continue;
      const one = now(a.run), other = now(b.run);
      if (one === other) continue;
      done.add(a); done.add(b);
      // Which ends meet at this knot, whatever they have been joined to since.
      const p = knotSpots[id], oneEnds = away(one.points[one.points.length - 1], p) <= away(one.points[0], p), otherStarts = away(other.points[0], p) <= away(other.points[other.points.length - 1], p);
      const first = oneEnds ? one.points : [...one.points].reverse(), second = otherStarts ? other.points : [...other.points].reverse();
      const joined: Run = { points: [...first, ...second.slice(1)], from: oneEnds ? one.from : one.to, to: otherStarts ? other.to : other.from, width: one.points.length > other.points.length ? one.width : other.width };
      live.delete(one); live.delete(other); live.add(joined);
      became.set(one, joined); became.set(other, joined);
    }
  }

  // Short straight pieces in a row are a dashed line.
  const strokes: FigureStroke[] = [], used = new Set<Dash>(), rows: Spot[][] = [];
  /** How much of the way between two places is on something else. */
  const inked = (a: Spot, b: Spot) => {
    const length = away(a, b), steps = Math.ceil(length);
    let on = 0;
    for (let k = 1; k < steps; k++) on += ink[Math.floor(a[1] + (b[1] - a[1]) * k / steps) * width + Math.floor(a[0] + (b[0] - a[0]) * k / steps)] ?? 0;
    return on * length / Math.max(1, steps);
  };
  for (const run of live) {
    const a = run.points[0], b = run.points[run.points.length - 1], length = away(a, b);
    if (length <= 1.5 * letter && length > lineWidth && (run.from === -1 || run.to === -1) && run.points.every(p => offLine(p, a, b) < 2.5)) dashes.push({ a, b, length, run });
  }
  const flipped = (dash: Dash): Dash => ({ ...dash, a: dash.b, b: dash.a }), pointed = ({ length }: Dash) => length > 2.2 * lineWidth;
  for (const seed of dashes.filter(pointed).sort((x, y) => x.length - y.length).concat(dashes.filter(dash => !pointed(dash)))) {
    if (used.has(seed)) continue;
    const row = [seed], own = [seed], gaps: number[] = [];
    for (const forward of [true, false]) for (;;) {
      const last = forward ? row[row.length - 1] : flipped(row[0]), before = forward ? row[row.length - 2] : row[1] && flipped(row[1]);
      const way = pointed(last) ? towards(last.a, last.b) : before ? towards(before.a, last.b) : null, usual = row.map(({ length }) => length).sort((a, b) => a - b)[row.length >> 1];
      let best: { dash: Dash; source: Dash; gap: number; cost: number } | null = null;
      for (const source of dashes) if (!used.has(source) && !own.includes(source)) for (const dash of [source, flipped(source)]) {
        const gap = away(last.b, dash.a) - inked(last.b, dash.a), usualGap = gaps.length > 1 ? [...gaps].sort((a, b) => a - b)[gaps.length >> 1] : Infinity;
        if (gap < 1 || gap > 2.2 * usualGap + 3 || gap > 1.2 * letter || gap > 3.5 * Math.max(usual, 1.5 * lineWidth) || !source.run && (dash.length > 2.2 * usual + 3 || usual > 2.2 * dash.length + 3)) continue;
        const middle: Spot = [(dash.a[0] + dash.b[0]) / 2, (dash.a[1] + dash.b[1]) / 2], off = way ? turnBetween(way, towards(last.b, middle)) : 0, turn = way && pointed(dash) ? turnBetween(way, towards(dash.a, dash.b)) : 0;
        if (off * away(last.b, middle) > 1.5 + 0.22 * away(last.b, middle) || turn > 0.35) continue;
        const cost = gap * (1 + 2 * off + turn);
        if (!best || cost < best.cost) best = { dash, source, gap, cost };
      }
      if (!best) break;
      own.push(best.source);
      gaps.push(best.gap);
      if (forward) row.push(best.dash); else row.unshift(flipped(best.dash));
      // What belongs to another line can only be where this one ends.
      if (best.source.run) break;
    }
    const alone = row.filter(({ run }) => !run);
    if (alone.length < 4 && !(alone.length === 3 && alone.every(pointed))) continue;
    const spots = row.flatMap(({ a, b }) => [a, b]), direct = away(spots[0], spots[spots.length - 1]);
    if (direct < 1.2 * letter && spots.reduce((sum, p, i) => sum + (i ? away(spots[i - 1], p) : 0), 0) > 1.3 * direct) continue;
    for (const dash of own) { used.add(dash); if (dash.box !== undefined) inDash.add(dash.box); if (dash.run) live.delete(dash.run); }
    rows.push(spots);
  }
  // A dashed line goes on behind the lines it crosses.
  for (let again = true; again;) {
    again = false;
    search: for (let i = 0; i < rows.length; i++) for (let j = 0; j < rows.length; j++) if (i !== j) for (const one of [rows[i], [...rows[i]].reverse()]) for (const other of [rows[j], [...rows[j]].reverse()]) {
      const end = one[one.length - 1], start = other[0], gap = away(end, start), way = towards(one[Math.max(0, one.length - 8)], end), on = towards(start, other[Math.min(other.length - 1, 7)]);
      if (gap > 2 * letter || turnBetween(way, on) > 0.15 || turnBetween(way, towards(end, start)) * gap > 2 + 0.1 * gap || turnBetween(way, towards(end, start)) > 1.5) continue;
      rows.splice(Math.max(i, j), 1); rows.splice(Math.min(i, j), 1, [...one, ...other]);
      again = true;
      break search;
    }
  }
  for (const row of rows) strokes.push(finished(row, lineWidth, true));
  for (const run of live) if (run.points.length > 1) {
    // A line ends half its width after the middle of it does.
    const points = [...run.points], n = points.length, k = Math.min(n - 1, Math.round(2 * lineWidth));
    if (run.from === -1) { const [x, y] = towards(points[k], points[0]); points[0] = [points[0][0] + x * run.width / 2, points[0][1] + y * run.width / 2]; }
    if (run.to === -1) { const [x, y] = towards(points[n - 1 - k], points[n - 1]); points[n - 1] = [points[n - 1][0] + x * run.width / 2, points[n - 1][1] + y * run.width / 2]; }
    strokes.push(finished(points, run.width, false));
  }
  const specks = boxes.flatMap((box, id) => small[id] && !inDash.has(id) ? [{ x: box.x0, y: box.y0, width: box.x1 - box.x0 + 1, height: box.y1 - box.y0 + 1 }] : []);
  return { width, height, strokes, specks, lineWidth, ink };

  function finished(points: Spot[], wide: number, isDashed: boolean): FigureStroke {
    const from = points[0], to = points[points.length - 1], length = away(from, to), closed = points.length > 12 && length < 3 * lineWidth;
    const [a, b] = closed ? [from, to] : alongMiddle(points, wide), far = Math.max(...points.map(p => offLine(p, from, to))), straight = !closed && far < Math.max(2, 0.012 * length);
    const places = straight ? [a, b] : simplified(points, 0.8).map(i => points[i]);
    return { points: places, width: wide, dashed: isDashed, straight, closed };
  }
}
