import { realpath } from "node:fs/promises";
import path from "node:path";
import { chalkLeeReferencedAssetIds } from "@chalklee/format";
import type { ImportProgress, ImportResult, ImportUnitResult, PreparedImport } from "../../shared/conversion/types";
import { readImportRetryHistory, saveImportDocument } from "./documentImport";
import { readConversionSource } from "./originals";
import { referenceSourceEntries } from "./referenceDraft";
import { followUpInDocument, referenceFollowUp } from "./referenceFallback";
import { sharpenPdfFigures } from "./sharpFigures";
import { runConversionWork } from "./conversionWork";
import { KEPT_PAGE, organizeByRules, ruleLayer, UNREADABLE_PDF, withMarkers, type RecognizedPages } from "./ruleReading";

/** Nothing here asks a model: the record names the rules, and no tags or 转换要求 are applied afterwards. */
const NO_MODEL = { model: "rules", baseUrl: "rules", apiKey: "" };

async function prepareRulePaper(input: PreparedImport, sourcePath: string, title: string, signal: AbortSignal, sourceName?: string, recognized?: RecognizedPages) {
  const paper = await runConversionWork("paperByRules", [input, sourcePath, title, sourceName, recognized], signal);
  if (paper) for (const i of paper.originalText) paper.input.units[i].pdfText = input.units[i].pdfText;
  return paper;
}

/**
 * An original as the rules read it for its starting document, each paragraph a ref the starting plan cites: the pages a
 * text layer holds read from it, a scan's from what recognized them. `undefined` when no page can be read.
 */
export function ruleStartInput(prepared: PreparedImport, sourcePath: string, title: string, recognized?: RecognizedPages): PreparedImport | undefined {
  return organizeByRules(withMarkers(prepared), sourcePath, title, true, recognized)?.input;
}

/**
 * A place converting by rules was not sure how the paper divides: the printed number, the page, the line's words and why,
 * the question it went in (or the block, outside any question), and the line in the listing with the fragment of the
 * starting plan that holds it.
 */
export interface RuleStartPlace { question?: string; page?: number; text?: string; reason: string; nodeId?: string; ref?: string; fragment?: string }

/**
 * What converting by rules makes of an original, nothing saved: its document and pictures as a conversion saves them,
 * for an external AI to go on from rather than writing the whole document. Besides the document: the pages kept as their
 * image, the pictures cut where the text layer cannot hold a formula or a table, and the places it was not sure of.
 * `undefined` when no page can be read, as with a scan.
 */
export async function ruleStartDocument(root: string, prepared: PreparedImport, sourcePath: string, title: string, signal: AbortSignal, recognized?: RecognizedPages) {
  const organized = await prepareRulePaper(withMarkers(prepared), sourcePath, title, signal, undefined, recognized);
  if (!organized) return undefined;
  const { input, kept, doubts, questions, compiled } = organized;
  const used = chalkLeeReferencedAssetIds(compiled.document);
  let assets = compiled.assets.filter(asset => used.has(asset.id));
  assets = await sharpenPdfFigures(input, assets, async () => new Uint8Array((await readConversionSource(root, input.sourceSnapshotPath ?? input.sourcePath, input.sourceHash)).bytes.data), signal);
  assets = await runConversionWork("compactPictures", [assets], signal);
  signal.throwIfAborted();
  const bytes = await runConversionWork("archive", [compiled.document, assets], signal);
  // What is to be written again, by the subfolder its pictures go in: formulas and tables the text layer cannot hold, pages kept whole.
  const pictures = new Map<string, "formulas" | "tables" | "pages">();
  for (const unit of input.units) {
    for (const region of ruleLayer(unit)?.regions ?? []) if (!("figure" in region && region.figure)) pictures.set(`${region.ref}_image`, "table" in region && region.table ? "tables" : "formulas");
    if (unit.page && kept.includes(unit.page)) for (const image of unit.images) pictures.set(image.id, "pages");
  }
  for (const id of pictures.keys()) if (!used.has(id)) pictures.delete(id);
  const pages = new Map(input.units.map(unit => [unit.id, unit.page]));
  const lines = new Map(referenceSourceEntries(input).map(entry => [entry.ref, entry]));
  // Each node's outermost question, or its block outside any question: what is to be looked at again where a line is in doubt.
  const owners = new Map<string, string>();
  const visit = (node: any, block?: string, question?: string) => {
    const id = typeof node?.attrs?.id === "string" ? node.attrs.id as string : undefined;
    const asked = question ?? (id && (node.type === "question" || node.type === "questionGroup") ? id : undefined), top = block ?? id;
    if (id) owners.set(id, asked ?? top!);
    if (Array.isArray(node?.content)) for (const child of node.content) visit(child, top, asked);
  };
  for (const child of compiled.document.content.content ?? []) visit(child);
  const unsure = doubts.flatMap((doubt): RuleStartPlace[] => {
    const line = lines.get(doubt.ref);
    if (!line) return [];
    const text = line.text.replace(/\[图片 [^\]]*\]/g, "［图片］").replace(/\s+/g, " ").trim();
    const page = pages.get(line.unitId), node = compiled.sourceNodes.get(doubt.ref), nodeId = node && owners.get(node);
    return [{ ...(doubt.number ? { question: doubt.number } : {}), ...(page ? { page } : {}), text: text.length > 60 ? `${text.slice(0, 60)}…` : text, reason: doubt.reason, ...(nodeId ? { nodeId } : {}), ref: doubt.ref }];
  });
  return { bytes, questions, imagePages: kept, pictures, unsure, input };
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
  if (input.joined) input = { ...input, joined: await Promise.all(input.joined.map(async entry => {
    const found = await readConversionSource(root, entry.sourceSnapshotPath ?? entry.sourcePath, entry.sourceHash);
    return { ...entry, relativePath: path.relative(root, found.path).split(path.sep).join("/") };
  })) };
  const retry = await readImportRetryHistory(root, input.retryOf, input.sourceHash);
  if (input.retryOf && !retry) input = { ...input, retryOf: undefined };
  const sourceName = retry?.record.sourceName ?? path.basename(input.sourcePath);
  const title = path.basename(sourceName, path.extname(sourceName));
  progress({ sourcePath: input.sourcePath, completed: 0, total: input.units.length, message: "正在按规则整理题目" });
  const organized = await prepareRulePaper(input, path.relative(root, sourceFile).split(path.sep).join("/"), title, signal, sourceName);
  if (!organized) throw new Error(UNREADABLE_PDF);
  const { doubts, kept, compiled } = organized;
  input = organized.input;
  signal.throwIfAborted();
  // Every question is the program's, so only where it was not sure how the paper divides is pointed out, with the pages kept as images.
  const places = kept.length || doubts.length ? referenceFollowUp(input, [], [], kept, undefined, false, doubts) : undefined;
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
