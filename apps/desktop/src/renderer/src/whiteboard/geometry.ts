import type {
  WhiteboardEraserMode,
  WhiteboardItem,
  WhiteboardShapeItem,
  WhiteboardShapeKind,
  WhiteboardStrokeItem,
  WhiteboardStrokePoint
} from "../../../shared/whiteboard/types";
import { sectorArc, shapeCorners, shapeSides } from "./figures/flatShapes";
import { solidParts } from "./figures/solids";

export interface RectBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Toolbar zoom keeps a visible question origin in place. Away from it, zoom around the visible writing. */
export function whiteboardZoomPivot(
  view: { width: number; height: number },
  viewport: { x: number; y: number; zoom: number },
  question: { x: number; y: number } | null,
  items: readonly WhiteboardItem[]
) {
  const { x, y, zoom } = viewport;
  if (question) {
    const left = x + question.x * zoom, top = y + question.y * zoom;
    if (left >= 0 && left < view.width && top >= 0 && top < view.height) return { x: left, y: top };
  }
  const visible = { minX: -x / zoom, minY: -y / zoom, maxX: (view.width - x) / zoom, maxY: (view.height - y) / zoom };
  let bounds: RectBounds | null = null;
  for (const item of items) {
    const box = itemBounds(item);
    if (rectsIntersect(visible, box)) bounds = bounds ? unionRects(bounds, box) : box;
  }
  if (!bounds) return { x: view.width / 2, y: view.height / 2 };
  return {
    x: x + (Math.max(bounds.minX, visible.minX) + Math.min(bounds.maxX, visible.maxX)) * zoom / 2,
    y: y + (Math.max(bounds.minY, visible.minY) + Math.min(bounds.maxY, visible.maxY)) * zoom / 2
  };
}

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(bx - ax, by - ay);

/** Snaps a line endpoint to the nearest angle multiple (default 15 deg: 0, 15, 30, 45, 60, 90...). */
export function snapLineEndpoint(
  origin: [number, number],
  target: [number, number],
  stepDegrees = 15
): [number, number] {
  const dx = target[0] - origin[0];
  const dy = target[1] - origin[1];
  const length = Math.hypot(dx, dy);
  if (length < 1e-4) return target;
  const stepRad = (stepDegrees * Math.PI) / 180;
  const snapped = Math.round(Math.atan2(dy, dx) / stepRad) * stepRad;
  return [origin[0] + Math.cos(snapped) * length, origin[1] + Math.sin(snapped) * length];
}

function pointToSegmentDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return dist(px, py, ax, ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return dist(px, py, ax + t * dx, ay + t * dy);
}

/** Builds a tapered polygon outline from stroke samples so mouse and pen input feel smooth and natural. */
export function buildStrokeOutline(points: readonly WhiteboardStrokePoint[], baseWidth: number): Array<[number, number]> {
  if (!points.length) return [];
  if (points.length === 1) {
    const [x, y] = points[0];
    const r = Math.max(0.8, baseWidth * 0.5);
    const circle: Array<[number, number]> = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      circle.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
    }
    return circle;
  }

  // Two light smoothing passes keep hand-drawn curves fluid while anchoring both ends.
  const smoothPass = (src: readonly WhiteboardStrokePoint[]): WhiteboardStrokePoint[] => {
    if (src.length <= 2) return [...src];
    const out: WhiteboardStrokePoint[] = [src[0]];
    for (let i = 1; i < src.length - 1; i++) {
      const prev = src[i - 1], curr = src[i], next = src[i + 1];
      const x = prev[0] * 0.22 + curr[0] * 0.56 + next[0] * 0.22;
      const y = prev[1] * 0.22 + curr[1] * 0.56 + next[1] * 0.22;
      const p = curr[2];
      out.push(p === undefined ? [x, y] : [x, y, p]);
    }
    out.push(src[src.length - 1]);
    return out;
  };
  const smoothed = points.length >= 5 ? smoothPass(smoothPass(points)) : smoothPass(points);

  const left: Array<[number, number]> = [];
  const right: Array<[number, number]> = [];
  let prevRadius = baseWidth * 0.46;

  for (let i = 0; i < smoothed.length; i++) {
    const curr = smoothed[i];
    const prev = smoothed[Math.max(0, i - 1)];
    const next = smoothed[Math.min(smoothed.length - 1, i + 1)];
    let tx = next[0] - prev[0];
    let ty = next[1] - prev[1];
    const tLen = Math.hypot(tx, ty);
    if (tLen < 1e-4) { tx = 1; ty = 0; }
    else { tx /= tLen; ty /= tLen; }
    const nx = -ty, ny = tx;

    const step = i === 0 ? 0 : dist(prev[0], prev[1], curr[0], curr[1]);
    const hasRealPressure = curr[2] !== undefined && curr[2] > 0 && curr[2] !== 0.5;
    // Faster strokes thin gently; explicit stylus pressure takes precedence when reported.
    const velocityFactor = Math.max(0.68, Math.min(1.1, 1.06 - step / 58));
    const pressureFactor = hasRealPressure ? 0.42 + curr[2]! * 0.96 : velocityFactor;
    const endTaper = i === 0 || i === smoothed.length - 1 ? 0.72 : i === 1 || i === smoothed.length - 2 ? 0.88 : 1;
    const targetRadius = Math.max(0.65, baseWidth * 0.5 * pressureFactor * endTaper);
    const radius = prevRadius * 0.62 + targetRadius * 0.38;
    prevRadius = radius;

    left.push([curr[0] + nx * radius, curr[1] + ny * radius]);
    right.push([curr[0] - nx * radius, curr[1] - ny * radius]);
  }

  return [...left, ...right.reverse()];
}

