import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { BALANCE_PROBLEM, conversionServiceProblem } from "../../shared/conversion/failure";
import { ocrSwitchedText } from "../../shared/settings/ocr";
import { chosenConversionOcr, externalOcr } from "../settings/ocr";
import { openConversionStorage } from "./cacheStorage";
import { conversionOcrFallback } from "./ocrFallback";
import type { OcrBox, OcrReference, PageRecognizer } from "./ocrReference";
import { ocrPageTranscript } from "./ocrTranscript";
import { OcrError, ocrServiceName, pageRecognizer, type ConversionOcr } from "./pageOcr";
import type { SourcePages } from "./previewHost";
import type { ImportBox } from "./transcript";

/** Raised with the version of what is cached, so a later change to it reads the pages again. */
const VERSION = 1;
export const MOST_OCR_PAGES = 5;
/** Pages read at once; each service still keeps its own turns. */
const PAGES_AT_ONCE = 3;
/** A page the caller stopped waiting for is still read to the end and kept, as the service has it already. */
const LEFT_PAGE_MS = 10 * 60_000;

export interface SourceOcrFigure { id: string; crop: ImportBox; alt?: string; questionNumber?: string; optionLabel?: string }
export type SourceOcrPage = { page: number; markdown: string; figures: SourceOcrFigure[]; uncertainties?: { box: ImportBox; reason: string }[]; warnings?: string[] }
  | { page: number; error: string };
export interface SourceOcrResult {
  service: string; pageCount: number; pages: SourceOcrPage[];
  /** Which service read each page read, when another went on once the balance of the first ran out. */
  readBy: Map<number, string>;
  /** Says which service went on, and from which page, once the balance of the first ran out. */
  note?: string;
}

/** Another OCR to go on with, by the name the teacher gave it; tests stand in for its service. */
export interface OcrSwitch { name: string; ocr: ConversionOcr; recognizer?: PageRecognizer }

export interface SourceOcrOptions {
  pdf: Uint8Array;
  /** Without pages, the first three, as many as the PDF has. */
  pages?: number[];
  /** The workspace, for where conversion caches are kept. */
  root: string;
  /** The OCR selected for the caller in settings. */
  ocr: ConversionOcr | undefined;
  /** The name the teacher gave it in settings. */
  name?: string;
  /**
   * The OCR to go on with once the balance of the one reading ran out, where the teacher allows it in settings; asked
   * again when that one's runs out too. None, and reading stops as it would without.
   */
  fallback?(): Promise<OcrSwitch | undefined>;
  render(pdf: Uint8Array, pages: number[], signal: AbortSignal): Promise<SourcePages>;
  signal?: AbortSignal;
  /** Tests stand in for the service. */
  recognizer?: PageRecognizer;
}

/** The service external AI applications may read with, chosen on the 外部连接 page, when there is one. */
export async function chosenOcrService(): Promise<string | undefined> {
  const chosen = await externalOcr();
  return chosen && ocrServiceName(chosen.ocr);
}

const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
/** Which service read a page: its address and space, never its keys. */
const serviceOf = (ocr: ConversionOcr) => JSON.stringify(ocr, (key, value) => /key|secret|token|fetch/i.test(key) ? undefined : value);

function cachedReading(value: unknown, pageCount: number): OcrReference | undefined {
  const saved = value as { version?: unknown; pageCount?: unknown; reading?: OcrReference } | null;
  if (saved?.version !== VERSION || saved.pageCount !== pageCount || !Array.isArray(saved.reading?.layouts) || !Array.isArray(saved.reading.tables)) return undefined;
  return saved.reading;
}

async function readCache(file: string): Promise<{ pageCount: number; reading: OcrReference } | undefined> {
  try {
    if ((await lstat(file)).isSymbolicLink()) return undefined;
    const value = JSON.parse(await readFile(file, "utf8"));
    const reading = typeof value?.pageCount === "number" ? cachedReading(value, value.pageCount) : undefined;
    return reading ? { pageCount: value.pageCount, reading } : undefined;
  } catch { return undefined; }
}

