import { keyed } from "./changes";
import { inside, outlinesOf } from "./clear";
import { between, Bounds, type Point } from "./geometry";
import type { Element } from "./picture";
import { flatten } from "./trace";

/** How much may be worked out for one change. Past that, what was moved counts as in sight. */
const BUDGET = 5_000_000;

/** `colors` is nothing for a shading, which has many. */
interface Shape { outlines: Point[][]; pad: number; filled: boolean; box: Bounds; colors: string[] | null }

function shapeOf(element: Element): Shape {
  const box = new Bounds(), shape: Shape = { outlines: [], pad: 0, filled: true, box, colors: [] };
  if (element.type === "label") {
    shape.outlines = outlinesOf(element);
    shape.colors = element.inks.map(({ color }) => color.join());
  } else if (element.type === "path") {
    const stroke = element.stroke?.opacity ? element.stroke : undefined, fill = element.fill?.opacity ? element.fill : undefined;
    shape.outlines = flatten(element.path);
    shape.pad = stroke ? stroke.width / 2 : 0;
    shape.filled = Boolean(fill);
    shape.colors = fill?.shading ? null : [stroke, fill].flatMap(paint => paint ? [paint.color.join()] : []);
  }
  for (const spot of shape.outlines.flat()) box.add(spot, shape.pad);
  return shape;
}

/** Where in `values` the longest run that only goes up is, however far apart its members are. */
function rising(values: readonly number[]): Set<number> {
  const ends: number[] = [], before: number[] = [];
  values.forEach((value, i) => {
    let low = 0, high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (values[ends[middle]] < value) low = middle + 1; else high = middle;
    }
    before[i] = low ? ends[low - 1] : -1;
    ends[low] = i;
  });
  const run = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]) run.add(i);
  return run;
}

/**
 * What is in both drawings but now in front of or behind something it overlaps, when that can be seen. Drawn in another
 * order without overlapping, or in the same color, it looks the same.
 */
export function reordered(before: readonly Element[], after: readonly Element[]): Element[] {
  const places = new Map<string, number[]>();
  keyed(before).forEach(({ key }, at) => { const same = places.get(key); if (same) same.push(at); else places.set(key, [at]); });
  for (const same of places.values()) same.reverse();
  const common = keyed(after).flatMap(({ key, element }) => {
    const at = places.get(key)?.pop();
    return at === undefined ? [] : [{ element, at }];
  });
  // Of any two that changed places, at least one is not in the run.
  const run = rising(common.map(({ at }) => at)), shapes = new Map<number, Shape>();
  const shape = (i: number) => shapes.get(i) ?? shapes.set(i, shapeOf(common[i].element)).get(i)!;
  let left = BUDGET;

  const overlap = (a: Shape, b: Shape): boolean => {
    if (a.box.empty || b.box.empty || a.box.minX > b.box.maxX || b.box.minX > a.box.maxX || a.box.minY > b.box.maxY || b.box.minY > a.box.maxY) return false;
    if (a.colors && b.colors && new Set([...a.colors, ...b.colors]).size < 2) return false;
    const holds = (outer: Shape, inner: Shape) => {
      left -= outer.outlines.reduce((sum, { length }) => sum + length, 0) * inner.outlines.length;
      return outer.filled && inner.outlines.some(([spot]) => spot && inside(spot, outer.outlines));
    };
    if (holds(a, b) || holds(b, a)) return true;
    return a.outlines.some(one => one.some((from, i) => i > 0 && b.outlines.some(other => other.some((start, k) =>
      k > 0 && (--left <= 0 || between(one[i - 1], from, other[k - 1], start) <= a.pad + b.pad)))));
  };
  return common.filter((moved, i) => !run.has(i) && common.some((other, k) =>
    --left <= 0 || k !== i && (i < k) !== (moved.at < other.at) && overlap(shape(i), shape(k)))).map(({ element }) => element);
}
