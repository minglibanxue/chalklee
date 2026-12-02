import { add, angleOf, bezier, distance, mix, point, polar, sub, type Point, type Segment } from "./geometry";
import { braces, subpaths } from "./trace";

/** Something drawn at places along a path: `between` lists the first and last one and the distance between two. */
export interface Mark { at?: string; between?: readonly [from: string, to: string, step: string]; code: string }

export interface Decoration {
  kind?: "brace" | "zigzag" | "snake" | "coil" | "border" | "ticks" | "markings";
  amplitude: number; length: number; aspect: number; angle: number; raise: number; mirror: boolean;
  /** How much of the path stays plain at its start and end. */
  pre: number; post: number;
  marks: readonly Mark[];
}

export const DECORATION: Decoration = { amplitude: 2.5, length: 10, aspect: 0.5, angle: 45, raise: 0, mirror: false, pre: 0, post: 0, marks: [] };

/** How finely curves are measured. */
const STEPS = 24;

/** Follows what a path draws by distance, from one of its parts straight on to the next. */
export function along(path: readonly Segment[]): { length: number; at(distance: number): { spot: Point; angle: number } } {
  const pieces: { from: number; to: number; spot(t: number): Point }[] = [];
  let length = 0, last = path[0].to;
  for (const segment of path) {
    const start = last, spot = segment.type === "C" ? (t: number) => bezier(start, segment.c1, segment.c2, segment.to, t) : (t: number) => mix(start, segment.to, t);
    last = segment.to;
    if (segment.type === "M") continue;
    for (let i = 0, count = segment.type === "C" ? STEPS : 1; i < count; i++) {
      const size = distance(spot(i / count), spot((i + 1) / count));
      if (size < 1e-9) continue;
      pieces.push({ from: length, to: length + size, spot: t => spot((i + t) / count) });
      length += size;
    }
  }
  return {
    length,
    at(wanted) {
      // At a corner, and between two parts, what comes before says which way the path goes, as it does in TikZ.
      const piece = pieces.find(({ to }) => to >= wanted - 1e-6) ?? pieces[pieces.length - 1];
      if (!piece) return { spot: last, angle: 0 };
      const t = (wanted - piece.from) / (piece.to - piece.from);
      return { spot: piece.spot(t), angle: angleOf(sub(piece.spot(t + 1e-3), piece.spot(t - 1e-3))) };
    }
  };
}

/** How many times `part` fits into `whole`. */
const fitting = (whole: number, part: number) => part > 1e-3 ? Math.floor(whole / part + 1e-4) : 0;
/** A quarter of a sine wave, from its middle to its top: shares of its width and height, measured from TikZ's output. */
export const SINE = [0.3262, 0.5119, 0.6381, 1] as const;
/** How far the control points of a coil's quarter turns reach, measured the same way. */
const COIL = 0.555;

/** The path as its decoration draws it. The shapes and where they end were measured from TikZ's output. */
export function decorated(path: readonly Segment[], look: Decoration): Segment[] {
  if (look.kind === "brace") return braces(path, look);
  const { amplitude: high, length: step, kind, aspect, pre, post } = look;
  return subpaths(path).flatMap(part => {
    const way = along(part), room = way.length - pre - post, out: Segment[] = [];
    /** A place `x` along and `y` beside the path, seen from where it is after `from`. */
    const place = (from: number, x: number, y: number): Point => {
      const { spot, angle } = way.at(from);
      return add(spot, add(polar(angle, x), polar(angle + 90, (look.mirror ? -y : y) + look.raise)));
    };
    const line = (from: number, x: number, y: number) => out.push({ type: "L", to: place(from, x, y) });
    const curve = (from: number, ...[a, b, c, d, x, y]: number[]) => out.push({ type: "C", c1: place(from, a, b), c2: place(from, c, d), to: place(from, x, y) });

    if (kind === "border" || kind === "ticks") {
      const count = fitting(room, step) + (kind === "ticks" ? 1 : 0), tip = polar(look.angle, high);
      if (room >= 0) for (let i = 0; i < count; i++) {
        const [a, b] = kind === "ticks" ? [point(0, high), point(0, -high)] : [point(0, 0), tip];
        out.push({ type: "M", to: place(pre + i * step, a.x, a.y) });
        line(pre + i * step, b.x, b.y);
      }
      return out;
    }

    out.push({ type: "M", to: place(0, 0, 0) });
    if (pre) line(Math.min(pre, way.length), 0, 0);
    let from = pre;
    if (kind === "zigzag") {
      const count = fitting(room, step / 2);
      for (let i = 0; i < count; i++, from += step / 2) line(from, step / 4, i % 2 ? -high : high);
      if (count) line(from, 0, 0);
    } else if (kind === "snake") {
      const count = fitting(room - 0.625 * step, step / 2), quarter = step / 4;
      if (room >= 0.625 * step - 1e-3) {
        curve(from, 0.125 * step, 0, 0.1875 * step, high, 0.3125 * step, high);
        from += 0.3125 * step;
        let side = high;
        for (let i = 0; i < count; i++, from += step / 2, side = -side) {
          const [a, b, c, d] = SINE;
          curve(from, (1 - c) * quarter, side * d, (1 - a) * quarter, side * b, quarter, 0);
          curve(from, quarter * (1 + a), -side * b, quarter * (1 + c), -side * d, 2 * quarter, -side);
        }
        curve(from, 0.125 * step, side, 0.1875 * step, 0, 0.3125 * step, 0);
      }
    } else {
      const wide = aspect * high, half = step / 2 + 2 * wide, count = fitting(room - half, step);
      const quarters = (turn: number, count: number) => {
        for (let q = 0; q < count; q++) {
          const ends = [q, q + 1].map(n => {
            const sine = [0, 1, 0, -1][n % 4], cosine = [1, 0, -1, 0][n % 4];
            return { spot: point(n * step / 4 + wide * (1 - cosine), high * sine), reach: point(step / 12 + COIL * wide * sine, COIL * high * cosine) };
          });
          const a = add(ends[0].spot, ends[0].reach), b = sub(ends[1].spot, ends[1].reach), to = ends[1].spot;
          curve(turn, a.x, a.y, b.x, b.y, to.x, to.y);
        }
      };
      if (room >= half - 1e-3) {
        for (let i = 0; i < count; i++, from += step) quarters(from, 4);
        quarters(from, 2);
      }
    }
    line(way.length, 0, 0);
    return out;
  });
}

/** The distances along `length` at which a mark is drawn; `read` turns a position into one. */
export function markPlaces(mark: Mark, length: number, read: (text: string) => { value: number; unit: boolean }): number[] {
  const where = (text: string) => { const { value, unit } = read(text), at = unit ? value : value * length; return at < 0 || Object.is(at, -0) ? length + at : at; };
  if (!mark.between) return [where(mark.at!)].filter(at => at >= -1e-6 && at <= length + 1e-6);
  const [from, to] = [where(mark.between[0]), where(mark.between[1])], step = read(mark.between[2]), gap = step.unit ? step.value : step.value * length;
  return Array.from({ length: gap > 1e-3 ? Math.min(1000, fitting(to - from, gap) + 1) : 0 }, (_, i) => from + i * gap);
}
