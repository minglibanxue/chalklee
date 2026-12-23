import type { Binary } from "./binary";
import type { DrawingStyles, Matrix } from "./drawing";
import { brushFill } from "./brush";
import { inkOpacity, printColor } from "./styles";

/** Liquid is clipped to the transformed vessel, but its surface and
 * texture are painted horizontally in the canvas coordinate system. */
export function liquid(data: Binary, p: number, shape: string, matrix: Matrix, styles: DrawingStyles,
  bounds: { left: number; top: number; right: number; bottom: number }, charge: (steps: number) => void) {
  const line = data.ink(p, "rgb"), fill = data.ink(p + 4), flags = data.int(p + 8);
  const level = Math.min(1000, data.word(p + 12));
  const { left, top, right, bottom } = bounds;
  const height = (bottom - top) * level / 1000, width = right - left, y = bottom - height;
  if (!(height > 0 && width > 0)) return "";
  const id = "liquid" + p, kind = flags >> 8 & 255;
  const inset = (flags >> 16 & 255) * 40, pitch = (flags >>> 24) * 40;
  const ink = printColor(line, styles), opacity = inkOpacity(line);
  const rect = `x="${left}" y="${y}" width="${width}" height="${height}"`;
  const svg = [
    `<clipPath id="${id}" transform="matrix(${matrix.join(" ")})" clip-rule="evenodd">${shape}</clipPath>`,
    `<g clip-path="url(#${id})"><rect ${rect} fill="${printColor(fill, styles)}" fill-opacity="${inkOpacity(fill)}"/>`
  ];
  const textured = opacity && (inset <= 40 || (width > inset * 2 && height > inset * 2));
  if (textured && kind === 3) {
    const code = flags & 255;
    const paint = brushFill({ kind: "hatch", pattern: code > 53 ? 3 : code, foreground: line,
      background: 0, matrix: [1,0,0,1,left,y] }, id + "p", styles, svg, () => undefined);
    svg.push(`<rect ${rect} fill="${paint}"/>`);
  } else if (textured && (kind === 1 || kind === 2) && pitch > 0) {
    let w = pitch * 2, h = w;
    let d = "";
    if (kind === 1) {
      // One horizontal dash per row, staggered by half a period.
      d = `M0 0H${pitch}M${pitch} ${pitch}H${w}M0 ${h}H${pitch}`;
    } else {
      // Seed each row independently. A single value gives both the
      // length of a segment and whether it is painted or left blank.
      w = width;
      h = height;
      if (Math.ceil(w / pitch) * Math.ceil(h / pitch) > 16384) {
        w = Math.min(w, 128 * pitch);
        h = Math.min(h, 128 * pitch);
      }
      charge(Math.ceil(w / pitch) * Math.ceil(h / pitch));
      for (let row = 1; row * pitch < h; row++) {
        let seed = (flags & 255) * 1000 + row;
        for (let x = 0; x < w;) {
          seed = Math.imul(seed, 214013) + 2531011 | 0;
          const length = pitch + ((seed >>> 16) & 32767) % (3 * pitch);
          if (length % 3 === 0) d += `M${x} ${row*pitch}h${length}`;
          x += length;
        }
      }
    }
    if (d) svg.push(
      `<pattern id="${id}p" patternUnits="userSpaceOnUse" x="${left}" y="${y}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
      `<path d="${d}" fill="none" stroke="${ink}" stroke-opacity="${opacity}" stroke-width="50"/></pattern>`,
      `<rect ${rect} fill="url(#${id}p)"/>`
    );
  }
  svg.push(`<path d="M${left} ${y}H${right}" stroke="${ink}" stroke-opacity="${opacity}" stroke-width="50"/></g>`);
  return svg.join("");
}