/** Snaps a highlighter stroke to a clean straight bar, aligning near-horizontal or near-vertical lines within 6 degrees. */
export function straightenHighlighterEndpoints(
  origin: [number, number],
  target: [number, number],
  stepDegrees?: number
): [number, number] {
  if (stepDegrees) return snapLineEndpoint(origin, target, stepDegrees);
  const dx = target[0] - origin[0], dy = target[1] - origin[1];
  if (Math.hypot(dx, dy) < 12) return target;
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (Math.abs(deg) < 6 || Math.abs(Math.abs(deg) - 180) < 6) return [target[0], origin[1]];
  if (Math.abs(Math.abs(deg) - 90) < 6) return [origin[0], target[1]];
  return target;
}

function rdpSimplify(points: Array<[number, number]>, epsilon: number): Array<[number, number]> {
  if (points.length <= 2) return points;
  let maxDist = 0, index = 0;
  const first = points[0], last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = pointToSegmentDist(points[i][0], points[i][1], first[0], first[1], last[0], last[1]);
    if (d > maxDist) { maxDist = d; index = i; }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, index + 1), epsilon);
    const right = rdpSimplify(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

export interface RecognizedShape {
  shapeType: WhiteboardShapeKind;
  points: Array<[number, number]>;
}

/**
 * Recognizes a clean geometric shape when the teacher pauses at the end of a pen stroke:
 * line, circle, ellipse, triangle, or axis-aligned rectangle.
 */
export function recognizeHeldShape(rawPoints: readonly WhiteboardStrokePoint[]): RecognizedShape | null {
  if (rawPoints.length < 4) return null;
  const pts: Array<[number, number]> = rawPoints.map(p => [p[0], p[1]]);

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let pathLength = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (i > 0) pathLength += dist(pts[i - 1][0], pts[i - 1][1], x, y);
  }
  const width = maxX - minX, height = maxY - minY;
  const diag = Math.hypot(width, height);
  if (diag < 24 || pathLength < 24) return null;

  const start = pts[0], end = pts[pts.length - 1];
  const endGap = dist(start[0], start[1], end[0], end[1]);

  // 1. Straight line check (open stroke with low perpendicular deviation).
  if (endGap >= 24 && pathLength <= endGap * 1.25) {
    let maxDev = 0;
    for (const [x, y] of pts) {
      const d = pointToSegmentDist(x, y, start[0], start[1], end[0], end[1]);
      if (d > maxDev) maxDev = d;
    }
    if (maxDev / endGap <= 0.075) {
      // Snap near-horizontal or near-vertical lines within 4 degrees.
      const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
      const deg = (angle * 180) / Math.PI;
      const snappedEnd: [number, number] =
        Math.abs(deg) < 4 || Math.abs(Math.abs(deg) - 180) < 4 ? [end[0], start[1]]
        : Math.abs(Math.abs(deg) - 90) < 4 ? [start[0], end[1]]
        : end;
      return { shapeType: "line", points: [start, snappedEnd] };
    }
  }

  // 2. Closed shape checks: require end point reasonably close to start point.
  if (endGap > Math.max(36, diag * 0.34) || width < 16 || height < 16) return null;

  // Polygon simplification (treat as closed loop).
  const closed = [...pts, start];
  const simplified = rdpSimplify(closed, Math.max(8, diag * 0.06));
  const vertices = simplified.length > 1 && dist(simplified[0][0], simplified[0][1], simplified[simplified.length - 1][0], simplified[simplified.length - 1][1]) < diag * 0.14
    ? simplified.slice(0, -1)
    : simplified;

  // 2a. Triangle (3 distinct vertices with reasonable perimeter coverage).
  if (vertices.length === 3) {
    return { shapeType: "triangle", points: vertices };
  }

  // 2b. Rectangle (4 vertices whose interior angles are near 90 deg, or close to bounding box).
  if (vertices.length === 4) {
    let rightAngles = 0;
    for (let i = 0; i < 4; i++) {
      const p0 = vertices[(i + 3) % 4], p1 = vertices[i], p2 = vertices[(i + 1) % 4];
      const v1x = p0[0] - p1[0], v1y = p0[1] - p1[1];
      const v2x = p2[0] - p1[0], v2y = p2[1] - p1[1];
      const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
      if (l1 > 10 && l2 > 10) {
        const cos = Math.abs((v1x * v2x + v1y * v2y) / (l1 * l2));
        if (cos < 0.36) rightAngles += 1;
      }
    }
    if (rightAngles >= 3) {
      return { shapeType: "rect", points: [[minX, minY], [maxX, maxY]] };
    }
  }

  // 2c. Circle / Ellipse fit using normalized radial distance from bounding-box center.
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const rx = width / 2, ry = height / 2;
  if (rx > 8 && ry > 8) {
    let sum = 0, sumSq = 0;
    for (const [x, y] of pts) {
      const rNorm = Math.hypot((x - cx) / rx, (y - cy) / ry);
      sum += rNorm;
      sumSq += rNorm * rNorm;
    }
    const mean = sum / pts.length;
    const variance = Math.max(0, sumSq / pts.length - mean * mean);
    const std = Math.sqrt(variance);
    if (Math.abs(mean - 1) < 0.16 && std < 0.17) {
      const ratio = rx / ry;
      if (ratio >= 0.82 && ratio <= 1.22) {
        const r = (rx + ry) / 2;
        return { shapeType: "circle", points: [[cx - r, cy - r], [cx + r, cy + r]] };
      }
      return { shapeType: "ellipse", points: [[minX, minY], [maxX, maxY]] };
    }
  }

  return null;
}

