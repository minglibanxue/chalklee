import { readArrows } from "./arrows";
import { distance, type Point, type Segment } from "./geometry";
import { magnification, type Element, type Frame, type Picture, type Stroke } from "./picture";
import { readGroup, splitTop } from "./read";
import { circleOf, smoothCurves, subpaths } from "./trace";

/** At which ends a line has an arrow head. */
export interface TikzArrows { start: boolean; end: boolean }

/** Comments as spaces, so places stay the same. */
export const blanked = (source: string) => source.replace(/(\\[\s\S])|%[^\n]*/g, (found, escaped?: string) => escaped ?? " ".repeat(found.length));
export const plain = (value: number, digits = 2) => String(Number(value.toFixed(digits)) || 0);

/** Nearer than this, in pt, two places are the same one. */
export const SAME = 0.05;

/** The kind of arrow head the drawing uses, as an option names it. */
export function arrowHead(source: string): string {
  const text = blanked(source), found = [...text.matchAll(/[[,]\s*(?:<?-\s*(\{(?:Stealth|Latex|Triangle)(?:\[[^\]]*\])?\}|stealth'?|latex'?|Stealth|Latex|Triangle|>)|(stealth|latex|Stealth|Latex|Triangle)-)\s*(?=[,\]])/g)].map(match => match[1] ?? match[2]);
  const counts = new Map<string, number>();
  for (const head of found) if (readArrows(`-${head}`, 10)) counts.set(head, (counts.get(head) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (/[[,]\s*>\s*=/.test(text) ? ">" : "Stealth");
}

/** The option for arrow heads at these ends of a line. */
export function arrowOption(head: string, { start, end }: TikzArrows): string {
  if (head === ">") return `${start ? "<" : ""}-${end ? ">" : ""}`;
  return `${start ? head : ""}-${end ? head : ""}`;
}

/** The options right after `end`, one by one as written, and where the rest goes on. */
export function optionsAt(source: string, end: number): { options: string[]; end: number } {
  const group = readGroup(blanked(source), end, "[");
  if (!group) return { options: [], end };
  let from = group.end - 1 - group.body.length;
  const options = splitTop(group.body, ",").map(option => { const own = source.slice(from, from + option.length).trim(); from += option.length + 1; return own; });
  return { options: options.filter(option => blanked(option).trim()), end: group.end };
}
export const bracketed = (options: readonly string[]) => options.length ? `[${options.join(",")}]` : "";

export const isArrow = (option: string) => /^arrows\s*=/.test(option) || !option.includes("=") && readArrows(option, 10) !== undefined;
export const isDash = (option: string) => /^(?:solid|(?:(?:densely|loosely) )?(?:dashed|dotted|dash dot)|dash dot dot)$|^dash pattern\s*=/.test(option);
export const isWidth = (option: string) => /^(?:(?:ultra|very) thin|thin|semithick|thick|(?:very|ultra) thick)$|^line width\s*=/.test(option);
/** What moves, turns or scales what a statement draws, which places that are written out do not need. */
export const isTransform = (option: string) => /^(?:[xy]?shift|[xy]?scale|[xy]slant|rotate|rotate around|scale around|cm|x|y|z)\s*=/.test(option);
/** What makes a path to be seen, as opposed to what its nodes look like. */
export const isPaint = (option: string) => /^(?:draw|fill|pattern|shade|shading|(?:top|bottom|left|right|middle|inner|outer|ball) color|decorate|decoration|postaction|preaction|double|double distance)\s*(?:=|$)/.test(option);
export const isFill = (option: string) => /^(?:fill|pattern|pattern color|shade|shading|(?:top|bottom|left|right|middle|inner|outer|ball) color)\s*(?:=|$)/.test(option);

/** A color as an option says it. */
export const color = (parts: readonly number[]) => parts.every(part => part === 0) ? "black" : parts.every(part => part === 1) ? "white" : `{rgb,255:red,${Math.round(parts[0] * 255)};green,${Math.round(parts[1] * 255)};blue,${Math.round(parts[2] * 255)}}`;

/** Options that make a line look like this one, whatever its statement says. */
export function strokeOptions({ color: ink, width, opacity, dash, cap, join }: Stroke, lineScale: number, spacing: number): string[] {
  return [
    ...(ink.some(Boolean) ? [`draw=${color(ink)}`] : []), `line width=${plain(width / lineScale, 3)}pt`,
    dash.length ? `dash pattern=${dash.map((part, i) => `${i % 2 ? "off" : "on"} ${Math.abs(part - width) < 1e-6 ? "\\pgflinewidth" : `${plain(part / spacing)}pt`}`).join(" ")}` : "solid",
    ...(cap === "butt" ? [] : [`line cap=${cap === "square" ? "rect" : cap}`]), ...(join === "miter" ? [] : [`line join=${join}`]), ...(opacity < 1 ? [`draw opacity=${plain(opacity)}`] : [])
  ];
}
/** The same for a fill, or nothing when it cannot be told. */
export function fillOptions({ fill }: Extract<Element, { type: "path" }>): string[] | null {
  if (!fill) return [];
  if (fill.shading) return null;
  return [...(fill.pattern ? [`pattern=${fill.pattern}`, ...(fill.color.some(Boolean) ? [`pattern color=${color(fill.color)}`] : [])] : [`fill=${color(fill.color)}`]), ...(fill.opacity < 1 ? [`fill opacity=${plain(fill.opacity)}`] : [])];
}

/** A path with every place written out in the axes of a statement, by the names points have there when `names` are given. */
export function pathText(path: readonly Segment[], picture: Picture, frame: Frame, names: readonly { name: string; at: Point }[] = []): string {
  const at = (spot: Point) => { const named = names.find(other => distance(other.at, spot) < SAME / 2); return `(${named ? named.name : picture.coordinates(spot, 3, frame)})`; };
  return subpaths(path).map(part => {
    const circle = part[part.length - 1].type === "Z" ? circleOf(part) : null, k = magnification(frame.matrix);
    if (circle && k) return `${at(circle.center)} circle (${plain(circle.radius / k, 3)}pt)`;
    const curves = part.slice(1).filter(segment => segment.type !== "Z"), closed = part[part.length - 1].type === "Z";
    if (curves.length > 1 && curves.every(segment => segment.type === "C")) {
      const around = distance(part[0].to, curves[curves.length - 1].to) < 1e-3, spots = [part[0].to, ...curves.map(segment => segment.to)];
      if (closed === around) {
        const expected = smoothCurves(around ? spots.slice(0, -1) : spots, around);
        if (expected.every((curve, i) => { const own = curves[i]; return own.type === "C" && distance(own.c1, curve.c1) < SAME && distance(own.c2, curve.c2) < SAME; })) return `plot[smooth${around ? " cycle" : ""}] coordinates {${(around ? spots.slice(0, -1) : spots).map(at).join(" ")}}`;
      }
    }
    return part.map((segment, i) => segment.type === "M" ? at(segment.to) : segment.type === "Z" ? "-- cycle"
      : segment.type === "L" ? `-- ${at(segment.to)}` : `.. controls (${picture.coordinates(segment.c1, 3, frame)}) and (${picture.coordinates(segment.c2, 3, frame)}) .. ${at(segment.to)}`).join(" ");
  }).join(" ");
}
