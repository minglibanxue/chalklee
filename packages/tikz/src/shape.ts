import { TikzError } from "./error";
import { angleOf, apply, arcCurves, invert, linear, mix, point, polar, type Matrix, type Point, type Segment } from "./geometry";
import { cosd } from "./math";

export type ShapeKind = "coordinate" | "rectangle" | "circle" | "ellipse" | "diamond" | "regular polygon";

const ANCHORS: Record<string, readonly [number, number]> = {
  center: [0, 0], north: [0, 1], south: [0, -1], east: [1, 0], west: [-1, 0],
  "north east": [1, 1], "north west": [-1, 1], "south east": [1, -1], "south west": [-1, -1]
};

/** A placed node: what its name, anchors and border refer to. Its own frame has the center at the origin. */
export class Shape {
  constructor(
    readonly kind: ShapeKind,
    /** Half its width and height, up to the border line. */
    readonly halfWidth: number, readonly halfHeight: number,
    /** How far anchors stay outside that. */
    readonly outerX: number, readonly outerY: number,
    /** Height of the text's baseline above the center. */
    readonly base: number,
    /** How high above the baseline the middle of a letter is. */
    readonly mid: number,
    public matrix: Matrix,
    /** How many sides a regular polygon has and how far it is turned. Its half width is the radius of its corners. */
    private readonly sides = 0, private readonly turned = 0
  ) {}

  /** The corners of a shape with straight sides, as many times the size of the shape itself as `grow` says. */
  private corners(grow = 1): Point[] {
    const { halfWidth: w, halfHeight: h, sides } = this;
    if (this.kind === "diamond") return [point(w, 0), point(0, h), point(-w, 0), point(0, -h)].map(({ x, y }) => point(x * grow, y * grow));
    // One corner is on top, or one side when their number is even.
    const first = 90 - (sides % 2 ? 0 : 180 / sides) + this.turned;
    return Array.from({ length: sides }, (_, i) => polar(first + i * 360 / sides, w * grow));
  }

  private get rx() { return this.halfWidth + this.outerX; }
  private get ry() { return this.halfHeight + this.outerY; }

  /** An anchor such as `north east`, `base west` or an angle, in the node's own frame. */
  anchor(name: string): Point {
    const line = /^(base|mid)(?: (east|west))?$/.exec(name);
    const numbered = /^(corner|side) (\d+)$/.exec(name);
    if (numbered && this.kind === "regular polygon") {
      const i = Number(numbered[2]) - 1, corners = this.corners(this.outside());
      if (corners[i]) return numbered[1] === "corner" ? corners[i] : mix(corners[i], corners[(i + 1) % corners.length], 0.5);
    }
    if (this.kind === "coordinate") {
      if (Object.hasOwn(ANCHORS, name) || line || /^-?[\d.]+$/.test(name)) return point(0, 0);
    } else if (line) {
      const y = this.base + (line[1] === "mid" ? this.mid : 0), side = line[2] === "east" ? 1 : line[2] === "west" ? -1 : 0;
      const reach = this.kind === "rectangle" ? this.rx : this.rx * Math.sqrt(Math.max(0, 1 - (y / this.ry) ** 2));
      return point(side * reach, y);
    } else if (Object.hasOwn(ANCHORS, name) && (this.kind === "diamond" || this.kind === "regular polygon")) {
      const [x, y] = ANCHORS[name];
      return this.kind === "diamond" && x && y ? point(x * this.rx / 2, y * this.ry / 2) : this.edge(point(x, y));
    } else if (Object.hasOwn(ANCHORS, name)) {
      const [x, y] = ANCHORS[name], k = this.kind !== "rectangle" && x && y ? Math.SQRT1_2 : 1;
      return point(x * this.rx * k, y * this.ry * k);
    } else if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(name)) return this.edge(polar(Number(name), 1));
    throw new TikzError(`节点没有“${name}”这个位置。`);
  }

  /** Where the ray from the center in `direction` leaves the node, in its own frame. */
  private edge({ x, y }: Point): Point {
    if (this.kind === "coordinate" || Math.hypot(x, y) < 1e-9) return point(0, 0);
    if (this.kind === "diamond") { const k = 1 / (Math.abs(x) / this.rx + Math.abs(y) / this.ry); return point(x * k, y * k); }
    if (this.kind === "regular polygon") {
      const inner = this.halfWidth * this.outside() * Math.cos(Math.PI / this.sides), part = 360 / this.sides;
      // How far the direction is from the middle of the side it meets.
      const off = angleOf(point(x, y)) - this.turned - (this.sides % 2 ? 90 + part / 2 : 90), turn = off - Math.round(off / part) * part;
      return polar(angleOf(point(x, y)), inner / cosd(turn));
    }
    const k = this.kind === "rectangle"
      ? Math.min(x ? this.rx / Math.abs(x) : Infinity, y ? this.ry / Math.abs(y) : Infinity)
      : 1 / Math.hypot(x / this.rx, y / this.ry);
    return point(x * k, y * k);
  }

  /** How many times the size of a regular polygon its anchors are at. */
  private outside(): number { return 1 + this.outerX / (this.halfWidth * Math.cos(Math.PI / this.sides) || 1); }

  get center(): Point { return apply(this.matrix, point(0, 0)); }
  at(name: string): Point { return apply(this.matrix, this.anchor(name)); }
  /** Where a line from the center towards `target` starts. */
  border(target: Point): Point {
    const center = this.center;
    return apply(this.matrix, this.edge(apply(linear(invert(this.matrix)), point(target.x - center.x, target.y - center.y))));
  }

  /** The border line, in the node's own frame. */
  outline(round: number): Segment[] {
    const { halfWidth: w, halfHeight: h } = this;
    if (this.kind === "coordinate") return [];
    if (this.kind === "rectangle") {
      return [
        { type: "M", to: point(-w, -h) }, { type: "L", to: point(w, -h), round }, { type: "L", to: point(w, h), round },
        { type: "L", to: point(-w, h), round }, { type: "Z", to: point(-w, -h), round }
      ];
    }
    if (this.kind === "diamond" || this.kind === "regular polygon") {
      // The border of a diamond is drawn a little inside its anchors, measured from TikZ's output.
      const inset = (Math.SQRT2 - 1), corners = this.kind === "diamond"
        ? this.corners().map(({ x, y }) => point(x - Math.sign(x) * inset * this.outerX, y - Math.sign(y) * inset * this.outerY)) : this.corners();
      return [{ type: "M", to: corners[0] }, ...corners.slice(1).map(to => ({ type: "L" as const, to, round })), { type: "Z", to: corners[0], round }];
    }
    return [{ type: "M", to: point(w, 0) }, ...arcCurves(point(0, 0), w, h, 0, 360).map(curve => ({ type: "C" as const, ...curve })), { type: "Z", to: point(w, 0) }];
  }
}
