import { OPS, type PDFPageProxy } from "pdfjs-dist";
import type { MeasuredLook, MeasuredRun, MeasuredShape, PageDrawing } from "../../../shared/document/pageMeasure";

type Matrix = number[];
type Box = [number, number, number, number];
interface Font { name?: string; bold?: boolean; black?: boolean; fontMatrix?: ArrayLike<number>; vertical?: boolean }
interface Lookup { font(id: string): Font | undefined; shading(id: string): unknown }
interface Paint { color: string; gradient?: string[]; pattern?: boolean }

const multiply = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
/** A rectangle given by two corners, as the upright box around it once placed. */
const placed = (m: Matrix, x0: number, y0: number, x1: number, y1: number): Box => {
  const xs = [m[0] * x0 + m[2] * y0, m[0] * x1 + m[2] * y0, m[0] * x0 + m[2] * y1, m[0] * x1 + m[2] * y1].map(x => x + m[4]);
  const ys = [m[1] * x0 + m[3] * y0, m[1] * x1 + m[3] * y0, m[1] * x0 + m[3] * y1, m[1] * x1 + m[3] * y1].map(y => y + m[5]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const within = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

/** The font's own name: without its subset tag, and with a Chinese name written in GBK read as one. */
export function pdfFontName(raw: string): string {
  const name = raw.replace(/^[A-Z]{6}\+/, "");
  if (!/[\u0080-\u00ff]/.test(name) || /[^\u0000-\u00ff]/.test(name)) return name;
  try { return new TextDecoder("gbk", { fatal: true }).decode(Uint8Array.from(name, char => char.charCodeAt(0))); } catch { return name; }
}

/** A colour as it looks on white paper once drawn this see-through. */
function onPaper(color: string, alpha: number): string {
  if (alpha >= .995 || !/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  return "#" + [1, 3, 5].map(at => Math.round(255 - (255 - parseInt(color.slice(at, at + 2), 16)) * alpha).toString(16).padStart(2, "0")).join("");
}

/** The colours a gradient runs through, wherever this version of the reader keeps them. */
function gradientColors(shading: unknown): string[] {
  const found: string[] = [];
  const visit = (value: unknown, depth: number) => {
    if (depth > 4 || found.length > 40) return;
    if (typeof value === "string") { if (/^#[0-9a-f]{6}$/i.test(value)) found.push(value.toLowerCase()); }
    else if (Array.isArray(value)) value.forEach(item => visit(item, depth + 1));
  };
  visit(shading, 0);
  return found.filter((color, index) => color !== found[index - 1]);
}

/**
 * Everything a page shows, with where it is in points from the page's top left: each run of words with its size, font and
 * colour, and each shape and picture with its colour. Read from the page's drawing steps, so a printed book and a paper of
 * ChalkLee's own printed for a preview are measured alike.
 */
export function readPageDrawing(operations: { fnArray: ArrayLike<number>; argsArray: ArrayLike<any> }, viewport: { width: number; height: number; transform: readonly number[] }, lookup: Lookup): PageDrawing {
  const runs: MeasuredRun[] = [], shapes: MeasuredShape[] = [];
  const initial = () => ({ matrix: Array.from(viewport.transform) as Matrix, clip: [0, 0, viewport.width, viewport.height] as Box, fill: { color: "#000000" } as Paint, stroke: { color: "#000000" } as Paint,
    fillAlpha: 1, strokeAlpha: 1, lineWidth: 1, font: "", size: 0, charSpacing: 0, wordSpacing: 0, scale: 1, leading: 0, rise: 0, mode: 0 });
  let state = initial(), text: Matrix = [1, 0, 0, 1, 0, 0], line = text, clipping = false;
  const saved: ReturnType<typeof initial>[] = [];
  const save = () => { saved.push({ ...state }); }, restore = () => { state = saved.pop() ?? initial(); };
  const move = (x: number, y: number) => { line = multiply(line, [1, 0, 0, 1, x, y]); text = line; };
  const looks = (paint: Paint, alpha: number): MeasuredLook => ({ color: onPaper(paint.color, alpha), ...(paint.gradient?.length ? { gradient: paint.gradient.map(color => onPaper(color, alpha)) } : {}), ...(paint.pattern ? { pattern: true } : {}) });
  const show = (glyphs: any) => {
    const font = lookup.font(state.font), units = Math.abs(font?.fontMatrix?.[0] ?? .001) || .001;
    const start = multiply(state.matrix, multiply(text, [1, 0, 0, 1, 0, state.rise]));
    let words = "", advance = 0, inked = 0;
    for (const glyph of Array.isArray(glyphs) ? glyphs : []) {
      if (typeof glyph === "number") { advance -= glyph / 1000 * state.size * state.scale; continue; }
      if (!glyph) continue;
      words += glyph.unicode ?? "";
      advance += ((glyph.width ?? 0) * units * state.size + state.charSpacing + (glyph.isSpace ? state.wordSpacing : 0)) * state.scale;
      if (String(glyph.unicode ?? "").trim()) inked = advance - state.charSpacing * state.scale;
    }
    const along = Math.hypot(start[0], start[1]), size = state.size * Math.hypot(start[2], start[3]);
    if (words.trim() && ![3, 7].includes(state.mode) && size > .5) {
      const paint = [1, 5].includes(state.mode) ? looks(state.stroke, state.strokeAlpha) : looks(state.fill, state.fillAlpha);
      const lead = words.length - words.trimStart().length, right = start[4] + inked * along;
      const [x0, y0, x1, y1] = state.clip;
      // Drawn outside what shows through the clip, such as the other half of a number in two colours.
      if (right > x0 && start[4] < x1 && start[5] - size < y1 && start[5] > y0) runs.push({ text: words, x: start[4] + (lead ? lead * size * .25 : 0), right, y: start[5], size,
        font: pdfFontName(font?.name ?? ""), bold: !!(font?.bold || font?.black), upright: Math.abs(start[1]) < .02 * along,
        color: paint.gradient?.[0] ?? paint.color });
    }
    text = multiply(text, [1, 0, 0, 1, advance, 0]);
  };
  const shape = (box: Box, look: Omit<MeasuredShape, "box">) => {
    const seen = within(box, state.clip);
    if (seen[2] - seen[0] >= 0 && seen[3] - seen[1] >= 0 && (seen[2] - seen[0] > .2 || seen[3] - seen[1] > .2)) shapes.push({ box: seen, ...look });
  };
  for (let index = 0; index < operations.fnArray.length; index++) {
    const op = operations.fnArray[index], args = operations.argsArray[index];
    switch (op) {
      case OPS.save: save(); break;
      case OPS.restore: restore(); break;
      case OPS.transform: state.matrix = multiply(state.matrix, Array.from(args as ArrayLike<number>)); break;
      case OPS.paintFormXObjectBegin:
        save();
        if (args?.[0]?.length === 6) state.matrix = multiply(state.matrix, Array.from(args[0] as ArrayLike<number>));
        if (args?.[1]?.length === 4) state.clip = within(state.clip, placed(state.matrix, args[1][0], args[1][1], args[1][2], args[1][3]));
        break;
      case OPS.paintFormXObjectEnd: restore(); break;
      case OPS.setGState:
        for (const [key, value] of args?.[0] ?? []) {
          if (key === "ca") state.fillAlpha = value; else if (key === "CA") state.strokeAlpha = value; else if (key === "LW") state.lineWidth = value;
          else if (key === "Font" && Array.isArray(value)) [state.font, state.size] = value as [string, number];
        }
        break;
      case OPS.setLineWidth: state.lineWidth = args[0]; break;
      case OPS.setFillRGBColor: if (typeof args?.[0] === "string") state.fill = { color: args[0] }; break;
      case OPS.setStrokeRGBColor: if (typeof args?.[0] === "string") state.stroke = { color: args[0] }; break;
      case OPS.setFillColorN: case OPS.setStrokeColorN: {
        const gradient = args?.[0] === "Shading" ? gradientColors(lookup.shading(args[1])) : [];
        const paint: Paint = args?.[0] === "Shading" ? { color: gradient[0] ?? "#808080", gradient: gradient.length ? gradient : ["#808080"] } : { color: "#808080", pattern: true };
        if (op === OPS.setFillColorN) state.fill = paint; else state.stroke = paint;
        break;
      }
      case OPS.clip: case OPS.eoClip: clipping = true; break;
      case OPS.constructPath: {
        const extent = args?.[2];
        if (extent?.length === 4 && Number.isFinite(extent[0])) {
          const box = placed(state.matrix, extent[0], extent[1], extent[2], extent[3]), how = args[0];
          const fills = [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(how);
          const strokes = [OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(how);
          if (fills || strokes) shape(box, { ...(fills ? { fill: looks(state.fill, state.fillAlpha) } : {}),
            ...(strokes ? { stroke: looks(state.stroke, state.strokeAlpha), lineWidth: state.lineWidth * Math.sqrt(Math.abs(state.matrix[0] * state.matrix[3] - state.matrix[1] * state.matrix[2])) } : {}) });
          if (clipping) state.clip = within(state.clip, box);
        }
        clipping = false;
        break;
      }
      case OPS.shadingFill: { const gradient = gradientColors(lookup.shading(args?.[0])); shape(state.clip, { fill: { color: gradient[0] ?? "#808080", gradient: gradient.length ? gradient : ["#808080"] } }); break; }
      case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintImageMaskXObject: case OPS.paintSolidColorImageMask:
        shape(placed(state.matrix, 0, 0, 1, 1), { picture: true }); break;
      case OPS.beginText: text = line = [1, 0, 0, 1, 0, 0]; break;
      case OPS.setFont: [state.font, state.size] = args; if (state.size < 0) state.size = -state.size; break;
      case OPS.setCharSpacing: state.charSpacing = args[0]; break;
      case OPS.setWordSpacing: state.wordSpacing = args[0]; break;
      case OPS.setHScale: state.scale = args[0] / 100; break;
      case OPS.setLeading: state.leading = args[0]; break;
      case OPS.setTextRise: state.rise = args[0]; break;
      case OPS.setTextRenderingMode: state.mode = args[0]; break;
      case OPS.setTextMatrix: text = line = Array.from((args?.length === 6 ? args : args?.[0]) as ArrayLike<number>); break;
      case OPS.moveText: move(args[0], args[1]); break;
      case OPS.setLeadingMoveText: state.leading = -args[1]; move(args[0], args[1]); break;
      case OPS.nextLine: move(0, -state.leading); break;
      case OPS.showText: case OPS.showSpacedText: show(args?.[0]); break;
      case OPS.nextLineShowText: move(0, -state.leading); show(args?.[0]); break;
      case OPS.nextLineSetSpacingShowText: state.wordSpacing = args[0]; state.charSpacing = args[1]; move(0, -state.leading); show(args[2]); break;
    }
  }
  return { width: viewport.width, height: viewport.height, runs, shapes };
}

export async function measurePdfPage(page: PDFPageProxy): Promise<PageDrawing> {
  const operations = await page.getOperatorList();
  const read = (id: string) => { for (const objects of [page.commonObjs, page.objs]) try { if (objects.has(id)) return objects.get(id); } catch { /* Not read yet: measured without it. */ } };
  return readPageDrawing(operations, page.getViewport({ scale: 1 }), { font: read, shading: read });
}
