import { importCropRect, type PixelRect } from "./crop";
import type { ImportBox } from "./transcript";

export interface PdfTableGrid { rows: number; columns: number; horizontal: number[]; vertical: number[] }

/** Long straight source rules constrain cell counts independently of the model.
 * A small tolerance accommodates scan skew; text strokes alone are insufficient. */
export function detectPdfTableGrid(pixels: Uint8Array, size: { width: number; height: number }, rect: PixelRect): PdfTableGrid | undefined {
  const ink = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= size.width || y >= size.height) return false;
    const offset = (y * size.width + x) * 4;
    return pixels[offset + 3] > 32 && Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]) < 180;
  };
  const rules = (horizontal: boolean) => {
    const start = horizontal ? rect.y : rect.x, count = horizontal ? rect.height : rect.width;
    const across = horizontal ? rect.x : rect.y, length = horizontal ? rect.width : rect.height;
    const groups: number[][] = [];
    for (let line = start; line < start + count; line++) {
      let covered = 0, run = 0, longest = 0;
      for (let point = across + 4; point < across + length - 4; point++) {
        let hit = false;
        for (let offset = -2; offset <= 2; offset++) {
          if (horizontal ? ink(point, line + offset) : ink(line + offset, point)) { hit = true; break; }
        }
        if (hit) { covered++; longest = Math.max(longest, ++run); } else run = 0;
      }
      if (covered < (length - 8) * .85 || longest < (length - 8) * .8) continue;
      const group = groups.at(-1);
      if (group && line - group.at(-1)! <= 4) group.push(line); else groups.push([line]);
    }
    return groups.map(group => Math.round((group[0] + group.at(-1)!) / 2));
  };
  const horizontal = rules(true), vertical = rules(false);
  if (horizontal.length < 2 || vertical.length < 2 || horizontal.length > 101 || vertical.length > 9) return;
  if (horizontal[0] - rect.y > Math.max(12, rect.height * .1) || rect.y + rect.height - horizontal.at(-1)! > Math.max(12, rect.height * .1)
    || vertical[0] - rect.x > Math.max(12, rect.width * .1) || rect.x + rect.width - vertical.at(-1)! > Math.max(12, rect.width * .1)) return;
  return { rows: horizontal.length - 1, columns: vertical.length - 1, horizontal, vertical };
}

/** The printed table lines in each of the places `boxes` of a page, or nothing where it has none. */
export const pdfTableGrids = (page: string, boxes: ImportBox[]) => boxes.map(box => {
  const source = importCropRect(page, box);
  return detectPdfTableGrid(source.image.toBitmap(), source.size, source.rect);
});
