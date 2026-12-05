import type { SourceBox } from "../editor/sourceLinks";

/** Pixels of an area as a canvas gives them, four bytes to a pixel. */
export interface InkArea { width: number; height: number; data: Uint8ClampedArray }
type PixelBox = [number, number, number, number];

// Light grey, as a watermark or a page's shading, is not what the page prints.
const dark = (area: InkArea, x: number, y: number) => {
  const at = (y * area.width + x) * 4;
  return area.data[at] + area.data[at + 1] + area.data[at + 2] < 600;
};

/**
 * Where each of a row of pictures printed side by side is, from the print of the row: split at its widest gaps, one
 * fewer than the pictures, each part as wide as its picture is among them, in their order. `widths`: the pictures'
 * widths on paper. Null when the print does not part so, as pictures one under another, or touching.
 */
export function splitFigureRow(area: InkArea, widths: readonly number[]): PixelBox[] | null {
  const count = widths.length;
  if (!count || !area.width || !area.height) return null;
  const inked: boolean[] = [];
  for (let x = 0; x < area.width; x++) {
    let found = false;
    for (let y = 0; y < area.height && !found; y++) found = dark(area, x, y);
    inked.push(found);
  }
  const runs: [number, number][] = [];
  inked.forEach((value, x) => {
    if (!value) return;
    const last = runs.at(-1);
    if (last && last[1] === x) last[1] = x + 1;
    else runs.push([x, x + 1]);
  });
  if (runs.length < count) return null;
  const gaps = runs.slice(1).map((run, index) => ({ index, width: run[0] - runs[index][1] }));
  const chosen = [...gaps].sort((a, b) => b.width - a.width || a.index - b.index).slice(0, count - 1);
  const next = gaps.filter(gap => !chosen.includes(gap)).reduce((most, gap) => Math.max(most, gap.width), 0);
  // The gaps between pictures are clearly wider than any within one.
  if (chosen.some(gap => gap.width < 3 || gap.width <= next * 1.2)) return null;
  const cuts = chosen.map(gap => gap.index).sort((a, b) => a - b);
  const parts: [number, number][] = [];
  let start = 0;
  for (const cut of [...cuts, runs.length - 1]) {
    parts.push([runs[start][0], runs[cut][1]]);
    start = cut + 1;
  }
  const printed = parts.reduce((sum, [left, right]) => sum + right - left, 0), paper = widths.reduce((sum, width) => sum + width, 0);
  if (paper > 0 && parts.some(([left, right], index) => {
    const share = (right - left) / printed / (widths[index] / paper);
    return !(share > .6 && share < 1.6);
  })) return null;
  return parts.map(([left, right]) => {
    let top = area.height, bottom = -1;
    for (let y = 0; y < area.height; y++) for (let x = left; x < right; x++) if (dark(area, x, y)) { top = Math.min(top, y); bottom = Math.max(bottom, y); break; }
    return [left, top, right - left, bottom - top + 1];
  });
}

/** The pixels of a box of a page as drawn on screen, and how to go back to thousandths of the page; null where it is not drawn. */
export function pageInk(page: HTMLElement, box: SourceBox): { area: InkArea; toPage(pixels: PixelBox): SourceBox } | null {
  const canvas = page.querySelector<HTMLCanvasElement>(".canvasWrapper canvas");
  if (!canvas?.width || !canvas.height) return null;
  const sx = canvas.width / 1000, sy = canvas.height / 1000;
  const left = Math.max(0, Math.floor(box[0] * sx)), top = Math.max(0, Math.floor(box[1] * sy));
  const width = Math.min(canvas.width - left, Math.ceil(box[2] * sx)), height = Math.min(canvas.height - top, Math.ceil(box[3] * sy));
  if (width <= 0 || height <= 0) return null;
  let data: Uint8ClampedArray;
  try { data = canvas.getContext("2d")!.getImageData(left, top, width, height).data; } catch { return null; }
  return {
    area: { width, height, data },
    toPage: ([x, y, w, h]) => [(left + x) / sx, (top + y) / sy, w / sx, h / sy]
  };
}

/** The question numbers a figure's caption names, "第5题图", "第 12 题图（1）", among what is printed in and just under a box. */
export function captionNumbers(text: string): number[] {
  return [...new Set([...text.replace(/\s+/g, "").matchAll(/第(\d{1,3})题图/g)].map(match => Number(match[1])))];
}
