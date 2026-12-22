import type { FigureInk } from "./figureStrokes";

/** Something drawn, by its outlines on the drawing; `dashed` is null for what has no line. */
export interface FigurePart { key: string; dashed: boolean | null; label: boolean; outlines: readonly { spots: readonly FigurePlace[]; filled: boolean }[] }
export interface FigurePlace { x: number; y: number }
/** A line of the original, laid over the drawing. */
export interface FigureLine { points: FigurePlace[]; dashed: boolean; straight: boolean; closed: boolean }
/** What the original has and the drawing does not, or the other way round. */
export type FigureFinding =
  | { kind: "missing"; line: FigureLine }
  | { kind: "extra"; key: string }
  | { kind: "moved"; key: string; line: FigureLine }
  | { kind: "dashes"; key: string; dashed: boolean };
/** Where a pixel of the original is on the drawing: at `x + column * across` and `y + row * down`. */
export interface FigurePlacement { x: number; y: number; across: number; down: number }

type Spot = [number, number];
interface Sample { x: number; y: number; angle: number; part: number }
const STEP = 3;
const away = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** How much two lines differ in direction, whichever way they go. */
const apart = (a: number, b: number) => { const d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d); };

function samplesOf(points: readonly Spot[], part: number): Sample[] {
  const out: Sample[] = [];
  let carried = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i], length = Math.hypot(bx - ax, by - ay), angle = Math.atan2(by - ay, bx - ax);
    if (!length) continue;
    let at = carried;
    for (; at <= length; at += STEP) out.push({ x: ax + (bx - ax) * at / length, y: ay + (by - ay) * at / length, angle, part });
    carried = at - length;
  }
  const last = points[points.length - 1];
  if (out.length) out.push({ x: last[0], y: last[1], angle: out[out.length - 1].angle, part });
  return out;
}

class Grid {
  private cells = new Map<number, Sample[]>();
  constructor(samples: readonly Sample[], private readonly size: number) { for (const one of samples) { const key = this.key(one.x, one.y), cell = this.cells.get(key); if (cell) cell.push(one); else this.cells.set(key, [one]); } }
  private key(x: number, y: number) { return Math.floor(x / this.size) * 100_003 + Math.floor(y / this.size); }
  *near(x: number, y: number, reach: number): Generator<{ sample: Sample; away: number }> {
    const n = Math.ceil(reach / this.size);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const sample of this.cells.get(this.key(x + i * this.size, y + j * this.size)) ?? []) {
      const d = Math.hypot(sample.x - x, sample.y - y);
      if (d <= reach) yield { sample, away: d };
    }
  }
}

export interface FigureComparison {
  /** What is surely different; nothing when too much is, as then the two cannot be compared. */
  found: FigureFinding[];
  /** Every line of the original the drawing does not have, also when it may be a letter or a sign. */
  lacking: FigureLine[];
  /** Every line of the original that the drawing has somewhat out of place. */
  shifted: FigureLine[];
  /** The share of the original's lines that the drawing has. */
  covered: number;
}

/** The longest stretch where `is` holds, with short interruptions of up to `slack` places. */
function longestRun(is: readonly boolean[], slack: number): [number, number] | null {
  let best: [number, number] | null = null, from = -1, last = -1;
  const end = () => { if (from >= 0 && (!best || last - from > best[1] - best[0])) best = [from, last]; from = -1; };
  is.forEach((yes, k) => { if (yes) { if (from < 0) from = k; last = k; } else if (from >= 0 && k - last > slack) end(); });
  end();
  return best;
}
function inside(x: number, y: number, outline: readonly Spot[]): boolean {
  let yes = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) { const [ax, ay] = outline[i], [bx, by] = outline[j]; if (ay > y !== by > y && x < ax + (bx - ax) * (y - ay) / (by - ay)) yes = !yes; }
  return yes;
}

/** How far a place is beside the line through two others. */
const offSide = (p: Spot, a: Spot, b: Spot) => { const length = away(a, b); return length ? Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / length : away(p, a); };

