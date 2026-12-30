import { renderPdfTextDetails } from "./sharpFigures";
import { completePdfNativeRegions } from "./pdfNativeRegions";
import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { CHALKLEE_SCHEMA_VERSION, chalkLeeSchemaErrors } from "@chalklee/format";
import { textWithName } from "../../shared/settings/aiProviders";
import { BALANCE_PROBLEM, conversionFailureText, conversionServiceProblem, isRateLimitFailure, isTransientImportFailure } from "../../shared/conversion/failure";
import { importAppearance } from "../../shared/conversion/importDocument";
import type { ImportModelCall, ImportProgress, ImportUnit, ImportUnitResult, PreparedImport } from "../../shared/conversion/types";
import { modelPdfText } from "../../shared/conversion/types";
import { OCR_READ_NOTE } from "../../shared/conversion/tasks";
import { checkPdfNativeText } from "./pdfNativeText";
import { importQuestionAnchors } from "../../shared/conversion/questionAnchors";
import { checkPdfTranscriptText, closestPrintedLine, pdfChangedDigits, pdfMissingBlankLines, pdfMissingPrintedLines, pdfMissingWords, restorePrintedCharacters } from "./pdfTextFidelity";
import { wordSourceText } from "../../shared/conversion/wordSource";
import { assertPdfTranscriptFigures, checkPdfTranscriptFigures, completePdfFigureStrokes, crowdedFigureIssue, duplicatePdfFigureBounds, FigureFindingsError, figureIssueParts, groupAdjacentPdfFigures, ownPictureKey, passedFigureKey, readCropKey, repairPdfTranscriptFigures, settledFigureKey, strayMarkFigureIssue, trimOptionLetters, UncheckedFiguresError, withoutCombinedChoices, withoutRepeatedPictures } from "./pdfFigureFidelity";
import { runConversionWork } from "./conversionWork";
import { checkPdfTranscriptNumbers } from "./pdfNumberFidelity";
import { checkPdfTranscriptTables } from "./pdfTableFidelity";
import { isDeepSeekModel } from "./deepSeekModel";
import { runImportAgent, type ImportCredentials } from "./model";
import { BOOK_PAGES, drawnChoices } from "./bookStructure";
import { aboveChoices, delimitBareFormulas, formatTranscript, lockTranscript, parseTranscript, TRANSCRIBE_PROMPT, type ImportTranscript } from "./transcript";
import { assignPdfSourceRoles, pdfTranscriptReferences } from "./pdfReferenceSource";
import { ImportPageFailure, pageFailure, preserveImportPage, serviceFailure } from "./draft";
import { restorePdfTextUnderlines, restorePrintedProducts } from "./pdfTextFormatting";
import { nativeImage } from "electron";
import { readBook, readingLines, readPageFile, type BookReadings } from "./bookReadings";
import { DeepSeekPageRecognizer, ocrBlockText, readBeforeLoop } from "./deepseekOcr";
import { checkOcrPage, grow, partOfPage, readOcrPageInk, type OcrPageInk } from "./ocrPageCheck";
import { addMissingPictures, pdfMissingPictures } from "./pdfMissingPictures";
import { drawnDigitLines, guessedStructures, holdsWords, unshownFormulas } from "./unshownFormulas";
import { halfDisagreements, halfDoubts, readPageHalves } from "./halfReadings";
import { RunawayReplyError } from "./runaway";
import { placeTableDrawings, readFramedTables, tablesOfEither } from "./tableDrawings";
import { numbersOutOfFigures, withStrayWords, wordsOutOfFigures } from "./strayWords";
import { withWholeFigures } from "./wholeFigures";
import { withPlainInk } from "./paleInk";
import { settleReactionSigns } from "./reactionSigns";
import { pixelBox } from "./pageInk";
import { rewrittenBlocks } from "./rewrittenLines";
import { settleRootIndexes } from "./rootIndexes";
import { settleTwoReadings } from "./thirdReading";
import { readRest } from "./readRest";
import { readWritingLines } from "./writingLines";
import { unreadDrawings, withDrawings } from "./unreadDrawings";
import { withChoiceRows } from "./choiceRows";
import { blocksAstray, drawnInLines, MOST_ASTRAY, placeInlineDrawings } from "./inlineDrawings";
import { usePdfDrawings } from "./pdfDrawingFigures";
import { OcrError, ocrServiceName, pageRecognizer, type ConversionOcr } from "./pageOcr";
import { ocrPageTranscript } from "./ocrTranscript";
import { importCropRect, uncoveredPageInk, type PixelRect } from "./crop";
import type { OcrBox, OcrLayout, OcrReference, PageRecognizer } from "./ocrReference";
import { restoreScannedWritingLines } from "./pdfWritingLines";
import { omitVerifiedPdfWatermarks } from "./pdfWatermarks";
import { stripDistributorPromo, stripDistributorPromoBlocks } from "../../shared/conversion/promo";
import { removeSupersededCacheFiles } from "./cacheStorage";
import { boxOfRef, pageInkRows, placeSourceBlocks, type PlacedText } from "./sourceBoxes";
import { framedImportBlocks } from "./pdfFrames";

const VERSION = "pdf-references-61";
/** Pages prepared at the same time. */
const PAGES_AT_ONCE = 10;
/**
 * A scan longer than a paper is read as a book: twice, quickly, and then checked by short questions about the places
 * the program finds, many pages at a time, rather than figure by figure.
 */
const BOOK_PAGES_AT_ONCE = 24;
/**
 * Repairs one figure gets in a reading. Across 178 real pages with figure repairs, every figure that passed in the end
 * passed within four; one still failing after them is a crop a rectangle cannot make, such as two drawings printed
 * interlocked, and each further round only costs the teacher's quota.
 */
const FIGURE_REPAIRS = 4;
/** No round of a page's figure checks begins after this, with DeepSeek: one hard figure would hold up the whole paper. */
const FIGURE_TIME_MS = 75000;
/**
 * Model calls one page may make, whichever way its checks and repairs add up: a few readings of the text and each
 * figure's checks and repairs. Across 87 recorded pages the most was 24 calls and four minutes; a page past this is
 * going round in circles. It then keeps what it has: figures as cropped for the teacher, an unread page as its image.
 * A primary-school page of twenty small drawings spent 179 calls this way and still failed; whatever its figures,
 * a page stops at 60, two and a half times the most an ordinary page has needed.
 */
const PAGE_CALLS = 30, PAGE_CALLS_PER_FIGURE = 8, MAX_PAGE_CALLS = 60;
/** The tallest band of printed but unread page, in 0..1000 of its height, an OCR reading may leave: a few lines. */
const UNREAD_BAND = 80;
/** A gap this tall on a scan, about two lines, is read on its own. On clear scans, whole readings leave 37 at most. */
const UNREAD_LINES = 40;
/** Fewer printed shapes than this, and a page is blank, or not a page. */
const LEAST_PRINT = 20;
/**
 * Whether a page whose reading kept nothing has nothing printed between its running header and footer: all OCR read is
 * in the page's top or bottom fifth, and no row of print lies between the lowest of it at the top and the highest at
 * the bottom. Their own bars and marks, outside what OCR boxed, are left to them.
 */
const blankBetweenMargins = (dataUrl: string, layouts: readonly { box: readonly number[] }[]) => {
  const top = layouts.filter(layout => layout.box[1] + layout.box[3] <= 200), bottom = layouts.filter(layout => layout.box[1] >= 800);
  if (top.length + bottom.length < layouts.length) return false;
  const from = Math.max(0, ...top.map(layout => layout.box[1] + layout.box[3])), to = Math.min(1000, ...bottom.map(layout => layout.box[1]));
  return !uncoveredPageInk(dataUrl, [[0, 0, 1000, from], [0, to, 1000, 1000 - to]]);
};
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
type PdfReading = Pick<ImportUnitResult, "ocr" | "ocrFallback"> & { recognition: "native-text" | "visual"; recognitionReason: string };
export interface PdfReferences {
  input: PreparedImport; calls: ImportModelCall[]; cachedUnits: number;
  units: (PdfReading & { id: string })[];
  failure: string;
  /** Pages that stay as images until the conversion continues. */
  failedUnits: string[];
}

const PLACE_READING_MS = 15_000;
/** The words in a small place on a page, read on their own; nothing where there are none or they cannot be read. */
async function readPlace(recognizer: DeepSeekPageRecognizer, page: ImportUnit["images"][number], box: OcrBox, signal: AbortSignal): Promise<string | undefined> {
  // A few words alone are small for OCR; on a larger white sheet, with room around them, they read as a page does.
  const { image, rect } = importCropRect(page.dataUrl, box), cut = image.crop(rect), { width, height } = cut.getSize(), bits = cut.toBitmap();
  const sheet = { width: Math.max(600, width + 200), height: Math.max(300, height + 200) }, pixels = Buffer.alloc(sheet.width * sheet.height * 4, 255);
  const left = (sheet.width - width) >> 1, top = (sheet.height - height) >> 1;
  for (let y = 0; y < height; y++) bits.copy(pixels, ((top + y) * sheet.width + left) * 4, y * width * 4, (y + 1) * width * 4);
  try {
    const words = await recognizer.readWords(nativeImage.createFromBitmap(pixels, sheet).toPNG(), `${page.id}-place.png`, AbortSignal.any([signal, AbortSignal.timeout(PLACE_READING_MS)]));
    return words && !/<img\b/i.test(words) ? words : undefined;
  } catch { return undefined; }
}
/**
 * What was found of each figure, where all of it is that a figure may be another's or may be no figure; undefined where
 * the words have to change too. On a page OCR read, its words are not in doubt for that. Given such a page to write
 * anew, the model made up formulas for the structures drawn in its lines.
 */
