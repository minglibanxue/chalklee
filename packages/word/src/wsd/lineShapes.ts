import type { Point, Stroke } from "./geometry";

type Project = (point: Point) => Point;

/** Curve records contain knots. A knot's two handles lie along the chord
 * between its neighbours, divided in the ratio of the adjacent lengths. */
export function spline(knots: Point[], closed: boolean) {
  if (knots.length < 3) return knots;
  const end = knots.length - 1, first = knots[0], last = knots[end];
  const points: Point[] = [first, first];
  for (let i = 1; i <= end; i++) {
    if (i === end && !closed) {
      points.push(last, last);
      break;
    }
    const [x, y] = i === end ? first : knots[i];
    const [ax, ay] = knots[i - 1], [bx, by] = i === end ? knots[1] : knots[i + 1];
    const a = Math.hypot(x - ax, y - ay), b = Math.hypot(bx - x, by - y);
    const handle = (t: number): Point => [Math.trunc(x + t * (bx - ax)), Math.trunc(y + t * (by - ay))];
    const k = a + b ? .5 / (a + b) : 0;
    points.push(handle(-a * k), [x, y]);
    if (i === end) points[1] = handle(b * k);
    else points.push(handle(b * k));
  }
  return points;
}

/** A band has one inked edge. The other edge is the return path for the
 * brush, offset on the selected side of the original polyline. */
export function bandEdge(points: Point[], gap: number) {
  if (points.length < 2) throw new RangeError();
  const normals = points.slice(1).map(([x, y], i): Point => {
    const dx = x - points[i][0], dy = y - points[i][1], distance = Math.hypot(dx, dy) || 1;
    return [-dy / distance, dx / distance];
  });
  const edge: Point[] = [];
  for (let i = points.length - 1; i >= 0; i--) {
    const [x, y] = points[i];
    const [ax, ay] = normals[i - 1] ?? normals[0], [bx, by] = normals[i] ?? normals[i - 1];
    const dot = 1 + ax * bx + ay * by;
    const along = Math.abs(gap) * Math.hypot(ax - bx, ay - by) / Math.sqrt(2 * dot);
    const distance = (j: number) => Math.hypot(x - points[j][0], y - points[j][1]);
    if (i && i + 1 < points.length && (dot < 1e-6 || along > Math.min(distance(i - 1), distance(i + 1)))) {
      edge.push([x + gap * bx, y + gap * by], [x + gap * ax, y + gap * ay]);
    } else edge.push([x + (ax + bx) * gap / dot, y + (ay + by) * gap / dot]);
  }
  return edge;
}

/** The anchor is the pelvis. The two chains of each limb bend relative
 * to the preceding joint. Lengths are given for a stature of 2600. */
export function jointFigure(origin: Point, flags: number, height: number, angles: number[], lengths: number[], project: Project) {
  if (height <= 0 || height > 1e7 || !angles.every(Number.isFinite)) throw new RangeError();
  const parent = [0, 1, 2, 2, 4, 2, 6, 0, 8, 0, 10, 9, 11];
  const joints = [origin], directions = [0];
  const scale = (value: number) => Math.trunc(value * height / 2600);
  const offset = ([x, y]: Point, angle: number, length: number): Point =>
    [x + Math.round(Math.sin(angle) * length), y - Math.round(Math.cos(angle) * length)];
  let d = "";
  let head = origin;
  const mode = flags >>> 24 & 3;
  for (let i = 1; i <= parent.length; i++) {
    const p = parent[i - 1], start = joints[p], angle = angles[i - 1] + directions[p];
    const base = i === 3 ? offset(start, directions[p], scale(100)) : start;
    const end = offset(base, angle, scale(lengths[i - 1]));
    joints.push(end);
    directions.push(angle);
    if (i === 3) {
      head = [Math.trunc((base[0] + end[0]) / 2), Math.trunc((base[1] + end[1]) / 2)];
      d += "M" + project(start) + "L" + project(base);
    } else if (i < 4 || i > 11) {
      d += "M" + project(start) + "L" + project(end);
    } else if (i % 2) {
      const root = joints[parent[p - 1]];
      d += "M" + project(root);
      if (!mode) d += "L" + project(start) + "L" + project(end);
      else {
        const bend = mode === 3 ? 1 : mode === 1 ? .7 : .5;
        const near = ([x, y]: Point): Point => [Math.round(x + (start[0] - x) * bend), Math.round(y + (start[1] - y) * bend)];
        if (bend < 1) d += "L" + project(near(root));
        d += "C" + project(start) + " " + project(start) + " " + project(bend === 1 ? end : near(end));
        if (bend < 1) d += "L" + project(end);
      }
    }
  }
  const radius = scale(lengths[2] >> 1), k = .5522847498;
  const p = (x: number, y: number) => project([head[0] + radius * x, head[1] + radius * y]);
  const outline = `M${p(1,0)}C${p(1,k)} ${p(k,1)} ${p(0,1)}C${p(-k,1)} ${p(-1,k)} ${p(-1,0)}`
    + `C${p(-1,-k)} ${p(-k,-1)} ${p(0,-1)}C${p(k,-1)} ${p(1,-k)} ${p(1,0)}Z`;
  return { outline, d };
}

