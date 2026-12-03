import { realpath } from "node:fs/promises";
import path from "node:path";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import type { ImportImage, ImportProgress, ImportResult, ImportUnit, ImportUnitResult, PreparedImport } from "../../shared/conversion/types";
import type { RuleLine, RulePreview } from "../../shared/conversion/markerRules";
import { compileSplitRules, isConfiguredNonQuestion } from "../../shared/conversion/splitRules";
import { stripDistributorPromoBlocks } from "../../shared/conversion/promo";
import { newAutonomousDraft } from "./autonomous/state";
import { makeDocument, readImportRetryHistory, saveImportDocument } from "./documentImport";
import { preserveImportPage } from "./draft";
import { readConversionSource } from "./originals";
import { assignPdfSourceRoles } from "./pdfReferenceSource";
import { compileUnfinishedReferenceDraft, referenceSourceEntries } from "./referenceDraft";
import { followUpInDocument, organizeRemainingReferences, referenceFollowUp } from "./referenceFallback";
import { cropImportImage } from "./review";

/** A page whose words the rules read from its text layer: every word exact, or all but formulas it cannot hold. */
const readable = (unit: ImportUnit) => !!unit.pdfText && (unit.pdfText.candidate || !!unit.pdfText.regions?.length);

/**
 * A page's blocks from its text layer. A formula the text layer cannot hold is cut from the page as printed, so nothing
 * is guessed: ChalkLee AI can recognize it later.
 */
function textLayerBlocks(unit: ImportUnit, page: ImportImage, crop: boolean): Pick<ImportUnit, "blocks" | "images"> {
  const regions = new Map(unit.pdfText!.regions?.map(region => [region.ref, region]) ?? []);
  const strips: ImportImage[] = [];
  const blocks = unit.pdfText!.blocks.map((block): ChalkLeeBlockNode => {
    const region = regions.get(String(block.attrs?.id));
    if (!region) return block;
    const id = `${region.ref}_image`, widthPt = region.box[2] / 1000 * page.widthPt, heightPt = region.box[3] / 1000 * page.heightPt;
    strips.push({ id, dataUrl: crop ? cropImportImage(page.dataUrl, region.box) : page.dataUrl, widthPt, heightPt });
    return { type: "image", attrs: { id, assetId: id, widthPt, heightPt } };
  });
  return { blocks: stripDistributorPromoBlocks(blocks), images: [...unit.images, ...strips] };
}

/** Nothing here asks a model: the record names the rules, and no tags or 转换要求 are applied afterwards. */
const NO_MODEL = { model: "rules", baseUrl: "rules", apiKey: "" };

const UNREADABLE_PDF = "这份 PDF 的文字不能直接读取（多为扫描件），不能按规则转换。请用 ChalkLee AI 转换。";
const KEPT_PAGE = "这一页的文字不能直接读取，保留为原稿图片";

/**
 * A PDF's pages as the rules read them: a page whose text layer holds its words is read from it, pictures included;
 * any other page, such as a scan, stays as its image for ChalkLee AI to convert later. `crop`: cut the formulas the
 * text layer cannot hold from the page, which only a document to save needs.
 */
function pdfPagesByText(input: PreparedImport, crop = true): { units: ImportUnit[]; kept: number[] } {
  const kept: number[] = [];
  const units = input.units.map(unit => {
    const page = unit.images.find(image => image.id === unit.id);
    if (!page) throw new Error(`${unit.label}没有可用的页面图像，请重新转换。`);
    if (readable(unit)) return { ...unit, nativeReferences: true, ...textLayerBlocks(unit, page, crop) };
    kept.push(unit.page!);
    const preserved = preserveImportPage(unit, page);
    return { ...unit, nativeReferences: true, blocks: preserved.blocks, images: [{ ...page, id: preserved.asset.id }] };
  });
  if (kept.length < units.length) assignPdfSourceRoles(units, compileSplitRules(input.splitRules!));
  return { units, kept };
}

/**
 * The one reading of an original by rules, for converting and for trying the markers first: its pages read from the
 * text layer when it is a PDF, then the program organizes the questions. `undefined` when no page can be read.
 */
function organizeByRules(input: PreparedImport, sourcePath: string, title: string, crop: boolean) {
  let kept: number[] = [];
  if (input.units.every(unit => unit.page)) {
    const pages = pdfPagesByText(input, crop);
    if (pages.kept.length === pages.units.length) return undefined;
    input = { ...input, units: pages.units }; kept = pages.kept;
  }
  const template = makeDocument(title, input, sourcePath);
  return { input, kept, template, filled: organizeRemainingReferences(input, template, newAutonomousDraft()) };
}

