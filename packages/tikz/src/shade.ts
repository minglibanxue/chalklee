import { findColor, hex, type Rgb } from "./color";

const BLACK: Rgb = [0, 0, 0], WHITE: Rgb = [1, 1, 1], GRAY: Rgb = [0.5, 0.5, 0.5];
const blend = (a: Rgb, b: Rgb, share: number) => [0, 1, 2].map(k => a[k] * share + b[k] * (1 - share)) as unknown as Rgb;

/** How a shape is shaded over its width and height: from side to side, from its middle outwards, or like a ball. */
export interface Shading {
  kind: "axis" | "radial" | "ball";
  top: Rgb; middle?: Rgb; bottom: Rgb;
  /** Turns the shading; `top` is on the left at 90. */
  angle: number;
  inner: Rgb; outer: Rgb; ball: Rgb;
}

export const SHADING: Shading = { kind: "axis", top: GRAY, bottom: WHITE, angle: 0, inner: GRAY, outer: WHITE, ball: findColor("blue", new Map())! };

/** The colors of a shading at shares of its length. Those of a ball were measured from TikZ's output. */
function stops({ kind, top, middle, bottom, inner, outer, ball }: Shading): [number, Rgb][] {
  if (kind === "axis") return [[0, top], [0.5, middle ?? blend(top, bottom, 0.5)], [1, bottom]];
  if (kind === "radial") return [[0, inner], [1, outer]];
  return [[0, blend(ball, WHITE, 0.15)], [0.18, blend(ball, WHITE, 0.75)], [0.36, blend(ball, BLACK, 0.7)], [0.5, blend(ball, BLACK, 0.5)], [1, BLACK]];
}

/** The color a shading has over all, for telling how dark it is. */
export function shadingColor(shading: Shading): Rgb {
  return shading.kind === "axis" ? blend(shading.top, shading.bottom, 0.5) : shading.kind === "radial" ? blend(shading.inner, shading.outer, 0.5) : shading.ball;
}

/** The SVG gradient of a shading, which spans the width and height of the shape it fills. */
export function shadingGradient(shading: Shading, id: string): string {
  const body = stops(shading).map(([at, color]) => `<stop offset="${at}" stop-color="${hex(color)}"/>`).join("");
  if (shading.kind === "radial") return `<radialGradient id="${id}">${body}</radialGradient>`;
  if (shading.kind === "ball") return `<radialGradient id="${id}" cx="0.5" cy="0.5" r="1" fx="0.3" fy="0.3">${body}</radialGradient>`;
  const ends = [["0", "0", "0", "1"], ["0", "0", "1", "0"], ["0", "1", "0", "0"], ["1", "0", "0", "0"]][((shading.angle / 90) % 4 + 4) % 4];
  return `<linearGradient id="${id}" x1="${ends[0]}" y1="${ends[1]}" x2="${ends[2]}" y2="${ends[3]}">${body}</linearGradient>`;
}
