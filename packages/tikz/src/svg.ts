import { hex, type Rgb } from "./color";
import { apply, linear, multiply, point, scale, translate, type Bounds, type Matrix, type Segment } from "./geometry";
import type { HanFamily, Ink } from "./label";
import type { Element, Stroke } from "./picture";
import { shadingGradient, type Shading } from "./shade";

const FAMILIES: Record<HanFamily, string> = {
  song: "'Songti SC', STSong, SimSun, 'Noto Serif CJK SC', serif",
  hei: "'Heiti SC', 'PingFang SC', SimHei, 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif",
  kai: "'Kaiti SC', STKaiti, KaiTi, serif",
  fang: "STFangsong, FangSong, serif"
};
/** Room around the drawing, so line ends and Chinese strokes are not cut off. */
export const MARGIN = 0.8;
/** TeX points per CSS point. */
export const TEX_POINT = 72.27 / 72;

const round = (value: number) => String(Math.round(value * 100) / 100 || 0);
const escape = (text: string) => text.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

/** The lines, spacing and dots of each pattern, measured from TikZ's output. */
function patternBody(name: string, color: string): { size: number; body: string } {
  const line = (d: string) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="0.4"/>`;
  const dot = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
  switch (name) {
    case "north east lines": return { size: 3, body: line("M-1 1L1 -1M-1 4L4 -1M2 4L4 2") };
    case "north west lines": return { size: 3, body: line("M2 -1L4 1M-1 -1L4 4M-1 2L1 4") };
    case "horizontal lines": return { size: 3, body: line("M0 1.5H3") };
    case "vertical lines": return { size: 3, body: line("M1.5 0V3") };
    case "grid": return { size: 3, body: line("M0 1.5H3M1.5 0V3") };
    case "crosshatch": return { size: 3, body: line("M-1 1L1 -1M-1 4L4 -1M2 4L4 2M2 -1L4 1M-1 -1L4 4M-1 2L1 4") };
    case "dots": return { size: 3, body: dot(1.5, 1.5, 0.5) };
    default: return { size: 3, body: dot(0.75, 0.75, 0.5) + dot(2.25, 2.25, 0.5) };
  }
}

/** Writes the picture as one complete SVG that refers to nothing outside itself; patterns are `spacing` times their size. */
export function writeSvg(elements: readonly Element[], bounds: Bounds, prefix: string, spacing: number): { svg: string; width: number; height: number } {
  const width = bounds.maxX - bounds.minX + 2 * MARGIN, height = bounds.maxY - bounds.minY + 2 * MARGIN;
  // Pictures have y pointing up; SVG has it pointing down.
  const page: Matrix = [1, 0, 0, -1, MARGIN - bounds.minX, MARGIN + bounds.maxY];
  const spot = (matrix: Matrix, x: number, y: number) => { const p = apply(matrix, point(x, y)); return `${round(p.x)} ${round(p.y)}`; };
  const outline = (path: readonly Segment[], matrix: Matrix) => path.map(segment => segment.type === "Z" ? "Z"
    : segment.type === "C" ? `C${[segment.c1, segment.c2, segment.to].map(p => spot(matrix, p.x, p.y)).join(" ")}`
    : `${segment.type}${spot(matrix, segment.to.x, segment.to.y)}`).join("");

  const definitions: string[] = [], patterns = new Map<string, string>(), shadings = new Map<string, string>(), body: string[] = [];
  const paint = (color: Rgb, opacity: number, name: "fill" | "stroke") => `${name}="${hex(color)}"${opacity < 1 ? ` ${name}-opacity="${round(opacity)}"` : ""}`;
  const strokeOf = ({ color, width: line, opacity, dash, cap, join, miter }: Stroke) => [
    paint(color, opacity, "stroke"), `stroke-width="${round(line)}"`, dash.length ? `stroke-dasharray="${dash.map(round).join(" ")}"` : "",
    cap !== "butt" ? `stroke-linecap="${cap}"` : "", join !== "miter" ? `stroke-linejoin="${join}"` : `stroke-miterlimit="${round(miter)}"`
  ].filter(Boolean).join(" ");
  const patternOf = (name: string, color: Rgb) => {
    const key = `${name} ${hex(color)}`;
    if (!patterns.has(key)) {
      const id = `${prefix}p${patterns.size + 1}`, { size, body: tile } = patternBody(name, hex(color));
      patterns.set(key, id);
      definitions.push(`<pattern id="${id}" width="${size}" height="${size}" patternUnits="userSpaceOnUse"${spacing === 1 ? "" : ` patternTransform="scale(${round(spacing)})"`}>${tile}</pattern>`);
    }
    return `url(#${patterns.get(key)})`;
  };

  const shadingOf = (shading: Shading) => {
    const key = JSON.stringify(shading);
    if (!shadings.has(key)) {
      const id = `${prefix}s${shadings.size + 1}`;
      shadings.set(key, id);
      definitions.push(shadingGradient(shading, id));
    }
    return `url(#${shadings.get(key)})`;
  };

  for (const element of elements) {
    if (element.type === "unclip") body.push("</g>");
    else if (element.type === "clip") {
      const id = `${prefix}c${definitions.length + 1}`;
      definitions.push(`<clipPath id="${id}"><path d="${outline(element.path, page)}"${element.evenOdd ? ' clip-rule="evenodd"' : ""}/></clipPath>`);
      body.push(`<g clip-path="url(#${id})">`);
    } else if (element.type === "path") {
      const { fill, stroke, evenOdd } = element;
      const drawn = fill?.pattern ? patternOf(fill.pattern, fill.color) : fill?.shading ? shadingOf(fill.shading) : undefined;
      const filled = !fill ? 'fill="none"' : drawn ? `fill="${drawn}"${fill.opacity < 1 ? ` fill-opacity="${round(fill.opacity)}"` : ""}` : paint(fill.color, fill.opacity, "fill");
      body.push(`<path d="${outline(element.path, page)}" ${filled}${fill && evenOdd ? ' fill-rule="evenodd"' : ""}${stroke ? ` ${strokeOf(stroke)}` : ""}/>`);
    } else body.push(...label(element.inks, multiply(page, element.matrix), element.opacity));
  }

  function label(inks: readonly Ink[], matrix: Matrix, opacity: number): string[] {
    const out: string[] = [], size = Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]));
    const letters = new Map<string, string>();
    for (const ink of inks) {
      if (ink.type === "glyph") {
        const own = multiply(multiply(matrix, translate(ink.x, ink.y)), scale(ink.size / 1000, ink.size * ink.stretch / 1000));
        const path = ink.path.replace(/(-?\d+) (-?\d+)/g, (_, x, y) => spot(own, Number(x), Number(y)));
        const key = paint(ink.color, opacity, "fill");
        letters.set(key, (letters.get(key) ?? "") + path);
      } else if (ink.type === "han") {
        const at = apply(matrix, point(ink.x, ink.y)), turned = linear(matrix), upright = Math.abs(turned[1]) + Math.abs(turned[2]) < 1e-6 && Math.abs(turned[0] + turned[3]) < 1e-6 && turned[0] > 0;
        const look = `font-family="${FAMILIES[ink.family]}"${ink.bold ? ' font-weight="bold"' : ""} ${paint(ink.color, opacity, "fill")}`;
        out.push(upright
          ? `<text x="${round(at.x)}" y="${round(at.y)}" font-size="${round(ink.size * turned[0])}" ${look}>${escape(ink.char)}</text>`
          : `<text transform="matrix(${[turned[0], turned[1], -turned[2], -turned[3], at.x, at.y].map(value => String(Number(value.toFixed(5)))).join(" ")})" font-size="${round(ink.size)}" ${look}>${escape(ink.char)}</text>`);
      } else if (ink.type === "rule") {
        const { x, y, width: w, height: h } = ink;
        out.push(`<path d="M${spot(matrix, x, y)}L${spot(matrix, x + w, y)}L${spot(matrix, x + w, y + h)}L${spot(matrix, x, y + h)}Z" ${paint(ink.color, opacity, "fill")}/>`);
      } else {
        const spots = ink.points.map(([x, y]) => spot(matrix, ink.x + x, ink.y + y));
        const d = ink.curved ? `M${spots[0]}C${spots.slice(1).join(" ")}` : `M${spots.join("L")}`;
        out.push(`<path d="${d}" fill="none" ${paint(ink.color, opacity, "stroke")} stroke-width="${round(ink.width * size)}" stroke-linejoin="round"/>`);
      }
    }
    for (const [look, path] of letters) out.push(`<path d="${path}" ${look}/>`);
    return out;
  }

  const inner = `${definitions.length ? `<defs>${definitions.join("")}</defs>` : ""}${body.join("")}`;
  const css = (value: number) => round(value / TEX_POINT);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${css(width)}pt" height="${css(height)}pt" viewBox="0 0 ${round(width)} ${round(height)}">${inner}</svg>`,
    width: width / TEX_POINT, height: height / TEX_POINT
  };
}
