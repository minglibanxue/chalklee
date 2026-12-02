import { TikzError } from "./error";
import { apply, arcCurves, multiply, rotate, translate, type Matrix, type Point, type Segment } from "./geometry";
import { evaluate } from "./math";
import { parseOptions } from "./read";

export interface Tip {
  kind: "to" | "stealth" | "latex" | "Stealth" | "Latex" | "Triangle" | "Bar" | "Circle" | "Square";
  length?: number;
  width?: number;
  inset?: number;
  scale: number;
  color?: string;
  open: boolean;
  reversed: boolean;
}

const KINDS: Record<string, Tip["kind"]> = {
  to: "to", To: "to", "Computer Modern Rightarrow": "to", stealth: "stealth", latex: "latex", Stealth: "Stealth", Latex: "Latex", Triangle: "Triangle", "|": "Bar", Bar: "Bar",
  Circle: "Circle", "*": "Circle", o: "Circle", Square: "Square"
};

/** Reads one arrow tip, such as `stealth` or `Latex[length=2mm]`. */
export function readTip(source: string, em: number): Tip | undefined {
  const match = /^\s*([^[\]]+?)\s*(?:\[([\s\S]*)\])?\s*$/.exec(source);
  if (!match || !Object.hasOwn(KINDS, match[1])) return undefined;
  const tip: Tip = { kind: KINDS[match[1]], scale: 1, open: match[1] === "o", reversed: false };
  const lengthOf = (value: string) => evaluate(value.trim().split(/\s+(?=[-\d.])/)[0], em).value;
  for (const { key, value } of parseOptions(match[2] ?? "")) {
    if (key === "length" && value) tip.length = lengthOf(value);
    else if (key === "width" && value) tip.width = lengthOf(value);
    else if (key === "inset" && value) tip.inset = lengthOf(value);
    else if (key === "scale" && value) tip.scale = evaluate(value, em).value;
    else if (key === "open" || key === "fill" && value === "none") tip.open = true;
    else if (key === "reversed") tip.reversed = true;
    else if (key === "black" && value === undefined) tip.color = key;
    else throw new TikzError(`还不支持箭头的选项“${key}”。`);
  }
  return tip;
}

/** An end of a line. What `>` stands for is only settled when the line is drawn, so `->, >=stealth` works in either order. */
type ArrowKind = Tip | "standard" | "reversed";
export type ArrowEnd = ArrowKind | null | readonly ArrowKind[];

/** The tips at one end of a line, from the outside in. */
export const tipsOf = (end: ArrowEnd, standard: Tip): Tip[] => (end === null ? [] : Array.isArray(end) ? end as ArrowKind[] : [end as ArrowKind])
  .map(kind => kind === "standard" ? standard : kind === "reversed" ? { ...standard, reversed: !standard.reversed } : kind);

/**
 * Reads an arrow option such as `->`, `<->` or `{Latex[length=2mm]}-stealth`. `null` is an end without a tip;
 * nothing is returned when this is not an arrow option.
 */
export function readArrows(source: string, em: number): { start: ArrowEnd; end: ArrowEnd } | undefined {
  let depth = 0, dash = -1;
  for (let i = 0; i < source.length && dash < 0; i++) {
    if ("{[".includes(source[i])) depth++;
    else if ("}]".includes(source[i])) depth--;
    else if (source[i] === "-" && !depth) dash = i;
  }
  if (dash < 0) return undefined;
  const side = (raw: string, own: string, other: string, outward: boolean): ArrowEnd | undefined => {
    const text = raw.trim().replace(/^\{([\s\S]*)\}$/, "$1").trim();
    if (!text) return null;
    if (text === own) return "standard";
    if (text === other) return "reversed";
    // Several simple tips, as in `|<->|`.
    if (/^[<>|]{2,}$/.test(text)) {
      const kinds = [...text].map(sign => sign === own ? "standard" as const : sign === other ? "reversed" as const : readTip(sign, em)!);
      return outward ? kinds.reverse() : kinds;
    }
    return readTip(text, em);
  };
  const start = side(source.slice(0, dash), "<", ">", false), end = side(source.slice(dash + 1), ">", "<", true);
  return start === undefined || end === undefined ? undefined : { start, end };
}

export interface DrawnTip {
  path: Segment[];
  filled: boolean;
  /** Filled tips whose outline is drawn as well. */
  outlined?: boolean;
  /** How much shorter the line gets so it does not show past the tip. */
  shorten: number;
  /** How much of the line it takes up, so another tip can follow it. */
  length: number;
}

