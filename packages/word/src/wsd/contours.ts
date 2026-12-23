import { type Binary, type Matrix, readMatrix } from "./binary";
import { apply, compose, identity, localPaint, pathBounds, pathData, threePointArc, type Point, type Stroke } from "./geometry";
import type { StyleReader } from "./styleReader";
import { bandEdge, bentLine, spline, spring, winding } from "./lineShapes";

const line = (points: Point[], closed = false): Stroke =>
  ({ points, commands: "M" + "L".repeat(points.length - 1), closed });
function cubic(points: Point[]): Stroke {
  if (points.length < 4 || points.length % 3 !== 1) throw new RangeError();
  return { points, commands: "M" + "C  ".repeat((points.length - 1) / 3) };
}

/** Angles are measured clockwise from twelve o'clock. Retain the exact
 * endpoints used by neighbouring segments and divide at quarter turns. */
function arc([a,,b]: Point[], forward: number, r: number, start: number, end: number, x: number, y: number) {
  if (!b || !Number.isFinite(start + end + r) || r < 0 || r > 1e7) throw new RangeError();
  if (!r) return line([a,b]);
  const quarter = Math.PI / 2, turn = 4 * quarter, sign = forward ? 1 : -1;
  let remaining = ((end - start) * sign % turn + turn) % turn;
  if (a[0] === b[0] && a[1] === b[1]) remaining = turn;
  // Single precision storage can place a right angle just past a quadrant.
  const nearest = Math.round(remaining / quarter) * quarter;
  if (Math.abs(remaining - nearest) < 1e-6) remaining = nearest;
  if (remaining < 1e-6) return line([a,b]);
  const points = [a];
  for (let i = 0; remaining > 0 && i < 4; i++) {
    const last = remaining <= quarter + 1e-6 || i === 3;
    const delta = sign * (last ? remaining : quarter);
    const t = start + delta, length = r * 4/3 * Math.tan(delta / 4);
    const [px, py] = points[points.length - 1];
    const q: Point = last ? b : [x + r * Math.sin(t), y - r * Math.cos(t)];
    points.push([px + length * Math.cos(start), py + length * Math.sin(start)],
      [q[0] - length * Math.cos(t), q[1] - length * Math.sin(t)], q);
    remaining -= Math.abs(delta);
    start = t;
  }
  return cubic(points);
}

interface Box { a: Point; b: Point; radius: number; ellipse: boolean; perspective?: boolean }

function curvedSurface(pts: Point[], gap: number): [Stroke, number] {
  const circle = threePointArc(pts);
  if (!circle) return [line(pts.concat(bandEdge(pts, gap)), true), pts.length];
  const { cx, cy, radius, from, to, sign } = circle;
  const front = arc(pts, sign > 0 ? 1 : 0, radius, from, to, cx, cy);
  const r = Math.max(0, radius + gap);
  const back = arc(pts.map(([u,v]) => [cx + (u-cx)*r/radius, cy + (v-cy)*r/radius] as Point).reverse(),
    sign < 0 ? 1 : 0, r, to, from, cx, cy);
  return [{ points: front.points.concat(back.points), commands: front.commands + "L" + back.commands.slice(1),
    closed: true }, front.points.length];
}

/** Construct a contour even for a primitive. It may be a hole, have a
 * sheared transform, or carry two different half-ellipse strokes. */
function boxPath({ a: [x,y], b: [u,v], radius, ellipse }: Box): Stroke {
  const cx = (x + u) / 2, cy = (y + v) / 2;
  const k = 4 * (Math.SQRT2 - 1) / 3;
  if (ellipse) {
    const dx = k * (u - cx), dy = k * (v - cy);
    return cubic([[x,cy], [x,cy-dy], [cx-dx,y], [cx,y], [cx+dx,y], [u,cy-dy], [u,cy],
      [u,cy+dy], [cx+dx,v], [cx,v], [cx-dx,v], [x,cy+dy], [x,cy]]);
  }
  const l = Math.min(x,u), r = Math.max(x,u), t = Math.min(y,v), b = Math.max(y,v);
  if (!radius) return line([[l,t],[r,t],[r,b],[l,b]], true);
  const rx = Math.min(radius, r-cx), ry = Math.min(radius, b-cy);
  const dx = (1-k)*rx, dy = (1-k)*ry;
  return { commands: "M" + "LC  ".repeat(4), closed: true, points: [
    [l+rx,t], [r-rx,t], [r-dx,t], [r,t+dy], [r,t+ry], [r,b-ry], [r,b-dy], [r-dx,b], [r-rx,b],
    [l+rx,b], [l+dx,b], [l,b-dy], [l,b-ry], [l,t+ry], [l,t+dy], [l+dx,t], [l+rx,t]
  ] };
}

