import type { DimensionStyle } from "./dimensionStyles";
import { formulaLabel, type readFormulaLabel } from "./formulaLabels";
import { defaultTextSize, paperScale } from "./metrics";

type Point = [number, number];
type Label = ReturnType<typeof readFormulaLabel>;

/** A surface finish symbol has a single origin, or a two-point leader.
 * The stored points do not include any of the legs, bars or circles. */
export function surfaceFinish(points: Point[], flags: number, angle: number, labels: Label[],
  style: DimensionStyle | undefined, stroke: string, color: string, include: (p: Point) => void) {
  if (points.length < 1 || points.length > 2 || !Number.isFinite(angle)) throw new RangeError();
  const [x, y] = points.at(-1)!;
  const shift = points.length === 1 ? 0 : x < points[0][0] ? -1615 : 1615;
  const ox = x + shift;
  const degrees = (Math.fround(Math.fround(angle * 180) / Math.fround(Math.PI)) % 360 + 360) % 360;
  const flip = degrees >= 90 && degrees < 270;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const mark = (u: number, v: number) => include([ox + u*cos - v*sin, y + u*sin + v*cos]);
  const extent = (u: number, v: number, w: number, h: number) => {
    for (const dx of [-w/2, w/2]) for (const dy of [-h/2, h/2]) mark(u+dx, v+dy);
  };
  const middle = (u: number, v: number, svg: string) =>
    `<g transform="translate(${u} ${v})${flip ? " rotate(180)" : ""}">${svg}</g>`;
  let next = 0;
  // Labels are drawn even when the placement mask is missing.
  // Keep unassigned boxes in their stream order on the free slots.
  const slots = [0x10, 0x20, 0x40];
  const assigned = slots.map(bit => flags & bit ? labels[next++] : undefined);
  const boxes = assigned.map(slot => {
    const label = slot ?? labels[next++];
    if (!label?.rows.length) return;
    const em = Math.trunc((label.rows[0].font.size ?? defaultTextSize) / paperScale);
    const gap = Math.trunc(em / 10) + (style?.width ?? 40);
    const padding = style && style.text & 0x1000 ? Math.trunc(em / 8) : 0;
    const box = formulaLabel(label, 0, 0, 4, 0, 0);
    return { ...box, em, gap, width: box.width + padding * 2, height: box.height + padding * 2 };
  });
  const main = boxes[0];
  const side = main?.em ? Math.trunc(main.em * 2 / Math.sqrt(3)) : 1615;
  const h = Math.trunc(side * Math.sqrt(3) / 2), half = Math.trunc(side / 2);
  let path = "";
  const polyline = (pts: Point[]) => {
    for (const [u, v] of pts) mark(u, v);
    path += `<path d="M${pts.join("L")}"/>`;
  };
  const ring = (u: number, v: number, r: number) => {
    extent(u, v, 2*r, 2*r);
    path += `<circle cx="${u}" cy="${v}" r="${r}"/>`;
  };
  if (shift) polyline([[points[0][0] - ox, points[0][1] - y], [-shift, 0], [shift, 0]]);
  if (flags & 2) {
    const r = Math.trunc(h / 3);
    ring(0, r - h, r);
  }
  if (flags & 4) ring(side, -2*h, Math.trunc(side / 5));
  const legs: Point[] = [[-half, -h], [0, 0], [side, -2*h]];
  if (flags & 1) legs.unshift([side - half, -h]);
  let content = "";
  if (main) {
    const u = Math.min(0, Math.trunc((side - main.width) / 2));
    const v = -main.em - main.height/2 - main.gap;
    extent(u, v, main.width, main.height);
    content += middle(u, v, main.svg);
  }
  if (flags & 0x64 || boxes[1] || boxes[2]) {
    const inset = flags & 4 ? Math.trunc(side / 4) : 0;
    let bar = side;
    for (const [i, box] of boxes.entries()) {
      if (!i || !box) continue;
      const u = side + inset + box.width / 2;
      const v = -2*h + (i === 1 ? -1 : 1) * (box.height / 2 + box.gap);
      extent(u, v, box.width, box.height);
      content += middle(u, v, box.svg);
      bar = Math.max(bar, inset + box.width);
    }
    legs.push([side + bar, -2*h]);
  }
  polyline(legs);
  // Lay symbols belong to the annotation, independently of its text boxes.
  const lay = flags >> 8 & 15;
  if (lay >= 1 && lay <= 7) {
    const symbol = ["", "=", "⊥", "X", "M", "C", "R", "P"][lay];
    const u = h * .85, v = -h / 2;
    extent(u, v, h * .65, h * .75);
    content += middle(u, v, `<text font-family="sans-serif" font-size="${h * .7}" fill="${color}" text-anchor="middle" dominant-baseline="central">${symbol}</text>`);
  }
  return `<g transform="translate(${ox} ${y}) rotate(${degrees})"><g fill="none" ${stroke}>${path}</g>${content}</g>`;
}
