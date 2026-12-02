import type { ArrowEnd, Tip } from "./arrows";
import type { Rgb } from "./color";
import type { Decoration } from "./decorate";
import { IDENTITY, point, type Matrix, type Point } from "./geometry";
import type { Font } from "./label";
import { UNITS } from "./math";
import { SHADING, type Shading } from "./shade";
import type { ShapeKind } from "./shape";

/** Plots that do not just join their points. */
export type PlotKind = "ycomb" | "xcomb" | "ybar" | "xbar" | "left" | "right" | "mid";

/** Everything options can set. Options apply to a copy, so they end with the scope, path or node they are given to. */
export interface State {
  matrix: Matrix;
  /** What one unit along x, y and z is. */
  ex: Point; ey: Point; ez: Point;

  stroke: Rgb; fill: Rgb;
  /** Whether the current path or node is stroked, filled, patterned or clips what follows. */
  draws: boolean; fills: boolean; pattern?: string; clips: boolean; bounds: boolean;
  patternColor?: Rgb;
  /** Whether the current path or node is filled with `shading`. */
  shades: boolean; shading: Shading;
  /** The color and width of what is drawn down the middle of a double line. */
  double?: Rgb; doubleWidth: number;
  lineWidth: number;
  /** Dash lengths in pt; -1 stands for the line width. */
  dash: readonly number[];
  cap: "butt" | "round" | "square"; join: "miter" | "round" | "bevel"; miter: number;
  strokeOpacity: number; fillOpacity: number; textOpacity?: number;
  evenOdd: boolean;
  round: number;
  overlay: boolean;

  tip: Tip;
  startTip: ArrowEnd; endTip: ArrowEnd;
  shortenStart: number; shortenEnd: number;
  decorate: boolean; decoration?: Decoration;
  /** Options to draw the current path with once more. */
  after: readonly string[];

  step: { x?: string; y?: string };
  radius: { x?: string; y?: string };
  angles: { start?: string; end?: string; delta?: string };
  curve: { out?: number; in?: number; bend?: number; looseness: number };
  plot: { domain: string; samples: number; at?: string; variable: string; smooth: boolean; cycle: boolean; tension: number; kind?: PlotKind };
  /** The mark drawn at every point of a plot; `alone` leaves out the line. */
  mark?: { kind: string; size: number; alone: boolean; options: string };
  barWidth: number;
  /** How the mark of an angle looks. */
  pic: { radius: number; eccentricity: number; text?: string; textOptions: string };

  /** The text of the document, which `font=` starts from. */
  plain: Font; font: Font;
  shape: ShapeKind;
  /** How wide a diamond is for its height, and what a regular polygon looks like. */
  aspect: number; sides: number; borderTurn: number;
  innerX: string; innerY: string; outerX?: number; outerY?: number;
  minWidth: number; minHeight: number;
  textWidth?: number; textHeight?: number; textDepth?: number;
  align?: "left" | "center" | "right";
  fullTransform: boolean;
  nodeDistance: string;
  labelDistance: number;

  /** Options of styles by name, with `#1` for what they are given. */
  styles: Map<string, string>;
}

/** What options say about one node only. */
export interface NodeState {
  name?: string;
  at?: Point;
  anchor: string;
  /** Moves the node without being affected by its own scaling or rotation. */
  shift: Point;
  own: Matrix;
  pos?: number;
  sloped: boolean;
  labels: string[];
}

export function initialState(plain: Font, tip: Tip): State {
  return {
    matrix: IDENTITY, ex: point(UNITS.cm, 0), ey: point(0, UNITS.cm), ez: point(-0.385 * UNITS.cm, -0.385 * UNITS.cm),
    stroke: plain.color, fill: plain.color, draws: false, fills: false, clips: false, bounds: false,
    lineWidth: 0.4, dash: [], cap: "butt", join: "miter", miter: 10, strokeOpacity: 1, fillOpacity: 1, evenOdd: false, round: 0, overlay: false,
    tip, startTip: null, endTip: null, shortenStart: 0, shortenEnd: 0, decorate: false, after: [],
    shades: false, shading: SHADING, doubleWidth: 0.6,
    step: {}, radius: {}, angles: {}, curve: { looseness: 1 },
    plot: { domain: "-5:5", samples: 25, variable: "x", smooth: false, cycle: false, tension: 0.5 },
    barWidth: 10, pic: { radius: 14.226, eccentricity: 0.6, textOptions: "" }, aspect: 1, sides: 5, borderTurn: 0,
    plain, font: plain, shape: "rectangle", innerX: ".3333em", innerY: ".3333em", minWidth: 0, minHeight: 0,
    fullTransform: false, nodeDistance: "1cm", labelDistance: 0, styles: new Map()
  };
}

/** What a new path or node starts with: settings carry over, but not what the path around it does. */
export function forPath(state: State): State {
  return { ...state, draws: false, fills: false, pattern: undefined, clips: false, bounds: false, decorate: false, shades: false, after: [] };
}