function figurePlaceIssues(message: string): Map<string, string> | undefined {
  const found = new Map<string, string>();
  for (const part of message.split(/；(?=(?:图形选项未拆分|图注重复转录|题图归属不符|图文类型不符)：)/)) {
    const match = /^((?:题图归属不符|图文类型不符)：[\s\S]*)（(figure_\d+)）$/.exec(part);
    if (!match) return undefined;
    found.set(match[2], match[1]);
  }
  return found;
}
/** The formulas in a block, as it will be shown. */
const formulasIn = (node: any): string[] => node.type === "mathInline" || node.type === "blockMath" ? [String(node.attrs?.latex ?? "")] : (node.content ?? []).flatMap(formulasIn);
/** A block of a page read on its own, enlarged; at the next size where nothing comes back at one. */
async function readEnlarged(recognizer: DeepSeekPageRecognizer, ink: OcrPageInk, type: number, rect: PixelRect, zooms: readonly number[], signal: AbortSignal): Promise<string | undefined> {
  const part = grow(rect, type * .5, ink.size);
  for (const zoom of zooms) {
    const dataUrl = partOfPage(ink, part, {}, Math.round(Math.max(part.width, part.height) * zoom));
    try {
      // A formula alone comes back without its place.
      const words = await recognizer.readWords(Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"), "part.png", AbortSignal.any([signal, AbortSignal.timeout(PLACE_READING_MS)]));
      const text = ocrBlockText("text", words);
      if (text) return text;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof OcrError && error.account) throw error;
    }
  }
  return undefined;
}
/** A page's second reading, beside its first, is not waited for longer than this. */
const SECOND_READING_MS = 45_000;
const readingWords = (reading: OcrReference) => [...reading.layouts.map(layout => layout.text ?? ""),
  ...reading.tables.map(table => String((table as { markdown?: string }).markdown ?? ""))].join("\n");

/** Page recognition is cached independently of question structure. Its stable
 * source refs can span pages, so the shared agent sees the complete paper. */
