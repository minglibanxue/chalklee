import type { TextStyle, WordTextFrame } from "../model";
import { escapeXml } from "./binary";
import { paperScale } from "./metrics";

export interface Box {
  width: number;
  above: number;
  below: number;
  svg: string;
  /** Position of a nested tree's root. A horizontal branch attaches to the preceding run. */
  treeRoot?: number | "previous";
}
export const move = (box: Box, x: number, y = 0) => box.svg ? `<g transform="translate(${x} ${y})">${box.svg}</g>` : "";

// Roman point labels use the whole run to locate their anchor and to
// size the enclosing canvas. Use nominal advances in thousandths of an
// em so a formula with spaces can be measured before a DOM is available.
const romanWidths = [
  [722,667,667,722,611,556,722,722,333,389,722,611,889,722,722,556,722,667,556,611,722,722,944,722,722,611,
   444,500,444,500,444,333,500,500,278,278,500,278,778,500,500,500,500,333,389,278,500,500,722,500,500,444],
  [611,611,667,722,611,611,722,722,333,444,667,556,833,667,722,611,722,611,500,556,722,611,833,611,556,556,
   500,500,444,500,444,278,500,500,278,278,444,278,722,500,500,500,500,389,389,278,500,444,667,444,444,389]
];
export function romanLabelUnits(text: string, italic: boolean) {
  const widths = romanWidths[+italic];
  let total = 0;
  for (const c of text) {
    if (/[A-Za-z]/.test(c)) total += widths[c.charCodeAt(0) - (c < "a" ? 65 : 71)];
    else if (/[ ,.\u00a0]/.test(c)) total += 250;
    else if (/[²³¹⁰⁴-⁹]/.test(c)) total += 300;
    else if (/[+\u2212=<>]/.test(c)) total += italic ? 675 : 564;
    else if (/['′]/.test(c)) total += 220;
    else if (/[():;\-]/.test(c)) total += 333;
    else if (c === "/") total += 278;
    else total += /[\x00-\xffα-ω]/i.test(c) ? 500 : 1000;
  }
  return total / 1000;
}

export function textAdvance(text: string, em: number) {
  let width = 0;
  for (const c of text) {
    width += /[.,'′:;il ]/.test(c) ? .28 : /[A-Z]/.test(c) ? .7 : /[+=−<>]/.test(c) ? .85 :
      /[()\[\]]/.test(c) ? .36 : /[\x00-\xffα-ω]/i.test(c) ? .52 : 1;
  }
  return width * em;
}

export function textBox(text: string, em: number, style: TextStyle): Box {
  const weight = style.bold ? ' font-weight="bold"' : "";
  const slope = style.italic ? ' font-style="italic"' : "";
  return { width: textAdvance(text, em), above: em / 2, below: em / 2,
    svg: text.trim() ? `<text x="0" y="0" font-size="${em}"${weight}${slope} fill="${style.color ?? "#171717"}" dominant-baseline="central" xml:space="preserve">${escapeXml(text)}</text>` : "" };
}

export function lineBox(boxes: Box[], em: number): Box {
  let width = 0, above = em / 2, below = above;
  const svg = boxes.map(box => {
    const x = width;
    width += box.width;
    above = Math.max(above, box.above);
    below = Math.max(below, box.below);
    return move(box, x);
  }).join("");
  return { width, above, below, svg };
}

/** The outside margins belong to the row's advance, never to the filled area. */
export function framedBox(box: Box, em: number, frame: WordTextFrame): Box {
  const { line, shape, stroke, fill } = frame;
  const pen = stroke ? frame.width / paperScale : 0;
  const dx = frame.gapX / paperScale, dy = frame.gapY / paperScale;
  const pad = frame.insetX / paperScale + (shape === 5 ? .5 : shape === 6 || shape === 7 ? .4 : 0) * em;
  const width = Math.max(box.width, frame.minimum * em) + 2 * pad + pen;
  const height = box.above + box.below + 2 * frame.insetY / paperScale + pen;
  const top = (height + box.above - box.below) / 2;
  const dash = !pen || line === "solid" ? "" : line === "dotted"
    ? ` stroke-dasharray="${pen} ${pen}"` : ` stroke-dasharray="${pen * 4} ${pen * 2}"`;
  const paint = `fill="${fill ?? "none"}" stroke="${stroke ?? "none"}" stroke-width="${pen}"${dash}`;
  let border = "";
  if (fill || pen) {
    if (shape === 1) {
      border = `<ellipse cx="${width/2}" cy="${height/2}" rx="${width/2}" ry="${height/2}" ${paint}/>`;
    } else {
      const radius = Math.min(width/2, height/2, shape === 2 ? em/4 : shape === 3 || shape === 4 ? .4*em : Infinity);
      const a = [2, 3, 5, 6].includes(shape) ? radius : 0;
      const b = [2, 4, 5, 7].includes(shape) ? radius : 0;
      const c = [2, 3, 5, 7].includes(shape) ? radius : 0;
      const d = [2, 4, 5, 6].includes(shape) ? radius : 0;
      const path = `M${a} 0H${width-b}Q${width} 0 ${width} ${b}V${height-c}Q${width} ${height} ${width-c} ${height}` +
        `H${d}Q0 ${height} 0 ${height-d}V${a}Q0 0 ${a} 0Z`;
      border = `<path d="${path}" ${paint}/>`;
    }
    border = `<g transform="translate(${dx + pen/2} ${-top})">${border}</g>`;
  }
  const outerWidth = width + pen + 2 * dx;
  return { width: outerWidth, above: top + pen/2 + dy, below: height - top + pen/2 + dy,
    svg: border + move(box, (outerWidth - box.width) / 2) };
}