/** A winding stores the radius and the straight leads. The number
 * of lobes is the whole number of diameters between the leads. */
export function winding(ends: Point[], radius: number, lead: number): Stroke {
  if (ends.length !== 2 || !radius || Math.abs(radius) > 1e7 || lead < 0) throw new RangeError();
  const [[x, y], [u, v]] = ends;
  const length = Math.hypot(u - x, v - y), span = Math.trunc(length) - 2*lead;
  const turns = Math.floor(span / Math.abs(2*radius));
  if (turns < 1) return { points: ends, commands: "ML" };
  if (turns > 4096) throw new RangeError();
  const step = Math.trunc(span / turns), h = -Math.trunc(radius * 1.37);
  const cos = (u - x) / length, sin = (v - y) / length;
  const at = (a: number, b = 0): Point => [x + a*cos - b*sin, y + a*sin + b*cos];
  const points: Point[] = lead ? [ends[0], at(lead)] : [ends[0]];
  for (let i = 0; i < turns; i++) {
    const start = lead + i*step;
    points.push(at(start, h), at(start + step, h), at(start + step));
  }
  if (lead) points.push(ends[1]);
  return { points, commands: (lead ? "ML" : "M") + "C  ".repeat(turns) + (lead ? "L" : "") };
}

/** Spring endpoints include the straight leads. A zigzag has two
 * vertices per turn, and a coil has two cubic curves per turn. */
export function spring(ends: Point[], amplitude: number, lead: number, turns: number, coil: boolean): Stroke {
  if (ends.length !== 2 || Math.abs(amplitude) > 1e7 || lead < 0) throw new RangeError();
  const [[x, y], [x2, y2]] = ends;
  const length = Math.hypot(x2 - x, y2 - y);
  const step = Math.trunc((length - 2 * lead) / (2 * turns + (coil ? 3 : 0)));
  if (!turns || step < (coil ? 1 : 2)) {
    return { points: ends, commands: "ML" };
  }
  const cos = (x2 - x) / length, sin = (y2 - y) / length;
  const points: Point[] = [];
  let commands = "";
  function add(command: string, u: number, v = 0) {
    commands += command;
    points.push([x + u * cos - v * sin, y + u * sin + v * cos]);
  }
  add("M", 0);
  if (lead) add("L", lead);
  if (coil) {
    const a = amplitude * 1.37;
    let u = lead + 3 * step;
    add("C", lead, a); add(" ", u, a); add(" ", u);
    for (let i = 0; i < turns; i++) {
      add("C", u, -a / 2); add(" ", u - step, -a / 2); add(" ", u - step);
      add("C", u - step, a); add(" ", u + 2 * step, a); add(" ", u + 2 * step);
      u += 2 * step;
    }
  } else {
    for (let i = 0; i < 2 * turns; i++) {
      const lower = (i % 2 === 0) === !!lead;
      add("L", lead + Math.trunc(step / 2) + step * i, lower ? amplitude : -amplitude);
    }
    if (lead) add("L", length - lead);
  }
  add("L", length);
  return { points, commands };
}

function direction(a: Point, b: Point) {
  const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
  return { x: dx / length, y: dy / length, length };
}

/** Offset both sides of a tube before transforming the path. A bend
 * has different inner and outer radii but shares one center. */
