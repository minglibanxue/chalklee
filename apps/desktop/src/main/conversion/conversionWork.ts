import { readChalkLeeArchive, type ChalkLeeArchiveAssetInput, type ChalkLeeDocument } from "@chalklee/format";
import { createHash } from "node:crypto";
import { checkImportSubmission, validatedImportArchive } from "../../shared/conversion/importDocument";
import { writePlainMathAsFormulas } from "../../shared/conversion/plainMath";
import type { ImportUnit, PreparedImport } from "../../shared/conversion/types";
import { compactConvertedPictures } from "./compactPictures";
import { cropImportImage } from "./cropImage";
import { usableFormulaLatex } from "./formulaLatex";
import { pageHalfImages } from "./pageHalves";
import { pdfFigureRepairCandidates } from "./pdfFigureCandidates";
import { compileUnfinishedReferenceDraft } from "./referenceDraft";
import { settleDeliveredDocument, type OrganizationSource } from "./organizedDocument";
import { organizeRemainingReferences } from "./referenceFallback";
import { organizeByRules, previewRuleConversion, type RecognizedPages } from "./ruleReading";
import { rulesReading } from "./rulesReading";
import { placeScanFigures } from "./scanFigures";
import { pdfTableGrids } from "./tableGrid";
import type { ImportBox } from "./transcript";
import { importVisionImage } from "./visionImage";

/** An original organized by the rules and put together as a document; `sourceName` is the name it goes by. */
function paperByRules(input: PreparedImport, sourcePath: string, title: string, sourceName?: string, recognized?: RecognizedPages) {
  const organized = organizeByRules(input, sourcePath, title, true, recognized);
  if (!organized) return undefined;
  const template: ChalkLeeDocument = organized.template;
  if (sourceName) template.provenance!.sources[0].fileName = sourceName;
  // The draft, template and intermediate checks can contain another copy of
  // every question. Pass on just what the caller needs from the compilation.
  const { document, assets, notices, answers, sourceNodes } = compileUnfinishedReferenceDraft(organized.input, template, organized.filled.draft);
  // The positioned PDF text stays on the original. A replacement reading,
  // such as one supplied for a scan, must travel with its own unit.
  const originalText: number[] = [];
  const units = organized.input.units.map((unit, index) => {
    if (!unit.pdfText || unit.pdfText !== input.units[index]?.pdfText) return unit;
    originalText.push(index);
    return { ...unit, pdfText: undefined };
  });
  return { input: { ...organized.input, units }, originalText, kept: organized.kept, doubts: organized.filled.doubts, questions: organized.filled.organized.length,
    compiled: { document, assets, notices, answers, sourceNodes } };
}

/** Only send back the archive that will be shown. Check the submission in
 * its own right, then work on a copy so a failed repair cannot affect it. */
async function submittedPaper(original: ChalkLeeDocument, assets: ChalkLeeArchiveAssetInput[], source: OrganizationSource) {
  await checkImportSubmission(original, assets);
  try {
    const document = structuredClone(original);
    const { notices, copies } = settleDeliveredDocument(document, assets, source);
    const bytes = await validatedImportArchive(document, assets);
    const changed = JSON.stringify(document.content) !== JSON.stringify(original.content);
    return { bytes, settled: { document, notices, copies, changed } };
  } catch (error) {
    console.warn("[conversion:external-settle]", error instanceof Error ? error.message : error);
    return { bytes: await validatedImportArchive(original, assets), settled: undefined };
  }
}

/** The first version stays as converted, including when the worker is unavailable.
 * Collecting names and writing the formulas check many of the same expressions. */
function plainMath(original: ChalkLeeDocument) {
  const document = structuredClone(original);
  const valid = new Map<string, boolean>();
  const written = writePlainMathAsFormulas(document, latex => {
    const known = valid.get(latex);
    if (known !== undefined) return known;
    const result = usableFormulaLatex(latex);
    valid.set(latex, result);
    return result;
  });
  return written ? { document, written } : undefined;
}

/** Finishing a paper can change its formulas, boxes and pictures without changing the draft revision.
 * Only reuse a layout for the same paper. Source links, save times and ZIP metadata do not affect it. */
async function previewKey(bytes: Uint8Array) {
  const { document, manifest } = await readChalkLeeArchive(bytes);
  const { createdAt, updatedAt, knowledgeMarked, ...metadata } = document.metadata;
  return createHash("sha256").update(JSON.stringify([metadata, document.content, document.appearance, manifest.assets])).digest("hex");
}

/**
 * The parts of a conversion that keep a thread busy for long: reading pixels, organizing a whole paper, checking and
 * packing a document. The main process answers the windows, so run there each would hold every window up, the longer the
 * more pages and answer files a paper has. The app runs them in a window of their own (`conversionWorkWindow.ts`), where
 * this module is loaded again: they take and return plain data only, and nothing they import may need the main process.
 */
export const conversionWork = {
  figureImages: (unit: Pick<ImportUnit, "id" | "page" | "images">) => pdfFigureRepairCandidates(unit).images,
  pageHalves: pageHalfImages,
  /** Places on a page as pictures of their own. */
  cropImages: (dataUrl: string, boxes: ImportBox[]) => boxes.map(box => cropImportImage(dataUrl, box)),
  tableGrids: pdfTableGrids,
  scanFigures: placeScanFigures,
  visionImages: (dataUrls: string[]) => dataUrls.map(importVisionImage),
  compactPictures: (assets: Parameters<typeof compactConvertedPictures>[0]) => compactConvertedPictures(assets),
  paperByRules,
  submittedPaper,
  plainMath,
  previewKey,
  previewByRules: previewRuleConversion,
  rulesReading,
  remainingReferences: organizeRemainingReferences,
  archive: validatedImportArchive
};
export type ConversionWork = typeof conversionWork;
export type ConversionWorkName = keyof ConversionWork;
export type ConversionWorkRunner = (name: ConversionWorkName, args: unknown[], signal?: AbortSignal) => Promise<unknown>;

let runner: ConversionWorkRunner | undefined;
/** Set once the app has somewhere else to run these; without it they run where they are asked for. */
export function setConversionWorkRunner(next: ConversionWorkRunner | undefined) { runner = next; }

export async function runConversionWork<Name extends ConversionWorkName>(name: Name, args: Parameters<ConversionWork[Name]>, signal?: AbortSignal): Promise<Awaited<ReturnType<ConversionWork[Name]>>> {
  signal?.throwIfAborted();
  const result = runner ? await runner(name, args, signal) : await (conversionWork[name] as (...args: unknown[]) => unknown)(...args);
  signal?.throwIfAborted();
  return result as Awaited<ReturnType<ConversionWork[Name]>>;
}
