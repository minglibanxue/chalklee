import type { ImportUnit } from "../../shared/conversion/types";
import { importCropRect, uncoveredPageBand } from "./crop";
import { OcrError, type OcrBox, type OcrLayout, type OcrReference, type PageRecognizer } from "./ocrReference";

const MOST_PARTS = 3, PART_MS = 30_000;
/** Room over and under a band, in thousandths of the page, less than between two lines. */
const ROOM = 6;

/** What a line says, without spaces and punctuation, which are read differently each time. */
const said = (line: string) => line.replace(/[^\p{L}\p{N}]/gu, "");
/** Whether two lines are one read twice: a character in eight may have been read as another. */
function readAgain(one: string, two: string): boolean {
  const a = [...said(one)], b = [...said(two)];
  return a.length > 0 && a.length === b.length && a.filter((char, at) => char !== b[at]).length <= Math.floor(a.length / 8);
}
/** The lines of blocks in order, each with its block. A figure or table is a line like no other. */
const linesOf = (layouts: readonly OcrLayout[]) => layouts.flatMap(layout => layout.type === "text" && layout.text ? layout.text.split("\n").map(text => ({ layout, text })) : [{ layout, text: "" }]);
/** A short line alone can be printed twice, as a row of choices is. */
const LEAST_SAID = 6;

/** How many of the lines at the end of `before` are read again at the start of `after`. */
function linesReadAgain(before: readonly { text: string }[], after: readonly { text: string }[]): number {
  for (let count = Math.min(before.length, after.length); count > 0; count--) {
    const last = before.slice(-count);
    if (last.every((line, at) => readAgain(line.text, after[at].text)) && last.some(line => said(line.text).length >= LEAST_SAID)) return count;
  }
  return 0;
}

const around = (a: OcrBox, b: OcrBox): OcrBox => {
  const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
};

/**
 * The blocks over a band, in it and under it, in order, without the lines of the band's that those next to it have
 * already. OCR can put the words of several blocks in the first, whose place is then too small for them, and the others
 * have no words. What is left of their places was read again, and every line of it stood in the document twice. The
 * block that has the lines gets the place they were read in.
 */
function withoutLinesReadAgain(over: readonly OcrLayout[], band: readonly OcrLayout[], under: readonly OcrLayout[]): OcrLayout[] {
  const places = new Map<OcrLayout, OcrBox>(), gone = new Map<OcrLayout, Set<number>>();
  const lines = linesOf(band), above = linesOf(over), below = linesOf(under);
  const first = linesReadAgain(above, lines), last = linesReadAgain(lines.slice(first), below);
  const drop = (at: number, owner: OcrLayout) => {
    const { layout } = lines[at];
    places.set(owner, around(places.get(owner) ?? owner.box, layout.box));
    gone.set(layout, (gone.get(layout) ?? new Set<number>()).add(at - lines.findIndex(line => line.layout === layout)));
  };
  for (let at = 0; at < first; at++) drop(at, above[above.length - first + at].layout);
  for (let at = 0; at < last; at++) drop(lines.length - last + at, below[at].layout);
  const left = band.flatMap(layout => {
    const without = gone.get(layout);
    if (!without) return [layout];
    const text = layout.text!.split("\n").filter((_line, at) => !without.has(at)).join("\n");
    return text.trim() ? [{ ...layout, text }] : [];
  });
  return [...over, ...left, ...under].map(layout => places.has(layout) ? { ...layout, box: places.get(layout)! } : layout);
}

/** A reading of the whole page, with that of a band of it, given as the band's top and height, in its place. */
export function joinBand(reading: OcrReference, rest: OcrReference, [top, height]: [number, number], name: string): OcrReference {
  const placed = ([x, y, w, h]: OcrBox): OcrBox => [x, top + y * height / 1000, w, h * height / 1000];
  const layouts = rest.layouts.map(layout => ({ ...layout, id: `${name}_${layout.id}`, box: placed(layout.box), ...(layout.pictures ? { pictures: layout.pictures.map(placed) } : {}) }));
  const tables = rest.tables.map(table => ({ ...(table as object), ...((table as { id?: string }).id ? { id: `${name}_${(table as { id: string }).id}` } : {}) }));
  // Nothing that was read is beside it, so all that comes after it on the page is under it.
  const at = reading.layouts.findIndex(layout => layout.box[1] + layout.box[3] / 2 > top + height / 2);
  const index = at < 0 ? reading.layouts.length : at;
  return { ...reading, layouts: withoutLinesReadAgain(reading.layouts.slice(0, index), layouts, reading.layouts.slice(index)), tables: [...reading.tables, ...tables] as OcrReference["tables"] };
}

/**
 * A reading with what it left out, read on its own. OCR can stop partway down a page each time it is asked, and still say
 * it is finished; the rest of the page alone is read as any other picture. The model would read the whole page again,
 * which takes a minute, and can change what has been read well. `limit` is how tall a band may stay unread. Where no
 * more can be read, what has been is given back, for the caller to judge.
 */
export async function readRest(recognizer: PageRecognizer, page: ImportUnit["images"][number], reading: OcrReference, limit: number, signal: AbortSignal): Promise<OcrReference> {
  let whole = reading;
  for (let part = 1; part <= MOST_PARTS; part++) {
    const unread = (layouts: OcrReference["layouts"]) => uncoveredPageBand(page.dataUrl, layouts.map(layout => layout.box));
    const band = unread(whole.layouts);
    if (band.height <= limit) return whole;
    const top = Math.max(0, band.top - ROOM), height = Math.min(1000, band.top + band.height + ROOM) - top;
    const { image, rect } = importCropRect(page.dataUrl, [0, top, 1000, height]);
    let rest: OcrReference;
    try { rest = await recognizer.recognize(image.crop(rect).toPNG().toString("base64"), `${page.id}-part-${part}.png`, AbortSignal.any([signal, AbortSignal.timeout(PART_MS)])); }
    catch (error) {
      signal.throwIfAborted();
      if (error instanceof OcrError && error.account) throw error;
      return whole;
    }
    const joined = joinBand(whole, rest, [top, height], `part_${part}`);
    // The same band again would be read the same.
    if (unread(joined.layouts).height >= band.height) return whole;
    whole = joined;
  }
  return whole;
}