export function itemBounds(item: WhiteboardItem, textHeights?: ReadonlyMap<string, number>): RectBounds {
  if (item.kind === "stroke") {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of item.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const pad = item.width * 0.5;
    return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  }
  if (item.kind === "shape" || item.kind === "solid") {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const outline = item.kind === "solid" ? solidParts(item).front.flat() : item.shapeType === "sector" ? [item.points[0], ...sectorArc(item.points)] : item.points;
    for (const [x, y] of outline) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const pad = item.width * (item.kind === "shape" && item.shapeType === "dot" ? 1.5 : 0.5);
    return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  }
  if (item.kind === "text") {
    const measured = textHeights?.get(item.id);
    const lines = Math.max(1, item.text.split("\n").length);
    const estHeight = measured && measured > 0 ? measured : Math.max(item.fontSize * 1.6, lines * item.fontSize * 1.45 + 12);
    return { minX: item.x, minY: item.y, maxX: item.x + item.width, maxY: item.y + estHeight };
  }
  return { minX: item.x, minY: item.y, maxX: item.x + item.width, maxY: item.y + item.height };
}

export function unionRects(a: RectBounds, b: RectBounds): RectBounds {
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}

export function unionBounds(items: readonly WhiteboardItem[], textHeights?: ReadonlyMap<string, number>): RectBounds | null {
  if (!items.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const item of items) {
    const b = itemBounds(item, textHeights);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY };
}

