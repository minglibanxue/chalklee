import { drawTip, readArrows, readTip, tipsOf, type ArrowEnd, type DrawnTip } from "./arrows";
import { findColor, modelColor, type Rgb } from "./color";
import { along, decorated, DECORATION, markPlaces, SINE, type Decoration, type Mark } from "./decorate";
import { TikzError } from "./error";
import {
  add, angleOf, apply, arcCurves, bezier, Bounds, distance, foot, IDENTITY, invert, linear, meet, mix, multiply, point, polar, rotate, scale, sub, times, translate,
  type Matrix, type Point, type Segment
} from "./geometry";
import { fontSwitch, labelBox, readFont, type Font, type Ink } from "./label";
import { MAIN_LINE_PT } from "./lines";
import { markShape } from "./marks";
import { cosd, evaluate, sind } from "./math";
import { parseOptions, readCommand, readGroup, skipSpace, splitTop, unbrace, type Option } from "./read";
import { shadingColor, type Shading } from "./shade";
import { Shape, type ShapeKind } from "./shape";
import { forPath, initialState, type NodeState, type PlotKind, type State } from "./state";
import { Tex } from "./tex";
import { circleOf, endAngle, reversed, roundCorners, shortenEnd, smoothCurves, subpaths } from "./trace";

export type Element =
  /** `tip` is the head of an arrow, which belongs to the line drawn before it. */
  | { type: "path"; path: Segment[]; stroke?: Stroke; fill?: { color: Rgb; opacity: number; pattern?: string; shading?: Shading }; evenOdd: boolean; tip?: true }
  | { type: "label"; inks: Ink[]; matrix: Matrix; opacity: number }
  | { type: "clip"; path: Segment[]; evenOdd: boolean }
  | { type: "unclip" };
export type LabelElement = Extract<Element, { type: "label" }>;
export interface Stroke { color: Rgb; width: number; opacity: number; dash: number[]; cap: State["cap"]; join: State["join"]; miter: number }

/** A label as written, and the spot its node was given. `bare` ones have no border or fill of their own. */
export interface Label { text: string; at: Point; bare: boolean; filled: boolean; element: LabelElement }

/** The axes a statement counts in. */
export interface Frame { matrix: Matrix; ex: Point; ey: Point }
/** The statement something was drawn by, as a place in the source; everything one run of it draws shares one. */
export interface Origin {
  from: number;
  to: number;
  name: string;
  frame: Frame;
  /** Whether that place is a loop around the statement, or around what it is in. */
  looped: boolean;
}
/** A path before its corners are rounded and arrow heads or decorations take its place. */
export interface Base { path: readonly Segment[]; /** Whether it is the path of the statement itself, not of an edge or a mark on it. */ main: boolean; decorated: boolean }
/** Where everything drawn comes from, kept only when it is asked for. */
export class Provenance {
  readonly origins = new Map<Element, Origin>();
  readonly bases = new Map<Element, Base>();
  /** Which node draws it, counted over the whole picture. */
  readonly nodes = new Map<Element, number>();
  /** What every round of a loop runs, by where the loop starts. */
  readonly rounds = new Map<number, { to: number; texts: string[] }>();
  origin?: Origin;
  base?: Base;
  node?: number;
  count = 0;
  loop?: { from: number; to: number };
  constructor(/** Where the body of the picture ends in the source. */ readonly end: number) {}
}

const MAX_ELEMENTS = 20_000;
const MAX_SEGMENTS = 100_000;
/** TeX cannot place anything further out either. */
const MAX_REACH = 16_383;
/** How far the control points of `to` curves reach, relative to the distance between their ends. */
const TO_REACH = 0.3915;

/** In points where the picture is shown: the radius up to which circles that mark points get larger. */
const DOT = 1.4;
const WIDTHS: Record<string, number> = { "ultra thin": 0.1, "very thin": 0.2, thin: 0.4, semithick: 0.6, thick: 0.8, "very thick": 1.2, "ultra thick": 1.6 };
const DASHES: Record<string, readonly number[]> = {
  solid: [], dashed: [3, 3], "densely dashed": [3, 2], "loosely dashed": [3, 6], dotted: [-1, 2], "densely dotted": [-1, 1], "loosely dotted": [-1, 4],
  "dash dot": [3, 2, -1, 2], "densely dash dot": [3, 1, -1, 1], "loosely dash dot": [3, 4, -1, 4], "dash dot dot": [3, 2, -1, 2, -1, 2]
};
export const PATTERNS = new Set(["north east lines", "north west lines", "horizontal lines", "vertical lines", "grid", "crosshatch", "dots", "crosshatch dots"]);
const POSITIONS: Record<string, number> = {
  midway: 0.5, "near start": 0.25, "near end": 0.75, "very near start": 0.125, "very near end": 0.875, "at start": 0, "at end": 1
};
/** The direction of each placement, and the anchor that faces it. */
const PLACES: Record<string, { x: number; y: number; anchor: string; of: string }> = {
  above: { x: 0, y: 1, anchor: "south", of: "north" }, below: { x: 0, y: -1, anchor: "north", of: "south" },
  left: { x: -1, y: 0, anchor: "east", of: "west" }, right: { x: 1, y: 0, anchor: "west", of: "east" },
  "above left": { x: -1, y: 1, anchor: "south east", of: "north west" }, "above right": { x: 1, y: 1, anchor: "south west", of: "north east" },
  "below left": { x: -1, y: -1, anchor: "north east", of: "south west" }, "below right": { x: 1, y: -1, anchor: "north west", of: "south east" }
};
const COMPASS = ["east", "north east", "north", "north west", "west", "south west", "south", "south east"];
/** Options that make no difference to what is drawn here. */
const NEUTRAL_OPTIONS = new Set(["remember picture"]);
const EVERY = new Set(["picture", "scope", "path", "node", "rectangle node", "circle node", "ellipse node", "label", "edge"].map(name => `every ${name}`));
const NEUTRAL_COMMANDS = new Set(["relax", "par", "noindent", "centering", "leavevmode", "ignorespaces", "unskip", "usetikzlibrary", "protect"]);
const SHAPES = new Set(["rectangle", "circle", "ellipse", "diamond", "regular polygon"]);
const PLOTS: Record<string, PlotKind> = {
  ycomb: "ycomb", xcomb: "xcomb", ybar: "ybar", xbar: "xbar", "const plot": "left", "const plot mark left": "left", "const plot mark right": "right"
};
const DECORATIONS = new Set(["brace", "zigzag", "snake", "coil", "border", "ticks", "markings"]);
const PATH_COMMANDS: Record<string, string> = {
  path: "", draw: "draw", fill: "fill", filldraw: "fill,draw", shade: "shade", shadedraw: "shade,draw", clip: "clip", pattern: "", useasboundingbox: "use as bounding box", node: "", coordinate: "", pic: ""
};

interface Spot { local: Point; node?: Shape }
interface NodeSpec { coordinate: boolean; options: string[]; name?: string; at?: string; text: string }
/** Where along the last part of a path a node goes, and which way the path runs there. */
type Along = (t: number) => { at: Point; angle: number };

class Path {
  segments: Segment[] = [];
  /** Where the path is, and what relative coordinates start from. */
  current?: Point;
  base: Point = point(0, 0);
  start?: Point;
  /** The node the path is at, when it was reached by name: lines leave it at its border. */
  node?: Shape;
  along?: Along;
  /** What its nodes draw. They are placed at once, so the path can refer to them, but drawn on top of it. */
  drawn: Element[] = [];
  /** The points of plots that get marks. */
  marks: { spots: Point[]; state: State }[] = [];
}

export class Picture {
  elements: Element[] = [];
  readonly bounds = new Bounds();
  readonly labels: Label[] = [];
  /** Where the statement being drawn starts, counted from the end of the source. */
  onStatement: (remaining: number) => void = () => {};
  /** Called with what TikZ allows but hardly anyone means, such as a line that does not show. */
  onWarning: (message: string) => void = () => {};
  baseline?: string;
  /** Whether a clip goes on to the end of the picture, so it would cut off whatever is added there. */
  clipped = false;
  provenance?: Provenance;
  private state: State;
  private shapes = new Map<string, Shape>();
  private colors: Map<string, Rgb>;
  private fixedBounds = false;
  private frozen = false;
  /** What lies behind everything else. */
  private background: Element[] = [];
  private behind = false;
  /** Whether what is drawn is a mark on a path. */
  private marking = false;
  private clips = 0;
  private segments = 0;
  private nesting = 0;
  private count = 0;

  constructor(
    private readonly tex: Tex, plain: Font, colors: ReadonlyMap<string, Rgb>, styles: ReadonlyMap<string, string>,
    readonly lineScale: number, readonly spacingScale: number
  ) {
    this.colors = new Map(colors);
    this.state = initialState(plain, readTip("to", plain.size)!);
    this.state.styles = new Map(styles);
  }

  /** Draws the body of a picture with its options. */
  draw(options: string, body: string): void {
    this.every("picture", this.state, undefined, true);
    this.options(options, this.state, undefined, true);
    this.run(body, true, this.provenance?.end);
    this.clipped = this.clips > 0;
    for (; this.clips; this.clips--) this.emit({ type: "unclip" });
    this.elements.unshift(...this.background);
    if (this.bounds.empty) throw new TikzError("图里没有画任何内容。");
    const { minX, minY, maxX, maxY } = this.bounds;
    if (Math.max(Math.abs(minX), Math.abs(minY), Math.abs(maxX), Math.abs(maxY)) > MAX_REACH) throw new TikzError("图太大，超出了能画的范围。");
  }

  /** Height of the baseline above the bottom of the picture. */
  baselineHeight(): number {
    if (this.baseline === undefined) return 0;
    const text = this.baseline.trim();
    const y = text.startsWith("(") ? apply(this.state.matrix, this.spot(unwrap(text), this.state).local).y : text ? this.length(text, this.state) : 0;
    return y - this.bounds.minY;
  }

  /** The points that were given a name, without nodes that have a size. */
  namedPoints(): { name: string; at: Point }[] {
    return [...this.shapes].flatMap(([name, shape]) => shape.kind === "coordinate" ? [{ name, at: shape.center }] : []);
  }