/** Lays the original more exactly over the drawing, along the lines that both have. Lines in other places do not pull at it. */
export function closerPlacement(original: FigureInk, parts: readonly FigurePart[], placement: FigurePlacement): FigurePlacement {
  const { width, height, strokes, lineWidth } = original, size = Math.max(width, height), { across, down } = placement;
  const drawn = parts.flatMap((part, i) => part.label ? [] : part.outlines.flatMap(({ spots }) => samplesOf(spots.map(({ x, y }): Spot => [(x - placement.x) / across, (y - placement.y) / down]), i)));
  const own = strokes.flatMap((stroke, i) => samplesOf(stroke.closed ? [...stroke.points, stroke.points[0]] : stroke.points, i)), grid = new Grid(drawn, 0.01 * size), exact = Math.max(1.5, 0.6 * lineWidth);
  // Where a pixel goes, in pixels: moved, and further the further it is from the corner.
  let way = [0, 0, 0, 0];
  const moved = (s: Sample, [x, y, a, d]: readonly number[]) => ({ x: s.x + x + a * s.x / size, y: s.y + y + d * s.y / size });
  /** How far each sample is beside the line it belongs to, with the direction in which that is measured. */
  const beside = (by: readonly number[], reach: number) => own.flatMap(s => {
    const at = moved(s, by);
    let best: { off: number; nx: number; ny: number } | null = null;
    for (const { sample } of grid.near(at.x, at.y, reach)) {
      if (apart(sample.angle, s.angle) > 0.12) continue;
      const nx = -Math.sin(sample.angle), ny = Math.cos(sample.angle), off = (at.x - sample.x) * nx + (at.y - sample.y) * ny;
      if (!best || Math.abs(off) < Math.abs(best.off)) best = { off, nx, ny };
    }
    return best ? [{ ...best, s }] : [];
  });
  const fit = (by: readonly number[]) => beside(by, exact).length, first = fit(way);
  for (const reach of [0.02, 0.02, 0.014, 0.01, 0.007]) {
    const pairs = beside(way, reach * size);
    if (pairs.length < 40) return placement;
    const middle = pairs.map(({ off }) => Math.abs(off)).sort((a, b) => a - b)[pairs.length >> 1], limit = Math.max(1, 3 * middle);
    const sums = Array.from({ length: 4 }, (_, i) => Array.from({ length: 5 }, (_, k) => i === k ? 0.002 * pairs.length : 0));
    for (const { off, nx, ny, s } of pairs) {
      const share = Math.max(0, 1 - (off / limit) ** 2) ** 2, row = [nx, ny, nx * s.x / size, ny * s.y / size];
      if (share) for (let i = 0; i < 4; i++) { for (let k = 0; k < 4; k++) sums[i][k] += share * row[i] * row[k]; sums[i][4] -= share * row[i] * off; }
    }
    const step = solved(sums);
    if (!step) return placement;
    way = way.map((value, i) => value + step[i]);
  }
  const [x, y, a, d] = way;
  if (way.some(value => Math.abs(value) > 0.04 * size) || fit(way) <= first) return placement;
  return { x: placement.x + x * across, y: placement.y + y * down, across: across * (1 + a / size), down: down * (1 + d / size) };
}
/** Gauss-Jordan on rows that end with the right side. */
function solved(rows: number[][]): number[] | null {
  for (let i = 0; i < rows.length; i++) {
    const best = rows.slice(i).reduce((k, row, j) => Math.abs(row[i]) > Math.abs(rows[k][i]) ? i + j : k, i);
    [rows[i], rows[best]] = [rows[best], rows[i]];
    if (Math.abs(rows[i][i]) < 1e-9) return null;
    for (let j = 0; j < rows.length; j++) if (j !== i) { const by = rows[j][i] / rows[i][i]; for (let k = i; k < rows[j].length; k++) rows[j][k] -= by * rows[i][k]; }
  }
  return rows.map((row, i) => row[row.length - 1] / row[i]);
}

/** More than this says that the two are laid wrongly over each other, or that it is no drawing of lines. */
const MOST = 8, LEAST_COVERED = 0.8;
/** Only a drawing that keeps this much of the original in its place was meant to be that exact. */
const EXACT = 0.8;