export function bentLine(vertices: Point[], width: number, radius: number): Stroke {
  const axis = vertices.filter(([x, y], i) => !i || vertices[i - 1][0] !== x || vertices[i - 1][1] !== y);
  if (axis.length < 2 || Math.max(Math.abs(width), Math.abs(radius)) > 1e7) throw new RangeError();
  const points: Point[] = [];
  let commands = "";
  function side(line: Point[], offset: number, start: string) {
    function add(command: string, p: Point, dir: ReturnType<typeof direction>, along: number) {
      points.push([p[0] + along * dir.x - offset * dir.y, p[1] + along * dir.y + offset * dir.x]);
      commands += command;
    }
    const end = line.length - 1;
    add(start, line[0], direction(line[0], line[1]), 0);
    for (let i = 1; i < end; i++) {
      const p = line[i], a = direction(line[i - 1], p), b = direction(p, line[i + 1]);
      const turn = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
      const tan = Math.tan(Math.abs(turn) / 2);
      if (tan < .0001 || tan > 1000) { add("L", p, a, 0); continue; }
      const r = Math.min(radius, a.length / (2 * tan), b.length / (2 * tan));
      const effective = r - Math.sign(turn) * offset;
      if (effective <= 0 || !radius) {
        add("L", p, a, -Math.sign(turn) * offset * tan);
        continue;
      }
      const distance = r * tan, k = 4 / 3 * Math.tan(Math.abs(turn) / 4) * effective;
      add("L", p, a, -distance);
      add("C", p, a, -distance + k);
      add(" ", p, b, distance - k);
      add(" ", p, b, distance);
    }
    add("L", line[end], direction(line[end - 1], line[end]), 0);
  }
  const half = Math.abs(width) / 2;
  side(axis, half, "M");
  if (half) side(axis.reverse(), half, "L");
  return { points, commands, closed: !!half };
}

/** A junction inside a horizontal or vertical run is a crossover.
 * Two quarter circles bridge the other wire. A bend or a short
 * segment has no room for the bridge and stays a straight join. */
export function crossoverPath(knots: Point[], reserve: (count: number) => void): Stroke {
  if (knots.length < 2) throw new RangeError();
  const points: Point[] = [knots[0]];
  let commands = "M";
  const radius = 400, handle = 221;
  for (let i = 1; i < knots.length; i++) {
    const [x, y] = knots[i], before = knots[i-1], next = knots[i+1];
    const vertical = next && before[0] === next[0];
    const axis = vertical ? 1 : 0;
    if (!next || (!vertical && before[1] !== next[1]) ||
        Math.abs(before[axis] - knots[i][axis]) <= radius || Math.abs(next[axis] - knots[i][axis]) <= radius) {
      points.push(knots[i]); commands += "L";
      continue;
    }
    reserve(6);
    const direction = before[axis] < next[axis] ? 1 : -1;
    const at = (along: number, side: number): Point => vertical
      ? [x + side, y + direction * along] : [x + direction * along, y - side];
    points.push(at(-radius, 0), at(-radius, handle), at(-handle, radius), at(0, radius),
      at(handle, radius), at(radius, handle), at(radius, 0));
    commands += "LC  C  ";
  }
  return { points, commands };
}

/** Flowchart connectors keep two terminals even when the route has
 * several bends. Each saved intermediate value changes just one axis. */
export function linkPath(terminals: Point[], curved: boolean, route: number, coordinates: number[]) {
  if (terminals.length !== 2) throw new RangeError();
  const [start, end] = terminals, bends: Point[] = [];
  let [x, y] = start;
  if (route) {
    let vertical = !!(route & (coordinates.length ? 0x10 : 0x80));
    for (const value of coordinates) {
      if (vertical) y = value;
      else x = value;
      bends.push([x, y]);
      vertical = !vertical;
    }
    bends.push(vertical ? [x, end[1]] : [end[0], y]);
  }
  if (!curved || !bends.length) return { points: [start, ...bends, end], commands: "M" + "L".repeat(bends.length + 1) };
  // Adjacent curves meet halfway between elbows with a common tangent.
  const handle = ([x, y]: Point, [u, v]: Point): Point =>
    [x + Math.trunc(.55 * (u - x)), y + Math.trunc(.55 * (v - y))];
  const points: Point[] = [start];
  for (let i = 0; i < bends.length; i++) {
    const [x, y] = bends[i], next = bends[i + 1];
    const to: Point = next ? [Math.trunc((x + next[0]) / 2), Math.trunc((y + next[1]) / 2)] : end;
    points.push(handle(points.at(-1)!, bends[i]), handle(to, bends[i]), to);
  }
  return { points, commands: "M" + "C  ".repeat(bends.length) };
}
