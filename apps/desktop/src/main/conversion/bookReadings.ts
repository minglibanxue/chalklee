import { nativeImage } from "electron";
import type { ImportUnit } from "../../shared/conversion/types";
import { readsAsBook } from "./bookStructure";
import { uncoveredPageInk } from "./crop";
import type { DeepSeekPageRecognizer } from "./deepseekOcr";
import { OcrError, type OcrReference } from "./ocrReference";
import { readOcrPageInk, type OcrPageInk } from "./ocrPageCheck";
import { pagesPdf } from "./pagesPdf";

type PageImage = ImportUnit["images"][number];

/** Pages sent as one file. A file is read page after page, so files this long are read side by side. */
const FILE_PAGES = 20;
/** The service reads 15 at once for an account; one is left for whatever else the teacher does with it. */
const READS_AT_ONCE = 14;
/** How often a page that neither way could read whole is read once more; one that a single way could is, once. */
const READS_ALONE = 2;
/** A page's image is read in seconds, also one that goes round in circles, and a file of pages in ten or twenty. */
const IMAGE_TIME_MS = 30000, FILE_TIME_MS = 60000, ALONE_TIME_MS = 20000;
/** A few lines are read in two or three seconds; one that goes round in circles is not waited for. */
const PART_TIME_MS = 8000;

/** What a page's readings are: the better one first, with its printed shapes but not its pixels, which are large. */
export interface BookPageReading { readings: OcrReference[]; ink?: Omit<OcrPageInk, "pixels"> }

/** The lines a reading gives as words, its tables and pictures left out. */
export const readingLines = (reading: OcrReference) => reading.layouts.flatMap(layout => layout.text && layout.type !== "table" ? layout.text.split("\n") : []);

export interface BookReadings {
  /** Whether the pages, as first read, are a chaptered book's. */
  chaptered(): Promise<boolean>;
  /** Both readings of a page, once they are there; none when the service could read it neither way. */
  page(id: string): Promise<BookPageReading>;
  /** What an enlarged part of a page says when it is read on its own; undefined where that reading fails. */
  part(dataUrl: string): Promise<string | undefined>;
  /** How tall type is on the pages around this one, for a page whose own large drawings hide it. */
  usualType(id: string): Promise<number | undefined>;
}

/** A page's image in a PDF of its own, which the service reads another way than the image; undefined where it cannot. */
export async function readPageFile(recognizer: DeepSeekPageRecognizer, page: PageImage, signal: AbortSignal): Promise<OcrReference | undefined> {
  const image = nativeImage.createFromDataURL(page.dataUrl), size = image.getSize();
  const pdf = await pagesPdf(1, () => ({ pixels: image.toBitmap(), ...size, widthPt: page.widthPt, heightPt: page.heightPt }));
  return (await recognizer.recognizePages(pdf, [size], `${page.id}.pdf`, signal))[0];
}

/** Runs tasks so many at a time, in the order they come, or ahead of the others. */
function taking(count: number) {
  const waiting: (() => void)[] = [];
  let running = 0;
  return async <T>(task: () => Promise<T>, ahead = false): Promise<T> => {
    // A place that comes free goes straight to whoever waits: nobody can take it before they wake up, which would be one too many.
    if (running < count) running++;
    else await new Promise<void>(resolve => { if (ahead) waiting.unshift(resolve); else waiting.push(resolve); });
    try { return await task(); } finally { const next = waiting.shift(); if (next) next(); else running--; }
  };
}

/**
 * Reads a long scan twice: its pages together as files, which takes seconds, and each page's image on its own. The two
 * make different mistakes and fail on different pages, so each is the other's check and stands in for it. A problem
 * with the account stops every read and is thrown to whoever waits for a page.
 */
