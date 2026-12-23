/** A label can have a noncentral axis or a subtree of its own. Use
 * coordinates relative to its top left, in the caller's units. */
export interface TreeLabel {
  width: number;
  height: number;
  axis: number;
  link?: number;
}

function center(first: number, last: number, align: number) {
  return align === 1 ? first : align === 2 ? last : (first + last) / 2;
}

/** Lay out both orientations from measured labels. Horizontal branches
 * attach to the preceding line. In a vertical tree the explicit parent
 * can be wider than the distance between the outermost children. */
export function treeGeometry(flags: number, em: number, gap: number, labels: TreeLabel[], parent?: TreeLabel) {
  const diagonal = !!(flags & 0x100), arrows = !!(flags & 0x800);
  const vertical = !!parent, count = labels.length;
  if (!count || !(em > 0) || !Number.isFinite(em + gap)) throw new RangeError();
  const align = diagonal ? 0 : flags >> 4 & 3;
  const inset = diagonal ? em / 5 : 0;
  const positions: number[] = [], anchors: number[] = [];
  let advance = 0, breadth = 0, interval = 0;
  // Diagonal branches use a common pitch. Right-angle branches allow
  // the distance to change according to adjacent labels' extents.
  for (let i = 0; i < count; i++) {
    const { width, height, axis, link = width / 2 } = labels[i];
    const before = vertical ? link : axis, after = vertical ? width - link : height - axis;
    const start = Math.max(0, advance + (i ? gap : 0));
    positions.push(start);
    anchors.push(start + before);
    if (i) interval = Math.max(interval, anchors[i] - anchors[i-1]);
    advance = start + before + after;
    breadth = Math.max(breadth, vertical ? height : width);
  }
  if (diagonal && count > 2) {
    advance = 0;
    for (let i = 0; i < count; i++) {
      const shift = anchors[0] + i * interval - anchors[i];
      positions[i] += shift;
      anchors[i] += shift;
      advance = Math.max(advance, positions[i] + (vertical ? labels[i].width : labels[i].height));
    }
  }
  const first = anchors[0], last = anchors[count - 1];
  const target = center(first, last, align);
  const spread = count === 1 ? 0 : count === 2 ? em / 5 : em / 2;
  const reach = (last - first - spread) / 2;
  const length = diagonal ? (count === 1 || !vertical && !reach ? em : Math.max(0, vertical ? Math.min(3 * em, reach) : reach))
    : vertical ? em * (arrows ? 1.6 : 1.2) : em * (count === 1 ? .75 : 1.5);
  const main = parent ? parent.link ?? parent.width / 2 : target;
  const displacement = Math.max(0, main - target) + inset;
  const root = { x: Math.max(0, target - main) + inset, y: 0 };
  const start = parent ? parent.height : inset;
  const end = start + length;
  const stem = start + (vertical && !diagonal ? em * .6 : length / 2);
  const origin = displacement + target;
  const children = positions.map(pos => parent ? { x: pos + displacement, y: end } :
    { x: end + (diagonal ? inset : em / 4), y: pos });
  const width = parent ? Math.max(root.x + parent.width, advance + displacement) + inset : children[0].x + breadth;
  const height = parent ? end + breadth : advance;
  const axis = parent ? parent.axis : target;
  const point = (u: number, v: number) => vertical ? u + "," + v : v + "," + u;
  let strokes = "", tips = "";
  if (!diagonal && count > 1) {
    strokes += `M${point(origin, start)}L${point(origin, stem)}M${point(first+displacement, stem)}L${point(last+displacement, stem)}`;
  }
  const weight = em / 15;
  for (let i = 0; i < count; i++) {
    const dest = anchors[i] + displacement;
    const u = diagonal && count > 1 ? origin + spread * (i/(count-1) - .5) : dest;
    const v = diagonal || count === 1 ? start : stem;
    const distance = Math.hypot(dest - u, end - v);
    if (!distance) continue;
    const scale = arrows ? Math.min(.05*em, distance/16) / distance : 0;
    const dx = (dest - u) * scale, dy = (end - v) * scale;
    const base = point(dest - dx*12, end - dy*12);
    strokes += `M${point(u,v)}L${base}`;
    if (arrows) {
      const side = (s: number) => point(dest - dx*16 - s*dy, end - dy*16 + s*dx);
      tips += `M${point(dest,end)}L${side(4)}L${base}L${side(-4)}Z`;
    }
  }
  return { width, height, axis, link: vertical ? origin : undefined, root, children, weight, strokes, tips };
}