/** A PDF's pages as read for trying the markers, without their pictures: only where lines are printed is needed. Each
 * picture becomes one transparent pixel, still an image, so what is organized compiles as it will when converting. */
export function ruleReadingInput(input: PreparedImport): PreparedImport {
  const blank = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";
  return { ...input, units: input.units.map(unit => ({ ...unit, images: unit.images.map(image => ({ ...image, dataUrl: blank })) })) };
}

/**
 * What converting by rules would make of a prepared original, nothing saved: every line as read, in order, with the
 * questions, their parts and the places the conversion will list for checking. A PDF line knows where it is printed.
 */
export function previewRuleConversion(prepared: PreparedImport): RulePreview {
  const name = path.basename(prepared.sourcePath);
  const organized = organizeByRules(prepared, name, path.basename(name, path.extname(name)) || name, false);
  if (!organized) return { unreadable: "这份 PDF 每一页都要看图才能识别，比如扫描件或公式较多的页面。" };
  const { input, kept, filled } = organized;
  const compiled = compileSplitRules(input.splitRules!);
  const doubts = new Map<string, string>();
  for (const doubt of filled.doubts) doubts.set(doubt.ref, doubts.has(doubt.ref) ? `${doubts.get(doubt.ref)}；${doubt.reason}` : doubt.reason);
  const entries = new Map<string, ReturnType<typeof referenceSourceEntries>>();
  for (const entry of referenceSourceEntries(input)) entries.set(entry.unitId, [...entries.get(entry.unitId) ?? [], entry]);
  const lines = input.units.flatMap((unit): RuleLine[] => {
    if (unit.page && kept.includes(unit.page)) return [{ text: `第 ${unit.page} 页`, kind: "kept", doubt: KEPT_PAGE, page: unit.page }];
    // Formulas the text layer cannot hold are kept as pictures cut from the page; the rest are figures.
    const formulas = new Set(unit.pdfText?.regions?.map(region => `${region.ref}_image`));
    const boxes = new Map<string, [number, number, number, number]>([...unit.pdfText?.lines.map(line => [line.ref, line.box] as const) ?? [], ...unit.pdfText?.regions?.map(region => [`${region.ref}_image`, region.box] as const) ?? []]);
    return (entries.get(unit.id) ?? []).flatMap((entry): RuleLine[] => {
      const text = entry.text.replace(/\[图片 ([^\]]*)\]/g, (_, id: string) => formulas.has(id) ? "［公式］" : "［图片］").split("\n").map(line => line.trim()).filter(Boolean).join(" ");
      if (!text) return [];
      const part = filled.parts.get(entry.ref);
      const kind = part?.part === "section" ? "heading" : part ? part.part : entry.role === "heading" ? "heading" : isConfiguredNonQuestion(text, compiled) ? "ignore" : "paragraph";
      const box = boxes.get(entry.ref) ?? boxes.get(entry.ref.replace(/_figure$/, ""));
      return [{ text, kind, ...(part?.part === "question" ? { label: part.label } : {}), ...(doubts.has(entry.ref) ? { doubt: doubts.get(entry.ref) } : {}),
        ...(unit.page ? { page: unit.page } : {}), ...(box ? { box } : {}) }];
    });
  });
  return { lines, questions: filled.organized.length };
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
  const organized = organizeByRules(input, path.relative(root, sourceFile).split(path.sep).join("/"), title, true);
  if (!organized) throw new Error(UNREADABLE_PDF);
  const { template, filled, kept } = organized;
  input = organized.input;
  template.provenance!.sources[0].fileName = sourceName;
  const compiled = compileUnfinishedReferenceDraft(input, template, filled.draft);
  signal.throwIfAborted();
  // Every question is the program's, so only where it was not sure how the paper divides is pointed out, with the pages kept as images.
  const places = kept.length || filled.doubts.length ? referenceFollowUp(input, [], [], kept, undefined, false, filled.doubts) : undefined;
  const followUp = places && followUpInDocument(places, compiled.sourceNodes, compiled.document);
  const units = input.units.map((unit): ImportUnitResult => {
    const image = !!unit.page && kept.includes(unit.page);
    return { id: unit.id, label: unit.label, ...(unit.page ? { page: unit.page } : {}), status: image ? "source-preserved" : "converted", ...(image ? { reason: KEPT_PAGE } : {}) };
  });
  return saveImportDocument({ root, input, credentials: NO_MODEL, title, sourceName }, compiled.document, compiled.assets, compiled.notices, {
    strategy: "rules-v1", status: "converted", ...(followUp ? { followUp } : {}), sourceReferences: true, structureModel: NO_MODEL.model, calls: [], cachedUnits: 0,
    answers: compiled.answers, units, timing: { assembleMs: Date.now() - started }
  }, signal, progress);
}