export async function preparePdfReferences(options: {
  input: PreparedImport; cacheDirectory: string; credentials: ImportCredentials; signal: AbortSignal;
  progress: (event: ImportProgress) => void; cachedOnly?: boolean;
  /** A dedicated OCR model for pages that need visual recognition; the conversion model takes over whenever it fails. */
  ocr?: ConversionOcr;
  /**
   * Another OCR to go on with once the balance of the one reading ran out, where the teacher allows it in settings;
   * none, and the conversion model reads the rest of the pages.
   */
  nextOcr?(): Promise<{ ocr: ConversionOcr } | undefined>;
}): Promise<PdfReferences | undefined> {
  const { input, cacheDirectory, credentials, signal: parentSignal, progress } = options;
  // What a service says may quote the Key; diagnosis files and repair requests never carry it.
  const hidden = (text: string) => credentials.apiKey ? text.split(credentials.apiKey).join("[已隐藏]") : text;
  // Another OCR may take over from this one, from the page on which its balance ran out.
  let currentOcr = options.ocr && !options.cachedOnly ? pageRecognizer(options.ocr) : undefined, ocrService = options.ocr && ocrServiceName(options.ocr);
  const recognizer = currentOcr;
  const scans = input.units.filter(unit => unit.page && unit.scanned && unit.images.some(image => image.id === unit.id));
  const bookRecognizer = recognizer instanceof DeepSeekPageRecognizer && scans.length > BOOK_PAGES && scans.length >= input.units.length * .8 ? recognizer : undefined;
  const bookPages = new Set(bookRecognizer ? scans.map(unit => unit.id) : []);
  // Without OCR, the model reads each page of a long scan itself, and twenty at a time would leave the teacher waiting
  // most of an hour for a book. DeepSeek takes as many pages at once as a book read with OCR.
  const longScan = !recognizer && (credentials.provider === "deepseek" || /^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(credentials.baseUrl))
    && scans.length > BOOK_PAGES && scans.length >= input.units.length * .8;
  // Read when the first page that is not cached asks for it. Pages already cached are read along only where one is not.
  let readings: BookReadings | undefined;
  const book = () => readings ??= readBook(bookRecognizer!, scans.map(unit => unit.images.find(image => image.id === unit.id)!), UNREAD_BAND, signal);
  // A long scan is a book only if its pages say so. Anything else goes the usual way, from the reading already made, and
  // keeps the usual number of pages at once: each of its checks is many calls.
  let chaptered: Promise<boolean> | undefined, settleMore!: (more: boolean) => void;
  const moreAtOnce = new Promise<boolean>(resolve => { settleMore = resolve; });
  const isBook = () => chaptered ??= book().chaptered().catch(() => false).then(found => { settleMore(found); return found; });
  // Wrong keys, missing access or an exhausted quota would fail every page; stop asking after the first.
  let ocrUnavailable = "", switchingOcr: Promise<boolean> | undefined;
  /**
   * The OCR (`failed`) refused for its account on the page `label`. Where its balance ran out and another OCR goes on,
   * that one reads this page again and the rest; otherwise the conversion model does. True: read again with the OCR now.
   */
  const ocrRefused = (failed: PageRecognizer | undefined, reason: string, label: string): Promise<boolean> => {
    // Another page already found out: go on with what it settled.
    if (failed !== currentOcr) return Promise.resolve(!!currentOcr && !ocrUnavailable);
    return switchingOcr ??= (async () => {
      const before = ocrService;
      const next = conversionServiceProblem(reason) === BALANCE_PROBLEM ? await options.nextOcr?.().catch(() => undefined) : undefined;
      if (!next) {
        if (!ocrUnavailable) warnings.push(`OCR 模型不可用（${reason}），${label}起改用转换模型识别。`);
        ocrUnavailable ||= reason;
        return false;
      }
      currentOcr = pageRecognizer(next.ocr); ocrService = ocrServiceName(next.ocr);
      warnings.push(`${textWithName("", before ?? "OCR", "不可用")}（${reason}），${label}起${textWithName("改用", ocrService, "识别")}。`);
      return true;
    })().finally(() => { switchingOcr = undefined; });
  };
  const stopped = new AbortController(), signal = AbortSignal.any([parentSignal, stopped.signal]);
  const calls: ImportModelCall[] = [], units: ImportUnit[] = [], reports: PdfReferences["units"] = [], warnings = [...input.warnings], failedUnits: string[] = [];
  let cachedUnits = 0, completed = 0, next = 0, cacheMissing = false, failure = "", modelDown = "", turnedAway = 0;
  const observe = (call: ImportModelCall) => calls.push(call);
  /** The page as organizing sees it, from the page image and what recognition kept. */
  const pageUnit = (original: ImportUnit, page: ImportUnit["images"][number], blocks: ImportUnit["blocks"], images: ImportUnit["images"], answerStartRef: string | undefined, visual: boolean): ImportUnit => {
    const { drawings: _drawings, ...rest } = original;
    const unit: ImportUnit = { ...rest, nativeReferences: true, blocks, images: [page, ...images], ...(answerStartRef ? { answerStartRef } : {}) };
    if (visual) {
      if (!unit.scanned && !unit.sourceRegion) restorePrintedProducts(unit.blocks, original.pdfText?.local?.baselineFractions);
      restorePdfTextUnderlines(unit.blocks, original.pdfText?.blocks ?? []);
      restoreScannedWritingLines(unit);
    }
    return unit;
  };
  /**
   * Whether a line is printed on this page and on no other, by the text layer: a running header repeats over the
   * pages, a paper's title does not. Nothing without a text layer.
   */
  const printedOnce = (original: ImportUnit): { printedOnce?: (text: string) => boolean } => {
    const here = original.pdfText?.lines.map(line => line.text) ?? [];
    if (!here.length) return {};
    const others = elsewhere(original);
    return { printedOnce: text => closestPrintedLine(text, here) >= 0 && closestPrintedLine(text, others) < 0 };
  };
  /** The text layer's lines of the other pages. */
  const elsewhere = (original: ImportUnit) => input.units.filter(unit => unit.id !== original.id).flatMap(unit => unit.pdfText?.lines.map(line => line.text) ?? []);
  const prepare = async (original: ImportUnit, index: number) => {
    signal.throwIfAborted();
    let pageCalls = 0, pageFigures = 0;
    /** The page was read again because a figure may be another's or may be no figure: once is enough. */
    let readForPlace = false;
    const observe = (call: ImportModelCall) => { pageCalls++; calls.push({ ...call, unit: original.id }); };
    /** The page has used the model calls it is allowed: no more repair rounds, no more readings. */
    const overBudget = () => pageCalls >= Math.min(MAX_PAGE_CALLS, PAGE_CALLS + PAGE_CALLS_PER_FIGURE * pageFigures);
    const page = original.images.find(image => image.id === original.id);
    if (!original.page || !page) throw new Error("PDF 缺少完整原稿页面。");
    const fingerprint = hash([VERSION, original.id, modelPdfText(original.pdfText), original.text, original.images.map(({ dataUrl: _pixels, ...image }) => image),
      ...original.drawings?.length ? [original.drawings.map(({ dataUrl: _pixels, ...image }) => image)] : []]);
    const file = path.join(cacheDirectory, `${original.id}-${fingerprint}-references.json`);
    let saved: PdfReading & { blocks: ImportUnit["blocks"]; images: ImportUnit["images"]; answerStartRef?: string; warnings: string[]; figureDoubts?: ImportUnit["figureDoubts"]; textDoubts?: ImportUnit["textDoubts"]; sourceBoxes?: ImportUnit["sourceBoxes"];
      /** Nothing printed on the page but its running header, footer and page number. */
      blank?: true } | undefined;
    try {
      if ((await lstat(file)).isSymbolicLink()) throw new Error("原稿识别缓存不能是符号链接。");
      const value = JSON.parse(await readFile(file, "utf8"));
      const now = new Date(0).toISOString();
      if (value.fingerprint !== fingerprint || !Array.isArray(value.blocks) || !value.blocks.length && value.blank !== true || value.blank !== undefined && value.blank !== true || !Array.isArray(value.images)
        || !Array.isArray(value.warnings) || value.warnings.some((item: unknown) => typeof item !== "string")
        || !["native-text", "visual"].includes(value.recognition) || typeof value.recognitionReason !== "string" || value.ocr !== undefined && typeof value.ocr !== "string"
        || value.figureDoubts !== undefined && (!Array.isArray(value.figureDoubts) || value.figureDoubts.some((doubt: any) => typeof doubt?.assetId !== "string" || typeof doubt.issue !== "string"))
        || value.textDoubts !== undefined && (!Array.isArray(value.textDoubts) || value.textDoubts.some((doubt: any) => typeof doubt?.ref !== "string" || typeof doubt.issue !== "string" || doubt.missing !== undefined && doubt.missing !== true || doubt.unsettled !== undefined && doubt.unsettled !== true || doubt.note !== undefined && typeof doubt.note !== "string"))
        || value.images.some((image: any) => typeof image.id !== "string" || !/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(image.dataUrl))) throw new SyntaxError("原稿识别缓存不完整。");
      if (chalkLeeSchemaErrors({ schemaVersion: CHALKLEE_SCHEMA_VERSION, id: "source", metadata: { title: "source", createdAt: now, updatedAt: now },
        appearance: importAppearance(), content: { type: "doc", content: value.blocks } }).length) throw new SyntaxError("原稿识别缓存格式无效。");
      if (value.images.some((image: ImportUnit["images"][number], index: number) => value.images.slice(index + 1)
        .some((other: ImportUnit["images"][number]) => duplicatePdfFigureBounds(image.pageBounds, other.pageBounds)))) throw new SyntaxError("原稿识别缓存含重复裁图。");
      saved = value; cachedUnits++;
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    /** The page stays as its image in the paper; nothing is cached, so continuing recognizes it again. */
    const imagePage = (reason: string, warning: string) => {
      const fallback = preserveImportPage(original, page);
      failure ||= reason; failedUnits.push(original.id);
      return { blocks: fallback.blocks, images: [{ id: fallback.asset.id, dataUrl: page.dataUrl, widthPt: page.widthPt, heightPt: page.heightPt }],
        warnings: [warning], recognition: "visual" as const, recognitionReason: reason };
    };
    if (!saved) {
      if (options.cachedOnly) { cacheMissing = true; return; }
      if (modelDown) saved = imagePage(modelDown, `${original.label}未识别：${modelDown}`);
      let stage = "正在读取";
      const emit = (message: string) => progress({ sourcePath: input.sourcePath, completed, total: input.units.length, message });
      // Figure checks that used up the page's rounds without naming a figure: another reading crops the same drawings.
      let figureRepairExhausted = false;
      // Where the reading and the text layer disagree, the page is read once more against it.
      let textLayerAsked = false;
      /** A scanned page's words as OCR read them twice. */
      let readTwice: [string, string] | undefined;
      /** Pictures cut out of a table at its rules: nothing is cut off one, or comes with it. */
      let tablePictures: string[] = [];
      const ocrProblems: string[] = [];
      // A page whose recognition does not pass its checks is recognized once more from the start: a second reading
      // usually passes, while keeping the page as an image would cost the whole paper a continued conversion.
      for (let round = 1; !saved; round++) try {
        emit(`正在读取${original.label}的原稿内容`);
        // Formulas the text layer cannot settle are recognized strip by strip; the rest keeps the exact native text.
        let source: ImportUnit | undefined = original;
        const rejectedStrips: { ref: string; error: string }[] = [];
        if (original.pdfText?.regions?.length) {
          emit(`正在识别${original.label}的公式`);
          source = await completePdfNativeRegions(credentials, original, signal, observe, boxes => renderPdfTextDetails(input, original, boxes, signal), detail => rejectedStrips.push(detail));
          // Kept beside the page cache for diagnosis, like a rejected page transcription.
          for (const detail of rejectedStrips) await writeFile(path.join(cacheDirectory, `rejected-region-${detail.ref}.json`), JSON.stringify(detail), { mode: 0o600 }).catch(() => undefined);
        }
        const decision = source ? await checkPdfNativeText(credentials, source, signal, observe)
          : { useNative: false, reason: `部分公式未能按文字层可靠识别，使用视觉识别（${rejectedStrips.map(detail => `${detail.ref}：${detail.error}`).join("；")}）` };
        let unit: ImportUnit, pageWarnings: string[] = [], recognizedByOcr = false, correctedOcr = false, blank = false, readBy = ocrService, figureDoubts: ImportUnit["figureDoubts"], textDoubts: ImportUnit["textDoubts"];
        /** Words with their places on the page, from the reading the page's words came from: OCR's or the text layer's. */
        let placed: PlacedText[] | undefined;
        const placedBy = (layouts: readonly { text?: string; box: number[] }[]): PlacedText[] => layouts.flatMap(layout => layout.text ? [{ text: layout.text, box: layout.box.slice(0, 4) as PlacedText["box"] }] : []);
        /** The page read in halves, word for word, while the model reads it whole. */
        let halvesRead: Promise<string[] | undefined> | undefined;
        if (decision.useNative) {
          unit = { ...source!, nativeReferences: true, blocks: stripDistributorPromoBlocks(source!.pdfText!.blocks) };
          placed = source!.pdfText!.lines.map(line => ({ ref: line.ref, text: line.text, box: line.box }));
        }
        else {
          stage = "正在识别";
          const readingStep = (service: string) => textWithName("正在用", service, `识别${original.label}`);
          emit(readBy && !ocrUnavailable ? readingStep(readBy) : `正在识别${original.label}的文字、公式和配图`);
          const found = await runConversionWork("figureImages", [{ id: original.id, page: original.page, images: original.images }], signal);
          // The page and the PDF's own pictures stay the very ones read before, so what is remembered of them still is.
          const figureSource: ImportUnit = { ...original, images: found.map(image => original.images.find(own => own.id === image.id && own.dataUrl === image.dataUrl) ?? image) };
          const figureAudits = new Set<string>();
          const figureRounds: { attempt: number; repairing: boolean; reason: string }[] = [];
          const references = async (recognized: ImportTranscript) => {
            // A new reading has new figures under the same ids: what was settled for the last reading's crops by id alone
            // (an edge already moved once, a side already trimmed, a crop kept for the teacher) does not carry over.
            // Checks keyed by pixels still do.
            for (const key of figureAudits) if (/^(?:edges|trim|settled|own|read|thought|passed):/.test(key)) figureAudits.delete(key);
            // Any reading may leave a formula's delimiters out ("2y^{|m-2|}" in running text); the checks see it as a formula.
            recognized = { ...recognized, markdown: delimitBareFormulas(recognized.markdown) };
            const tabled = await checkPdfTranscriptTables(credentials, recognized, figureSource, signal, observe);
            const numbered = await checkPdfTranscriptNumbers(credentials, tabled, original, signal, observe);
            const unsettled = new Set<string>(), possible = new Map<string, string>();
            const checked = await checkPdfTranscriptText(credentials, numbered, original, signal, observe, boxes => renderPdfTextDetails(input, original, boxes, signal),
              (line, note) => { const plain = line.replace(/\[\[figure_\d+\]\]/g, "").trim(); if (note) possible.set(plain, note); else unsettled.add(plain); },
              halvesRead && (() => halvesRead!));
            const text = { ...checked, markdown: stripDistributorPromo(restorePrintedCharacters(original, checked.markdown, readTwice)) };
            // The text layer prints the page's words exactly, and a reading checked by eye on a page of formulas can
            // still leave a blank out, write the answer into it, skip a line such as a title, or misread a digit. Where the two
            // disagree the page is read once more, with those lines named; what still disagrees stays as read and is
            // pointed out to the teacher.
            const blanks = pdfMissingBlankLines(original, text), missing = pdfMissingPrintedLines(original, text, elsewhere(original)), digits = pdfChangedDigits(original, text.markdown);
            const words = pdfMissingWords(original, text, input.units.filter(unit => unit.id !== original.id)).filter(({ word }) => !missing.some(line => line.replace(/\s/g, "").includes(word)));
            // Whatever the layer says, a formula no editor can show is not one: a structure drawn with \\chemfig is a figure.
            const unshown = unshownFormulas(text.markdown);
            if ((blanks.length || missing.length || digits.length || words.length || unshown.length) && !textLayerAsked) {
              textLayerAsked = true;
              throw new Error(["识别结果有遗漏或错误，须对照原图逐行核对后完整输出",
                ...unshown.length ? [`这些公式含有无法显示的命令，须用常见的 LaTeX 命令重写；结构式等画出来的图不是公式，须作为题图裁出：${unshown.map(latex => `“${latex.slice(0, 120)}”`).join("；")}`] : [],
                ...blanks.length ? [`少了填空横线（漏掉了，或把答案填进了空里），须逐处保留横线，不在空里填任何内容：${blanks.map(line => `“${line}”`).join("；")}`] : [],
                ...missing.length ? [`漏掉了这些行，须按原图补回原位：${missing.map(line => `“${line}”`).join("；")}`] : [],
                ...words.length ? [`漏掉了这些词（可能印在箭头、等号的上方或下方，或在图、表旁边），须对照原图补回原位：${words.map(({ word, before }) => `“${word}”${before ? `（在“${before.slice(0, 20)}”之后）` : ""}`).join("；")}`] : [],
                ...digits.length ? [`有数字读错了，须对照原图逐个核对这些题中的数字（含公式和选项）：${digits.map(item => `${item.place}少了“${item.printed}”，多了“${item.read}”`).join("；")}`] : []].join("。"));
            }
            // A picture of the PDF that is left out is put back by its place. Read once more for it, the page comes back with
            // other mistakes. It is as the PDF has it, so the checks of crops have nothing to look for.
            const { transcript: whole, added, unsure } = addMissingPictures(original, text, pdfMissingPictures(original, text, input.units.filter(unit => unit.id !== original.id)));
            for (const id of [...added, ...whole.figures.filter(({ crop }) => tablePictures.includes(JSON.stringify(crop))).map(({ id }) => id)])
              figureAudits.add(settledFigureKey(figureSource.id, id)).add(ownPictureKey(figureSource.id, id));
            const own = (id: string) => figureAudits.has(ownPictureKey(figureSource.id, id));
            let transcript = await checkPdfTranscriptFigures(credentials, whole, figureSource, signal, observe);
            const place = ({ crop, assetId }: ImportTranscript["figures"][number]) => JSON.stringify([crop, assetId]);
            /** The figures that are still where they were. */
            const unmoved = (before: ImportTranscript, after: ImportTranscript) => {
              const places = new Map(before.figures.map(figure => [figure.id, place(figure)]));
              return after.figures.filter(figure => places.get(figure.id) === place(figure)).map(({ id }) => id);
            };
            for (const id of unmoved(whole, transcript)) figureAudits.add(readCropKey(figureSource.id, id));
            transcript = usePdfDrawings(groupAdjacentPdfFigures(transcript, figureSource), figureSource);
            pageFigures = Math.max(pageFigures, transcript.figures.length);
            let figureIssue = "";
            // A figure still found wrong after its repairs keeps its crop and is pointed out to the teacher; the
            // check passes it over from then on, and the page's other figures go on being repaired.
            const repairs = new Map<string, number>(), doubts = new Map<string, string>();
            const keepAsCropped = (id: string, issue: string) => { doubts.set(id, issue); figureAudits.add(settledFigureKey(figureSource.id, id)); };
            // The findings by figure; one about the page, such as two figures on the same place, names both.
            const findings = (text: string) => {
              const parts = figureIssueParts(text);
              if (!parts.size) for (const id of new Set(text.match(/figure_\d+/g) ?? [])) parts.set(id, text.replace(/^实际题图核对：/, ""));
              return parts;
            };
            const listed = (open: Map<string, string>) => open.size ? `实际题图核对：${[...open].map(([id, issue]) => `${id}: ${issue}`).join("；")}` : "";
            let lastError: unknown, crowded = Infinity;
            const unanswered = new Map<string, number>();
            // No more rounds: the figures still in question keep their crops. Reading the page again would only crop the
            // same drawings again; a check that never named a figure leaves nothing to point to, and the page stays an image.
            const stopRepairing = (open: Map<string, string>, outOfTime = false) => {
              if (!open.size && lastError instanceof UncheckedFiguresError) for (const id of lastError.figureIds) open.set(id, lastError.message);
              // Out of time, or with all that was found pointed out already, the figures that have not passed are pointed
              // out as well. That says nothing against the page's words.
              if (outOfTime || !open.size && doubts.size) for (const { id } of transcript.figures) {
                if (!open.has(id) && !doubts.has(id) && !own(id) && !figureAudits.has(passedFigureKey(figureSource.id, id))) open.set(id, `题图核对没有返回可用结果：${id}`);
              }
              if (!open.size && !doubts.size) { figureRepairExhausted = true; throw lastError; }
              open.forEach((issue, id) => keepAsCropped(id, issue));
            };
            // The questions whose figures are being repaired, as the teacher knows them.
            const figureNames = (ids: string[]) => {
              const numbers = ids.map(id => transcript.figures.find(figure => figure.id === id)?.questionNumber);
              return ids.length && numbers.every(Boolean) ? `第 ${[...new Set(numbers)].join("、")} 题的图` : `${original.label}的题图`;
            };
            const figuresSince = Date.now(), limited = isDeepSeekModel(credentials);
            for (let attempt = 0; ; attempt++) {
              const outOfTime = limited && Date.now() - figuresSince > FIGURE_TIME_MS;
              if (attempt && (overBudget() || outOfTime)) { stopRepairing(findings(figureIssue), outOfTime); break; }
              let repairing = false;
              try {
                if (figureIssue) {
                  repairing = true;
                  const ids = [...findings(figureIssue).keys()];
                  for (const id of ids) repairs.set(id, (repairs.get(id) ?? 0) + 1);
                  // Each round says which figures and how many times, so a long repair is seen to be moving.
                  emit(`正在修${figureNames(ids)}（第 ${Math.max(1, ...ids.map(id => repairs.get(id)!))} 次）`);
                  const repaired = await repairPdfTranscriptFigures(credentials, transcript, figureSource, figureIssue, signal, observe, figureAudits);
                  const same = new Set(unmoved(transcript, repaired));
                  for (const { id } of repaired.figures) if (!same.has(id)) figureAudits.delete(readCropKey(figureSource.id, id));
                  transcript = usePdfDrawings(repaired, figureSource, true);
                  repairing = false;
                }
                transcript = groupAdjacentPdfFigures(trimOptionLetters(completePdfFigureStrokes(transcript, figureSource), figureSource), figureSource);
                transcript = withoutRepeatedPictures(withoutCombinedChoices(transcript, figureSource), figureSource, own);
                transcript = await assertPdfTranscriptFigures(credentials, transcript, figureSource, signal, observe, figureAudits);
                break;
              }
              catch (error) {
                signal.throwIfAborted();
                // An unavailable model fails every round alike; it is not a crop to repair again.
                if (serviceFailure(error)) throw error;
                // Splitting combined choices needs new text and per-option
                // references, not another crop of the combined drawing.
                if (error instanceof Error && /^(?:图形选项未拆分|图注重复转录|题图归属不符|图文类型不符)：/.test(error.message)) {
                  const found = figurePlaceIssues(error.message);
                  // What was found in the crops holds wherever the figures belong, and is what to repair next.
                  const crops = error instanceof FigureFindingsError ? findings(error.crops) : new Map<string, string>();
                  if (error instanceof FigureFindingsError) transcript = error.transcript;
                  // Only its line made it a choice's, and the page says it is the question's own.
                  const own = [...found ?? []].flatMap(([id, issue]) => issue.startsWith("题图归属不符：原稿该图属于题干或解析") ? [id] : []);
                  const moved = own.length && own.length === found!.size ? aboveChoices(transcript, own) : undefined;
                  if (moved) {
                    transcript = moved;
                    // A choice's letter was looked for in it as a choice's drawing.
                    for (const id of own) if (/独立选项前缀/.test(crops.get(id) ?? "")) crops.delete(id);
                    figureIssue = listed(crops);
                    continue;
                  }
                  const placed = transcript.wordBoxes || readForPlace ? found : undefined;
                  if (!placed) { readForPlace ||= !!found; throw error; }
                  if ([...placed.keys()].every(id => doubts.has(id))) { stopRepairing(new Map()); break; }
                  placed.forEach((issue, id) => { keepAsCropped(id, issue); crops.delete(id); });
                  figureIssue = listed(crops);
                  continue;
                }
                lastError = error;
                if (error instanceof FigureFindingsError) transcript = error.transcript;
                const reason = hidden(error instanceof Error ? error.message : String(error));
                // Every other figure passed. The ones whose check never gave a usable reply are asked about once more,
                // then kept for the teacher to look at: that says nothing against the crop, let alone the page.
                if (error instanceof UncheckedFiguresError) {
                  figureRounds.push({ attempt, repairing, reason });
                  for (const id of error.figureIds) {
                    unanswered.set(id, (unanswered.get(id) ?? 0) + 1);
                    if (unanswered.get(id)! >= 2) keepAsCropped(id, reason);
                  }
                  figureIssue = "";
                  continue;
                }
                // Several independent drawings can each need a small repair.
                // A fixed page-wide allowance prematurely stopped later figures
                // even after earlier ones had passed their checks.
                if (attempt >= Math.min(12, Math.max(5, transcript.figures.length * 3))) { stopRepairing(findings(repairing ? figureIssue : reason)); break; }
                // Kept beside the page cache for diagnosis: why this page's figures needed another round.
                figureRounds.push({ attempt, repairing, reason: reason.slice(0, 2000) });
                await writeFile(path.join(cacheDirectory, `figure-rounds-${original.id}.json`), JSON.stringify(figureRounds), { mode: 0o600 }).catch(() => undefined);
                // Invalid audit JSON is not evidence of a defective crop.
                // Retry the check against the same pixels; only a concrete
                // figure finding may trigger a crop mutation.
                // Repairs made figure by figure already say which figure's repair failed.
                let next = repairing ? `${figureIssue}；${/^figure_\d+: /.test(reason) ? reason : `上次裁图修复未能应用：${reason}`}`
                  : reason.startsWith("实际题图核对：") ? reason : "";
                // A figure repaired once that is left only with a stray mark at its edge keeps its crop: further rounds
                // over a speck or a bracket's arc cost the page's calls and seldom clear it.
                // Figures given one crop that a repair left so are not told apart by another; no recorded page's were.
                const open = findings(next), together = [...open.values()].filter(crowdedFigureIssue).length, stuck = !repairing && together >= crowded;
                if (!repairing) crowded = together || Infinity;
                const spent = [...open].filter(([id, issue]) => (repairs.get(id) ?? 0) >= FIGURE_REPAIRS
                  || (repairs.get(id) ?? 0) >= 1 && strayMarkFigureIssue(issue)
                  || crowdedFigureIssue(issue) && (stuck || (repairs.get(id) ?? 0) >= 2));
                if (spent.length) {
                  for (const [id, issue] of spent) { keepAsCropped(id, issue); open.delete(id); }
                  // With nothing left to repair, the next round only checks the figures not yet passed.
                  next = listed(open);
                }
                figureIssue = next;
              }
            }
            lockTranscript(transcript); // Validate formula syntax before making it an immutable reference.
            const kept = [...doubts].filter(([id]) => transcript.figures.some(figure => figure.id === id));
            const unit = pdfTranscriptReferences(figureSource, transcript), texts = unit.blocks.map(wordSourceText);
            // Each blank still short, at the paragraph read for its line; a line still left out, at the paragraph read
            // for the next line printed after it (or the one before, at the page's end).
            const blankDoubts = blanks.flatMap(line => { const at = closestPrintedLine(line, texts); return at >= 0 ? [{ ref: unit.blocks[at].attrs.id, issue: line.slice(0, 200) }] : []; });
            const printed = (original.pdfText?.lines ?? []).map(line => line.text);
            const missingDoubts = missing.flatMap(line => {
              const at = printed.findIndex(text => text.trim() === line || stripDistributorPromo(text).trim() === line);
              const near = [...printed.slice(at + 1), ...printed.slice(0, Math.max(0, at)).reverse()].map(text => closestPrintedLine(text, texts)).find(index => index >= 0);
              return near !== undefined ? [{ ref: unit.blocks[near].attrs.id, issue: line.slice(0, 200), missing: true as const }] : [];
            });
            // A digit still read for another, at its question.
            const digitDoubts = digits.flatMap(({ number, place, read }) => {
              const at = number ? texts.findIndex(text => importQuestionAnchors(text)[0]?.[1] === number) : 0;
              return unit.blocks[at] ? [{ ref: unit.blocks[at].attrs.id, issue: read, note: `${place}的数字可能识别错了，请对照原稿检查` }] : [];
            });
            // A word still left out, at the paragraph read for what is printed before it.
            const wordDoubts = words.flatMap(({ word, before }) => {
              const at = Math.max(0, before ? closestPrintedLine(before, texts) : 0);
              return unit.blocks[at] ? [{ ref: unit.blocks[at].attrs.id, issue: word, note: `附近可能漏了“${word}”，请对照原稿检查` }] : [];
            });
            const pictureDoubts = unsure.flatMap(id => {
              const at = unit.blocks.findIndex(block => JSON.stringify(block).includes(`"${figureSource.id}_${id}"`));
              return at >= 0 ? [{ ref: unit.blocks[at].attrs.id, issue: id, note: "识别时漏了这里的图，已按原稿补上，请核对位置" }] : [];
            });
            const formulaDoubts = (formulas: string[], note: string) => formulas.flatMap(latex => {
              const at = unit.blocks.findIndex(block => JSON.stringify(block).includes(JSON.stringify(latex).slice(1, -1)));
              return at >= 0 ? [{ ref: unit.blocks[at].attrs.id, issue: latex.slice(0, 200), note }] : [];
            });
            const unshownDoubts = [...formulaDoubts(unshown, "这里的公式可能无法正常显示，请对照原稿修改"),
              ...formulaDoubts(guessedStructures(text.markdown), "这里的结构式可能没有识别对，请对照原稿检查"),
              ...unit.blocks.flatMap(block => formulasIn(block).filter(holdsWords).map(latex => ({ ref: block.attrs.id, issue: latex.slice(0, 200), note: "这里的公式可能带进了正文，请对照原稿修改" }))),
              ...drawnDigitLines(text.markdown).flatMap(line => { const at = closestPrintedLine(line, texts); return at >= 0 ? [{ ref: unit.blocks[at].attrs.id, issue: line.slice(0, 200), note: "这里可能是火柴棒等摆成的数字，被写成了文字，请对照原稿检查" }] : []; })];
            // A correction that couldn't be made is pointed out at its line, or for the page when the line held only a figure.
            const possibleDoubts = [...possible].flatMap(([line, note]) => { const at = line ? closestPrintedLine(line, texts) : -1; return at >= 0 ? [{ ref: unit.blocks[at].attrs.id, issue: line.slice(0, 200), note }] : []; });
            const unsettledDoubts = [...unsettled].flatMap(line => { const at = line ? closestPrintedLine(line, texts) : -1; return at >= 0 ? [{ ref: unit.blocks[at].attrs.id, issue: line.slice(0, 200), unsettled: true as const }] : []; });
            return { unit,
              warnings: [...transcript.warnings,
                ...unsettled.size ? [`${original.label}有 ${unsettled.size} 处文字核对意见没能应用，已保留识别结果`] : [], ...transcript.uncertainties.map(item => `${original.label}：${item.reason}`),
                ...kept.length ? [`${original.label}有 ${kept.length} 张题图没有通过核对，已保留当前裁图`] : [],
                ...blanks.length ? [`${original.label}有 ${blanks.length} 行的填空横线与原稿文字层对不上，已保留识别结果`] : [],
                ...missing.length ? [`${original.label}有 ${missing.length} 行原稿文字没有识别出来：${missing.map(line => `“${line.slice(0, 30)}”`).join("、")}`] : [],
                ...digits.length ? [`${original.label}${digits.map(item => item.place).join("、")}的数字与原稿文字层对不上，已保留识别结果`] : []],
              figureDoubts: kept.map(([id, issue]) => ({ assetId: `${figureSource.id}_${id}`, issue: issue.slice(0, 1000) })), textDoubts: [...blankDoubts, ...missingDoubts, ...wordDoubts, ...pictureDoubts, ...unshownDoubts, ...digitDoubts, ...unsettledDoubts, ...possibleDoubts] };
          };
          /** The page's two readings, checked by short questions; undefined where there is none, or it cannot be used. */
          const bookReferences = async (): Promise<Awaited<ReturnType<typeof references>> | undefined> => {
            const { readings: found, ink } = await book().page(original.id);
            if (found.some(reading => drawnChoices(readingLines(reading), reading.layouts.filter(layout => !layout.text && layout.type !== "table").length))) return undefined;
            if (!found.length || !ink || uncoveredPageInk(page.dataUrl, found[0].layouts.map(layout => layout.box)) > UNREAD_BAND && found.length < 2) return undefined;
            emit(`正在核对${original.label}`);
            const checked = await checkOcrPage(found[0], page, { ...ink, pixels: nativeImage.createFromDataURL(page.dataUrl).toBitmap() }, {
              // Each question is small and about one place; thinking it over only makes a page take minutes.
              credentials: { ...credentials, reasoningEffort: undefined }, signal, observe, second: found[1], usualType: await book().usualType(original.id), readPart: dataUrl => book().part(dataUrl)
            });
            let transcript = ocrPageTranscript(checked.recognition, { firstPage: index === 0, ...printedOnce(original) });
            placed = placedBy(checked.recognition.layouts);
            transcript = { ...transcript, markdown: delimitBareFormulas(transcript.markdown) };
            transcript = groupAdjacentPdfFigures(completePdfFigureStrokes(groupAdjacentPdfFigures(transcript, figureSource), figureSource), figureSource);
            lockTranscript(transcript);
            const unit = pdfTranscriptReferences(figureSource, structuredClone(transcript)), texts = unit.blocks.map(wordSourceText);
            // Each doubt goes to the paragraph or picture read from its place, or to the nearest one above it.
            const textDoubts = checked.doubts.flatMap(({ box, issue }) => {
              const level = box[1] + box[3] / 2, away = (layout: { box: number[] }) => Math.max(0, layout.box[1] - level, level - layout.box[1] - layout.box[3])
                + Math.max(0, layout.box[0] - box[0] - box[2], box[0] - layout.box[0] - layout.box[2]) / 4;
              const near = [...checked.recognition.layouts].sort((a, b) => away(a) - away(b)).slice(0, 6);
              for (const layout of near) {
                const figure = layout.text ? undefined : transcript.figures.find(item => item.crop && Math.abs(item.crop[0] - layout.box[0]) < 12 && Math.abs(item.crop[1] - layout.box[1]) < 12);
                const at = figure ? unit.blocks.findIndex(block => JSON.stringify(block).includes(`"${figureSource.id}_${figure.id}"`))
                  : layout.text ? closestPrintedLine(layout.text.replace(/\uFFFC/g, "").split("\n")[0].slice(0, 60), texts) : -1;
                if (at >= 0) return [{ ref: unit.blocks[at].attrs.id, issue: "", note: issue }];
              }
              return unit.blocks.length ? [{ ref: unit.blocks[0].attrs.id, issue: "", note: issue }] : [];
            });
            return { unit, warnings: [...transcript.warnings, ...transcript.uncertainties.map(item => `${original.label}：${item.reason}`)], figureDoubts: [], textDoubts };
          };
          let recognized: Awaited<ReturnType<typeof references>> | undefined;
          if (bookPages.has(original.id) && !ocrUnavailable && bookRecognizer === currentOcr && await isBook()) {
            try {
              readBy = ocrService;
              recognized = await bookReferences();
              recognizedByOcr = !!recognized;
            } catch (error) {
              signal.throwIfAborted();
              if (error instanceof OcrError && error.account) await ocrRefused(bookRecognizer, error.message, original.label);
              else if (serviceFailure(error)) throw error;
              // Anything else goes the usual way, which reads and checks this page on its own.
              else console.warn(`[conversion] ${original.label}改用逐页识别：`, hidden(error instanceof Error ? error.message : String(error)).slice(0, 300));
            }
          }
          let repair: { error: string; previous: string } | undefined, unsettledLines: { line: string; note: string }[] = [];
          // Read again from the start with another OCR when the balance of this one ran out on this page.
          for (let tries = 0; !recognized && currentOcr && !ocrUnavailable && tries < 4; tries++) {
            const recognizer = currentOcr;
            if (ocrService && readBy !== ocrService) emit(readingStep(ocrService));
            readBy = ocrService;
            let reading = "";
            try {
              // An OCR reading can stop partway down a page and still say it is finished; the questions below it would
              // be lost without a word, as a scan has no text layer to tell. It stops at random, so the page is read once
              // more, which costs little; a page still left half read goes to the conversion model.
              // A reading can also go on with what is not there: its words have no place on the page. Read as a PDF,
              // such a page has come out right. A scan's page is read both ways at once: what both readings say is what
              // is printed, where a later step would write what it expects, and the second is there if the first fails.
              let recognition: OcrReference | undefined, unread = 0, astray = 0;
              // A long scan's pages are already read; a page read again from the start is given a new reading.
              const [ahead, aheadFile] = round === 1 && bookPages.has(original.id) && bookRecognizer === recognizer ? (await book().page(original.id)).readings : [];
              let ink: ReturnType<typeof readOcrPageInk>, file: Promise<OcrReference | undefined> | undefined;
              // Now and then there is nothing in such a reading, and all of the page in the next, two seconds later.
              const fileReading = async (recognizer: DeepSeekPageRecognizer) => {
                const limit = AbortSignal.any([signal, AbortSignal.timeout(SECOND_READING_MS)]);
                for (let time = 0; time < 2 && !limit.aborted; time++) {
                  try {
                    const found = await readPageFile(recognizer, page, limit);
                    if (found) return found;
                    ocrProblems.push("file: nothing");
                  } catch (error) {
                    if (error instanceof OcrError && error.account) return undefined;
                    ocrProblems.push(hidden(`file: ${error instanceof Error ? error.message : error}`));
                  }
                }
                return undefined;
              };
              const readFile = () => file ??= ahead ? Promise.resolve(aheadFile) : recognizer instanceof DeepSeekPageRecognizer ? fileReading(recognizer) : Promise.resolve(undefined);
              if (original.scanned) void readFile();
              const readImage = async () => {
                try { return await recognizer.recognize(page.dataUrl.slice(page.dataUrl.indexOf(",") + 1), `${original.id}.png`, signal); }
                catch (error) {
                  if (signal.aborted || !original.scanned || error instanceof OcrError && error.account) throw error;
                  ocrProblems.push(hidden(`image: ${error instanceof Error ? error.message : error}`));
                  const begun = readBeforeLoop(error, nativeImage.createFromDataURL(page.dataUrl).getSize());
                  if (begun) return begun;
                  const other = await readFile();
                  if (!other) throw error;
                  return other;
                }
              };
              const readings: OcrReference[] = [];
              let fullest: { recognition: OcrReference; unread: number; astray: number; ink: typeof ink } | undefined;
              for (let reading = 0; reading < 3 && (!recognition || unread > UNREAD_BAND || astray > MOST_ASTRAY); reading++) {
                const found = reading === 1 ? await readFile() : (reading ? undefined : ahead) ?? await readImage();
                signal.throwIfAborted();
                if (!found || reading === 1 && found === readings[0]) continue;
                readings.unshift(found);
                recognition = found;
                unread = uncoveredPageInk(page.dataUrl, recognition.layouts.map(layout => layout.box));
                ink = readOcrPageInk(page.dataUrl, recognition.layouts, original.scanned ? withPlainInk : undefined);
                // Read more than once, with every word there, it can still say nothing of a chart.
                if (reading && unread > UNREAD_BAND && ink?.type) {
                  const layouts = withDrawings(recognition.layouts, unreadDrawings(recognition.layouts, ink.shapes, ink.size, ink.type));
                  const left = uncoveredPageInk(page.dataUrl, layouts.map(layout => layout.box));
                  if (left <= UNREAD_BAND) { recognition = { ...recognition, layouts }; unread = left; }
                }
                astray = ink && ink.shapes.length >= LEAST_PRINT ? blocksAstray(recognition.layouts, ink.shapes, ink.size, ink.pixels) : 0;
                if (astray <= MOST_ASTRAY && (!fullest || unread < fullest.unread)) fullest = { recognition, unread, astray, ink };
                if (unread > UNREAD_BAND || astray > MOST_ASTRAY) ocrProblems.push(`${reading === 1 ? "file" : "image"}: ${unread} thousandths unread, ${astray} astray`);
              }
              // Where none is whole, the one with the most of the page is gone on with, and only what it lacks is read.
              if (fullest && (unread > UNREAD_BAND || astray > MOST_ASTRAY)) ({ recognition, unread, astray, ink } = fullest);
              // Less than a page is refused for is still lines that would be lost without a word.
              if (recognition && unread > UNREAD_LINES && astray <= MOST_ASTRAY && original.scanned && recognizer instanceof DeepSeekPageRecognizer) {
                const whole = await readRest(recognizer, page, recognition, UNREAD_LINES, signal);
                if (whole !== recognition) {
                  const found = readOcrPageInk(page.dataUrl, whole.layouts, withPlainInk), left = uncoveredPageInk(page.dataUrl, whole.layouts.map(layout => layout.box));
                  const wrong = found && found.shapes.length >= LEAST_PRINT ? blocksAstray(whole.layouts, found.shapes, found.size, found.pixels) : 0;
                  if (wrong <= MOST_ASTRAY && left < unread) { recognition = whole; unread = left; astray = wrong; ink = found; }
                }
              }
              if (!recognition || unread > UNREAD_BAND) throw new OcrError(`OCR 漏读了页面上约 ${Math.round(unread / 10)}% 高度的内容`);
              if (astray > MOST_ASTRAY) throw new OcrError(`OCR 识别结果中有 ${astray} 处文字在原稿上没有对应的位置`);
              // The reading taken is the first of these.
              const fromFile = original.scanned ? await readFile() : undefined;
              signal.throwIfAborted();
              if (fromFile && !readings.includes(fromFile)) readings.push(fromFile);
              if (original.scanned) recognition = tablesOfEither(recognition, readings[1]);
              if (original.scanned && ink?.type) recognition = { ...recognition, layouts: wordsOutOfFigures(recognition.layouts, readings[1], ink.shapes, ink.size, ink.type) };
              if (original.scanned && ink?.type) recognition = { ...recognition, layouts: withWholeFigures(recognition.layouts, ink.shapes, ink.size, ink.type) };
              const firstLine = (layout: OcrLayout) => layout.text!.replace(/\uFFFC/g, "").split("\n")[0].trim().slice(0, 60);
              unsettledLines = [];
              if (original.scanned && ink?.type && recognizer instanceof DeepSeekPageRecognizer) {
                const reader = recognizer, print = ink, { type } = ink;
                const settled = await settleTwoReadings(recognition.layouts, readings[1], print.size, type, rect => readEnlarged(reader, print, type, rect, [2, 1.5], signal));
                signal.throwIfAborted();
                const roots = await settleRootIndexes(settled.layouts, (layout, zoom) => readEnlarged(reader, print, type, pixelBox(layout.box, print.size), [zoom], signal));
                signal.throwIfAborted();
                recognition = { ...recognition, layouts: roots.layouts };
                unsettledLines.push(...[...settled.unsettled, ...roots.unsettled].map(({ layout, places }) => ({ line: firstLine(layout), note: `识别结果不确定：${places.join("、")}，请对照原稿检查` })));
              }
              readTwice = original.scanned && readings.length > 1 ? [readingWords(readings[0]), readingWords(readings[1])] : undefined;
              if (ink?.type) recognition = { ...recognition, layouts: readWritingLines(recognition.layouts, ink.pixels, ink.size, ink.type) };
              if (original.scanned && ink?.type) {
                const tabled = placeTableDrawings(recognition, ink.pixels, ink.shapes, ink.size, ink.type);
                const reader = recognizer instanceof DeepSeekPageRecognizer ? recognizer : undefined;
                const framed = reader ? await readFramedTables(tabled.recognition, ink.pixels, ink.shapes, ink.size, ink.type, box => readPlace(reader, page, box, signal)) : { recognition: tabled.recognition, pictures: [] };
                signal.throwIfAborted();
                recognition = framed.recognition;
                if (reader) recognition = { ...recognition, layouts: await withChoiceRows(recognition.layouts, ink.shapes, ink.size, ink.type, box => readPlace(reader, page, box, signal)) };
                signal.throwIfAborted();
                if (reader) recognition = { ...recognition, layouts: await numbersOutOfFigures(recognition.layouts, ink.shapes, ink.size, ink.type, box => readPlace(reader, page, box, signal)) };
                signal.throwIfAborted();
                if (reader) recognition = { ...recognition, layouts: await withStrayWords(recognition.layouts, ink.shapes, ink.size, ink.type, box => readPlace(reader, page, box, signal)) };
                signal.throwIfAborted();
                tablePictures = [...tabled.pictures, ...framed.pictures].map(box => JSON.stringify(box));
              }
              if (ink?.type && recognizer instanceof DeepSeekPageRecognizer) {
                const reader = recognizer, signs = await settleReactionSigns(recognition.layouts, ink.pixels, ink.size, ink.type, box => readPlace(reader, page, box, signal));
                signal.throwIfAborted();
                recognition = { ...recognition, layouts: signs.layouts };
                unsettledLines.push(...signs.unsure.map(layout => ({ line: firstLine(layout), note: "这里反应式的符号或条件可能没有识别好，请对照原稿检查" })));
              }
              // A scan has no pictures of its own to go by, only its print.
              if (original.scanned && ink?.type) {
                const places = drawnInLines(recognition.layouts, ink.shapes, ink.size, ink.type);
                const inline = placeInlineDrawings(recognition.layouts, places, ink.shapes, ink.size, ink.type);
                recognition = { ...recognition, layouts: inline.layouts };
                unsettledLines.push(...inline.unsure.map(layout => ({ line: firstLine(layout), note: "这里有画在文字中的图，识别结果可能不完整，请对照原稿检查" })));
              }
              const transcript = ocrPageTranscript(recognition, { firstPage: index === 0, ...printedOnce(original), figureNames: true });
              // All OCR read is the running header, footer and page number, with nothing printed between them: a page left
              // blank, as a book leaves one before a new part. It has nothing for the paper, and no model is asked for more.
              if (!transcript.markdown.trim() && !transcript.figures.length && blankBetweenMargins(page.dataUrl, recognition.layouts)) {
                recognized = { unit: { ...figureSource, blocks: [], images: [] }, warnings: [], figureDoubts: [], textDoubts: [] };
                recognizedByOcr = blank = true;
                break;
              }
              reading = formatTranscript(transcript);
              // Kept when the conversion model corrects this reading too: most of its words stay where OCR found them.
              placed = placedBy(recognition.layouts);
              recognized = await references(transcript);
              recognizedByOcr = true;
            } catch (error) {
              signal.throwIfAborted();
              const reason = error instanceof Error ? error.message : "识别失败";
              if (error instanceof OcrError && error.account) {
                if (await ocrRefused(recognizer, reason, original.label)) continue;
              } else if (reading && (serviceFailure(error) || figureRepairExhausted || overBudget())) {
                // The OCR read the page; the conversion model checking it is what failed, or the figures used up their
                // repairs, or the page its model calls, which correcting the reading cannot fix.
                throw error;
              } else if (reading) {
                // A reading that fails a check is corrected against the page rather than read again from the start.
                repair = { error: hidden(reason), previous: reading };
                // Kept beside the page cache for diagnosis: a page read again takes about a minute more.
                await writeFile(path.join(cacheDirectory, `page-repair-${original.id}-${round}.json`), JSON.stringify({ error: repair.error.slice(0, 4000) }), { mode: 0o600 }).catch(() => undefined);
                correctedOcr = true;
                emit(`正在修复${original.label}的识别结果`);
              } else {
                pageWarnings.push(`${original.label}的 OCR 识别未完成（${reason}），已改用转换模型识别。`);
                // Kept beside the page cache for diagnosis, like a page read again.
                await writeFile(path.join(cacheDirectory, `page-ocr-${original.id}-${round}.json`), JSON.stringify({ error: reason, readings: ocrProblems.slice(0, 12) }), { mode: 0o600 }).catch(() => undefined);
              }
            }
            break;
          }
          if (!recognized) {
            if (readBy && !correctedOcr) emit(readingStep("转换模型"));
            // A model reading a page from its picture leaves a character out or puts down the word it expects now and
            // then; its halves read on their own go wrong elsewhere. Where the two differ the teacher looks.
            halvesRead ??= readPageHalves(credentials, page, signal, observe);
            // A correction is asked for without thought first: with it, one took 44 to 109 seconds, against 5 to 15, and
            // could put the word expected for the one printed; the failures that came back did so with thought as well.
            // Only a second correction is thought about a little. One for a reply that repeated itself never is: its
            // crops, less exact without thought, are checked and repaired as any are.
            let repeated = false;
            for (let attempt = repair ? 1 : 0; attempt < 3; attempt++) {
              figureRepairExhausted = false;
              // One coordinate convention at the model boundary. Physical
              // point sizes and XYWH bounds are internal representation only.
              const source = { page: original.page, textLayer: original.text, images: figureSource.images.map(image => ({ id: image.id,
                ...(image.pageBounds ? { crop: [image.pageBounds[0], image.pageBounds[1], image.pageBounds[0] + image.pageBounds[2], image.pageBounds[1] + image.pageBounds[3]] } : {}) })) };
              const recovery: ImportCredentials = attempt > 1 && !repeated && !credentials.reasoningEffort && isDeepSeekModel(credentials)
                ? { ...credentials, reasoningEffort: "low" as const } : credentials;
              const read = (fix?: { error: string; previous: string }) => runImportAgent(recovery, JSON.stringify({ ...source, ...(fix ? { repair: fix } : {}) }), figureSource.images, signal,
                TRANSCRIBE_PROMPT + "\n本次独立识别单页。页首的续题、续页选项图未明确印出题号时省略questionNumber，选项图只保留optionLabel；不要把上一题的图归到本页下一道新题。提供了实际候选图片时，完整且对应的图必须优先用assetId引用原图，避免再次估算坐标。pdf_grid为共用表格中按row/column定位的单元格内部原图，图形选项矩阵优先逐格引用这些assetId，每个选项按行顺序保留对应图和行标题。pdf_candidate为连通图形的精确裁片，不一定包含分离标签；缺标签时选择完整的_context候选，或参考候选的crop重新裁取完整范围。候选crop与输出crop均为整页0..1000的[left,top,right,bottom]，可直接使用，不能当作宽高再次相加。图内的从正面看等文字保留在图中，不在Markdown中重复转录。" + (fix ? "\n上次转录未通过校验，repair.error 给出原因。对照本页原图修复并重新输出完整正文和元数据，不输出补丁，不删除原有题目、题图或公式来绕过校验。" : ""), observe, attempt || fix ? "transcribe-repair" : "transcribe", "text");
              const raw: string | RunawayReplyError = await read(repair)
                .catch((error: unknown) => { if (error instanceof RunawayReplyError && attempt < 2) return error; throw error; });
              signal.throwIfAborted();
              // Stopped for repeating itself: corrected with what went wrong, as a reply that failed a check is.
              repeated = raw instanceof RunawayReplyError;
              if (raw instanceof RunawayReplyError) {
                repair = { error: raw.message, previous: raw.written.slice(0, 8000) };
                await writeFile(path.join(cacheDirectory, `page-repair-${original.id}-${round}-${attempt}.json`), JSON.stringify({ error: raw.message }), { mode: 0o600 }).catch(() => undefined);
                emit(`正在修复${original.label}的识别结果`);
                continue;
              }
              try {
                const parsed = parseTranscript(raw, figureSource, { deferUnresolvedFigures: true, preserveFigurePositions: true, plain: true });
                // Digits drawn in sticks written down as text, against what the reading was told: asked once more to crop
                // them. That try is extra: when it fails or still writes them, the first reading goes on with a note.
                const drawn = attempt ? [] : drawnDigitLines(parsed.markdown);
                if (drawn.length) {
                  const again = await (async () => {
                    try {
                      const reply = await read({ error: `本页${drawn.slice(0, 3).map(line => `“${line.slice(0, 40)}”`).join("、")}中像“Z”的字符是火柴棒、小棒等摆成或画成的数字：这类数字和算式是题图，每个算式各裁一张图，夹在句子里的在原位置写题图标记，不写成文字或公式。`, previous: raw });
                      const reread = parseTranscript(reply, figureSource, { deferUnresolvedFigures: true, preserveFigurePositions: true, plain: true });
                      return drawnDigitLines(reread.markdown).length ? undefined : await references(reread);
                    } catch (error) {
                      signal.throwIfAborted();
                      if (serviceFailure(error)) throw error;
                      return undefined;
                    }
                  })();
                  if (again) { recognized = again; break; }
                }
                recognized = await references(parsed);
                break;
              } catch (error) {
                signal.throwIfAborted();
                if (attempt === 2 || figureRepairExhausted || overBudget() || serviceFailure(error)) throw error;
                repair = { error: hidden(error instanceof Error ? error.message : "转录格式未通过校验"), previous: raw };
                // Kept beside the page cache for diagnosis, like a page read again.
                await writeFile(path.join(cacheDirectory, `page-repair-${original.id}-${round}-${attempt}.json`), JSON.stringify({ error: repair.error.slice(0, 4000) }), { mode: 0o600 }).catch(() => undefined);
                emit(`正在修复${original.label}的识别结果`);
              }
            }
          }
          unit = recognized!.unit;
          pageWarnings.push(...recognized!.warnings);
          figureDoubts = recognized!.figureDoubts;
          const texts = unsettledLines.length ? unit.blocks.map(wordSourceText) : [];
          textDoubts = [...recognized!.textDoubts ?? [], ...unsettledLines.flatMap(({ line, note }) => {
            const at = closestPrintedLine(line, texts);
            return at >= 0 ? [{ ref: unit.blocks[at].attrs.id, issue: line, note }] : [];
          }), ...correctedOcr && readTwice ? rewrittenBlocks(unit.blocks.map(block => ({ ref: block.attrs.id, text: wordSourceText(block) })), readTwice)
            .map(({ ref, text }) => ({ ref, issue: text, note: "这里由 AI 重新识别，和 OCR 结果不同，请对照原稿检查" })) : []];
          const halves = halvesRead && await halvesRead;
          if (halves) textDoubts = [...textDoubts, ...halfDoubts(unit.blocks, halfDisagreements(unit.blocks.map(wordSourceText).join("\n"), halves))];
        }
        saved = { blocks: unit.blocks, images: unit.images.filter(image => image.id !== original.id), answerStartRef: unit.answerStartRef, warnings: pageWarnings, ...(blank ? { blank: true as const } : {}),
          recognition: decision.useNative ? "native-text" : "visual", recognitionReason: recognizedByOcr ? `${decision.reason}；${OCR_READ_NOTE}` : correctedOcr ? `${decision.reason}；${OCR_READ_NOTE}，转换模型对照原页修正` : decision.reason,
          ...(!decision.useNative && readBy ? recognizedByOcr || correctedOcr ? { ocr: readBy } : { ocrFallback: true as const } : {}),
          ...(figureDoubts?.length ? { figureDoubts } : {}), ...(textDoubts?.length ? { textDoubts } : {}) };
        // OCR's places are fitted to the page's rows of print; a text layer's are exact. Read by a model from the page's
        // picture, a page with a text layer still has it where its words are printed, though not all of them (its formulas,
        // say): the model's blocks are found among its lines by their words. Without one, only its pictures have places.
        const fromOcr = (recognizedByOcr || correctedOcr) && !decision.useNative;
        const printed = original.pdfText?.lines.length ? original.pdfText.lines : original.pdfText?.words ?? [];
        const places = fromOcr || decision.useNative ? placed ?? [] : printed.map(line => ({ text: line.text, box: line.box }));
        let rows: ReturnType<typeof pageInkRows> | undefined;
        try {
          const picture = fromOcr ? nativeImage.createFromDataURL(page.dataUrl) : undefined;
          if (picture && !picture.isEmpty()) rows = pageInkRows(picture.toBitmap(), picture.getSize());
        } catch {
          // Without the page's picture, OCR's places are kept as it gave them.
        }
        const boxes = placeSourceBlocks(unit.blocks, unit.images, places, original.sourceRegion, rows);
        if (Object.keys(boxes).length) saved.sourceBoxes = boxes;
        signal.throwIfAborted();
        const temporary = `${file}.${randomUUID()}.next`;
        await writeFile(temporary, JSON.stringify({ fingerprint, ...saved }), { flag: "wx", mode: 0o600 });
        await rename(temporary, file);
        await removeSupersededCacheFiles(file, new RegExp(`^${original.id}-[a-f0-9]{64}-references\\.json$`));
      } catch (error) {
        signal.throwIfAborted();
        const message = String(error instanceof Error ? error.message : "识别失败");
        const shown = credentials.apiKey ? message.split(credentials.apiKey).join("[已隐藏]") : message;
        try { pageFailure(error); } catch (classified) {
          if (!(classified instanceof ImportPageFailure)) {
            // Without the model no page can be recognized: the paper is still delivered, its pages as images. A dropped
            // connection may come back, so it waits for the last run; anything else (storage, a program error) stops here.
            if (!conversionServiceProblem(shown) && !(input.deliverUnfinished && isTransientImportFailure(shown))) throw classified;
            // A page turned away for coming too soon has already waited its turn; the next one may well go through.
            const reason = conversionFailureText(shown);
            if (!isRateLimitFailure(shown) || ++turnedAway >= 2) modelDown ||= reason;
            saved = imagePage(reason, `${original.label}未识别：${reason}`);
            continue;
          }
        }
        // Kept beside the page cache for diagnosis, like the figure rounds.
        await writeFile(path.join(cacheDirectory, `page-failure-${original.id}-${round}.json`), JSON.stringify({ stage, error: shown.slice(0, 4000) }), { mode: 0o600 }).catch(() => undefined);
        if (round < 2 && !figureRepairExhausted && !overBudget()) { emit(`正在重新识别${original.label}`); continue; }
        saved = imagePage(`${original.label}内容识别未完成，已保留原稿，可继续转换。`, `${stage}${original.label}未完成：${shown}`);
      }
    }
    // What the page frames is kept together as one framed passage; a half of a spread has its own places, not the page's.
    const framed = original.sourceRegion ? { blocks: saved.blocks, places: {} } : framedImportBlocks(saved.blocks, original.pdfText?.frames, block => boxOfRef(saved.sourceBoxes, String(block.attrs?.id)));
    const sourceBoxes = saved.sourceBoxes || Object.keys(framed.places).length ? { ...saved.sourceBoxes, ...framed.places } : undefined;
    units[index] = { ...pageUnit(original, page, framed.blocks, saved.images, saved.answerStartRef, saved.recognition === "visual"), ...(sourceBoxes ? { sourceBoxes } : {}),
      ...(saved.figureDoubts?.length ? { figureDoubts: saved.figureDoubts } : {}), ...(saved.textDoubts?.length ? { textDoubts: saved.textDoubts } : {}) };
    warnings.push(...saved.warnings);
    reports[index] = { id: original.id, recognition: saved.recognition, recognitionReason: saved.recognitionReason,
      ...(saved.ocr ? { ocr: saved.ocr } : saved.ocrFallback === true ? { ocrFallback: true } : {}) };
    completed++;
    progress({ sourcePath: input.sourcePath, completed, total: input.units.length, message: failedUnits.includes(original.id) ? `${original.label}未转好，已保留原稿` : `${original.label}内容已准备` });
  };
  // Page checks are independent. Keep model pressure bounded, then assign
  // cross-page roles in original order, regardless of completion order.
  // A page with many figures takes several minutes of checks, so later pages start without waiting for it.
  const work = async () => {
    while (next < input.units.length) {
      const index = next++;
      try { await prepare(input.units[index], index); }
      catch (error) { stopped.abort(error); throw error; }
    }
  };
  const usual = Array.from({ length: Math.min(longScan ? BOOK_PAGES_AT_ONCE : PAGES_AT_ONCE, input.units.length) }, work);
  const more = Array.from({ length: bookPages.size ? Math.max(0, Math.min(BOOK_PAGES_AT_ONCE, input.units.length) - usual.length) : 0 }, async () => { if (await moreAtOnce) await work(); });
  // Where nothing had to be read, or a page failed first, nobody asks whether it is a book.
  void Promise.allSettled(usual).then(() => settleMore(false));
  const outcomes = await Promise.allSettled([...usual, ...more]);
  parentSignal.throwIfAborted();
  const rejected = outcomes.find(outcome => outcome.status === "rejected");
  if (rejected?.status === "rejected") throw stopped.signal.reason ?? rejected.reason;
  if (cacheMissing) return undefined;
  // Checking a watermark takes the model too.
  const prepared = modelDown ? units : await omitVerifiedPdfWatermarks(units, new Set(reports.filter(report => report.recognition === "native-text").map(report => report.id)),
    cacheDirectory, credentials, signal, observe, options.cachedOnly);
  if (!prepared) return undefined;
  assignPdfSourceRoles(prepared);
  return { input: { ...input, units: prepared, warnings: [...new Set(warnings)] }, calls, cachedUnits, units: reports, failure: modelDown || failure, failedUnits };
}