  /** What a place on the picture is called by whatever would be drawn next, such as `1.25,3`. */
  coordinates(at: Point, digits = 3, { matrix, ex, ey }: Frame = this.state): string {
    const { x, y } = apply(invert(matrix), at), area = ex.x * ey.y - ex.y * ey.x;
    if (Math.abs(area) < 1e-9) throw new TikzError("坐标轴重合，无法定位。");
    // The larger a unit is, the more digits it takes to say where something is.
    const size = (axis: Point) => Math.max(0, Math.min(6, digits + Math.round(Math.log10(Math.hypot(axis.x, axis.y) * Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2])) / 28.45))));
    return [[(x * ey.y - y * ey.x) / area, size(ex)], [(y * ex.x - x * ex.y) / area, size(ey)]].map(([value, places]) => String(Number(value.toFixed(places)) || 0)).join(",");
  }

  /** How many times as large what would be drawn next is, or nothing when it is not as large every way. */
  get magnification(): number | null { return magnification(this.state.matrix); }

  /** What a statement at the end of the picture counts in. */
  get frame(): Frame { const { matrix, ex, ey } = this.state; return { matrix, ex, ey }; }

  private em(state = this.state) { return state.plain.size; }
  /** How wide lines are drawn. */
  private lineWidth(state: State): number { return state.lineWidth * this.lineScale; }
  /**
   * How big a circle of this radius is drawn. One that marks a point sticks out from wider main lines as far as it did,
   * so that it can still be seen, and the inside of an open one does not fill up.
   */
  private dot(radius: number): number {
    const wider = MAIN_LINE_PT / 2 * (1 - 1 / this.lineScale);
    return Math.max(radius, Math.min(radius + wider * this.spacingScale, DOT * this.spacingScale));
  }
  private dots(path: Segment[]): Segment[] {
    if (this.lineScale <= 1) return path;
    return subpaths(path).flatMap(part => {
      const circle = circleOf(part), k = circle?.radius ? this.dot(circle.radius) / circle.radius : 1;
      if (!circle || k === 1) return part;
      const grow = (spot: Point) => mix(circle.center, spot, k);
      return part.map((segment): Segment => segment.type === "C"
        ? { type: "C", c1: grow(segment.c1), c2: grow(segment.c2), to: grow(segment.to) } : { ...segment, to: grow(segment.to) });
    });
  }
  private number(text: string): number { return evaluate(this.tex.expand(text), this.em()).value; }
  /** A length; numbers without a unit are points. */
  private length(text: string, state: State): number { return evaluate(this.tex.expand(text), state.font.size).value; }
  /** A length; numbers without a unit count along x or y. */
  private measure(text: string, unit: number): number {
    const { value, unit: given } = evaluate(this.tex.expand(text), this.em());
    return given ? value : value * unit;
  }

  private emit(element: Element): void {
    this.elements.push(element);
    if (this.provenance) {
      const { origin, base, node, origins, bases, nodes } = this.provenance;
      if (origin) origins.set(element, origin);
      if (base) bases.set(element, base);
      if (node !== undefined) nodes.set(element, node);
    }
    if (element.type === "path" || element.type === "clip") this.segments += element.path.length;
    if (++this.count > MAX_ELEMENTS || this.segments > MAX_SEGMENTS) throw new TikzError("这张图的内容太多。");
  }

  private cover(state: State, add: (bounds: Bounds) => void): void {
    if (!this.frozen && !this.fixedBounds && !state.overlay) add(this.bounds);
  }

  // Commands

  /** `end` is where the text ends in the source, if that is where it comes from. */
  private run(text: string, outermost = false, end?: number): void {
    if (++this.nesting > 100) throw new TikzError("嵌套太深。");
    let rest = text;
    /** How much of `rest` is still the source itself rather than what a macro became. */
    let source = text.length;
    for (;;) {
      rest = rest.trimStart();
      if (!rest) break;
      this.tex.step();
      source = Math.min(source, rest.length);
      if (outermost) this.onStatement(source);
      if (rest[0] === ";") { rest = rest.slice(1); continue; }
      const start = end !== undefined && source === rest.length ? end - rest.length : undefined, group = readGroup(rest, 0, "{");
      if (group) { this.scoped("", group.body, false, start === undefined ? undefined : start + group.end - 1); rest = rest.slice(group.end); continue; }
      const command = readCommand(rest, 0);
      if (!command) throw new TikzError(`看不懂“${excerpt(rest)}”。`, undefined, excerpt(rest));
      const { name, end: at } = command;
      if (this.tex.has(name) || this.tex.isConditional(name)) {
        this.tex.step(0, rest.length);
        const after = this.tex.has(name) ? this.tex.call(name, rest, at) : this.tex.choose(name, rest, at);
        source = Math.min(source, commonTail(rest.slice(at), after));
        rest = after;
        continue;
      }
      rest = rest.slice(this.command(name, rest, at, start));
    }
    this.nesting--;
  }

  /** Carries out the command whose name ends at `at` and returns where it ends; `from` is where it starts in the source. */
  private command(name: string, text: string, at: number, from?: number): number {
    const inSource = (end: number) => from === undefined ? undefined : from + end;
    if (Object.hasOwn(PATH_COMMANDS, name)) {
      const end = statementEnd(text, at);
      const statement = text.slice(0, end), traced = this.provenance;
      if (traced && !this.marking) traced.origin = from !== undefined ? { from, to: from + end, name, frame: this.frame, looped: false } : traced.loop && { ...traced.loop, name, frame: this.frame, looped: true };
      try { this.statement(name, text.slice(at, end - 1)); }
      catch (error) { if (error instanceof TikzError) error.statement ??= excerpt(statement); throw error; }
      return end;
    }
    if (name === "foreach") {
      const loop = this.tex.loop(text, at), saved = this.state, traced = this.provenance, around = traced?.loop, texts: string[] = [];
      if (traced && from !== undefined) { traced.loop = { from, to: from + loop.end }; traced.rounds.set(from, { to: from + loop.end, texts }); }
      this.tex.repeat(loop, body => {
        if (traced && from !== undefined) texts.push(this.tex.expand(body).trim());
        this.state = { ...saved, styles: new Map(saved.styles) };
        this.run(body);
      });
      if (traced) traced.loop = around;
      this.state = saved;
      return loop.end;
    }
    if (name === "begin") {
      const environment = readGroup(text, at, "{");
      if (environment?.body !== "scope") throw new TikzError(`还不支持环境 ${environment?.body ?? ""}。`);
      const options = readGroup(text, environment.end, "["), start = options?.end ?? environment.end;
      const close = environmentEnd(text, start, "scope");
      this.scoped(options?.body ?? "", text.slice(start, close.start), true, inSource(close.start));
      return close.end;
    }
    if (name === "scoped") {
      const options = readGroup(text, at, "["), start = skipSpace(text, options?.end ?? at), group = readGroup(text, start, "{");
      const end = group?.end ?? statementEnd(text, start);
      this.scoped(options?.body ?? "", group?.body ?? text.slice(start, end), true, inSource(group ? end - 1 : end));
      return end;
    }
    if (name === "tikzset") {
      const group = readGroup(text, at, "{");
      if (!group) throw new TikzError("\\tikzset 缺少内容。");
      this.options(group.body, this.state, undefined, true);
      return group.end;
    }
    if (name === "definecolor" || name === "colorlet") return defineColor(name, text, at, this.colors);
    if (name === "color") {
      const group = readGroup(text, at, "{");
      this.options(`color=${group?.body ?? ""}`, this.state);
      return group?.end ?? at;
    }
    if (this.marking && (name === "arrow" || name === "arrowreversed")) {
      const options = readGroup(text, at, "["), kind = readGroup(text, options?.end ?? at, "{");
      if (!kind) throw new TikzError(`\\${name} 缺少箭头样式。`);
      const state = { ...this.state };
      if (options) this.options(options.body, state);
      const arrows = readArrows(`-${/^\s*[<>|]\s*$/.test(kind.body) ? kind.body : `{${kind.body}}`}`, this.em());
      const [tip] = arrows ? tipsOf(arrows.end, state.tip) : [];
      if (!tip) throw new TikzError(`还不支持箭头“${kind.body}”。`);
      const drawn = drawTip(tip, point(0, 0), name === "arrow" ? 0 : 180, this.lineWidth(state));
      this.tip({ ...drawn, path: moved(drawn.path, state.matrix) }, state);
      return kind.end;
    }
    const defined = this.tex.definition(name, text, at);
    if (defined !== undefined) return defined;
    const font = fontSwitch(name, this.state.font, this.em());
    if (font) { this.state = { ...this.state, font }; return at; }
    if (NEUTRAL_COMMANDS.has(name)) return name === "usetikzlibrary" ? readGroup(text, at, "{")?.end ?? at : at;
    throw new TikzError(`还不支持 \\${name}。`, undefined, excerpt(text));
  }

  private scoped(options: string, body: string, ends: boolean, end?: number): void {
    const saved = this.state, clips = this.clips, frozen = this.frozen, colors = this.colors;
    this.state = { ...saved, styles: new Map(saved.styles) };
    this.colors = new Map(colors);
    this.tex.open();
    if (ends) this.every("scope", this.state, undefined, true);
    this.behind = false;
    this.options(options, this.state, undefined, true);
    const behind = this.behind, elements = this.elements;
    this.behind = false;
    if (behind) this.elements = [];
    this.run(body, false, end);
    this.tex.close();
    this.state = saved;
    this.colors = colors;
    if (ends) {
      for (; this.clips > clips; this.clips--) this.emit({ type: "unclip" });
      this.frozen = frozen;
    }
    if (behind) { this.background.push(...this.elements); this.elements = elements; }
  }

  // Options

  /** Applies options to `state`, and to `node` when they are a node's. */
  private options(source: string, state: State, node?: NodeState, scope = false, depth = 0): void {
    if (depth > 20) throw new TikzError("样式互相引用，没有尽头。");
    for (const option of parseOptions(this.tex.expand(source))) this.option(option, state, node, scope, depth);
  }

  /** Applies what `every …` was set to. */
  private every(name: string, state: State, node?: NodeState, scope = false): void {
    this.options(state.styles.get(`every ${name}`) ?? "", state, node, scope);
  }

  /** Whether an option is the name of a color, which colors all there is. */
  isColor(option: string): boolean { return findColor(unbrace(option), this.colors) !== undefined; }
  private color(text: string): Rgb {
    const color = findColor(text, this.colors);
    if (!color) throw new TikzError(`没有颜色“${text}”。`);
    return color;
  }

  private option({ key, value }: Option, state: State, node: NodeState | undefined, scope: boolean, depth: number): void {
    const style = /^(.+)\/\.(style|append style|prefix style)$/.exec(key);
    if (style && value !== undefined) {
      // A style nothing here would ever apply must not look as if it worked.
      if (style[1].startsWith("every ") && !EVERY.has(style[1])) throw new TikzError(`还不支持样式“${style[1]}”。`);
      const old = state.styles.get(style[1]);
      state.styles.set(style[1], style[2] === "style" || !old ? value : style[2] === "append style" ? `${old},${value}` : `${value},${old}`);
      return;
    }
    if (state.styles.has(key)) {
      const body = state.styles.get(key)!;
      if (body.includes("#1") && value === undefined) throw new TikzError(`样式“${key}”需要一个值。`);
      this.options(body.replaceAll("#1", value ?? ""), state, node, scope, depth + 1);
      return;
    }
    const need = (): string => { if (value === undefined || value === "") throw new TikzError(`选项“${key}”需要一个值。`); return value; };
    const size = () => this.length(need(), state), number = () => this.number(need());
    const transform = (matrix: Matrix) => { if (node) node.own = multiply(node.own, matrix); else state.matrix = multiply(state.matrix, matrix); };

    if (Object.hasOwn(WIDTHS, key) && value === undefined) { state.lineWidth = WIDTHS[key]; return; }
    if (Object.hasOwn(DASHES, key) && value === undefined) { state.dash = DASHES[key]; return; }
    if (Object.hasOwn(PLOTS, key) && value === undefined) { state.plot = { ...state.plot, kind: PLOTS[key] }; return; }
    const quoted = /^"([\s\S]*)"$/.exec(value === undefined ? key : `${key}=${value}`);
    if (quoted) { state.pic = { ...state.pic, text: quoted[1] }; return; }
    if (Object.hasOwn(PLACES, key)) { this.place(key, value, state, node); return; }
    if (Object.hasOwn(POSITIONS, key) && value === undefined && node) { node.pos = POSITIONS[key]; return; }

    switch (key) {
      case "color": state.stroke = state.fill = this.color(need()); state.font = { ...state.font, color: state.fill }; return;
      case "draw": case "fill": {
        const flag = key === "draw" ? "draws" as const : "fills" as const;
        if (value === "none") { if (!scope) state[flag] = false; return; }
        if (value) state[key === "draw" ? "stroke" : "fill"] = this.color(value);
        if (!scope) { state[flag] = true; if (key === "fill") state.pattern = undefined; }
        return;
      }
      case "text": state.font = { ...state.font, color: this.color(need()) }; return;
      case "pattern":
        if (need() === "none") { state.pattern = undefined; return; }
        if (!PATTERNS.has(value!)) throw new TikzError(`还不支持填充图案“${value}”。`);
        // A pattern takes the place of a plain fill, and the other way round.
        if (!scope) { state.pattern = value; state.fills = false; }
        return;
      case "pattern color": state.patternColor = this.color(need()); return;
      case "clip": if (scope) break; state.clips = true; return;
      case "use as bounding box": if (scope) break; state.bounds = true; return;
      case "overlay": state.overlay = value !== "false"; return;
      case "line width": state.lineWidth = Math.max(0, size()); return;
      case "dash pattern": {
        const parts = [...need().matchAll(/(on|off)\s+(.+?)(?=\s+(?:on|off)\s|\s*$)/g)];
        if (!parts.length || parts.some((part, i) => part[1] !== (i % 2 ? "off" : "on"))) throw new TikzError(`看不懂虚线样式“${value}”。`);
        state.dash = parts.map(part => part[2].trim() === "\\pgflinewidth" ? -1 : this.length(part[2], state));
        return;
      }
      case "line cap": {
        const cap = need();
        if (cap !== "round" && cap !== "rect" && cap !== "butt") throw new TikzError(`没有线头样式“${cap}”。`);
        state.cap = cap === "rect" ? "square" : cap;
        return;
      }
      case "line join": {
        const join = need();
        if (join !== "round" && join !== "bevel" && join !== "miter") throw new TikzError(`没有拐角样式“${join}”。`);
        state.join = join;
        return;
      }
      case "miter limit": state.miter = number(); return;
      case "help lines": state.lineWidth = 0.2; state.stroke = this.color("gray"); return;
      case "rounded corners": state.round = value ? size() : 4; return;
      case "sharp corners": state.round = 0; return;
      case "opacity": state.strokeOpacity = state.fillOpacity = number(); state.textOpacity = undefined; return;
      case "draw opacity": state.strokeOpacity = number(); return;
      case "fill opacity": state.fillOpacity = number(); return;
      case "text opacity": state.textOpacity = number(); return;
      case "even odd rule": state.evenOdd = true; return;
      case "nonzero rule": state.evenOdd = false; return;

      case ">": {
        const tip = readTip(need(), this.em());
        if (!tip) throw new TikzError(`还不支持箭头“${value}”。`);
        state.tip = tip;
        return;
      }
      case "arrows": this.arrows(need(), state, true); return;
      case "shorten <": state.shortenStart = size(); return;
      case "shorten >": state.shortenEnd = size(); return;
      case "decorate": if (scope) break; state.decorate = true; return;
      case "postaction": if (scope) break; state.after = [...state.after, need()]; return;
      case "double":
        if (value === "none") { state.double = undefined; return; }
        state.double = this.color(value || "white");
        return;
      case "double distance": state.doubleWidth = size(); state.double ??= this.color("white"); return;
      case "shade": if (scope) break; state.shades = value !== "none"; return;
      case "shading":
        if (need() !== "axis" && value !== "radial" && value !== "ball") throw new TikzError(`还不支持渐变“${value}”。`);
        state.shading = { ...state.shading, kind: value as Shading["kind"] };
        return;
      case "shading angle": {
        const angle = number();
        if (angle % 90) throw new TikzError("渐变的方向只支持 90 度的倍数。");
        state.shading = { ...state.shading, angle };
        return;
      }
      case "top color": case "left color": case "bottom color": case "right color": {
        const first = key === "top color" || key === "left color";
        state.shading = { ...state.shading, kind: "axis", middle: undefined, angle: key === "top color" || key === "bottom color" ? 0 : 90, [first ? "top" : "bottom"]: this.color(need()) };
        if (!scope) state.shades = true;
        return;
      }
      case "middle color": state.shading = { ...state.shading, kind: "axis", middle: this.color(need()) }; if (!scope) state.shades = true; return;
      case "inner color": case "outer color":
        state.shading = { ...state.shading, kind: "radial", [key === "inner color" ? "inner" : "outer"]: this.color(need()) };
        if (!scope) state.shades = true;
        return;
      case "ball color": state.shading = { ...state.shading, kind: "ball", ball: this.color(need()) }; if (!scope) state.shades = true; return;
      case "on background layer": if (!scope) break; this.behind = true; return;
      case "decoration": this.decoration(need(), state); return;

      case "x": case "y": case "z": {
        const axis = key === "x" ? "ex" as const : key === "y" ? "ey" as const : "ez" as const, text = need().trim();
        if (text.startsWith("(")) state[axis] = this.spot(unwrap(text), state).local;
        else { const length = this.length(text, state); state[axis] = key === "x" ? point(length, 0) : key === "y" ? point(0, length) : point(length, length); }
        return;
      }
      case "shift": transform(translateBy(this.vector(need(), state))); return;
      case "xshift": transform(translate(size(), 0)); return;
      case "yshift": transform(translate(0, size())); return;
      case "scale": transform(scale(number())); return;
      case "xscale": transform(scale(number(), 1)); return;
      case "yscale": transform(scale(1, number())); return;
      case "xslant": transform([1, 0, number(), 1, 0, 0]); return;
      case "yslant": transform([1, number(), 0, 1, 0, 0]); return;
      case "rotate": transform(rotate(number())); return;
      case "rotate around": case "scale around": {
        const [amount, ...center] = need().split(":"), at = this.vector(center.join(":"), state);
        const turn = key === "rotate around" ? rotate(this.number(amount)) : scale(this.number(amount));
        transform(multiply(multiply(translateBy(at), turn), translate(-at.x, -at.y)));
        return;
      }
      case "cm": {
        const parts = splitTop(need(), ",", true);
        if (parts.length !== 5) throw new TikzError(`看不懂变换“${value}”。`);
        const [a, b, c, d] = parts.slice(0, 4).map(part => this.number(part)), move = this.vector(parts[4], state);
        transform([a, b, c, d, move.x, move.y]);
        return;
      }
      case "transform shape": state.fullTransform = value !== "false"; return;

      case "step": case "xstep": case "ystep":
        if (need().trim().startsWith("(")) throw new TikzError("网格的 step 还不支持坐标写法。");
        state.step = { x: key === "ystep" ? state.step.x : value, y: key === "xstep" ? state.step.y : value };
        return;
      case "radius": state.radius = { x: need(), y: value }; return;
      case "x radius": state.radius = { ...state.radius, x: need() }; return;
      case "y radius": state.radius = { ...state.radius, y: need() }; return;
      case "start angle": state.angles = { ...state.angles, start: need() }; return;
      case "end angle": state.angles = { ...state.angles, end: need() }; return;
      case "delta angle": state.angles = { ...state.angles, delta: need() }; return;
      case "out": state.curve = { ...state.curve, out: number(), bend: undefined }; return;
      case "in": state.curve = { ...state.curve, in: number(), bend: undefined }; return;
      case "bend left": state.curve = { ...state.curve, bend: value ? number() : 30 }; return;
      case "bend right": state.curve = { ...state.curve, bend: value ? -number() : -30 }; return;
      case "looseness": state.curve = { ...state.curve, looseness: number() }; return;
      case "domain": state.plot = { ...state.plot, domain: need(), at: undefined }; return;
      case "samples": state.plot = { ...state.plot, samples: number() }; return;
      case "samples at": state.plot = { ...state.plot, at: need() }; return;
      case "variable": state.plot = { ...state.plot, variable: need().replace(/^\\/, "") }; return;
      case "smooth": state.plot = { ...state.plot, kind: undefined, smooth: true, cycle: false }; return;
      case "smooth cycle": state.plot = { ...state.plot, kind: undefined, smooth: true, cycle: true }; return;
      case "sharp plot": state.plot = { ...state.plot, kind: undefined, smooth: false, cycle: false }; return;
      case "sharp cycle": state.plot = { ...state.plot, kind: undefined, smooth: false, cycle: true }; return;
      case "bar width": state.barWidth = size(); return;
      case "mark": {
        if (need() !== "none" && !markShape(value!)) throw new TikzError(`还不支持数据点“${value}”。`);
        state.mark = value === "none" ? undefined : { size: 2, alone: false, options: "", ...state.mark, kind: value! };
        return;
      }
      case "only marks": state.mark = { kind: "*", size: 2, options: "", ...state.mark, alone: true }; return;
      case "mark size": state.mark = { kind: "", alone: false, options: "", ...state.mark, size: size() }; return;
      case "mark options": state.mark = { kind: "", alone: false, size: 2, ...state.mark, options: need() }; return;
      case "angle radius": state.pic = { ...state.pic, radius: size() }; return;
      case "angle eccentricity": state.pic = { ...state.pic, eccentricity: number() }; return;
      case "pic text": state.pic = { ...state.pic, text: need() }; return;
      case "pic text options": state.pic = { ...state.pic, textOptions: need() }; return;
      case "aspect": case "shape aspect": state.aspect = number(); return;
      case "regular polygon sides": {
        const sides = number();
        if (!Number.isInteger(sides) || sides < 3 || sides > 100) throw new TikzError("正多边形的边数不对。");
        state.sides = sides;
        return;
      }
      case "shape border rotate": state.borderTurn = number(); return;
      case "tension": state.plot = { ...state.plot, tension: number() }; return;

      case "font": case "node font": state.font = { ...readFont(need(), state.plain, this.em()), color: state.font.color }; return;
      case "align":
        if (need() !== "left" && value !== "center" && value !== "right" && value !== "flush left" && value !== "flush center" && value !== "flush right" && value !== "justify") throw new TikzError(`没有对齐方式“${value}”。`);
        state.align = value!.includes("center") ? "center" : value!.includes("right") ? "right" : "left";
        return;
      case "text width": state.textWidth = size(); return;
      case "text height": state.textHeight = size(); return;
      case "text depth": state.textDepth = size(); return;
      case "inner sep": state.innerX = state.innerY = need(); return;
      case "inner xsep": state.innerX = need(); return;
      case "inner ysep": state.innerY = need(); return;
      case "outer sep": state.outerX = state.outerY = size(); return;
      case "outer xsep": state.outerX = size(); return;
      case "outer ysep": state.outerY = size(); return;
      case "minimum size": state.minWidth = state.minHeight = size(); return;
      case "minimum width": state.minWidth = size(); return;
      case "minimum height": state.minHeight = size(); return;
      case "node distance": state.nodeDistance = need(); return;
      case "label distance": state.labelDistance = size(); return;
      case "shape": this.shapeOption(need(), state); return;
      case "baseline": if (scope) { this.baseline = value ?? ""; return; } break;
      case "name": if (node) { node.name = need(); return; } break;
      case "anchor": if (node) { node.anchor = need(); return; } break;
      case "at": if (node) { node.at = apply(state.matrix, this.vector(need(), state)); return; } break;
      case "pos": if (node) { node.pos = number(); return; } break;
      case "sloped": if (node) { node.sloped = true; return; } break;
      case "label": if (node) { node.labels.push(need()); return; } break;
    }
    if (NEUTRAL_OPTIONS.has(key)) return;
    if (value === undefined) {
      const color = findColor(unbrace(key), this.colors);
      if (color) { state.stroke = state.fill = color; state.font = { ...state.font, color }; return; }
      if (SHAPES.has(key)) { this.shapeOption(key, state); return; }
      if (this.arrows(key, state)) return;
    }
    throw new TikzError(`还不支持选项“${value === undefined ? key : `${key}=${value}`}”。`);
  }

  private shapeOption(name: string, state: State): void {
    if (!SHAPES.has(name) && name !== "coordinate") throw new TikzError(`还不支持形状“${name}”。`);
    state.shape = name as ShapeKind;
  }

  private arrows(source: string, state: State, required = false): boolean {
    const arrows = readArrows(source, this.em());
    if (arrows) { state.startTip = arrows.start; state.endTip = arrows.end; }
    else if (required) throw new TikzError(`还不支持箭头“${source}”。`);
    return !!arrows;
  }

  private decoration(source: string, state: State): void {
    const look: Decoration = { ...DECORATION, ...state.decoration }, marks: Mark[] = [];
    const LENGTHS: Record<string, "amplitude" | "length" | "raise" | "pre" | "post"> = {
      amplitude: "amplitude", "segment length": "length", raise: "raise", "pre length": "pre", "post length": "post"
    };
    for (const { key, value } of parseOptions(source)) {
      const name = key === "name" ? value : value === undefined ? key : undefined;
      if (name !== undefined && DECORATIONS.has(name)) look.kind = name as Decoration["kind"];
      else if (key === "mirror") look.mirror = value !== "false";
      else if (Object.hasOwn(LENGTHS, key) && value) look[LENGTHS[key]] = this.length(value, state);
      else if (key === "aspect" && value) look.aspect = this.number(value);
      else if (key === "angle" && value) look.angle = this.number(value);
      else if ((key === "pre" || key === "post") && value === "lineto") continue;
      else if (key === "mark" && value) {
        const at = /^at\s+position\s+([\s\S]+?)\s+with\s*(\{[\s\S]*\})$/.exec(value);
        const between = /^between\s+positions\s+([\s\S]+?)\s+and\s+([\s\S]+?)\s+step\s+([\s\S]+?)\s+with\s*(\{[\s\S]*\})$/.exec(value);
        if (at) marks.push({ at: at[1], code: unbrace(at[2]) });
        else if (between) marks.push({ between: [between[1], between[2], between[3]], code: unbrace(between[4]) });
        else throw new TikzError(`看不懂标记“${excerpt(value)}”。`);
      } else throw new TikzError(`还不支持装饰“${value === undefined ? key : `${key}=${value}`}”。`);
    }
    state.decoration = marks.length ? { ...look, marks } : look;
  }

  /** `above`, `below left=2pt`, `right=1cm of A` and the like. */
  private place(key: string, value: string | undefined, state: State, node: NodeState | undefined): void {
    if (!node) throw new TikzError(`选项“${key}”只能用在节点上。`);
    const { x, y, anchor, of } = PLACES[key], match = /^([\s\S]*?)(?:^|\s)of\s+([\s\S]+)$/.exec(value ?? "");
    const amount = (match ? match[1].trim() || state.nodeDistance : value ?? "").trim();
    node.anchor = anchor;
    if (match) node.at = this.named(`${unwrap(match[2])}.${of}`);
    const [vertical, horizontal] = amount.split(/\sand\s/), cm = 28.45274;
    if (horizontal !== undefined) node.shift = point(x * this.measure(horizontal, cm), y * this.measure(vertical, cm));
    else if (amount) { const k = this.measure(amount, cm) * (x && y ? Math.SQRT1_2 : 1); node.shift = point(x * k, y * k); }
    else node.shift = point(0, 0);
  }

  // Coordinates

  /** A coordinate in the current axes, with or without its parentheses. */
  private vector(text: string, state: State): Point { return this.spot(unwrap(text), state).local; }

  private shape(name: string): Shape | undefined {
    if (name === "current bounding box" && !this.bounds.empty) {
      const { minX, maxX, minY, maxY } = this.bounds;
      return new Shape("rectangle", (maxX - minX) / 2, (maxY - minY) / 2, 0, 0, 0, 0, translate((minX + maxX) / 2, (minY + maxY) / 2));
    }
    return this.shapes.get(name);
  }

  /** The place of a name such as `A` or `A.north`, on the picture. */
  private named(text: string): Point {
    const name = text.trim().replace(/\s+/g, " "), exact = this.shape(name);
    if (exact) return exact.center;
    const dot = name.lastIndexOf("."), shape = dot > 0 ? this.shape(name.slice(0, dot).trim()) : undefined;
    if (!shape) throw new TikzError(`没有名为“${name}”的点。`);
    return shape.at(name.slice(dot + 1).trim());
  }

  /** Reads what is between the parentheses of a coordinate. */
  private spot(source: string, outer: State): Spot {
    this.tex.step();
    let text = source.trim(), state = outer;
    if (text[0] === "[") {
      const options = readGroup(text, 0, "[")!;
      state = { ...outer };
      this.options(options.body, state);
      text = text.slice(options.end).trim();
      const own = multiply(invert(outer.matrix), state.matrix);
      // A named point stays where it is, so only how far the options move things applies to it.
      if (this.known(text)) return { local: add(this.spot(text, outer).local, point(own[4], own[5])) };
      return { local: apply(own, this.spot(text, state).local) };
    }
    if (text[0] === "$" && text.endsWith("$")) return { local: this.calculation(text.slice(1, -1), state) };
    const crossing = /^intersection of\s+([\s\S]+)$/.exec(text);
    if (crossing) {
      const lines = splitTop(crossing[1], " and ").map(line => splitTop(line, "--").map(end => this.vector(end, state)));
      if (lines.length !== 2 || lines.some(line => line.length !== 2)) throw new TikzError(`看不懂交点“${text}”。`);
      return { local: meet(lines[0][0], lines[0][1], lines[1][0], lines[1][1]) };
    }
    for (const corner of ["|-", "-|"]) {
      const parts = splitTop(text, corner, true);
      if (parts.length !== 2) continue;
      const [a, b] = parts.map(part => apply(state.matrix, this.vector(part, state)));
      return { local: apply(invert(state.matrix), corner === "|-" ? point(a.x, b.y) : point(b.x, a.y)) };
    }
    const colon = splitTop(text, ":", true), comma = splitTop(text, ",", true);
    if (comma.length === 2 || comma.length === 3) {
      const axes = [state.ex, state.ey, state.ez], straight = [point(1, 0), point(0, 1), point(0, 0)];
      return { local: comma.reduce((sum, part, i) => {
        const { value, unit } = evaluate(this.tex.expand(part), this.em(state));
        return add(sum, times(unit ? straight[i] : axes[i], value));
      }, point(0, 0)) };
    }
    if (colon.length === 2) {
      const angle = this.number(colon[0]), radii = colon[1].split(/\sand\s/).map(part => evaluate(this.tex.expand(part), this.em(state)));
      const [rx, ry = rx] = radii;
      return { local: rx.unit ? polar(angle, rx.value, ry.value) : add(times(state.ex, rx.value * cosd(angle)), times(state.ey, ry.value * sind(angle))) };
    }
    const local = apply(invert(state.matrix), this.named(text));
    const shape = this.shape(text.replace(/\s+/g, " "));
    return shape && shape.kind !== "coordinate" ? { local, node: shape } : { local };
  }

  /** Whether this names a point, with or without an anchor. */
  private known(text: string): boolean {
    const name = text.trim().replace(/\s+/g, " "), dot = name.lastIndexOf(".");
    return !!this.shape(name) || dot > 0 && !!this.shape(name.slice(0, dot));
  }

  /** `(A)!0.5!(B)`, `(A)!(P)!(B)`, `2*(A)+(1,0)` and the like, between the dollar signs. */
  private calculation(text: string, state: State): Point {
    let at = 0, total = point(0, 0), first = true;
    const coordinate = (): Point => {
      const group = readGroup(text, at, "(");
      if (!group) throw new TikzError(`看不懂坐标计算“$${text}$”。`);
      at = group.end;
      return this.spot(group.body, state).local;
    };
    while ((at = skipSpace(text, at)) < text.length) {
      let sign = 1;
      if (text[at] === "+" || text[at] === "-") { sign = text[at] === "-" ? -1 : 1; at = skipSpace(text, at + 1); }
      else if (!first) throw new TikzError(`看不懂坐标计算“$${text}$”。`);
      first = false;
      let factor = 1;
      if (text[at] !== "(" || /^\([^()]*\)\s*\*/.test(text.slice(at))) {
        const star = splitTop(text.slice(at), "*", true)[0];
        if (at + star.length >= text.length) throw new TikzError(`看不懂坐标计算“$${text}$”。`);
        factor = this.number(star);
        at = skipSpace(text, at + star.length + 1);
      }
      let value = coordinate();
      for (at = skipSpace(text, at); text[at] === "!"; at = skipSpace(text, at)) {
        at = skipSpace(text, at + 1);
        const target = readGroup(text, at, "("), closing = target && skipSpace(text, target.end);
        // A coordinate between the marks is projected; anything else is a share or a distance.
        if (target && text[closing!] === "!" && this.isCoordinate(target.body)) {
          at = closing! + 1;
          const projected = this.spot(target.body, state).local;
          value = foot(projected, value, this.turned(text, skipSpace(text, at), value, coordinate, next => { at = next; }));
          continue;
        }
        const end = text.indexOf("!", at);
        if (end < 0) throw new TikzError(`看不懂坐标计算“$${text}$”。`);
        const amount = evaluate(this.tex.expand(text.slice(at, end)), this.em(state));
        at = end + 1;
        const to = this.turned(text, skipSpace(text, at), value, coordinate, next => { at = next; });
        const length = distance(value, to);
        value = amount.unit ? (length < 1e-9 ? value : mix(value, to, amount.value / length)) : mix(value, to, amount.value);
      }
      total = add(total, times(value, factor * sign));
    }
    return total;
  }

  private isCoordinate(body: string): boolean {
    const text = body.trim();
    return text.startsWith("$") || splitTop(text, ",", true).length > 1 || splitTop(text, ":", true).length > 1 || this.known(text);
  }

  /** Reads `30:(B)`, the point B turned by 30 degrees around `center`, or just `(B)`. */
  private turned(text: string, at: number, center: Point, coordinate: () => Point, move: (at: number) => void): Point {
    const angle = text[at] === "(" ? undefined : /^([^:()]+):/.exec(text.slice(at));
    move(at + (angle?.[0].length ?? 0));
    const target = coordinate();
    return angle ? add(center, apply(rotate(this.number(angle[1])), sub(target, center))) : target;
  }

  // Paths

  private statement(name: string, source: string): void {
    const state = forPath({ ...this.state, styles: new Map(this.state.styles) });
    this.every("path", state);
    this.options(PATH_COMMANDS[name], state);
    const text = this.tex.expand(name === "node" || name === "coordinate" || name === "pic" ? `${name} ${source}` : source);
    const path = new Path();
    this.trace(text, path, state);
    this.finish(path, state, true);
  }

  /** Follows the operations of a path. */
  private trace(source: string, path: Path, state: State): void {
    let text = source, at = 0;
    const fail = (): never => { throw new TikzError(`看不懂“${excerpt(text.slice(at))}”。`); };
    const word = (value: string) => {
      if (!text.startsWith(value, at) || /[A-Za-z]$/.test(value) && /[A-Za-z]/.test(text[at + value.length] ?? "")) return false;
      at += value.length;
      return true;
    };
    const group = (open: "{" | "[" | "(") => { const found = readGroup(text, at, open); if (found) at = found.end; return found?.body; };
    /** Reads `(…)`, `+(…)` or `++(…)`; relative ones count from the last point that was not `+`. */
    const target = (): { at: Point; node?: Shape; keep: boolean } => {
      at = skipSpace(text, at);
      const relative = word("++") ? 2 : word("+") ? 1 : 0, body = group("(");
      if (body === undefined) return fail();
      const { local, node } = this.spot(body, state);
      if (!relative) return { at: apply(state.matrix, local), node, keep: false };
      return { at: add(path.base, apply(linear(state.matrix), local)), keep: relative === 1 };
    };
    const arrive = (to: { at: Point; node?: Shape; keep?: boolean }) => { path.current = to.at; path.node = to.node; if (!to.keep) path.base = to.at; };
    const here = (): Point => path.current ?? fail();
    /** Starts a line towards `toward`, leaving a node at its border. */
    const leave = (toward: Point): Point => {
      const from = path.node ? path.node.border(toward) : here();
      const last = path.segments.at(-1);
      if (path.node) {
        if (last?.type === "M") last.to = from; else path.segments.push({ type: "M", to: from });
        path.start = from;
      }
      return from;
    };
    const line = (to: Point, node?: Shape): Along => {
      const origin = here(), from = leave(node ? node.center : to), end = node ? node.border(origin) : to;
      path.segments.push({ type: "L", to: end, round: state.round });
      return t => ({ at: mix(from, end, t), angle: angleOf(sub(end, from)) });
    };
    const curve = (from: Point, c1: Point, c2: Point, to: Point): Along => {
      path.segments.push({ type: "C", c1, c2, to });
      return t => ({ at: bezier(from, c1, c2, to, t), angle: angleOf(sub(bezier(from, c1, c2, to, Math.min(1, t + 0.001)), bezier(from, c1, c2, to, Math.max(0, t - 0.001)))) });
    };
    const move = (to: { at: Point; node?: Shape; keep?: boolean }) => {
      path.segments.push({ type: "M", to: { ...to.at } });
      path.start = to.at;
      path.along = undefined;
      arrive(to);
    };
    /** Adds a shape that stands on its own, then goes on from `from`. */
    const standalone = (segments: Segment[], from: Point) => {
      path.segments.push(...segments, { type: "M", to: { ...from } });
      path.start = from;
    };
    const radius = (part: string | undefined, axis: Point): number => part === undefined ? fail() : this.measure(part, Math.hypot(axis.x, axis.y));
    const ellipse = (rx: number, ry: number) => {
      const center = apply(invert(state.matrix), here()), to = (p: Point) => apply(state.matrix, p);
      const begin = to(add(center, point(rx, 0)));
      standalone([
        { type: "M", to: begin },
        ...arcCurves(center, rx, ry, 0, 360).map(part => ({ type: "C" as const, c1: to(part.c1), c2: to(part.c2), to: to(part.to) })),
        { type: "Z", to: begin }
      ], here());
    };
    /** A place between two points, with a share of its own along each axis. */
    const part = (a: Point, b: Point, x: number, y: number): Point => {
      const back = invert(state.matrix), from = apply(back, a), to = apply(back, b);
      return apply(state.matrix, point(from.x + (to.x - from.x) * x, from.y + (to.y - from.y) * y));
    };
    /** Reads nodes written before the point a line goes to. */
    const inside = (into = path, own = state) => {
      const specs: NodeSpec[] = [];
      for (at = skipSpace(text, at); NODE.test(text.slice(at)); at = skipSpace(text, at)) { const read = readNode(text, at); specs.push(read.spec); at = read.end; }
      return (along: Along) => { into.along = along; for (const spec of specs) this.nodeOn(into, spec, own, along, 0.5); };
    };

    for (;;) {
      at = skipSpace(text, at);
      if (at >= text.length) return;
      this.tex.step();
      if (text[at] === "[") this.options(group("[")!, state);
      else if (text[at] === "(" || text[at] === "+") {
        // What follows the end of a line starts anew, so `-- (A)+(1,2)` does not go to their sum.
        if (text[at] === "+" && path.segments.at(-1)?.type === "L" && text[at - 1] === ")") this.onWarning(`“${excerpt(text.slice(Math.max(0, at - 20), at + 20))}”里的 + 是另起一点，线只画到前一个点；要加上一段距离，写成 ($(A)+(1,2)$)`);
        move(target());
      }
      else if (word("--")) {
        at = skipSpace(text, at);
        if (/^plot(?![A-Za-z])/.test(text.slice(at))) { at += "plot".length; at = this.plot(text, at, path, state, move, true); continue; }
        const settle = inside();
        if (word("cycle")) {
          const origin = here(), start = path.start ?? fail();
          path.segments.push({ type: "Z", to: start, round: state.round });
          arrive({ at: start });
          settle(t => ({ at: mix(origin, start, t), angle: angleOf(sub(start, origin)) }));
        } else { const to = target(); settle(line(to.at, to.node)); arrive(to); }
      } else if (word("-|") || word("|-")) {
        const across = text.slice(at - 2, at) === "-|", settle = inside(), to = word("cycle") ? { at: path.start ?? fail() } : target();
        const origin = here(), a = apply(invert(state.matrix), origin), b = apply(invert(state.matrix), to.at);
        const turn = apply(state.matrix, across ? point(b.x, a.y) : point(a.x, b.y));
        const first = line(turn);
        path.node = undefined; path.current = turn;
        const second = line(to.at, "node" in to ? to.node : undefined);
        arrive(to);
        settle(t => t < 0.5 ? first(2 * t) : second(2 * t - 1));
      } else if (word("..")) {
        const settle = inside();
        at = skipSpace(text, at);
        if (!word("controls")) fail();
        here();
        const base = path.base, c1 = target();
        at = skipSpace(text, at);
        // The second control point counts from the end of the curve when it is relative.
        let second: { relative: boolean; offset: Point } | undefined;
        if (word("and")) {
          at = skipSpace(text, at);
          const relative = text[at] === "+";
          if (relative) while (text[at] === "+") at++;
          const local = this.spot(group("(") ?? fail(), state).local;
          second = { relative, offset: apply(relative ? linear(state.matrix) : state.matrix, local) };
        }
        at = skipSpace(text, at);
        if (!word("..")) fail();
        path.base = base;
        at = skipSpace(text, at);
        const to = word("cycle") ? { at: path.start ?? fail(), closes: true } : { ...target(), closes: false };
        const c2 = !second ? c1.at : second.relative ? add(to.at, second.offset) : second.offset;
        const from = leave(c1.at), node = "node" in to ? to.node : undefined, end = node ? node.border(c2) : to.at;
        settle(curve(from, c1.at, c2, end));
        if (to.closes) path.segments.push({ type: "Z", to: end });
        arrive({ at: to.at, node, keep: "keep" in to ? to.keep : false });
      } else if (word("cycle")) {
        const start = path.start ?? fail();
        path.segments.push({ type: "Z", to: start, round: state.round });
        arrive({ at: start });
      } else if (word("rectangle")) {
        const settle = inside(), from = here(), to = target(), back = invert(state.matrix), a = apply(back, from), b = apply(back, to.at);
        const corners = [point(a.x, a.y), point(b.x, a.y), point(b.x, b.y), point(a.x, b.y)].map(corner => apply(state.matrix, corner));
        standalone([
          { type: "M", to: corners[0] }, ...corners.slice(1).map(corner => ({ type: "L" as const, to: corner, round: state.round })),
          { type: "Z", to: corners[0], round: state.round }
        ], to.at);
        arrive(to);
        settle(t => ({ at: mix(from, to.at, t), angle: angleOf(sub(to.at, from)) }));
      } else if (word("circle") || word("ellipse")) {
        const own = { ...state }, options = group("["), size = group("(");
        if (options !== undefined) this.options(options, own);
        const parts = size?.split(/\sand\s/);
        ellipse(radius(parts ? parts[0] : own.radius.x, own.ex), radius(parts ? parts[1] ?? parts[0] : own.radius.y, own.ey));
      } else if (word("arc")) {
        const own = { ...state }, options = group("["), short = options === undefined ? group("(") : undefined;
        let from: number, to: number, rx: number, ry: number;
        if (short !== undefined) {
          const [a, b, ...rest] = splitTop(short, ":", true), parts = rest.join(":").split(/\sand\s/);
          if (!rest.length) fail();
          [from, to] = [this.number(a), this.number(b)];
          [rx, ry] = [radius(parts[0], state.ex), radius(parts[1] ?? parts[0], state.ey)];
        } else {
          this.options(options ?? "", own);
          const { start, end, delta } = own.angles;
          if (start === undefined && (end === undefined || delta === undefined) || end === undefined && delta === undefined) fail();
          from = start !== undefined ? this.number(start) : this.number(end!) - this.number(delta!);
          to = end !== undefined ? this.number(end) : from + this.number(delta!);
          [rx, ry] = [radius(own.radius.x, own.ex), radius(own.radius.y, own.ey)];
        }
        if (Math.abs(to - from) > 36_000) throw new TikzError("圆弧转的圈数太多。");
        const current = apply(invert(state.matrix), here()), center = sub(current, polar(from, rx, ry));
        const spot = (t: number) => apply(state.matrix, add(center, polar(from + (to - from) * t, rx, ry)));
        for (const part of arcCurves(center, rx, ry, from, to)) path.segments.push({ type: "C", c1: apply(state.matrix, part.c1), c2: apply(state.matrix, part.c2), to: apply(state.matrix, part.to) });
        path.along = t => ({ at: spot(t), angle: angleOf(sub(spot(t + 0.001), spot(t - 0.001))) });
        arrive({ at: spot(1) });
      } else if (word("grid")) {
        const own = { ...state }, options = group("[");
        if (options !== undefined) this.options(options, own);
        const from = here(), to = target();
        standalone(this.grid(from, to.at, own), to.at);
        arrive(to);
      } else if (word("parabola")) {
        const options = group("[");
        let atEnd = false, bend: { at: Point } | undefined;
        for (const { key, value } of parseOptions(options ?? "")) {
          if (key === "bend at end" || key === "bend at start") atEnd = key === "bend at end";
          else if (key === "bend" && value) bend = { at: apply(state.matrix, this.vector(value, state)) };
          else throw new TikzError(`还不支持抛物线的选项“${key}”。`);
        }
        at = skipSpace(text, at);
        if (word("bend")) bend = target();
        const to = target(), from = leave(to.at);
        // Half a parabola, from its bend or up to it.
        const half = (a: Point, b: Point, last: boolean) => last ? curve(a, part(a, b, 0.1125, 0.225), part(a, b, 0.5, 1), b) : curve(a, part(a, b, 0.5, 0), part(a, b, 0.8875, 0.775), b);
        if (bend) { half(from, bend.at, true); path.along = half(bend.at, to.at, false); } else path.along = half(from, to.at, atEnd);
        arrive(to);
      } else if (word("sin") || word("cos")) {
        const rising = text.slice(at - 3, at) === "sin", to = target(), from = leave(to.at), [a, b, c, d] = SINE;
        path.along = rising ? curve(from, part(from, to.at, a, b), part(from, to.at, c, d), to.at)
          : curve(from, part(from, to.at, 1 - c, 1 - d), part(from, to.at, 1 - a, 1 - b), to.at);
        arrive(to);
      } else if (word("let")) {
        text = this.assigned(text.slice(at), state);
        at = 0;
      } else if (word("pic")) {
        const own = { ...forPath(state), styles: new Map(state.styles), pic: { ...state.pic, text: undefined } };
        for (let options = group("["); options !== undefined; options = group("[")) this.options(options, own);
        const body = group("{");
        if (body === undefined) return fail();
        this.angle(body, own, path);
      } else if (word("plot")) at = this.plot(text, at, path, state, move, false);
      else if (word("to")) {
        const own = { ...state, curve: { ...state.curve } }, options = group("[");
        if (options !== undefined) this.options(options, own);
        const settle = inside(), closes = word("cycle"), to = closes ? { at: path.start ?? fail(), keep: false } : target();
        const node = "node" in to ? to.node : undefined;
        settle(this.bend(path, own, to.at, node, leave, line, curve));
        if (closes) path.segments.push({ type: "Z", to: to.at });
        arrive({ ...to, node });
      } else if (word("edge")) {
        const own = { ...forPath(state), styles: new Map(state.styles), curve: { ...state.curve }, draws: true }, options = group("[");
        this.every("edge", own);
        if (options !== undefined) this.options(options, own);
        // An edge is a path of its own between the same points.
        const edge = new Path(), origin = here();
        edge.current = edge.base = origin;
        edge.node = path.node;
        const settle = inside(edge, own), to = target(), begin: Segment = { type: "M", to: origin };
        edge.segments.push(begin);
        const leaveEdge = (toward: Point) => (begin.to = edge.node ? edge.node.border(toward) : origin);
        settle(this.bend(edge, own, to.at, to.node, leaveEdge,
          (end, node) => {
            const from = leaveEdge(node ? node.center : end), stop = node ? node.border(origin) : end;
            edge.segments.push({ type: "L", to: stop });
            return t => ({ at: mix(from, stop, t), angle: angleOf(sub(stop, from)) });
          },
          (from, c1, c2, end) => { edge.segments.push({ type: "C", c1, c2, to: end }); return t => ({ at: bezier(from, c1, c2, end, t), angle: angleOf(sub(end, from)) }); }));
        this.finish(edge, own);
      } else if (NODE.test(text.slice(at))) {
        const read = readNode(text, at), along = path.along, current = path.current ?? apply(state.matrix, point(0, 0));
        at = read.end;
        this.nodeOn(path, read.spec, state, t => along && t < 1 ? along(t) : { at: current, angle: along?.(1).angle ?? 0 }, 1);
      }
      else if (word("\\foreach") || word("foreach")) {
        const loop = this.tex.loop(text, at);
        let written = "";
        this.tex.repeat(loop, body => { written += ` ${this.tex.expand(body)}`; });
        text = written + text.slice(loop.end);
        at = 0;
        this.tex.step(text.length);
      } else fail();
    }
  }

  /** Draws the way to `to` as `to[…]` says: straight, or a curve with the angles given. */
  private bend(path: Path, own: State, to: Point, node: Shape | undefined, leave: (toward: Point) => Point, line: (to: Point, node?: Shape) => Along, curve: (from: Point, c1: Point, c2: Point, to: Point) => Along): Along {
    const origin = path.current;
    if (!origin) throw new TikzError("to 前面缺少起点。");
    const { bend, looseness } = own.curve;
    if (bend === undefined && own.curve.out === undefined && own.curve.in === undefined) return line(to, node);
    // Angles count from the x axis, which the picture may have turned.
    const turn = angleOf(point(own.matrix[0], own.matrix[1]));
    const direct = angleOf(sub(node?.center ?? to, origin));
    const out = bend !== undefined ? direct + bend : (own.curve.out ?? 45) + turn, back = bend !== undefined ? direct + 180 - bend : (own.curve.in ?? 135) + turn;
    const from = leave(add(origin, polar(out, 1))), end = node ? node.border(add(node.center, polar(back, 1))) : to;
    const reach = TO_REACH * looseness * distance(from, end);
    return curve(from, add(from, polar(out, reach)), add(end, polar(back, reach)), end);
  }

  /** Reads what follows `let` and returns the rest of the path with the values in their places. */
  private assigned(source: string, state: State): string {
    const [given, ...rest] = splitTop(source.replace(/\s+/g, " "), " in ", true), values = new Map<string, string>();
    if (!rest.length) throw new TikzError("let 后面缺少 in。");
    const filled = (text: string) => text.replace(/\\([xynp])\s*(?:\{([^{}]*)\}|(\d))/g, (whole, kind: string, name?: string, digit?: string) => values.get(`${kind}${(name ?? digit)!.trim()}`) ?? whole);
    for (const item of splitTop(given, ",", true)) {
      const match = /^\s*\\([np])\s*(?:\{([^{}]*)\}|(\d))\s*=\s*([\s\S]+?)\s*$/.exec(item);
      if (!match) throw new TikzError(`看不懂 let 里的“${excerpt(item)}”。`);
      const name = (match[2] ?? match[3]).trim(), value = filled(match[4]);
      if (match[1] === "p") {
        const { x, y } = this.vector(value, state);
        values.set(`x${name}`, `${plain(x)}pt`);
        values.set(`y${name}`, `${plain(y)}pt`);
        values.set(`p${name}`, `${plain(x)}pt,${plain(y)}pt`);
      } else {
        const { value: result, unit } = evaluate(this.tex.expand(unbrace(value)), this.em());
        values.set(`n${name}`, `${plain(result)}${unit ? "pt" : ""}`);
      }
    }
    return filled(rest.join(" in "));
  }

  /** The mark of an angle: `angle=A--B--C` goes around B from A to C. */
  private angle(body: string, state: State, path: Path): void {
    const match = /^\s*(right angle|angle)\s*=\s*([\s\S]+?)--([\s\S]+?)--([\s\S]+?)\s*$/.exec(body);
    if (!match) throw new TikzError(`还不支持 pic“${excerpt(body)}”。`);
    const [from, corner, to] = match.slice(2).map(name => this.named(name)), { radius, eccentricity, text, textOptions } = state.pic;
    const start = angleOf(sub(from, corner)), last = angleOf(sub(to, corner)), end = last < start ? last + 360 : last;
    const [a, b] = [start, end].map(angle => polar(angle, radius));
    const line: Segment[] = match[1] === "angle"
      ? [{ type: "M", to: add(corner, a) }, ...arcCurves(corner, radius, radius, start, end).map(curve => ({ type: "C" as const, ...curve }))]
      : [{ type: "M", to: add(corner, a) }, { type: "L", to: add(corner, add(a, b)) }, { type: "L", to: add(corner, b) }];
    const elements = this.elements;
    this.elements = path.drawn;
    // Only the line of the mark is drawn, but all of it is filled up to the corner.
    if (state.fills || state.pattern || state.shades) this.paint([{ type: "M", to: corner }, { ...line[0], type: "L" } as Segment, ...line.slice(1), { type: "Z", to: corner }], { ...state, draws: false, after: [] }, []);
    if (state.draws) this.paint(line, { ...state, fills: false, pattern: undefined, shades: false }, []);
    this.elements = elements;
    const middle = add(corner, polar((start + end) / 2, radius * eccentricity));
    if (text !== undefined) this.nodeOn(path, { coordinate: false, options: [textOptions], text: unbrace(text) }, state, () => ({ at: middle, angle: 0 }), 1);
  }

  private grid(from: Point, to: Point, state: State): Segment[] {
    const back = invert(state.matrix), a = apply(back, from), b = apply(back, to), out: Segment[] = [];
    const [x1, x2, y1, y2] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
    const dx = Math.abs(this.measure(state.step.x ?? "1", state.ex.x)), dy = Math.abs(this.measure(state.step.y ?? "1", state.ey.y)), slack = 0.01;
    if (dx < slack || dy < slack || (x2 - x1) / dx + (y2 - y1) / dy > 4000) throw new TikzError("网格太密。");
    const add = (p: Point, q: Point) => out.push({ type: "M", to: apply(state.matrix, p) }, { type: "L", to: apply(state.matrix, q) });
    for (let k = Math.ceil((y1 - slack) / dy); k * dy <= y2 + slack; k++) add(point(x1, k * dy), point(x2, k * dy));
    for (let k = Math.ceil((x1 - slack) / dx); k * dx <= x2 + slack; k++) add(point(k * dx, y1), point(k * dx, y2));
    return out;
  }

  /** Reads what follows `plot` and returns where it ends. */
  private plot(text: string, start: number, path: Path, outer: State, move: (to: { at: Point }) => void, joined: boolean): number {
    const state = { ...outer, plot: { ...outer.plot } }, spots: Point[] = [];
    let at = skipSpace(text, start);
    const options = readGroup(text, at, "[");
    if (options) { this.options(options.body, state); at = skipSpace(text, options.end); }
    const spot = (body: string) => { const p = apply(state.matrix, this.spot(body, state).local); if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new TikzError("曲线上有算不出的点。"); spots.push(p); };
    if (/^coordinates(?![A-Za-z])/.test(text.slice(at))) {
      const list = readGroup(text, at + "coordinates".length, "{");
      if (!list) throw new TikzError("plot coordinates 缺少坐标。");
      for (let i = skipSpace(list.body, 0); i < list.body.length; i = skipSpace(list.body, i)) {
        const group = readGroup(list.body, i, "(");
        if (!group) throw new TikzError(`看不懂坐标“${excerpt(list.body.slice(i))}”。`);
        spot(group.body);
        i = group.end;
      }
      at = list.end;
    } else {
      const formula = readGroup(text, at, "(");
      if (!formula) throw new TikzError("还不支持这种 plot 写法。");
      const { domain, samples, variable, at: listed } = state.plot;
      const run = (value: string) => { this.tex.open(); this.tex.set(variable, value); spot(this.tex.expand(formula.body)); this.tex.close(); };
      if (listed !== undefined) this.tex.repeat(this.tex.loop(`\\${variable} in {${listed}}{\\${variable}}`, 0), body => run(this.tex.expand(body)));
      else {
        const ends = domain.split(":");
        if (ends.length !== 2 || !Number.isInteger(samples) || samples < 2 || samples > 5000) throw new TikzError(`曲线的范围或取点数不对：domain=${domain}，samples=${samples}。`);
        const [from, to] = ends.map(end => this.number(end));
        for (let i = 0; i < samples; i++) run(plain(from + (to - from) * i / (samples - 1)));
      }
      at = formula.end;
    }
    if (!spots.length) throw new TikzError("曲线上没有点。");
    const { smooth, cycle, tension, kind } = state.plot, n = spots.length;
    if (state.mark?.kind) path.marks.push({ spots, state });
    if (state.mark?.alone && state.mark.kind || kind && kind !== "left" && kind !== "right") {
      if (joined) throw new TikzError("这种 plot 不能接在线的后面。");
      if (!state.mark?.alone) this.bars(spots, state, path);
      path.current = path.base = spots[n - 1];
      path.node = undefined;
      path.along = undefined;
      return at;
    }
    if (joined) path.segments.push({ type: "L", to: spots[0], round: state.round }); else move({ at: spots[0] });
    const last = path.segments.length;
    if (smooth && n > 2) path.segments.push(...smoothCurves(spots, cycle, tension));
    else if (kind) {
      const back = invert(state.matrix);
      for (let i = 1; i < n; i++) {
        const a = apply(back, spots[i - 1]), b = apply(back, spots[i]);
        path.segments.push({ type: "L", to: apply(state.matrix, kind === "left" ? point(b.x, a.y) : point(a.x, b.y)) }, { type: "L", to: spots[i] });
      }
    } else for (const to of spots.slice(1)) path.segments.push({ type: "L", to, round: state.round });
    if (cycle) path.segments.push({ type: "Z", to: spots[0] });
    const end = cycle ? spots[0] : spots[n - 1], drawn = path.segments.slice(last - 1);
    path.current = path.base = end;
    path.node = undefined;
    path.along = t => {
      const index = Math.min(drawn.length - 2, Math.floor(t * (drawn.length - 1)));
      if (index < 0) return { at: end, angle: 0 };
      return { at: mix(drawn[index].to, drawn[index + 1].to, t * (drawn.length - 1) - index), angle: angleOf(sub(drawn[index + 1].to, drawn[index].to)) };
    };
    return at;
  }

  /** Draws a line or a bar from the axis to every point of a plot. */
  private bars(spots: readonly Point[], state: State, path: Path): void {
    const back = invert(state.matrix), half = state.barWidth / 2;
    for (const spot of spots) {
      const { x, y } = apply(back, spot), to = (a: number, b: number) => apply(state.matrix, point(a, b));
      switch (state.plot.kind) {
        case "ycomb": path.segments.push({ type: "M", to: to(x, 0) }, { type: "L", to: spot }); break;
        case "xcomb": path.segments.push({ type: "M", to: to(0, y) }, { type: "L", to: spot }); break;
        default: {
          const corners = state.plot.kind === "ybar" ? [to(x - half, 0), to(x + half, 0), to(x + half, y), to(x - half, y)] : [to(0, y - half), to(0, y + half), to(x, y + half), to(x, y - half)];
          path.segments.push({ type: "M", to: corners[0] }, ...corners.slice(1).map(corner => ({ type: "L" as const, to: corner })), { type: "Z", to: corners[0] });
        }
      }
    }
  }

  /** Draws the marks of a plot on top of its line. */
  private plotMarks(spots: readonly Point[], state: State): void {
    const { kind, size, options } = state.mark!, shape = markShape(kind)!;
    // Round ones grow with the lines like any other dot, so the others have to as well.
    const scaled = shape.round || this.lineScale <= 1 ? size : this.dot(size);
    for (const spot of spots) {
      const own = {
        ...forPath({ ...state, styles: new Map(state.styles) }), matrix: translate(spot.x, spot.y), dash: [], startTip: null, endTip: null,
        shortenStart: 0, shortenEnd: 0, draws: true, fills: shape.filled
      };
      this.options(options, own);
      this.paint(shape.paths.flatMap(path => moved(path, multiply(own.matrix, scale(scaled)))), own, []);
    }
  }

  /** Strokes, fills or clips with a finished path, then draws its nodes. */
  private finish(path: Path, state: State, main = false): void {
    // A move nothing was drawn from only matters for how big the picture is.
    const moves = path.segments.filter(segment => segment.type === "M").map(segment => segment.to);
    const segments = path.segments.filter((segment, i, all) => segment.type !== "M" || all[i + 1] !== undefined && all[i + 1].type !== "M");
    for (const segment of path.segments) if (![segment.to, ...(segment.type === "C" ? [segment.c1, segment.c2] : [])].every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) throw new TikzError("算出的位置不是有效的数。");
    this.paint(segments, state, moves, main);
    for (const marks of path.marks) this.plotMarks(marks.spots, marks.state);
    this.elements.push(...path.drawn);
  }

  /** Strokes, fills or clips with the parts of a path; `moves` are the places it goes to. */
  private paint(source: readonly Segment[], state: State, moves: readonly Point[], main = false): void {
    const traced = this.provenance;
    // What draws a path once more belongs to it.
    if (traced && !traced.base) {
      traced.base = { path: source, main, decorated: state.decorate && state.decoration?.kind !== "markings" };
      this.paint(source, state, moves);
      traced.base = undefined;
      return;
    }
    let segments = roundCorners(source);
    const plain = segments, { decoration } = state;
    if (state.decorate && segments.length) {
      if (!decoration?.kind) throw new TikzError("decorate 还需要用 decoration 写明样式。");
      if (decoration.kind === "brace" && segments.some(segment => segment.type === "C")) throw new TikzError("还不支持给曲线加大括号。");
      // A path with marks is not drawn itself unless it is drawn on its own as well.
      if (decoration.kind === "markings") {
        if (state.draws) this.onWarning("decorate 加 markings 只画出记号，不画线本身；要同时画线，把 decorate 改成 postaction={decorate}");
        this.marks(segments, state, decoration);
        segments = [];
      }
      else segments = decorated(segments, decoration);
    }
    if (!state.clips && !state.bounds) segments = this.dots(segments);
    const pad = state.draws ? this.lineWidth(state) / 2 : 0;

    if (state.bounds && segments.length) {
      const box = new Bounds();
      box.addPath(segments);
      Object.assign(this.bounds, { minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: box.maxY });
      this.fixedBounds = true;
    }
    this.cover(state, bounds => { bounds.addPath(segments, pad); if (!state.clips) for (const spot of moves) bounds.add(spot); });

    if (segments.length) {
      this.fill(segments, state, state.evenOdd);
      if (state.draws) this.stroke(segments, state);
    }
    if (state.clips) {
      if (!segments.length) throw new TikzError("\\clip 没有给出范围。");
      this.emit({ type: "clip", path: segments, evenOdd: state.evenOdd });
      this.clips++;
      this.frozen = true;
    }
    for (const options of state.after) {
      const own = forPath({ ...state, styles: new Map(state.styles), startTip: null, endTip: null, shortenStart: 0, shortenEnd: 0 });
      this.options(options, own);
      this.paint(plain, own, []);
    }
  }

  private fill(path: Segment[], state: State, evenOdd: boolean): void {
    const opacity = state.fillOpacity;
    if (state.fills) this.emit({ type: "path", path, fill: { color: state.fill, opacity }, evenOdd });
    if (state.shades) this.emit({ type: "path", path, fill: { color: shadingColor(state.shading), opacity, shading: state.shading }, evenOdd });
    if (state.pattern) this.emit({ type: "path", path, fill: { color: state.patternColor ?? this.color("black"), opacity, pattern: state.pattern }, evenOdd });
  }

  /** Draws the marks of a path, each where it is and turned the way the path goes. */
  private marks(segments: readonly Segment[], state: State, { marks }: Decoration): void {
    const saved = this.state, marking = this.marking;
    // Places count along the whole path, however many parts it has.
    const way = along(segments);
    for (const mark of marks) for (const place of markPlaces(mark, way.length, text => evaluate(this.tex.expand(text), this.em()))) {
      const { spot, angle } = way.at(place);
      this.state = {
        ...forPath({ ...state, styles: new Map(state.styles) }), matrix: multiply(translate(spot.x, spot.y), rotate(angle)),
        startTip: null, endTip: null, shortenStart: 0, shortenEnd: 0, decoration: undefined
      };
      this.marking = true;
      this.tex.open();
      this.run(mark.code);
      this.tex.close();
    }
    this.state = saved;
    this.marking = marking;
  }

  private tip(drawn: DrawnTip, state: State): void {
    const width = this.lineWidth(state);
    const stroke: Stroke = {
      color: state.stroke, width, opacity: state.strokeOpacity, dash: [], cap: drawn.path.length < 4 ? "butt" : "round", join: drawn.outlined ? "miter" : "round", miter: state.miter
    };
    this.emit({
      type: "path", path: drawn.path, evenOdd: false, tip: true,
      ...(drawn.filled ? { fill: { color: state.stroke, opacity: state.strokeOpacity } } : {}), ...(drawn.filled && !drawn.outlined ? {} : { stroke })
    });
    this.cover(state, bounds => bounds.addPath(drawn.path, drawn.filled && !drawn.outlined ? 0 : width / 2));
  }

  private stroke(segments: Segment[], state: State): void {
    const width = this.lineWidth(state);
    const style = (dash: readonly number[], cap = state.cap, join = state.join): Stroke => ({
      color: state.stroke, width, opacity: state.strokeOpacity, dash: dash.map(part => part < 0 ? width : part * this.spacingScale), cap, join, miter: state.miter
    });
    const parts = subpaths(segments), last = parts[parts.length - 1], tips: DrawnTip[] = [];
    // Only the last part of a path gets arrow tips, and only when it is open.
    if (last.length > 1 && last[last.length - 1].type !== "Z") {
      const end = (part: Segment[], kind: ArrowEnd, gap: number): Segment[] => {
        let line = shortenEnd(part, gap), taken = gap;
        for (const tip of tipsOf(kind, state.tip)) {
          const shortened = shortenEnd(part, taken), at = shortened[shortened.length - 1].to;
          const angle = endAngle(shortened);
          const size = drawTip(tip, at, angle, width);
          line = shortenEnd(shortened, size.shorten);
          const back = line[line.length - 1].to;
          // On a curve the tip follows the line it ends, not the direction of the very last point.
          tips.push(distance(back, at) > 1e-3 ? drawTip(tip, at, angleOf(sub(at, back)), width) : size);
          taken += size.length;
        }
        return line;
      };
      let open = end(last, state.endTip, state.shortenEnd);
      if (state.startTip || state.shortenStart) open = reversed(end(reversed(open), state.startTip, state.shortenStart));
      parts[parts.length - 1] = open;
    }
    const path = parts.flat();
    if (state.double) {
      const gap = state.doubleWidth * this.lineScale, outer = style(state.dash);
      this.emit({ type: "path", path, stroke: { ...outer, width: 2 * width + gap }, evenOdd: false });
      this.emit({ type: "path", path, stroke: { ...outer, color: state.double, width: gap }, evenOdd: false });
      this.cover(state, bounds => bounds.addPath(path, width + gap / 2));
    } else this.emit({ type: "path", path, stroke: style(state.dash), evenOdd: false });
    for (const tip of tips) this.tip(tip, state);
  }

  // Nodes

  /** Places a node of a path, `along` it at `position` unless its options say otherwise. */
  private nodeOn(path: Path, spec: NodeSpec, state: State, along: Along, position: number): void {
    const elements = this.elements;
    this.elements = path.drawn;
    this.node(spec, { ...state, styles: new Map(state.styles) }, along, position);
    this.elements = elements;
  }

  private node(spec: NodeSpec, around: State, along: Along, position: number): void {
    const traced = this.provenance;
    if (traced && traced.node === undefined) {
      traced.node = traced.count++;
      this.node(spec, around, along, position);
      traced.node = undefined;
      return;
    }
    const state = forPath(around);
    state.startTip = state.endTip = null;
    state.shortenStart = state.shortenEnd = 0;
    if (spec.coordinate) state.shape = "coordinate";
    const node: NodeState = { name: spec.name, anchor: "center", shift: point(0, 0), own: IDENTITY, sloped: false, labels: [] };
    if (!spec.coordinate) this.every("node", state, node);
    for (const options of spec.options) this.options(options, state, node);
    if (!spec.coordinate) this.every(`${state.shape} node`, state, node);
    if (spec.coordinate) state.shape = "coordinate";
    const on = along(node.pos ?? position);
    const at = node.at ?? (spec.at !== undefined ? apply(around.matrix, this.spot(spec.at, around).local) : on.at);

    const label = spec.coordinate ? undefined : labelBox(spec.text, state.font, {
      base: this.em(), colors: this.colors, width: state.textWidth, align: state.align ?? (state.textWidth === undefined ? "center" : "left")
    });
    const height = label ? Math.max(0, state.textHeight ?? label.height) : 0, depth = label ? Math.max(0, state.textDepth ?? label.depth) : 0;
    const separation = (text: string) => this.length(text, { ...state, font: around.plain });
    let w = label ? label.width / 2 + separation(state.innerX) : 0, h = label ? (height + depth) / 2 + separation(state.innerY) : 0;
    if (state.shape === "circle") w = h = Math.max(Math.hypot(w, h), state.minWidth / 2, state.minHeight / 2);
    else if (state.shape === "ellipse") [w, h] = [Math.max(w * Math.SQRT2, state.minWidth / 2), Math.max(h * Math.SQRT2, state.minHeight / 2)];
    else if (state.shape === "rectangle") [w, h] = [Math.max(w, state.minWidth / 2), Math.max(h, state.minHeight / 2)];
    else if (state.shape === "diamond") [w, h] = [Math.max(w + h * state.aspect, state.minWidth / 2), Math.max(w / state.aspect + h, state.minHeight / 2)];
    else if (state.shape === "regular polygon") w = h = Math.max(Math.SQRT2 * Math.max(w, h) / cosd(180 / state.sides), state.minWidth / 2, state.minHeight / 2);
    // A node without text is a dot as well. Lines end at its border, so the node itself has to be this big.
    if (state.shape === "circle" && label && !label.inks.length) w = h = this.dot(w);
    const outer = label ? this.lineWidth(state) / 2 : 0;
    const shape = new Shape(state.shape, w, h, state.outerX ?? outer, state.outerY ?? outer, (depth - height) / 2, 0.215 * state.font.size, IDENTITY, state.sides, state.borderTurn);

    const anchor = shape.anchor(node.anchor);
    let turn = node.own;
    if (node.sloped) { const angle = ((on.angle % 360) + 360) % 360; turn = multiply(rotate(angle > 90.01 && angle < 269.99 ? angle + 180 : angle), turn); }
    shape.matrix = [
      translate(at.x, at.y), ...(state.fullTransform ? [linear(around.matrix)] : []), translateBy(node.shift), turn, translate(-anchor.x, -anchor.y)
    ].reduce(multiply);
    if (node.name) this.shapes.set(node.name, shape);
    if (!label) { for (const text of node.labels) this.label(text, shape, around); return; }

    const outline = moved(roundCorners(shape.outline(state.round)), shape.matrix);
    if (![shape.center.x, shape.center.y].every(Number.isFinite)) throw new TikzError("算出的位置不是有效的数。");
    this.fill(outline, state, false);
    if (state.draws) this.stroke(outline, state);
    this.cover(state, bounds => bounds.addPath(outline, state.outerX ?? outer));
    if (label.inks.length) {
      const element: LabelElement = {
        type: "label", inks: label.inks, matrix: multiply(shape.matrix, translate(-label.width / 2, shape.base)), opacity: state.textOpacity ?? state.fillOpacity
      };
      this.labels.push({ text: spec.text.trim(), at, bare: !state.fills && !state.draws && !state.pattern && !state.shades, filled: state.fills || state.shades, element });
      this.emit(element);
    }
    for (const text of node.labels) this.label(text, shape, around);
  }

  /** `label=above:text`: a node of its own beside `shape`. */
  private label(source: string, shape: Shape, around: State): void {
    let text = source.trim(), own = "";
    const options = readGroup(text, 0, "[");
    if (options) { own = options.body; text = text.slice(options.end).trim(); }
    const [first, ...rest] = splitTop(text, ":"), place = rest.length ? first.trim() : "above", body = rest.length ? rest.join(":") : text;
    const named = Object.hasOwn(PLACES, place) ? PLACES[place] : undefined;
    const angle = named ? angleOf(named) : place === "center" ? undefined : this.number(place);
    const direction = angle === undefined ? point(0, 0) : polar(angle, 1);
    const facing = angle === undefined ? "center" : COMPASS[(Math.round(angle / 45) % 8 + 12) % 8];
    const edge = shape.at(angle === undefined ? "center" : named && shape.kind !== "coordinate" ? named.of : String(angle));
    const at = add(edge, times(direction, around.labelDistance));
    const state = { ...around, shape: "rectangle" as const, minWidth: 0, minHeight: 0, textWidth: undefined };
    this.node({ coordinate: false, options: [state.styles.get("every label") ?? "", `anchor=${facing}`, own], text: unbrace(body) }, state, () => ({ at, angle: 0 }), 1);
  }
}

