import type { WordTextFrame } from "../model";
import type { Binary } from "./binary";
import type { DrawingStyles } from "./drawing";
import type { Equation } from "./formula";
import { defaultTextSize, paperScale } from "./metrics";
import type { StyleReader } from "./styleReader";
import { inkOpacity, printColor } from "./styles";

export interface BoxStyle extends Omit<WordTextFrame, "stroke" | "fill"> {
  pen: number;
  brush: number;
}

// The minimum is in tenths of the current font height. Insets, outside
// gaps, and pen width are physical lengths. Both inks use the page palette.
export function readBoxStyles(reader: StyleReader) {
  const length = () => reader.word() * paperScale;
  return reader.list((): BoxStyle => {
    const flags = reader.word(), dash = flags >> 4 & 15;
    return { shape: flags & 15, line: dash === 1 ? "dotted" : dash ? "dashed" : "solid",
      minimum: (flags >> 8) / 10, width: length(),
      insetX: length(), gapX: length(), insetY: length(), gapY: length(),
      pen: reader.int() >>> 0, brush: reader.int() >>> 0 };
  });
}

/** Before the shared style directory, an equation frame carried a
 * packed pen and two colors. Older framed delimiters have no such
 * trailer and use the default pen. Keep local IDs outside the unsigned
 * directory so text and figure labels resolve the same geometry. */
export function equationFrame(data: Binary, at: number, start: number, delimiter: boolean, styles?: DrawingStyles) {
  const version = data.int(8);
  let mode = data.word(at + 4);
  const shared = !delimiter && version >= 0x0200012f;
  const key = shared ? data.word(start) : 0xffff;
  const end = start + (delimiter ? 0 : shared ? 2 : version >= 0x0200002e ? 16 : 12);
  if (end > data.byteLength) throw new RangeError();
  if (delimiter || version < 0x0109092d) {
    mode &= 0x80ff;
    if (!(mode & 0xf0)) mode |= 0xf0;
  }
  if (!styles || (mode & 0xf0) !== 0xf0) return { key, end };
  let box: BoxStyle;
  const tag = mode & 15;
  if (delimiter || shared) {
    const padded = !!(mode & 0x8000);
    box = { shape: tag === 14 ? 5 : tag === 13 ? 2 : 0, line: "solid", width: 80 * paperScale, minimum: 0,
      insetX: padded ? 200 * paperScale : 0, insetY: padded ? 120 * paperScale : 0,
      gapX: 160 * paperScale, gapY: 0, pen: 0xff01, brush: 0 };
  } else {
    const shape = tag === 14 ? 1 : tag === 13 ? 2 : tag === 10 ? 0 : tag;
    const font = data.word(at + 2);
    const height = styles.fonts.get(font)?.size ?? defaultTextSize;
    const inset = mode & 0x8000 ? (Math.floor(height / paperScale / 400) + 2) * 40 : 0;
    const ink = data.int(start + 4) >>> 0, dash = data.byte(start + 3) & 15;
    box = { shape, line: dash === 1 ? "dotted" : dash ? "dashed" : "solid",
      width: data.word(start) * paperScale, minimum: data.byte(start + 2) / 10,
      insetX: (inset + (shape >= 8 ? 400 : 0)) * paperScale, insetY: inset * paperScale,
      gapX: 120 * paperScale, gapY: 40 * paperScale,
      pen: ink && ink !== 0xffffff ? ink : styles.inks?.get(font) ?? 0xff01,
      brush: data.int(start + 8) >>> 0 };
  }
  const local = -at - 1;
  (styles.inlineBoxes ??= new Map()).set(local, box);
  return { key: local, end };
}

const corners = ["0", "50%", ".25em", ".4em 0", "0 .4em", "999px", "999px 0 0 999px", "0 999px 999px 0"];

export function frameCss(box: WordTextFrame) {
  const { stroke, fill, line, width, minimum, shape, insetX, insetY, gapX, gapY } = box;
  const edge = stroke && width ? `border:${width}px ${line} ${stroke};` : "";
  const paint = fill ? `background-color:${fill};` : "";
  const radius = corners[shape] ?? "0";
  const extra = shape === 5 ? ".5em" : shape === 6 || shape === 7 ? ".4em" : "0px";
  return edge + paint + `border-radius:${radius};padding:${insetY}px calc(${insetX}px + ${extra});` +
    `margin:${gapY}px ${gapX}px;min-width:${minimum}em;text-align:center`;
}

export function labelFrame(key: number, styles?: DrawingStyles): WordTextFrame | undefined {
  const box = key < 0 ? styles?.inlineBoxes?.get(key) : styles?.boxes?.get(key);
  if (!box || !styles) return;
  const color = (ink: number) => {
    const alpha = Math.round(inkOpacity(ink) * 255);
    if (!alpha) return;
    const rgb = printColor(ink, styles);
    if (!/^#[\da-f]{6}$/i.test(rgb)) return;
    return rgb + (alpha < 255 ? alpha.toString(16).padStart(2, "0") : "");
  };
  const { pen, brush, ...size } = box;
  const stroke = color(pen), fill = color(brush);
  return { ...size, stroke, fill };
}

export function framed(value: Equation, key: number, font: number, styles?: DrawingStyles): Equation {
  const frame = labelFrame(key, styles);
  if (!frame || !styles) return value;
  const { fill, stroke } = frame;
  const ink = styles.fonts.get(font);
  const textColor = fill && ink?.color && /^#[\da-f]{6}$/i.test(ink.color) ? ink.color : undefined;
  if (value.plain !== undefined) {
    value.printFrame = frame;
    if (textColor) value.color = textColor;
  }
  const blank = value.latex === "□";
  if (stroke && frame.width) value.latex = `\\boxed{${blank ? "\\phantom{0}" : value.latex}}`;
  const digit = blank || /^<mrow><mn>\d<\/mn><\/mrow>$/.test(value.ml);
  const content = blank ? '<mspace width=".5em"/>' : value.ml;
  const strut = digit ? '<mspace height=".8em" depth=".18em"/>' : "";
  const style = frameCss(frame) + (textColor ? ";color:" + textColor : "");
  // Single digits and empty frames in arithmetic exercises have the
  // same advance so that a missing digit never moves another column.
  const pad = digit && !frame.insetX ? '<mspace width=".24em"/>' : "";
  value.ml = `<mrow data-ee-frame="${key}" style="${style}">${strut}${pad}${content}${pad}</mrow>`;
  return value;
}