function boxSvg(box: Box, m: Matrix) {
  const [x,y] = apply(m, box.a), [u,v] = apply(m, box.b);
  const w = Math.abs(u-x), h = Math.abs(v-y), cx = (x+u)/2, cy = (y+v)/2;
  if (box.ellipse) return w === h ? `<circle cx="${cx}" cy="${cy}" r="${w/2}"/>`
    : `<ellipse cx="${cx}" cy="${cy}" rx="${w/2}" ry="${h/2}"/>`;
  const rx = box.radius * Math.abs(m[0]), ry = box.radius * Math.abs(m[3]);
  return `<rect x="${Math.min(x,u)}" y="${Math.min(y,v)}" width="${w}" height="${h}" rx="${rx}" ry="${ry}"/>`;
}

interface Reader {
  take(count: number): number;
  points(): Point[];
  charge(count: number): void;
}

/** A compound path has a shared transform after its last contour. In a
 * regular path each segment stores its transform before the geometry. */
function readPaths(data: Binary, flags: number, closed: boolean, reader: Reader) {
  const { take, points, charge } = reader;
  const byte = () => data.byte(take(1)), word = () => data.word(take(2));
  const int = () => data.int(take(4)), float = () => data.float(take(4));
  const compound = !!(flags & 8);
  // The path itself selects the short forms. Bit 1 stores a single
  // segment directly, bit 0 a single list with its segment count.
  const compact = flags & 3;
  const version = data.int(8);
  // Only serialized lists carry this trailing role, even for one list
  // containing one segment. Directly embedded segments have no list.
  const listRole = !(compact & 2) && version >= 0x0106070b && version < 0x01070612;
  const count = compact ? 1 : word();
  if (!count || count > 4096) throw new RangeError();
  const paths: Stroke[] = [];
  let pathMatrix = identity, primitive: Box | undefined, edge = 0;
  for (let j = 0; j < count; j++) {
    const segments = compact & 2 ? 1 : int();
    if (segments < 1 || segments > 4096) throw new RangeError();
    const single = count === 1 && segments === 1;
    for (let i = 0; i < segments; i++) {
      charge(1);
      const kind = word();
      const local = compound ? identity : readMatrix(data, take);
      if (single) pathMatrix = local;
      let path: Stroke | undefined;
      let box: Box | undefined;
      if (kind === 0x4284 || kind === 0x4286 || kind === 0x4087) {
        const circle = kind === 0x4284, star = kind === 0x4087;
        const vertices = circle ? word() : byte();
        const r = circle ? float() : 0;
        const x = circle ? float() : int(), y = circle ? float() : int();
        const angle = float(), radius = circle ? r : int();
        if (!Number.isFinite(x+y+radius+angle) || radius <= 0 || radius > 1e6) throw new RangeError();
        if (circle) box = { a: [x-radius,y-radius], b: [x+radius,y+radius], ellipse: true, radius: 0 };
        else {
          if (star) take(4);
          const inner = star ? int() : 0;
          // A regular polygon's count includes the repeated closing point.
          const n = star ? vertices * 2 : vertices - 1;
          if (n < (star ? 6 : 3) || n > (star ? 256 : 128)) throw new RangeError();
          const first = angle + (star ? -Math.PI / 2 : Math.PI / n);
          path = line(Array.from({ length: n }, (_, k): Point => {
            const length = star && k % 2 ? inner : radius, t = first + 2 * k * Math.PI / n;
            return [x + length*Math.cos(t), y + length*Math.sin(t)];
          }), true);
        }
      } else {
        const circular = kind === 0x4306 || kind === 0x4307 || kind === 0x4282 || kind === 0x42c1;
        const pts = circular && version < 0x0107010e ? [] : points();
        if (circular) {
          const forward = int(), radius = float(), start = float(), end = float(), x = int(), y = int();
          const angle = (a: number) => version < 0x02000735 ? (a % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) : a;
          if (version < 0x0107010e) {
            // The point list was implicit. The middle point is a
            // control handle; only the two ends enter the cubic path.
            const at = (a: number): Point => [Math.round(x + radius * Math.sin(a)), Math.round(y - radius * Math.cos(a))];
            pts.push(at(start), [x, y], at(end));
          }
          path = arc(pts, forward, radius, angle(start), angle(end), x, y);
        } else if (kind === 0x410d) {
          path = winding(pts, int(), int());
        } else if (kind === 0x410b || kind === 0x410c) {
          path = spring(pts, int(), int(), byte(), kind === 0x410c);
        } else if (kind === 0x4488 || kind === 0x4489 || kind === 0x4705) {
          path = bentLine(pts, kind === 0x4705 ? 0 : int(), kind === 0x4488 ? 0 : Math.abs(int()));
        } else if (kind === 0x4283 || kind === 0x4281 || kind === 0x4285 || kind === 0x4a8a || kind === 0xc081 || kind === 0xd083) {
          if (pts.length < 2) throw new RangeError();
          box = { a: pts[0], b: pts[1], radius: kind === 0x4283 ? Math.abs(int()) : 0,
            ellipse: kind === 0x4285 || kind === 0x4a8a, perspective: kind === 0x4a8a };
          if (kind === 0x4283) take(12);
          else if (kind === 0x4281 || kind === 0xd083) take(5);
        } else if (kind === 0x480f) {
          const [surface, n] = curvedSurface(pts, word() * (byte() ? -1 : 1));
          if (single) edge = n;
          path = surface;
        } else if (kind === 0x4c0e) {
          const border = bandEdge(pts, word() * (byte() ? -1 : 1));
          if (single) edge = pts.length;
          path = line(pts.concat(border), true);
        } else if (kind === 0x4708 && pts.length >= 3) {
          path = cubic(spline(pts, closed && segments === 1));
        } else if (kind === 0x4703 && pts.length > 1) path = cubic(pts);
        else if (kind >= 0x4701 && kind <= 0x4704 || kind === 0x4708) path = line(pts);
        else throw new RangeError();
      }
      if (box) {
        path = boxPath(box);
        if (single) primitive = box;
      }
      if (!path) throw new RangeError();
      if (kind < 0x4701 || kind >= 0x4705) charge(path.points.length);
      if (!compound && !single) path.points = path.points.map(p => apply(local, p));
      if (i) path.connected = true;
      if (closed && i + 1 === segments && (segments > 1 || path.points.length > 2)) path.closed = true;
      paths.push(path);
    }
    if (listRole) take(2);
  }
  if (compound) pathMatrix = readMatrix(data, take);
  return { paths, pathMatrix, primitive, edge };
}