export function hitTestItem(item: WhiteboardItem, x: number, y: number, tolerance = 8, textHeights?: ReadonlyMap<string, number>): boolean {
  const b = itemBounds(item, textHeights);
  if (x < b.minX - tolerance || x > b.maxX + tolerance || y < b.minY - tolerance || y > b.maxY + tolerance) return false;

  if (item.kind === "text" || item.kind === "image" || item.kind === "axes" || item.kind === "solid") return true;

  if (item.kind === "stroke") {
    const hitDist = Math.max(tolerance, item.width * 0.65);
    if (item.points.length === 1) return dist(x, y, item.points[0][0], item.points[0][1]) <= hitDist;
    for (let i = 1; i < item.points.length; i++) {
      if (pointToSegmentDist(x, y, item.points[i - 1][0], item.points[i - 1][1], item.points[i][0], item.points[i][1]) <= hitDist) return true;
    }
    return false;
  }

  return hitTestShape(item, x, y, Math.max(tolerance, item.width * 0.65));
}

const alongLine = (line: readonly (readonly [number, number])[], x: number, y: number, tol: number) =>
  line.some((spot, i) => i > 0 && pointToSegmentDist(x, y, line[i - 1][0], line[i - 1][1], spot[0], spot[1]) <= tol);

function hitTestShape(shape: WhiteboardShapeItem, x: number, y: number, tol: number): boolean {
  const { shapeType, points } = shape;
  if (shapeType === "dot") return dist(x, y, points[0][0], points[0][1]) <= tol + shape.width;
  if (shapeType !== "circle" && shapeType !== "ellipse") {
    return shapeSides(shape).some(([a, b]) => pointToSegmentDist(x, y, a[0], a[1], b[0], b[1]) <= tol) || shapeType === "sector" && alongLine(sectorArc(points), x, y, tol);
  }
  const [a, b] = points;
  const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
  const rx = Math.max(1, Math.abs(b[0] - a[0]) / 2), ry = Math.max(1, Math.abs(b[1] - a[1]) / 2);
  const norm = Math.hypot((x - cx) / rx, (y - cy) / ry);
  const approxDist = Math.abs(norm - 1) * Math.min(rx, ry);
  return approxDist <= tol;
}