export function readBook(recognizer: DeepSeekPageRecognizer, pages: readonly PageImage[], unreadBand: number, parentSignal: AbortSignal): BookReadings {
  const stopped = new AbortController(), signal = AbortSignal.any([parentSignal, stopped.signal]), take = taking(READS_AT_ONCE);
  // Timed from when a read takes its place, not while it waits for one.
  const within = (time: number) => AbortSignal.any([signal, AbortSignal.timeout(time)]);
  let account: OcrError | undefined;
  // A refused account is noted before the next read takes this one's place.
  const attempt = <T>(read: () => Promise<T>, ahead = false): Promise<T | undefined> => take(async () => {
    if (account) return undefined;
    try { return await read(); } catch (error) {
      parentSignal.throwIfAborted();
      if (error instanceof OcrError && error.account) { account ??= error; stopped.abort(error); }
      return undefined;
    }
  }, ahead);
  const decode = (page: PageImage) => {
    const image = nativeImage.createFromDataURL(page.dataUrl);
    return { pixels: image.toBitmap(), ...image.getSize(), widthPt: page.widthPt, heightPt: page.heightPt };
  };
  const files: Promise<(OcrReference | undefined)[] | undefined>[] = [];
  for (let first = 0; first < pages.length; first += FILE_PAGES) {
    const part = pages.slice(first, first + FILE_PAGES);
    files.push((async () => {
      const sizes: { width: number; height: number }[] = [];
      let pdf: Buffer;
      // Packed without taking up a read, and then read ahead of the images still waiting: twenty pages depend on it.
      try {
        pdf = await pagesPdf(part.length, index => {
          signal.throwIfAborted();
          const image = decode(part[index]);
          sizes.push({ width: image.width, height: image.height });
          return image;
        });
      } catch { parentSignal.throwIfAborted(); return undefined; }
      return attempt(() => recognizer.recognizePages(pdf, sizes, `pages-${first + 1}.pdf`, within(FILE_TIME_MS)), true);
    })());
  }
  const images = pages.map(page => attempt(() => recognizer.recognize(page.dataUrl.slice(page.dataUrl.indexOf(",") + 1), `${page.id}.png`, within(IMAGE_TIME_MS))));
  const fromFile = async (index: number) => (await files[Math.floor(index / FILE_PAGES)])?.[index % FILE_PAGES];
  // From the front, as a book's first chapters already say what it is: its pages are checked while the rest is still
  // being read. Whichever of a page's two readings is there first will do.
  const firstReading = async (index: number) => {
    const image = images[index], file = fromFile(index);
    return await Promise.race([image, file]) ?? await image ?? await file;
  };
  const isChaptered = async () => {
    const lines: string[][] = [];
    for (let first = 0; first < pages.length; first += FILE_PAGES) {
      lines.push(...await Promise.all(pages.slice(first, first + FILE_PAGES).map(async (_page, index) => {
        const reading = await firstReading(first + index);
        return reading ? readingLines(reading) : [];
      })));
      if (account) throw account;
      if (readsAsBook(lines, pages.length)) return true;
    }
    return false;
  };
  let chaptered: Promise<boolean> | undefined;
  /**
   * Some pages send the reading of their image round in circles every time, whatever its size, and now and then that
   * of a file they are in. In a file of its own such a page is nearly always read, in two seconds.
   */
  const alone = async (index: number): Promise<OcrReference | undefined> => {
    const image = decode(pages[index]);
    let pdf: Buffer;
    try { pdf = await pagesPdf(1, () => image); } catch { parentSignal.throwIfAborted(); return undefined; }
    return (await attempt(() => recognizer.recognizePages(pdf, [{ width: image.width, height: image.height }], `page-${index + 1}.pdf`, within(ALONE_TIME_MS)), true))?.[0];
  };
  const read = pages.map(async (page, index): Promise<BookPageReading> => {
    const [own, file] = [await images[index], await fromFile(index)];
    if (account) throw account;
    const readings = [own, file].filter((reading): reading is OcrReference => !!reading);
    // A reading can stop partway down the page and still say it is finished.
    // Worked out once for each reading: the page's picture is decoded for it.
    const measured = new Map<OcrReference, number>();
    const unread = (reading: OcrReference) => {
      if (!measured.has(reading)) measured.set(reading, uncoveredPageInk(page.dataUrl, reading.layouts.map(layout => layout.box)));
      return measured.get(reading)!;
    };
    const whole = (reading: OcrReference) => unread(reading) <= unreadBand;
    // Without a second whole reading, the model would be the only check of the first.
    for (let again = 0; again < READS_ALONE; again++) {
      const count = readings.filter(whole).length;
      if (count > 1 || count && again) break;
      const found = await alone(index);
      if (account) throw account;
      if (found) readings.push(found);
    }
    // The whole ones first, as they come, and then the fuller ones.
    const partial = readings.filter(reading => !whole(reading)).sort((one, other) => unread(one) - unread(other));
    readings.splice(0, readings.length, ...readings.filter(whole), ...partial);
    readings.splice(2);
    const ink = readings.length ? readOcrPageInk(page.dataUrl, readings[0].layouts) : undefined;
    return { readings, ...(ink ? { ink: { size: ink.size, shapes: ink.shapes, type: ink.type } } : {}) };
  });
  // A page or file nobody waits for must not end the run when its reading fails.
  for (const item of [...read, ...files, ...images]) void (item as Promise<unknown>).catch(() => undefined);
  const indexOf = new Map(pages.map((page, index) => [page.id, index]));
  return {
    chaptered: () => chaptered ??= isChaptered(),
    page: id => read[indexOf.get(id)!],
    part: async dataUrl => (await attempt(() => recognizer.recognize(dataUrl.slice(dataUrl.indexOf(",") + 1), "part.png", AbortSignal.any([signal, AbortSignal.timeout(PART_TIME_MS)]))))?.layouts.map(layout => layout.text ?? "").join("\n"),
    usualType: async id => {
      const index = indexOf.get(id)!, near = await Promise.all(read.slice(Math.max(0, index - 4), index + 5));
      const types = near.flatMap(page => page.ink?.type ?? []).sort((a, b) => a - b);
      return types[Math.floor(types.length * .3)];
    }
  };
}