async function writeCache(file: string, pageCount: number, reading: OcrReference) {
  const temporary = `${file}.${randomUUID()}.next`;
  try {
    await writeFile(temporary, JSON.stringify({ version: VERSION, pageCount, reading }), { mode: 0o600, flag: "wx" });
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
}

type Region = [number, number, number, number];
/** One half of a two-page spread, read on its own, put back where it lies on the whole page. */
function onPage(reading: OcrReference, region: Region | undefined, prefix: string): OcrReference {
  if (!region) return reading;
  const [left, top, width, height] = region;
  const box = ([x, y, w, h]: OcrBox): OcrBox => [left * 1000 + x * width, top * 1000 + y * height, w * width, h * height].map(Math.round) as OcrBox;
  return {
    ...reading,
    layouts: reading.layouts.map(layout => ({ ...layout, id: prefix + layout.id, box: box(layout.box),
      ...(layout.pictures ? { pictures: layout.pictures.map(box) } : {}),
      ...(layout.lines ? { lines: layout.lines.map(line => line.box ? { ...line, box: box(line.box) } : line) } : {}) })),
    tables: reading.tables.map(table => table && typeof table === "object" && typeof (table as { id?: unknown }).id === "string" ? { ...table, id: prefix + (table as { id: string }).id } : table),
    imageCandidates: reading.imageCandidates.map(candidate => ({ ...candidate, id: prefix + candidate.id, box: box(candidate.box) }))
  };
}

function transcribed(page: number, reading: OcrReference): SourceOcrPage {
  const transcript = ocrPageTranscript(reading, { firstPage: page === 1, figureNames: true });
  return {
    page, markdown: transcript.markdown,
    figures: transcript.figures.flatMap(({ id, crop, alt, questionNumber, optionLabel }) => crop
      ? [{ id, crop, ...(alt ? { alt } : {}), ...(questionNumber ? { questionNumber } : {}), ...(optionLabel ? { optionLabel } : {}) }] : []),
    ...(transcript.uncertainties.length ? { uncertainties: transcript.uncertainties } : {}),
    ...(transcript.warnings.length ? { warnings: transcript.warnings } : {})
  };
}

/** Pages of an original read with a service, by page, and the pages it could not read with why. */
export interface SourceReadings {
  service: string; pageCount: number; wanted: number[]; readings: Map<number, OcrReference>; failures: Map<number, string>;
  /** The OCR reading ended with, and which service read each page. */
  ocr: ConversionOcr; readBy: Map<number, string>;
  /** The OCR whose balance ran out and the one that went on, by the names the teacher gave them. */
  switched?: { from: string; to: string };
}
type ServiceReadings = Omit<SourceReadings, "ocr" | "readBy" | "switched"> & { problem?: OcrError };

/**
 * Reads pages of an original PDF with an OCR service, as a conversion sends them, each page kept with the conversion
 * caches. `explicit`: the pages were asked for by number, so one past the end is an error rather than left out.
 * `until`: no page is started after this time; what was started is still read to the end and kept.
 */
export async function readSourcePages(options: SourceOcrOptions & { ocr: ConversionOcr }, pages: number[], explicit: boolean, until = Infinity): Promise<SourceReadings> {
  const first = await readWith(options, options.ocr, options.recognizer, pages, explicit, until);
  const { wanted, readings, failures } = first;
  let { service, pageCount, problem } = first, ocr = options.ocr, name = options.name ?? service, switched: SourceReadings["switched"];
  const readBy = new Map([...readings.keys()].map(page => [page, service]));
  // The balance ran out: what was read is kept, and another OCR the teacher added reads the rest.
  while (problem && options.fallback && conversionServiceProblem(problem.message) === BALANCE_PROBLEM) {
    const next = await options.fallback();
    options.signal?.throwIfAborted();
    if (!next) break;
    switched = { from: switched?.from ?? name, to: next.name };
    const more = await readWith(options, next.ocr, next.recognizer, wanted.filter(page => !readings.has(page)), explicit, until);
    for (const [page, reading] of more.readings) { readings.set(page, reading); readBy.set(page, more.service); failures.delete(page); }
    for (const [page, why] of more.failures) failures.set(page, why);
    ({ service, problem } = more);
    pageCount = more.pageCount || pageCount; ocr = next.ocr; name = next.name;
  }
  // A wrong key or an empty balance stops every page alike; it is said once.
  if (problem) throw new Error(problem.message.includes(service) ? problem.message : `${service}：${problem.message}`);
  return { service, pageCount, wanted, readings, failures, ocr, readBy, ...(switched ? { switched } : {}) };
}

/** Reads with one service; an account problem stops the pages not started and is told, not thrown. */
async function readWith(options: SourceOcrOptions, ocr: ConversionOcr, stand: PageRecognizer | undefined, pages: number[], explicit: boolean, until: number): Promise<ServiceReadings> {
  const { signal } = options;
  let wanted = [...new Set(pages)].sort((a, b) => a - b);
  const service = ocrServiceName(ocr);
  const directory = await openConversionStorage(options.root, "import-cache", sha256(`source-ocr\n${VERSION}\n${sha256(options.pdf)}\n${serviceOf(ocr)}`));
  const fileOf = (page: number) => path.join(directory, `ocr-page-${page}.json`);
  const readings = new Map<number, OcrReference>();
  let pageCount: number | undefined;
  for (const page of wanted) {
    const cached = await readCache(fileOf(page));
    if (cached && (pageCount === undefined || pageCount === cached.pageCount)) { readings.set(page, cached.reading); pageCount = cached.pageCount; }
  }
  const missing = wanted.filter(page => !readings.has(page));
  const failures = new Map<number, string>();
  let accountProblem: OcrError | undefined;
  if (missing.length && Date.now() < until) {
    const rendered = await options.render(options.pdf, missing, signal ?? new AbortController().signal);
    pageCount = rendered.count;
    if (missing.some(page => page > rendered.count)) {
      if (explicit) throw new Error(`原稿共 ${rendered.count} 页，请选择有效页码。`);
      wanted = wanted.filter(page => page <= rendered.count);
    }
    const recognizer = stand ?? pageRecognizer(ocr);
    const count = rendered.count, queue = [...new Set(rendered.images.map(image => image.page))];
    // A two-page spread comes in its halves, read one after the other and put together again.
    const read = async (page: number) => {
      const parts = rendered.images.filter(image => image.page === page);
      try {
        let reading: OcrReference | undefined;
        for (const [at, part] of parts.entries()) {
          const png = part.dataUrl.slice(part.dataUrl.indexOf(",") + 1);
          const found = onPage(await recognizer.recognize(png, `page_${page}${parts.length > 1 ? `_${at + 1}` : ""}.png`, AbortSignal.timeout(LEFT_PAGE_MS)), part.region, parts.length > 1 ? `p${at + 1}_` : "");
          reading = reading ? { ...reading, layouts: [...reading.layouts, ...found.layouts], tables: [...reading.tables, ...found.tables], imageCandidates: [...reading.imageCandidates, ...found.imageCandidates] } : found;
        }
        if (!reading) throw new Error("这一页没有内容可识别。");
        await writeCache(fileOf(page), count, reading).catch(error => console.error("[source-ocr:cache]", error));
        readings.set(page, reading);
      } catch (error) {
        if (error instanceof OcrError && error.account) accountProblem ??= error;
        failures.set(page, error instanceof Error ? error.message : String(error));
      }
    };
    // A page the caller stopped waiting for is finished and kept; no further page is started.
    const worker = async () => {
      for (let page = queue.shift(); page && !accountProblem && !signal?.aborted && Date.now() < until; page = queue.shift()) await read(page);
    };
    await Promise.all(Array.from({ length: Math.min(PAGES_AT_ONCE, queue.length) }, worker));
    signal?.throwIfAborted();
  }
  return { service, pageCount: pageCount ?? 0, wanted, readings, failures, ...(accountProblem ? { problem: accountProblem } : {}) };
}

/** A chat reads just the requested pages with ChalkLee AI's own OCR and balance setting, outside any conversion. */
export async function recognizeAssistantPages(options: Omit<SourceOcrOptions, "ocr" | "name" | "fallback">): Promise<SourceOcrResult> {
  const chosen = await chosenConversionOcr();
  if (!chosen) throw new Error("ChalkLee AI 未启用文字识别。可在设置的“ChalkLee AI”页选择文字识别（OCR）服务。");
  return recognizeSourcePages({ ...options, ocr: chosen.ocr, name: chosen.name, fallback: conversionOcrFallback(chosen) });
}

/** Each page read is kept with the conversion caches, so asking again for it costs nothing. */
export async function recognizeSourcePages(options: SourceOcrOptions): Promise<SourceOcrResult> {
  const { ocr, pages } = options;
  if (!ocr) throw new Error("老师没有给外部 AI 选用文字识别（OCR），可在 ChalkLee 设置的“外部 AI 连接”中选用；现在请看 document_preview 的页面截图。");
  if (pages && (!pages.length || pages.length > MOST_OCR_PAGES || pages.some(page => !Number.isInteger(page) || page < 1))) throw new Error(`每次识别 1–${MOST_OCR_PAGES} 页，页码从 1 开始。`);
  const { service, pageCount, wanted, readings, failures, readBy, switched } = await readSourcePages({ ...options, ocr }, pages ?? [1, 2, 3], !!pages);
  return {
    service, pageCount, readBy,
    ...(switched ? { note: ocrSwitchedText(switched) } : {}),
    pages: wanted.map(page => {
      const reading = readings.get(page);
      return reading ? transcribed(page, reading) : { page, error: failures.get(page) ?? "这一页没有识别出来。" };
    })
  };
}