const moved = (path: readonly Segment[], matrix: Matrix): Segment[] => path.map(segment => segment.type === "C"
  ? { type: "C", c1: apply(matrix, segment.c1), c2: apply(matrix, segment.c2), to: apply(matrix, segment.to) }
  : { ...segment, to: apply(matrix, segment.to) });

/** How many times as large something is, or nothing when it is not as large every way. */
export function magnification([a, b, c, d]: Matrix): number | null {
  const size = Math.hypot(a, b);
  return Math.abs(size - Math.hypot(c, d)) < 1e-6 * size && Math.abs(a * c + b * d) < 1e-6 * size * size ? size : null;
}

const NODE = /^(node|coordinate)(?![A-Za-z])/;

/** Reads the `node` or `coordinate` operation at `start`. */
export function readNode(text: string, start: number): { spec: NodeSpec; end: number } {
  const coordinate = text.startsWith("coordinate", start), spec: NodeSpec = { coordinate, options: [], text: "" };
  let at = start + (coordinate ? "coordinate" : "node").length;
  for (;;) {
    const next = skipSpace(text, at), group = text[next] === "[" || text[next] === "(" ? readGroup(text, next, text[next] as "[" | "(") : undefined;
    if (group && text[next] === "[") { spec.options.push(group.body); at = group.end; }
    // After a coordinate, a second pair of parentheses is where the path goes next.
    else if (group && spec.name === undefined) { spec.name = group.body.trim().replace(/\s+/g, " "); at = group.end; }
    else if (/^at(?![A-Za-z])/.test(text.slice(next))) {
      const place = readGroup(text, next + 2, "(");
      if (!place) throw new TikzError("节点的 at 后面缺少坐标。");
      spec.at = place.body;
      at = place.end;
    } else if (coordinate) return { spec, end: at };
    else {
      const body = readGroup(text, next, "{");
      if (!body) throw new TikzError("节点缺少写在 { } 里的内容。");
      return { spec: { ...spec, text: body.body }, end: body.end };
    }
  }
}

