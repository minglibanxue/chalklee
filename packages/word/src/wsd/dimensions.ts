import { type Binary, escapeXml, readLine } from "./binary";
import { equationText, readEquation } from "./formula";

type Point = [number, number];

/** A dimension has its own text stream, including stacked tolerances.
 * Its witness points and offset are local to the surrounding transform. */
export function dimension(data: Binary, tag: number, at: number, end: number, include: (pt: Point) => void) {
  const count = data.word(at);
  if (count > 32) throw new RangeError();
  let pos = at + 2;
  const point = (): Point => {
    const p: Point = [data.int(pos), data.int(pos + 4)];
    pos += 8;
    return p;
  };
  const points = Array.from({ length: count }, point);
  const line = (pts: Point[]) => {
    if (pts.length < 2) throw new RangeError();
    pts.forEach(include);
    return `<path d="M${pts.join("L")}" fill="none" stroke="#171717" stroke-width="60"/>`;
  };
  if (tag === 0x800e) return line(points);
  pos += tag === 0x8001 ? 6 : 2;
  const rows: string[] = [];
  let strokes = "";
  let center: Point | undefined;
  for (let part = 0; part < 64; part++) {
    const paragraphs = data.int(pos + 3);
    if (paragraphs < 1 || paragraphs > 32) throw new RangeError();
    pos += 7;
    const labels: string[] = [];
    for (let i = 0; i < paragraphs; i++) {
      const text = readLine(data, pos);
      pos = text.end;
      labels.push(text.text.replace(/\x08/g, () => {
        const expr = readEquation(data, pos);
        pos = expr.end;
        return equationText(expr);
      }));
      if (data.word(pos) !== 0) throw new RangeError();
      pos += 2;
    }
    if (data.word(pos) !== 0xffff || pos + 4 > end) throw new RangeError();
    pos += 4;
    if (tag === 0x8001) {
      pos += 8;
      const [x, y] = points.at(-1)!;
      const [u, v] = point();
      const level = data.int(pos + 1);
      pos += 5;
      const offset = Math.abs(level) <= 1e6 ? level : y;
      strokes += line([[x, y], [x, offset], [u, offset], [u, v]]);
      points.push([u, v]);
      const more = pos + 7 < end && data.byte(pos) === 2;
      center = [(x + u)/2, offset - 1100];
      strokes += label(center, labels);
      if (more) continue;
      if (pos > end) throw new RangeError();
      return strokes;
    }
    rows.push(...labels);
    break;
  }
  if (tag === 0x8006 || tag === 0x8007) {
    const [x, y] = point(), [radius, offset] = point();
    const angle = data.float(pos);
    pos += 4;
    if (!Number.isFinite(angle)) throw new RangeError();
    const edge: Point = [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
    const start: Point = tag === 0x8006 ? [2*x - edge[0], 2*y - edge[1]] : [x, y];
    strokes = line([start, edge]);
    center = [edge[0] + Math.cos(angle)*offset, edge[1] + Math.sin(angle)*offset];
  } else if (tag === 0x800b) {
    const [[x, y], [u, v]] = points;
    center = [(x+u)/2, (y+v)/2 - 1100];
    strokes = line(points);
  } else if (tag === 0x800d) {
    pos += 4;
    center = point();
  } else if ([0x8008, 0x8009, 0x800c, 0x800f].includes(tag)) {
    if (points.length > 1) strokes = line(points);
    const [x, y] = points.at(-1)!;
    center = [x, y - 1150];
  }
  if (!center || !rows.length || pos > end) throw new RangeError();
  return strokes + label(center, rows);

  function label([x, y]: Point, lines: string[]) {
    return lines.map((value, i) => {
      const cy = y + 1850*i;
      include([x - 600*value.length, cy-1000]);
      include([x + 600*value.length, cy+1000]);
      return `<text x="${x}" y="${cy}" font-size="1650" text-anchor="middle" dominant-baseline="central" stroke="white" stroke-width="170" paint-order="stroke">${escapeXml(value)}</text>`;
    }).join("");
  }
}