/** `letter` is how large letters are on the original, in pixels. */
export function findingsOf(original: FigureInk, parts: readonly FigurePart[], { x, y, across, down }: FigurePlacement, letter: number): FigureComparison {
  const { width, height, strokes, ink, lineWidth } = original, size = Math.max(width, height);
  const onOriginal = (spot: FigurePlace): Spot => [(spot.x - x) / across, (spot.y - y) / down];
  const onDrawing = ([px, py]: Spot): FigurePlace => ({ x: x + px * across, y: y + py * down });
  const near = Math.max(0.011 * size, 1.5 * lineWidth), far = 0.06 * size, least = Math.max(1.7 * letter, 0.06 * size);

  const lines = parts.map(part => part.label ? [] : part.outlines.map(({ spots: points, filled }) => { const spots = points.map(onOriginal); return filled && spots.length > 2 ? [...spots, spots[0]] : spots; }));
  const areas = parts.flatMap((part, i) => part.label ? [] : lines[i].filter((points, k) => part.outlines[k].filled && points.length > 3));
  const own = strokes.map((stroke, i) => samplesOf(stroke.closed ? [...stroke.points, stroke.points[0]] : stroke.points, i)), drawn = lines.map((shapes, i) => shapes.flatMap(points => samplesOf(points, i)));
  const letters = [...parts.flatMap(part => part.label ? part.outlines.map(({ spots }) => spots.map(onOriginal)) : [])].map(spots => { const xs = spots.map(p => p[0]), ys = spots.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; });

  const meets = (samples: readonly Sample[], others: Grid, reach: number, turn: number) => samples.map(s => { for (const { sample } of others.near(s.x, s.y, reach)) if (apart(sample.angle, s.angle) < turn) return true; return false; });
  // What lies on the same line in both is the same; what is left of each may still be the same line somewhat out of place.
  const ownOn = own.map(samples => meets(samples, new Grid([], near), near, 0)), drawnGrid = new Grid(drawn.flat(), near), ownGrid = new Grid(own.flat(), near);
  own.forEach((samples, i) => { ownOn[i] = meets(samples, drawnGrid, near, 0.4); });
  const drawnOn = drawn.map(samples => meets(samples, ownGrid, near, 0.4));
  // A short stretch between two that are the same is where something crosses.
  const left = (all: readonly Sample[][], on: readonly boolean[][]) => new Grid(all.flatMap((samples, i) => {
    const filled = [...on[i]];
    for (let k = 0, last = -1; k < filled.length; k++) if (on[i][k]) { if (last >= 0 && (k - last) * STEP < least) filled.fill(true, last, k); last = k; }
    return samples.filter((_, k) => !filled[k]);
  }), near);
  const drawnLeft = left(drawn, drawnOn), ownLeft = left(own, ownOn);
  /** Whether something left over may be the same line elsewhere: not when that is clearly another one's, being much nearer to it. */
  const shifted = (all: readonly Sample[][], on: readonly boolean[][], others: Grid, back: Grid) => {
    // Looked for from close by outwards, as most are near.
    const nearest = new Map<Sample, number>(), own = (other: Sample) => {
      let best = nearest.get(other);
      for (let reach = near; best === undefined; reach = Math.min(far, 2 * reach)) {
        let found = Infinity;
        for (const { sample, away: d } of back.near(other.x, other.y, reach)) if (d < found && apart(sample.angle, other.angle) < 0.3) { found = d; if (d < 0.5 * near) break; }
        if (found < Infinity || reach >= far) nearest.set(other, best = found);
      }
      return best;
    };
    return all.map((samples, i) => {
      let last: Sample | null = null;
      const matches = (s: Sample, other: Sample, d: number) => d <= far && apart(other.angle, s.angle) < 0.3 && d < 1.6 * own(other) + near;
      return samples.map((s, k) => {
        if (on[i][k]) return true;
        // Next to one that was found is mostly the next one of the same line.
        if (last && matches(s, last, Math.hypot(last.x - s.x, last.y - s.y))) return true;
        for (const { sample, away: d } of others.near(s.x, s.y, far)) if (matches(s, sample, d)) { last = sample; return true; }
        return false;
      });
    });
  };
  const ownNear = shifted(own, ownOn, drawnLeft, ownGrid), drawnNear = shifted(drawn, drawnOn, ownLeft, drawnGrid);
  const place = new Map(own.flatMap((samples, i) => samples.map((s, k) => [s, ownOn[i][k] ? "same" : ownNear[i][k] ? "shifted" : "none"] as const)));
  /** Whether what a line ends at is elsewhere on the drawing: then the line may be as well, only further away. */
  const amongShifted = (points: readonly Spot[], i: number) => [points[0], points[points.length - 1]].every(([px, py]) => {
    let same = 0, moved = 0;
    for (const { sample } of ownGrid.near(px, py, 2 * near)) if (sample.part !== i) { const at = place.get(sample); if (at === "same") same++; else if (at === "shifted") moved++; }
    return moved > same;
  });

  const total = own.reduce((sum, samples) => sum + samples.length, 0), covered = total ? ownOn.reduce((sum, on, i) => sum + on.filter((yes, k) => yes || ownNear[i][k]).length, 0) / total : 1;
  const inkNear = (px: number, py: number, reach: number) => {
    const r = Math.ceil(reach), cx = Math.round(px), cy = Math.round(py);
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r && cx + dx >= 0 && cy + dy >= 0 && cx + dx < width && cy + dy < height && ink[(cy + dy) * width + cx + dx]) return true;
    return false;
  };
  /** How much of a line of the original is paper, which is much of it only when that is dashed. */
  const open = (samples: readonly Sample[]) => samples.filter(s => !inkNear(s.x, s.y, Math.max(1, 0.4 * lineWidth))).length / Math.max(1, samples.length);
  const found: FigureFinding[] = [], lacking: FigureLine[] = [], out: FigureLine[] = [], slack = Math.ceil(2 * near / STEP);
  const lineOf = (stroke: FigureInk["strokes"][number], points: readonly Spot[], closed: boolean): FigureLine => ({ points: points.map(onDrawing), dashed: stroke.dashed, straight: stroke.straight, closed });
  strokes.forEach((stroke, i) => {
    const samples = own[i], lacks = samples.map((s, k) => !ownOn[i][k] && !ownNear[i][k]), best = longestRun(lacks, slack);
    if (samples.length * STEP > 0.6 * letter && lacks.filter(Boolean).length < 0.4 * samples.length && ownOn[i].filter(Boolean).length < 0.75 * samples.length) out.push(lineOf(stroke, stroke.points, stroke.closed));
    if (!best) return;
    const length = (best[1] - best[0]) * STEP, missed = lacks.filter(Boolean).length;
    if (missed > 0.6 * samples.length && samples.length * STEP > 0.6 * letter) lacking.push(lineOf(stroke, stroke.points, stroke.closed));
    else if (stroke.straight && length > 0.8 * letter) lacking.push(lineOf(stroke, [samples[best[0]], samples[best[1]]].map(s => [s.x, s.y]), false));
    const share = (best[1] - best[0] + 1) / samples.length;
    if (length < least || lacks.slice(best[0], best[1] + 1).filter(Boolean).length < 0.7 * (best[1] - best[0] + 1)) return;
    const some = samples.slice(best[0], best[1] + 1), part = (is: (s: Sample) => boolean) => some.filter(is).length / some.length;
    // Letters are written another way, and an area may be filled with other lines.
    if (part(s => letters.some(([x0, y0, x1, y1]) => s.x > x0 - near && s.x < x1 + near && s.y > y0 - near && s.y < y1 + near)) > 0.4) return;
    if (part(s => areas.some(area => inside(s.x, s.y, area))) > 0.6) return;
    const whole = share > 0.65 || stroke.straight && ownOn[i].filter(Boolean).length < 0.4 * samples.length, points = whole ? stroke.points : some.map(s => [s.x, s.y] as Spot);
    // Brackets, fraction bars and what else comes with writing are short and close to letters.
    if (length < 3.5 * letter && original.specks.some(speck => Math.max(speck.width, speck.height) > 0.35 * letter && part(s => s.x > speck.x - 0.6 * letter && s.x < speck.x + speck.width + 0.6 * letter && s.y > speck.y - 0.6 * letter && s.y < speck.y + speck.height + 0.6 * letter) > 0.35)) return;
    // Writing leaves short bent lines as well.
    const direct = away(points[0], points[points.length - 1]);
    if (!stroke.straight && !stroke.closed && length < 3.5 * letter && direct < 0.8 * length) return;
    if (!stroke.closed && amongShifted(points, i)) return;
    if (stroke.closed && length < 5 * letter || !whole && (!stroke.straight || length < 0.1 * size)) return;
    found.push({ kind: "missing", line: lineOf(stroke, points, stroke.closed && whole) });
  });
  parts.forEach((part, i) => {
    const samples = drawn[i], n = samples.length;
    if (part.label || n * STEP < 0.7 * least) return;
    const on = samples.filter((s, k) => drawnOn[i][k] || drawnNear[i][k] || inkNear(s.x, s.y, near)).length / n;
    if (on < 0.2) { found.push({ kind: "extra", key: part.key }); return; }
    if (part.dashed === null || n * STEP < least || drawnOn[i].filter(Boolean).length < 0.8 * n) return;
    // Which kind of line runs along it.
    let dashes = 0, solid = 0;
    const beside: Sample[] = [];
    for (const s of samples) {
      let best: { away: number; sample: Sample } | null = null;
      for (const { sample, away: d } of ownGrid.near(s.x, s.y, near)) if (apart(sample.angle, s.angle) < 0.15 && (!best || d < best.away)) best = { away: d, sample };
      if (best) { beside.push(best.sample); if (strokes[best.sample.part].dashed) dashes++; else solid++; }
    }
    if (part.dashed ? solid > 0.9 * n && !dashes && open(beside) < 0.05 : dashes > 0.85 * n && !solid && open(beside) > 0.15) found.push({ kind: "dashes", key: part.key, dashed: !part.dashed });
  });
  // One that is gone and one too many beside it are the same one in another place.
  for (const extra of found.filter(one => one.kind === "extra")) {
    const i = parts.findIndex(part => part.key === extra.key), samples = drawn[i], long = samples.length * STEP, middle = samples[samples.length >> 1];
    const same = found.find(one => {
      if (one.kind !== "missing") return false;
      const others = samplesOf(one.line.points.map(onOriginal), 0), length = others.length * STEP, center = others[others.length >> 1];
      return length < 1.5 * long && long < 1.5 * length && Math.hypot(center.x - middle.x, center.y - middle.y) < 2 * far && apart(center.angle, middle.angle) < 0.2;
    });
    if (same?.kind === "missing") { found.splice(found.indexOf(extra), 1); found.splice(found.indexOf(same), 1, { kind: "moved", key: extra.key, line: same.line }); }
  }
  // In a drawing that is exact elsewhere, a straight line that ends or runs beside its original is wrong.
  if (total && ownOn.reduce((sum, on) => sum + on.filter(Boolean).length, 0) > EXACT * total) for (const line of out) {
    if (!line.straight) continue;
    const [p, q] = [line.points[0], line.points[line.points.length - 1]].map(onOriginal), long = away(p, q), beside = parts.flatMap((part, i) => {
      if (part.label || lines[i].length !== 1 || part.outlines[0].filled || part.dashed === null) return [];
      const shape = lines[i][0], a = shape[0], b = shape[shape.length - 1], length = away(a, b);
      if (length < least || long < least || length > 1.3 * long || long > 1.3 * length || shape.some(spot => offSide(spot, a, b) > 1)) return [];
      return [{ key: part.key, off: Math.min(Math.max(away(p, a), away(q, b)), Math.max(away(p, b), away(q, a))), wide: Math.max(offSide(a, p, q), offSide(b, p, q)) }];
    }).sort((a, b) => a.off - b.off);
    if (beside.length && beside[0].off < 1.5 * far && beside[0].wide > 1.6 * near && !(beside[1]?.off < 2.5 * beside[0].off) && !found.some(one => "key" in one && one.key === beside[0].key)) found.push({ kind: "moved", key: beside[0].key, line });
  }
  // One long line that is missing is much of a drawing with few lines.
  const longest = Math.max(0, ...found.map(one => one.kind === "missing" ? samplesOf(one.line.points.map(onOriginal), 0).length : 0)), rest = total > longest ? Math.min(1, covered * total / (total - longest)) : 0;
  return { lacking, shifted: out, found: found.length > MOST || rest < LEAST_COVERED ? [] : found, covered };
}