/** Whether a place is inside a closed shape. Its lines alone take hold of it, until it is selected. */
export function insideShape(shape: WhiteboardShapeItem, x: number, y: number): boolean {
  if (shape.shapeType === "circle" || shape.shapeType === "ellipse") {
    const [[ax, ay], [bx, by]] = shape.points;
    return Math.hypot((x - (ax + bx) / 2) / Math.max(1, Math.abs(bx - ax) / 2), (y - (ay + by) / 2) / Math.max(1, Math.abs(by - ay) / 2)) <= 1;
  }
  const corners = shape.shapeType === "sector" ? [shape.points[0], ...sectorArc(shape.points)] : shapeCorners(shape);
  let inside = false;
  corners.forEach(([ax, ay], i) => { const [bx, by] = corners[(i || corners.length) - 1]; if (ay > y !== by > y && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside; });
  return corners.length > 2 && inside;
}

/** Pictures, coordinate systems and solids lie behind what is written on them, and go along with it. */
export const isBehindInk = (item: WhiteboardItem): item is Extract<WhiteboardItem, { kind: "image" | "axes" | "solid" }> => item.kind === "image" || item.kind === "axes" || item.kind === "solid";

/** The item at a place: ink before what lies behind it, and what was added last first. */
export function itemAt(items: readonly WhiteboardItem[], x: number, y: number, tolerance: number, textHeights?: ReadonlyMap<string, number>): WhiteboardItem | undefined {
  const latest = [...items].reverse();
  return latest.find(item => !isBehindInk(item) && hitTestItem(item, x, y, tolerance, textHeights)) ?? latest.find(item => isBehindInk(item) && item.kind !== "image" && hitTestItem(item, x, y, tolerance, textHeights)) ?? latest.find(item => item.kind === "image" && hitTestItem(item, x, y, tolerance, textHeights));
}

export function rectsIntersect(a: RectBounds, b: RectBounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

/** Whether a point lies inside a closed polygon via ray casting. */
export function pointInPolygon(x: number, y: number, polygon: readonly (readonly [number, number])[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Whether an item is encircled by a freehand lasso loop. Checks actual stroke points and figure corners
 * rather than sloppy bounding boxes, so dense handwriting can be picked out cleanly.
 */
export function itemInsideLasso(item: WhiteboardItem, polygon: readonly (readonly [number, number])[]): boolean {
  if (polygon.length < 3) return false;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [px, py] of polygon) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  const box = itemBounds(item);
  if (!rectsIntersect(box, { minX, minY, maxX, maxY })) return false;

  if (item.kind === "stroke") {
    if (!item.points.length) return false;
    let insideCount = 0;
    for (const [px, py] of item.points) {
      if (pointInPolygon(px, py, polygon)) insideCount += 1;
    }
    return insideCount > 0 && insideCount / item.points.length >= 0.4;
  }

  if (item.kind === "shape" || item.kind === "solid") {
    const sample = item.kind === "solid" ? solidParts(item).front.flat() : item.points;
    if (!sample.length) return false;
    const cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;
    if (pointInPolygon(cx, cy, polygon)) return true;
    let insideCount = 0;
    for (const [px, py] of sample) {
      if (pointInPolygon(px, py, polygon)) insideCount += 1;
    }
    return insideCount > 0 && insideCount / sample.length >= 0.5;
  }

  // Text, images, and coordinate systems: center inside loop, or at least two corners inside.
  const cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;
  if (pointInPolygon(cx, cy, polygon)) return true;
  const corners: Array<[number, number]> = [[box.minX, box.minY], [box.maxX, box.minY], [box.maxX, box.maxY], [box.minX, box.maxY]];
  return corners.filter(([px, py]) => pointInPolygon(px, py, polygon)).length >= 2;
}

export function translateItem(item: WhiteboardItem, dx: number, dy: number): WhiteboardItem {
  if (item.kind === "stroke") {
    return { ...item, points: item.points.map(p => (p[2] === undefined ? [p[0] + dx, p[1] + dy] : [p[0] + dx, p[1] + dy, p[2]])) };
  }
  if (item.kind === "shape" || item.kind === "solid") {
    return { ...item, points: item.points.map(([x, y]) => [x + dx, y + dy]) };
  }
  return { ...item, x: item.x + dx, y: item.y + dy };
}

export function scaleItem(
  item: WhiteboardItem,
  originX: number,
  originY: number,
  scaleX: number,
  scaleY: number
): WhiteboardItem {
  const sx = Number.isFinite(scaleX) && Math.abs(scaleX) > 0.05 ? scaleX : 1;
  const sy = Number.isFinite(scaleY) && Math.abs(scaleY) > 0.05 ? scaleY : 1;
  const avg = (Math.abs(sx) + Math.abs(sy)) / 2;

  if (item.kind === "stroke") {
    return {
      ...item,
      points: item.points.map(p => {
        const nx = originX + (p[0] - originX) * sx;
        const ny = originY + (p[1] - originY) * sy;
        return p[2] === undefined ? [nx, ny] : [nx, ny, p[2]];
      })
    };
  }
  if (item.kind === "shape" || item.kind === "solid") {
    return {
      ...item,
      points: item.points.map(([x, y]) => [originX + (x - originX) * sx, originY + (y - originY) * sy])
    };
  }
  if (item.kind === "text") {
    const uniform = Math.abs(Math.abs(sx) - Math.abs(sy)) < 1e-3;
    const fontSize = Math.max(12, Math.min(72, Math.round(item.fontSize * avg)));
    const actual = uniform ? fontSize / item.fontSize : Math.abs(sx);
    const width = Math.max(60, item.width * actual);
    const moveScale = uniform ? width / item.width : sx;
    return {
      ...item,
      x: originX + (item.x - originX) * moveScale,
      y: originY + (item.y - originY) * (uniform ? moveScale : sy),
      width,
      fontSize
    };
  }
  if (item.kind === "axes") {
    const by = Math.max(100 / item.width, (item.line ? 60 : 100) / item.height, avg);
    return { ...item, x: originX + (item.x - originX) * sx, y: originY + (item.y - originY) * sy, width: item.width * by, height: item.height * by };
  }
  return {
    ...item,
    x: originX + (item.x - originX) * sx,
    y: originY + (item.y - originY) * sy,
    width: Math.max(32, item.width * Math.abs(sx)),
    height: Math.max(32, item.height * Math.abs(sy))
  };
}

/**
 * Splits a stroke around the erased disc `(x, y, radius)` so partial erasing keeps remaining segments editable.
 * Returns null when the stroke was untouched.
 */
export function partialEraseStroke(
  stroke: WhiteboardStrokeItem,
  x: number,
  y: number,
  radius: number,
  makeId: () => string
): WhiteboardStrokeItem[] | null {
  const threshold = radius + stroke.width * 0.35;
  let touched = false;
  const segments: WhiteboardStrokePoint[][] = [];
  let current: WhiteboardStrokePoint[] = [];

  for (let i = 0; i < stroke.points.length; i++) {
    const pt = stroke.points[i];
    const inside = dist(pt[0], pt[1], x, y) <= threshold;
    const prev = i > 0 ? stroke.points[i - 1] : null;
    const crosses = !inside && prev !== null && current.length > 0 && pointToSegmentDist(x, y, prev[0], prev[1], pt[0], pt[1]) <= threshold;

    if (inside) {
      touched = true;
      if (current.length >= 2) segments.push(current);
      current = [];
    } else if (crosses) {
      touched = true;
      if (current.length >= 2) segments.push(current);
      current = [pt];
    } else {
      current.push(pt);
    }
  }
  if (current.length >= 2) segments.push(current);
  if (!touched) return null;
  return segments.map(points => ({ ...stroke, id: makeId(), points }));
}

/**
 * What is left of a page after the eraser touches a point; the same array when nothing was touched. Pictures, coordinate
 * systems and solids stay: ink on them is rubbed out without them, and they are deleted by selecting them.
 */
export function eraseItems(
  items: readonly WhiteboardItem[],
  x: number,
  y: number,
  radius: number,
  mode: WhiteboardEraserMode,
  makeId: () => string,
  highlighterOnly = false
): readonly WhiteboardItem[] {
  let changed = false;
  const left = items.flatMap(item => {
    if (highlighterOnly && !(item.kind === "stroke" && item.tool === "highlighter")) return [item];
    const rest = isBehindInk(item) ? null
      : mode === "partial" && item.kind === "stroke" ? partialEraseStroke(item, x, y, radius, makeId)
      : hitTestItem(item, x, y, radius) ? [] : null;
    if (rest) changed = true;
    return rest ?? [item];
  });
  return changed ? left : items;
}

/** Room around what is on a page when it is exported as a whole. */
const EXPORT_EDGE = 32;

/**
 * What an exported page shows: the screen as it is when everything on the page can be seen there, and otherwise the whole
 * page at its own size, so that nothing out of sight is left out. It is never smaller than the board as it opens.
 */
export function exportFrame(
  view: { width: number; height: number },
  viewport: { x: number; y: number; zoom: number },
  content: RectBounds | null
): { width: number; height: number; viewport: { x: number; y: number; zoom: number } } {
  const left = -viewport.x / viewport.zoom, top = -viewport.y / viewport.zoom;
  if (!content || (content.minX >= left && content.minY >= top && content.maxX <= left + view.width / viewport.zoom && content.maxY <= top + view.height / viewport.zoom)) {
    return { width: view.width, height: view.height, viewport };
  }
  const minX = Math.floor(Math.min(0, content.minX - EXPORT_EDGE)), minY = Math.floor(Math.min(0, content.minY - EXPORT_EDGE));
  const maxX = Math.ceil(Math.max(view.width, content.maxX + EXPORT_EDGE)), maxY = Math.ceil(Math.max(view.height, content.maxY + EXPORT_EDGE));
  return { width: maxX - minX, height: maxY - minY, viewport: { x: -minX, y: -minY, zoom: 1 } };
}
