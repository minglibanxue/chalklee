import { round } from "./changes";
import { TikzError } from "./error";
import { apply, between, Bounds, cross, distance, multiply, point, scale, toLine, translate, type Point } from "./geometry";
import type { Ink } from "./label";
import { readNode, type Element, type Label, type LabelElement, type Picture } from "./picture";
import { readGroup } from "./read";
import { flatten } from "./trace";

/** One capital letter, with an index or primes: what points are called. Other labels mean something where they are. */
const POINT_NAME = /^\$?\s*[A-Z]\s*(?:_(?:\w|\{\w+\}))?(?:'+|\^\{?(?:\\prime\s*)+\}?)?(?:_(?:\w|\{\w+\}))?\s*\$?$/;
/** Closer than this, in em, a letter counts as touching a line; it moves to where it has `ROOM`. */
const TOUCH = 0.05, ROOM = 0.1;
/** How far, in em, a letter may move, and how far from its point it may end up. */
const REACH = 1.6, APART = 0.8;
const STEP = 0.5;
/** A letter has to be this much nearer to its own point than to any other one, in em. */
const NEARER = 0.1;
/** How much may be worked out for one picture, so a huge one cannot hold the app up: every move draws it again. */
const BUDGET = 10_000_000, MOST_ELEMENTS = 1_000, MOST_MOVES = 40;

/** `order` is when it was drawn, as what is drawn later hides it. */
interface Line { a: Point; b: Point; pad: number; whole: Bounds; order: number }
interface Surroundings { lines: Line[]; areas: Point[][][]; hiding: { order: number; outlines: Point[][] }[] }

/** Whether `p` is inside closed outlines, where one inside another is a hole. */
export const inside = (p: Point, outlines: readonly (readonly Point[])[]) => outlines.reduce((odd, outline) => outline.reduce((within, a, i) => {
  const b = outline[(i + 1) % outline.length];
  return a.y > p.y !== b.y > p.y && p.x < a.x + (b.x - a.x) * (p.y - a.y) / (b.y - a.y) ? !within : within;
}, odd), false);

/** The smallest shape without dents around all points, counterclockwise. */
export function hullOf(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (from: readonly Point[]) => {
    const out: Point[] = [];
    for (const p of from) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

/** Every line in the picture, dots and arrow tips included, the areas it shades, and those nothing behind shows through. */
function surroundings(elements: readonly Element[]): Surroundings {
  const lines: Line[] = [], areas: Point[][][] = [], hiding: Surroundings["hiding"] = [];
  for (const [order, element] of elements.entries()) {
    if (element.type !== "path") continue;
    const { stroke, fill } = element, outlines = flatten(element.path), whole = new Bounds();
    for (const spot of outlines.flat()) whole.add(spot);
    const shaded = fill && fill.opacity > 0 && fill.color.some(part => part < 1);
    const solid = shaded && !fill.pattern && fill.opacity > 0.5 && fill.color.every(part => part < 0.6);
    if (stroke?.opacity || solid) {
      const pad = stroke?.opacity ? stroke.width / 2 : 0;
      for (const outline of outlines) for (let i = 1; i < outline.length; i++) lines.push({ a: outline[i - 1], b: outline[i], pad, whole, order });
    }
    if (shaded && !solid) areas.push(outlines);
    if (fill && !fill.pattern && fill.opacity >= 1) hiding.push({ order, outlines });
  }
  return { lines, areas, hiding };
}

/** The outlines of what a label draws. */
export function outlinesOf({ inks, matrix }: LabelElement): Point[][] {
  const box = (ink: Ink, width: number, low: number, high: number) =>
    [[0, low], [width, low], [width, high], [0, high]].map(([x, y]) => apply(matrix, point(ink.x + x, ink.y + y)));
  return inks.flatMap(ink => {
    if (ink.type === "han") return [box(ink, ink.size, -0.173 * ink.size, 0.777 * ink.size)];
    if (ink.type === "rule") return [box(ink, ink.width, 0, ink.height)];
    if (ink.type === "line") return [ink.points.map(([x, y]) => apply(matrix, point(ink.x + x, ink.y + y)))];
    const own = multiply(multiply(matrix, translate(ink.x, ink.y)), scale(ink.size / 1000, ink.size * ink.stretch / 1000)), outlines: Point[][] = [];
    for (const [, command, numbers] of ink.path.matchAll(/([MLQ])([^MLQZ]*)/g)) {
      const [x, y, toX, toY] = numbers.trim().split(/[\s,]+/).map(Number);
      if (command === "M") { outlines.push([point(x, y)]); continue; }
      const outline = outlines[outlines.length - 1], from = outline[outline.length - 1];
      if (command === "L") outline.push(point(x, y));
      else for (let i = 1; i <= 4; i++) {
        const t = i / 4, s = 1 - t;
        outline.push(point(s * s * from.x + 2 * s * t * x + t * t * toX, s * s * from.y + 2 * s * t * y + t * t * toY));
      }
    }
    return outlines.map(outline => outline.map(spot => apply(own, spot)));
  });
}

/** Finds where the letters of one drawing touch lines, and where they would not. */
class Surveyor {
  private readonly around: Surroundings;
  private readonly hulls: Map<Label, Point[]>;
  /** When the last thing was drawn that lies behind all of a label, as a meter's does behind its letter. */
  private readonly backed: Map<Label, number>;
  /** The points that letters name, which are drawn. */
  private readonly points: { label: Label; at: Point }[];

  constructor(private readonly picture: Picture, private readonly em: number, private readonly budget: { left: number }) {
    this.around = surroundings(picture.elements);
    this.hulls = new Map(picture.labels.map(label => [label, hullOf(outlinesOf(label.element).flat())]));
    this.backed = new Map(picture.labels.map(label => {
      const hull = this.hulls.get(label)!, drawn = picture.elements.indexOf(label.element);
      const behind = this.around.hiding.filter(({ order, outlines }) => {
        this.budget.left -= hull.length * outlines.reduce((sum, { length }) => sum + length, 0);
        return this.budget.left > 0 && order < drawn && hull.length > 0 && hull.every(spot => inside(spot, outlines));
      });
      return [label, behind.at(-1)?.order ?? -1];
    }));
    this.points = picture.labels.filter(label => this.names(label)).map(label => ({ label, at: label.at }));
  }

  /** Whether the label is the name of a point that is drawn, so it is clear what it has to stay beside. */
  names(label: Label): boolean {
    return label.bare && POINT_NAME.test(label.text) && this.around.lines.some(({ a, b, pad, order }) => order >= this.backed.get(label)! && this.spend() && toLine(label.at, a, b) <= pad + 1);
  }

  private spend(): boolean { return --this.budget.left > 0; }

  /** Lines that could be within reach of the label, and other labels as lines around them. */
  private near(label: Label, reach: number): Line[] {
    const box = new Bounds();
    for (const spot of this.hulls.get(label)!) box.add(spot, reach);
    const others = [...this.hulls].filter(([other]) => other !== label).flatMap(([, hull]) => {
      const whole = new Bounds();
      for (const spot of hull) whole.add(spot);
      return hull.map((a, i): Line => ({ a, b: hull[(i + 1) % hull.length], pad: 0, whole, order: Infinity }));
    });
    return [...this.around.lines, ...others].filter(({ a, b, pad }) => this.spend()
      && Math.max(a.x, b.x) + pad >= box.minX && Math.min(a.x, b.x) - pad <= box.maxX && Math.max(a.y, b.y) + pad >= box.minY && Math.min(a.y, b.y) - pad <= box.maxY);
  }

  /** Whether any part of the label touches a line or another label. */
  covers(label: Label): boolean {
    const touch = TOUCH * this.em, lines = this.near(label, touch).filter(({ order }) => order >= this.backed.get(label)!);
    return outlinesOf(label.element).some(outline => outline.some((a, i) => {
      const b = outline[(i + 1) % outline.length];
      return lines.some(line => this.spend() && between(a, b, line.a, line.b) <= line.pad + touch);
    }));
  }

  /** The smallest move that takes the letter to a free spot which still clearly belongs to its point. */
  move(label: Label): Point | undefined {
    const { em } = this, reach = REACH * em, hull = this.hulls.get(label)!, own = label.at;
    const edges = (shape: readonly Point[]) => shape.map((a, i) => [a, shape[(i + 1) % shape.length]] as const);
    const gap = (shape: readonly Point[], spot: Point) => {
      this.budget.left -= shape.length;
      return inside(spot, [shape]) ? 0 : Math.min(...edges(shape).map(([a, b]) => toLine(spot, a, b)));
    };
    const lines = this.near(label, reach + ROOM * em);
    // Lines through the point and the mark that shows it do not come between it and its letter.
    const marks = ({ whole }: Line) => Math.max(whole.maxX - whole.minX, whole.maxY - whole.minY) <= 0.8 * em
      && own.x >= whole.minX && own.x <= whole.maxX && own.y >= whole.minY && own.y <= whole.maxY;
    const separating = lines.filter(line => toLine(own, line.a, line.b) > line.pad + 1 && !marks(line));
    const rivals = this.points.filter(({ at }) => distance(at, own) > 1);
    const center = (shape: readonly Point[]) => {
      const box = new Bounds();
      for (const spot of shape) box.add(spot);
      return point((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
    };
    const shades = (shape: readonly Point[]) => this.around.areas.map(area => {
      this.budget.left -= area.reduce((sum, { length }) => sum + length, 0);
      return inside(center(shape), area);
    }).join();
    const shaded = shades(hull);

    const moves: { by: Point; cost: number }[] = [];
    const count = Math.floor(reach / STEP);
    for (let i = -count; i <= count; i++) for (let j = -count; j <= count; j++) {
      const by = point(i * STEP, j * STEP), far = Math.hypot(by.x, by.y);
      if (!far || far > reach) continue;
      const apart = gap(hull, point(own.x - by.x, own.y - by.y));
      if (apart <= APART * em) moves.push({ by, cost: far + apart });
    }
    moves.sort((a, b) => a.cost - b.cost);
    return moves.find(({ by }) => {
      const shape = hull.map(spot => point(spot.x + by.x, spot.y + by.y)), sides = edges(shape), apart = gap(shape, own);
      if (this.budget.left <= 0 || rivals.some(({ at }) => gap(shape, at) < apart + NEARER * em)) return false;
      if (lines.some(({ a, b, pad }) => !this.spend() || inside(a, [shape]) || sides.some(([c, d]) => !this.spend() || between(a, b, c, d) < pad + ROOM * em))) return false;
      const nearest = sides.map(([a, b]) => {
        const x = b.x - a.x, y = b.y - a.y, length = x * x + y * y, t = length ? Math.max(0, Math.min(1, ((own.x - a.x) * x + (own.y - a.y) * y) / length)) : 0;
        return point(a.x + t * x, a.y + t * y);
      }).reduce((best, spot) => distance(spot, own) < distance(best, own) ? spot : best);
      return !separating.some(({ a, b }) => between(own, nearest, a, b) === 0) && shades(shape) === shaded;
    })?.by;
  }
}

/** Writes a move into the options of the node that draws a label, when it is clear which one that is. */
export function written(source: string, labels: readonly Label[], label: Label, by: Point): string | undefined {
  const text = source.replace(/(\\[\s\S])|%[^\n]*/g, (found, escaped?: string) => escaped ?? " ".repeat(found.length));
  const nodes = [...text.matchAll(/\\node(?![A-Za-z])/g)].map(({ index }) => ({ end: index + "\\node".length, text: readNode(text, index + 1).spec.text.trim() }))
    .filter(node => node.text === label.text);
  const same = labels.filter(other => other.text === label.text);
  if (nodes.length !== same.length) return undefined;
  return nudged(source, nodes[same.indexOf(label)].end, by);
}

/** Writes a move into the options of a node, which come right after `end`. */
export function nudged(source: string, end: number, by: Point): string {
  const options = readGroup(source.replace(/(\\[\s\S])|%[^\n]*/g, (found, escaped?: string) => escaped ?? " ".repeat(found.length)), end, "[");
  const moved = /(?:^|,)\s*xshift=(-?[\d.]+)pt,\s*yshift=(-?[\d.]+)pt\s*$/.exec(options?.body ?? "");
  const size = (value: number) => String(Math.round(value * 100) / 100);
  const move = `xshift=${size(by.x + Number(moved?.[1] ?? 0))}pt,yshift=${size(by.y + Number(moved?.[2] ?? 0))}pt`;
  if (!options) return `${source.slice(0, end)}[${move}]${source.slice(end)}`;
  const close = options.end - 1, kept = source.slice(0, close - (moved?.[0].length ?? 0));
  return `${kept}${/[[,]\s*$/.test(kept) ? "" : ","}${move}${source.slice(close)}`;
}

/** The same for a node that is turned or scaled: a move that comes before that goes where it says. */
export function nudgedFirst(source: string, end: number, by: Point): string {
  const moved = /^\[\s*xshift=(-?[\d.]+)pt,\s*yshift=(-?[\d.]+)pt\s*,/.exec(source.slice(end)), size = (value: number) => String(Math.round(value * 100) / 100);
  const move = `[xshift=${size(by.x + Number(moved?.[1] ?? 0))}pt,yshift=${size(by.y + Number(moved?.[2] ?? 0))}pt,`;
  return source.slice(0, end) + move + source.slice(end + (moved?.[0].length ?? 1));
}

/** Whether the two drawings are the same but for one label, moved by `by`. */
export function onlyMoved(before: Picture, after: Picture, label: Label, by: Point): boolean {
  const { matrix } = label.element, expected: Element = { ...label.element, matrix: multiply(translate(by.x, by.y), matrix) };
  return JSON.stringify(before.elements.map(element => element === label.element ? expected : element), round) === JSON.stringify(after.elements, round);
}

/** A move that cannot be written or drawn is not made. */
export function tried<T>(action: () => T): T | undefined {
  try { return action(); } catch (error) { if (error instanceof TikzError) return undefined; throw error; }
}

/** Where something is cut off, what a line looks like is not where it is. */
const unfit = ({ elements }: Picture) => elements.length > MOST_ELEMENTS || elements.some(element => element.type === "clip");

/** Every label, as written, that touches a line or another label. A filled one is there to cover what is behind it. */
export function crowdedLabels(picture: Picture, em: number): string[] {
  if (unfit(picture)) return [];
  const budget = { left: BUDGET }, survey = new Surveyor(picture, em, budget);
  return picture.labels.filter(label => !label.filled && survey.covers(label) && budget.left > 0).map(({ text }) => text);
}

export function coveredLabels(picture: Picture, em: number): string[] {
  if (unfit(picture)) return [];
  const survey = new Surveyor(picture, em, { left: BUDGET });
  const covered = picture.labels.filter(label => survey.names(label) && survey.covers(label));
  return [...new Set(covered.map(({ text }) => text.replace(/[${}_^\s]/g, "").replace(/\\prime|'/g, "′")))];
}

export function clearLabels(source: string, draw: (source: string) => Picture, em: number): string {
  const start = source.replace(/\r\n?/g, "\n"), budget = { left: BUDGET };
  let tikz = start, picture = draw(tikz), moves = 0;
  if (unfit(picture)) return source;
  let survey = new Surveyor(picture, em, budget);
  for (let i = 0; i < picture.labels.length && moves < MOST_MOVES; i++) {
    const label = picture.labels[i];
    if (!survey.names(label) || !survey.covers(label)) continue;
    const by = survey.move(label);
    // Out of budget, what was found may not be free after all.
    if (budget.left <= 0) break;
    moves++;
    const next = by && tried(() => written(tikz, picture.labels, label, by)), after = next ? tried(() => draw(next)) : undefined;
    if (!by || !next || !after || !onlyMoved(picture, after, label, by)) continue;
    tikz = next;
    picture = after;
    survey = new Surveyor(picture, em, budget);
  }
  return tikz === start ? source : tikz;
}
