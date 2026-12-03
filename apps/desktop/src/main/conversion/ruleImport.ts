import { realpath } from "node:fs/promises";
import path from "node:path";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import type { ImportImage, ImportProgress, ImportResult, ImportUnit, ImportUnitResult, PreparedImport } from "../../shared/conversion/types";
import { compileSplitRules } from "../../shared/conversion/splitRules";
import { stripDistributorPromoBlocks } from "../../shared/conversion/promo";
import { wordSourceText } from "../../shared/conversion/wordSource";
import { newAutonomousDraft } from "./autonomous/state";
import { makeDocument, readImportRetryHistory, saveImportDocument } from "./documentImport";
import { preserveImportPage } from "./draft";
import { readConversionSource } from "./originals";
import { assignPdfSourceRoles } from "./pdfReferenceSource";
import { compileUnfinishedReferenceDraft } from "./referenceDraft";
import { followUpInDocument, organizeRemainingReferences, referenceFollowUp } from "./referenceFallback";
import { cropImportImage } from "./review";

/** The pages of a PDF whose lines show what the markers make of it. */
export const RULE_SAMPLE_PAGES = 3;

/** A page whose words the rules read from its text layer: every word exact, or all but formulas it cannot hold. */
const readable = (unit: ImportUnit) => !!unit.pdfText && (unit.pdfText.candidate || !!unit.pdfText.regions?.length);

/** The opening lines of a prepared original, as converting by rules reads them; a formula kept as its picture shows as one. */
export function ruleSampleLines(input: PreparedImport): string[] {
  return input.units.flatMap(unit => {
    if (!unit.page) return unit.blocks.flatMap(block => wordSourceText(block).split("\n"));
    if (!readable(unit)) return [];
    const formulas = new Set(unit.pdfText!.regions?.map(region => region.ref));
    return unit.pdfText!.blocks.flatMap(block => formulas.has(String(block.attrs?.id)) ? ["［公式］"] : wordSourceText(block).split("\n"));
  }).map(line => line.replace(/\[图片 [^\]]*\]/g, "［图片］").trim()).filter(Boolean).slice(0, 200);
}

/**
 * A page's blocks from its text layer. A formula the text layer cannot hold is cut from the page as printed, so nothing
 * is guessed: ChalkLee AI can recognize it later.
 */
function textLayerBlocks(unit: ImportUnit, page: ImportImage): Pick<ImportUnit, "blocks" | "images"> {
  const regions = new Map(unit.pdfText!.regions?.map(region => [region.ref, region]) ?? []);
  const strips: ImportImage[] = [];
  const blocks = unit.pdfText!.blocks.map((block): ChalkLeeBlockNode => {
    const region = regions.get(String(block.attrs?.id));
    if (!region) return block;
    const id = `${region.ref}_image`, widthPt = region.box[2] / 1000 * page.widthPt, heightPt = region.box[3] / 1000 * page.heightPt;
    strips.push({ id, dataUrl: cropImportImage(page.dataUrl, region.box), widthPt, heightPt });
    return { type: "image", attrs: { id, assetId: id, widthPt, heightPt } };
  });
  return { blocks: stripDistributorPromoBlocks(blocks), images: [...unit.images, ...strips] };
}

/** Nothing here asks a model: the record names the rules, and no tags or 转换要求 are applied afterwards. */
const NO_MODEL = { model: "rules", baseUrl: "rules", apiKey: "" };

/**
 * A PDF's pages as the rules read them: a page whose text layer holds its words is read from it, pictures included;
 * any other page, such as a scan, stays as its image for ChalkLee AI to convert later.
 */
function pdfPagesByText(input: PreparedImport): { units: ImportUnit[]; kept: number[] } {
  const kept: number[] = [];
  const units = input.units.map(unit => {
    const page = unit.images.find(image => image.id === unit.id);
    if (!page) throw new Error(`${unit.label}没有可用的页面图像，请重新转换。`);
    if (readable(unit)) return { ...unit, nativeReferences: true, ...textLayerBlocks(unit, page) };
    kept.push(unit.page!);
    const preserved = preserveImportPage(unit, page);
    return { ...unit, nativeReferences: true, blocks: preserved.blocks, images: [{ ...page, id: preserved.asset.id }] };
  });
  if (kept.length === units.length) throw new Error("这份 PDF 的文字不能直接读取（多为扫描件），不能按规则转换。请用 ChalkLee AI 转换。");
  assignPdfSourceRoles(units, compileSplitRules(input.splitRules!));
  return { units, kept };
}

/**
 * Converts an original by the teacher's markers and the built-in reading of printed numbers, options, answers and
 * analyses, without a model: the same program that organizes what ChalkLee AI leaves, given the whole original. Every
 * word stays as printed. What it cannot tell is left as the original's paragraphs.
 */
export async function importDocumentByRules(rootPath: string, input: PreparedImport, signal: AbortSignal, progress: (event: ImportProgress) => void): Promise<ImportResult> {
  if (!input.splitRules) throw new Error("没有可用的转换规则，请重新转换。");
  const started = Date.now();
  const root = await realpath(rootPath);
  const { path: sourceFile } = await readConversionSource(root, input.sourceSnapshotPath ?? input.sourcePath, input.sourceHash);
  signal.throwIfAborted();
  const retry = await readImportRetryHistory(root, input.retryOf, input.sourceHash);
  if (input.retryOf && !retry) input = { ...input, retryOf: undefined };
  const sourceName = retry?.record.sourceName ?? path.basename(input.sourcePath);
  const title = path.basename(sourceName, path.extname(sourceName));
  progress({ sourcePath: input.sourcePath, completed: 0, total: input.units.length, message: "正在按规则整理题目" });
  let kept: number[] = [];
  if (input.units.every(unit => unit.page)) {
    const pages = pdfPagesByText(input);
    input = { ...input, units: pages.units }; kept = pages.kept;
  }
  const template = makeDocument(title, input, path.relative(root, sourceFile).split(path.sep).join("/"));
  template.provenance!.sources[0].fileName = sourceName;
  const filled = organizeRemainingReferences(input, template, newAutonomousDraft());
  const compiled = compileUnfinishedReferenceDraft(input, template, filled.draft);
  signal.throwIfAborted();
  // Every question is the program's, so only where it was not sure how the paper divides is pointed out, with the pages kept as images.
  const places = kept.length || filled.doubts.length ? referenceFollowUp(input, [], [], kept, undefined, false, filled.doubts) : undefined;
  const followUp = places && followUpInDocument(places, compiled.sourceNodes, compiled.document);
  const units = input.units.map((unit): ImportUnitResult => {
    const image = !!unit.page && kept.includes(unit.page);
    return { id: unit.id, label: unit.label, ...(unit.page ? { page: unit.page } : {}), status: image ? "source-preserved" : "converted", ...(image ? { reason: "这一页的文字不能直接读取，保留为原稿图片" } : {}) };
  });
  return saveImportDocument({ root, input, credentials: NO_MODEL, title, sourceName }, compiled.document, compiled.assets, compiled.notices, {
    strategy: "rules-v1", status: "converted", ...(followUp ? { followUp } : {}), sourceReferences: true, structureModel: NO_MODEL.model, calls: [], cachedUnits: 0,
    answers: compiled.answers, units, timing: { assembleMs: Date.now() - started }
  }, signal, progress);
}