/** Earlier action tracks can hold contour lists with the same segment
 * encoding as a single open path. Never add these to the visible ink. */
export function readMotionPath(reader: StyleReader, budget: { left: number }) {
  const { data } = reader;
  if (data.int(reader.pos) === 0) { reader.take(4); return; }
  const charge = (n: number) => {
    if ((budget.left -= n) < 0) throw new RangeError();
  };
  readPaths(data, 1, false, {
    charge, take: n => reader.take(n),
    points: () => {
      const count = reader.word();
      if (!count || count * 8 > reader.limit - reader.pos) throw new RangeError();
      charge(count);
      return Array.from({ length: count }, (): Point => [reader.int(), reader.int()]);
    }
  });
}

export function readContours(data: Binary, at: number, flags: number, parent: Matrix, reader: Reader) {
  const { paths, pathMatrix, primitive, edge } = readPaths(data, flags, !!(data.word(at + 2) & 0x1000), reader);
  const m = compose(parent, pathMatrix);
  // The pen operates in canvas units, after the geometry transform.
  // Baking scale and shear into vertices also keeps dash lengths and
  // arrow heads independent of the direction of a segment.
  const [a,b,c,d] = m;
  const pen = at + data.shapeHeaderBytes;
  const scaled = !!data.int(pen) && (Math.abs(a*a+b*b-1) > 1e-6 ||
    Math.abs(c*c+d*d-1) > 1e-6 || Math.abs(a*c+b*d) > 1e-6);
  if (scaled) for (const path of paths) path.points = path.points.map(p => apply(m, p));
  const transform = scaled ? identity : m;
  const bounds = pathBounds(paths, transform);
  const shape = primitive && (!scaled || !b && !c) ? boxSvg(primitive, scaled ? m : identity)
    : `<path d="${paths.map(pathData).join("")}" fill-rule="evenodd"/>`;
  let outline = "";
  if (edge) outline = `<path d="${pathData({ points: paths[0].points.slice(0,edge), commands: paths[0].commands })}"/>`;
  if (primitive?.perspective && data.byte(pen + 4)) {
    const pts = paths[0].points;
    outline = `<path d="${pathData(cubic(pts.slice(0,7)))}"/><path stroke-dasharray="none" d="${pathData(cubic(pts.slice(6)))}"/>`;
  }
  const brushMatrix = (brush: Matrix) => scaled ? compose(parent, brush) : localPaint(pathMatrix, brush);
  return { shape, paths, transform, brushMatrix, bounds, outline };
}