const plain = (value: number) => Number(value.toFixed(10)).toFixed(10).replace(/\.?0+$/, "") || "0";
const translateBy = ({ x, y }: Point) => translate(x, y);
const pointShape = (at: Point) => new Shape("coordinate", 0, 0, 0, 0, 0, 0, translate(at.x, at.y));
const excerpt = (text: string) => { const line = text.trim().replace(/\s+/g, " "); return line.length > 60 ? `${line.slice(0, 60)}…` : line; };

/** Removes braces and parentheses that enclose the whole text. */
function unwrap(text: string): string {
  const value = unbrace(text);
  const group = value[0] === "(" ? readGroup(value, 0, "(") : undefined;
  return group && group.end === value.length ? group.body : value;
}

function commonTail(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/** Where the statement ends, just past its semicolon. */
function statementEnd(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "{") depth++;
    else if (text[i] === "}") depth--;
    else if (text[i] === ";" && depth <= 0) return i + 1;
  }
  throw new TikzError("这一句末尾少了分号。", undefined, excerpt(text));
}

/** Where the environment whose body starts at `start` ends. */
export function environmentEnd(text: string, start: number, name: string): { start: number; end: number } {
  const marks = new RegExp(`\\\\(begin|end)\\s*\\{${name}\\}`, "g");
  marks.lastIndex = start;
  let depth = 1;
  for (let match = marks.exec(text); match; match = marks.exec(text)) {
    depth += match[1] === "begin" ? 1 : -1;
    if (!depth) return { start: match.index, end: marks.lastIndex };
  }
  throw new TikzError(`\\begin{${name}} 没有对应的 \\end{${name}}。`);
}

/** Carries out `\definecolor` or `\colorlet` and returns where it ends. */
export function defineColor(name: string, text: string, start: number, colors: Map<string, Rgb>): number {
  const parts: string[] = [];
  let at = start;
  while (parts.length < (name === "definecolor" ? 3 : 2)) {
    const group = readGroup(text, at, "{");
    if (!group) throw new TikzError(`\\${name} 不完整。`);
    parts.push(group.body.trim());
    at = group.end;
  }
  const color = name === "definecolor" ? modelColor(parts[1], parts[2]) : findColor(parts[1], colors);
  if (!color) throw new TikzError(`没有颜色“${parts[1]}”。`);
  colors.set(parts[0], color);
  return at;
}