/** The outline of a tip at the origin pointing along +x. Shapes and sizes were measured from TikZ's output. */
function outline(tip: Tip, lineWidth: number): Omit<DrawnTip, "length"> {
  const M = (x: number, y: number): Segment => ({ type: "M", to: { x, y } });
  const L = (x: number, y: number): Segment => ({ type: "L", to: { x, y } });
  const C = (a: number, b: number, c: number, d: number, x: number, y: number): Segment => ({ type: "C", c1: { x: a, y: b }, c2: { x: c, y: d }, to: { x, y } });
  const Z: Segment = { type: "Z", to: { x: 0, y: 0 } };
  const k = tip.scale;
  if (tip.kind === "stealth" || tip.kind === "latex") {
    const u = (0.28 + 0.3 * lineWidth) * k;
    return tip.kind === "stealth"
      ? { path: [M(0, 0), L(-8 * u, 4 * u), L(-5 * u, 0), L(-8 * u, -4 * u), Z], filled: true, shorten: 5 * u }
      : { path: [M(0, 0), C(-2.667 * u, 0.5 * u, -7 * u, 2 * u, -10 * u, 3.75 * u), L(-10 * u, -3.75 * u), C(-7 * u, -2 * u, -2.667 * u, -0.5 * u, 0, 0), Z], filled: true, shorten: 9 * u };
  }
  if (tip.kind === "to") {
    const x = (tip.length ?? 1.6 + 1.2 * lineWidth) * k, y = (tip.width !== undefined ? tip.width / 2 : 1.678 + 1.805 * lineWidth) * k, tipAt = -lineWidth / 2;
    return {
      path: [M(tipAt - x, y), C(tipAt - 0.818 * x, 0.4 * y, tipAt - 0.41 * x, 0.117 * y, tipAt, 0), C(tipAt - 0.41 * x, -0.117 * y, tipAt - 0.818 * x, -0.4 * y, tipAt - x, -y)],
      filled: false, shorten: lineWidth
    };
  }
  if (tip.kind === "Bar") {
    const half = (tip.width !== undefined ? tip.width / 2 : 1.5 + 2 * lineWidth) * k;
    return { path: [M(-lineWidth / 2, half), L(-lineWidth / 2, -half)], filled: false, shorten: 0.75 * lineWidth };
  }
  if (tip.kind === "Circle" || tip.kind === "Square") {
    const round = tip.kind === "Circle", size = (tip.length ?? (round ? 2.39 + 3.19 * lineWidth : 2.12 + 2.83 * lineWidth)) * k;
    // Its own line is drawn inside that size.
    const front = -lineWidth / 2, half = Math.max(0, (size - lineWidth) / 2), h = (tip.width !== undefined ? Math.max(0, tip.width * k - lineWidth) / 2 : half), middle = front - half;
    const path = round
      ? [M(front, 0), ...arcCurves({ x: middle, y: 0 }, half, h, 0, 360).map((part): Segment => ({ type: "C", ...part })), { type: "Z" as const, to: { x: front, y: 0 } }]
      : [M(front, h), L(front - 2 * half, h), L(front - 2 * half, -h), L(front, -h), { type: "Z" as const, to: { x: front, y: h } }];
    return { path, filled: !tip.open, outlined: true, shorten: size - lineWidth / 2 };
  }
  const triangle = tip.kind === "Triangle";
  const length = (tip.length ?? (triangle ? 2.34 + 3.12 * lineWidth : 3 + 4.5 * lineWidth)) * k;
  const width = tip.width !== undefined ? tip.width * k : triangle ? 1.1 * length : 0.75 * length;
  if (tip.kind === "Stealth") {
    const inset = tip.inset !== undefined ? tip.inset * k : 0.325 * length;
    return { path: [M(0, 0), L(-length, width / 2), L(inset - length, 0), L(-length, -width / 2), Z], filled: !tip.open, shorten: length - inset - (tip.open ? 0 : 0.4 * lineWidth) };
  }
  if (triangle) return { path: [M(0, 0), L(-length, width / 2), L(-length, -width / 2), Z], filled: !tip.open, shorten: length - (tip.open ? 0 : lineWidth / 2) };
  return {
    path: [M(0, 0), C(-0.18 * length, 0.07 * width, -0.68 * length, 0.27 * width, -length, width / 2), L(-length, -width / 2), C(-0.68 * length, -0.27 * width, -0.18 * length, -0.07 * width, 0, 0), Z],
    filled: !tip.open, shorten: length - (tip.open ? 0 : lineWidth / 2)
  };
}

const along = (path: readonly Segment[], matrix: Matrix): Segment[] => path.map(segment => segment.type === "C"
  ? { type: "C", c1: apply(matrix, segment.c1), c2: apply(matrix, segment.c2), to: apply(matrix, segment.to) }
  : { ...segment, to: apply(matrix, segment.to) });

/** A tip at `at` pointing in the direction `angle`. */
export function drawTip(tip: Tip, at: Point, angle: number, lineWidth: number): DrawnTip {
  const drawn = outline(tip, lineWidth);
  const reach = -Math.min(...drawn.path.map(segment => segment.to.x)), length = reach + (drawn.filled && !drawn.outlined ? 0 : lineWidth / 2);
  const flip: Matrix = tip.reversed ? multiply(translate(-length, 0), [-1, 0, 0, 1, 0, 0]) : [1, 0, 0, 1, 0, 0];
  return { ...drawn, shorten: tip.reversed ? reach / 2 : drawn.shorten, length, path: along(drawn.path, multiply(multiply(translate(at.x, at.y), rotate(angle)), flip)) };
}

