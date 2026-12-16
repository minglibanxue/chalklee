import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { chalkLeeReferencedAssetIds, type ChalkLeeBlockNode } from "@chalklee/format";
import type { ImportImage, ImportProgress, ImportResult, ImportUnit, ImportUnitResult, PreparedImport } from "../../shared/conversion/types";
import { compileMarkerRules, normalizeMarkerRules, type RuleLine, type RulePreview } from "../../shared/conversion/markerRules";
import { compileSplitRules, isConfiguredNonQuestion } from "../../shared/conversion/splitRules";
import { stripDistributorPromoBlocks } from "../../shared/conversion/promo";
import { validatedImportArchive } from "../../shared/conversion/importDocument";
import { paragraphEndsAt, tidyWordInlines, wordSourceText } from "../../shared/conversion/wordSource";
import { newAutonomousDraft } from "./autonomous/state";
import { makeDocument, readImportRetryHistory, saveImportDocument } from "./documentImport";
import { preserveImportPage } from "./draft";
import { readConversionSource } from "./originals";
import { framedImportBlocks } from "./pdfFrames";
import { assignPdfSourceRoles } from "./pdfReferenceSource";
import { compileUnfinishedReferenceDraft, referenceSourceEntries, withOriginalParagraphs } from "./referenceDraft";
import { followUpInDocument, organizeRemainingReferences, referenceFollowUp } from "./referenceFallback";
import { cropImportFigure, sharpenPdfFigures } from "./sharpFigures";
import { compactConvertedPictures } from "./compactPictures";
import { splitOptionRuns } from "./optionRuns";

/** How the rules read a page's text layer: apart from a conversion's reading where the page has one, with its figures
 * and whatever the layer cannot hold cut from the page. */
const ruleLayer = (unit: ImportUnit) => unit.pdfText?.local ?? (unit.pdfText && (unit.pdfText.candidate || unit.pdfText.regions?.length) ? unit.pdfText : undefined);
/** A page whose words the rules read from its text layer: every word exact, or all but formulas it cannot hold. */
const readable = (unit: ImportUnit) => !!ruleLayer(unit)?.blocks.length;

/**
 * A page's blocks from its text layer. A formula the text layer cannot hold, and a figure with its labels, is cut from
 * the page as printed, so nothing is guessed: ChalkLee AI can recognize it later. Saving draws each cut again from the
 * PDF at print resolution.
 */
function textLayerBlocks(unit: ImportUnit, page: ImportImage, crop: boolean): Pick<ImportUnit, "blocks" | "images"> {
  const layer = ruleLayer(unit)!;
  const regions = new Map(layer.regions?.map(region => [region.ref, region]) ?? []);
  const strips: ImportImage[] = [];
  const blocks = layer.blocks.map((block): ChalkLeeBlockNode => {
    const region = regions.get(String(block.attrs?.id));
    if (!region) return block;
    const id = `${region.ref}_image`, widthPt = region.box[2] / 1000 * page.widthPt, heightPt = region.box[3] / 1000 * page.heightPt;
    strips.push({ id, dataUrl: crop ? cropImportFigure(unit, page, region.box).dataUrl : page.dataUrl, widthPt, heightPt, ...("question" in region && region.question ? { questionNumber: region.question } : {}) });
    return { type: "image", attrs: { id, assetId: id, widthPt, heightPt } };
  });
  // What the page frames stays together, read as a table of one cell: a box in the body, a framed table in a question.
  const places = new Map(layer.lines.map(line => [line.ref, line.box]));
  const framed = framedImportBlocks(stripDistributorPromoBlocks(blocks), layer.frames, block => places.get(String(block.attrs?.id).replace(/_image$/, "")));
  return { blocks: framed.blocks, images: [...unit.images, ...strips] };
}

/**
 * A paragraph the page break cut in two, its last line on one page run to the edge of its column and the rest starting
 * the next page at the left edge, is one paragraph again, unless where it breaks is where a paragraph ends.
 */
function joinParagraphsAcrossPages(units: ImportUnit[], read: ImportUnit[]): void {
  for (let index = 1; index < units.length; index++) {
    const before = units[index - 1], after = units[index];
    if (!read[index - 1].pdfText?.local?.runsOver || !read[index].pdfText?.local?.opensFlush || !before.nativeReferences || !after.nativeReferences) continue;
    const last = before.blocks.at(-1), first = after.blocks[0];
    if (last?.type !== "paragraph" || first?.type !== "paragraph") continue;
    const end = wordSourceText(last).trimEnd(), start = wordSourceText(first).trimStart();
    if (paragraphEndsAt(end, start)) continue;
    const space = /[A-Za-z0-9,.;:!?)]$/.test(end) && /^[A-Za-z0-9(]/.test(start);
    before.blocks = [...before.blocks.slice(0, -1), { ...last, content: tidyWordInlines([...last.content ?? [], ...space ? [{ type: "text" as const, text: " " }] : [], ...first.content ?? []]) }];
    after.blocks = after.blocks.slice(1);
  }
}

const QUESTION_START = /^\s*\d{1,3}\s*[.．、](?!\d)/;
// What ends a question's stem: another question, an option, a part, a section, a solution.
const STEM_END = /^\s*(?:\d{1,3}\s*[.．、](?!\d)|[（(]?[A-H][)）]?\s*[.．、]|[（(][A-H][)）]|[（(]\d{1,2}[)）]|[一二三四五六七八九十]+\s*[、.．]|【|(?:答案|解析|解|证明)\s*[:：])/;

/**
 * A figure whose caption names its question ("第5题图"), printed in a row of figures after a later question or on
 * another page, goes to that question, after its stem and before its options: read where it is printed it would stand
 * among another question's options. The question so numbered nearest to the figure takes it; with none, it stays.
 */
function placeCaptionedFigures(units: ImportUnit[]) {
  const owners = units.flatMap(unit => unit.images.flatMap(image => image.questionNumber ? [[image.id, image.questionNumber] as const] : []));
  for (const [assetId, number] of owners) {
    const blocks = units.flatMap(unit => unit.blocks);
    const from = blocks.findIndex(block => block.type === "image" && block.attrs.assetId === assetId);
    const starts = blocks.flatMap((block, at) => block.type === "paragraph" && QUESTION_START.test(wordSourceText(block)) && wordSourceText(block).match(/\d+/)![0] === number ? [at] : []);
    if (from < 0 || !starts.length) continue;
    const head = starts.reduce((best, at) => Math.abs(at - from) < Math.abs(best - from) ? at : best);
    let last = head;
    while (last + 1 < blocks.length && last + 1 !== from && blocks[last + 1].type !== "heading" && !STEM_END.test(wordSourceText(blocks[last + 1]))) last++;
    if (last === from - 1) continue;
    const figure = blocks[from], after = blocks[last];
    const source = units.find(unit => unit.blocks.includes(figure))!;
    source.blocks = source.blocks.filter(block => block !== figure);
    const target = units.find(unit => unit.blocks.includes(after))!;
    target.blocks = [...target.blocks.slice(0, target.blocks.indexOf(after) + 1), figure, ...target.blocks.slice(target.blocks.indexOf(after) + 1)];
  }
}

/** Nothing here asks a model: the record names the rules, and no tags or 转换要求 are applied afterwards. */
const NO_MODEL = { model: "rules", baseUrl: "rules", apiKey: "" };

const UNREADABLE_PDF = "这份 PDF 的文字不能直接读取（多为扫描件），不能按规则转换。请用 ChalkLee AI 转换。";
const KEPT_PAGE = "这一页的文字不能直接读取，保留为原稿图片";

/** Pages without a text layer read some other way, such as by OCR, as the units they then are, by unit ID. */
export type RecognizedPages = ReadonlyMap<string, ImportUnit>;

/** The pages of a PDF whose words the rules cannot read from a text layer, such as a scan's. */
export const unreadUnits = (input: PreparedImport) => input.units.every(unit => unit.page) ? input.units.filter(unit => !readable(unit)) : [];

/**
 * A PDF's pages as the rules read them: a page whose text layer holds its words is read from it, pictures included;
 * any other page, such as a scan, stays as its image for ChalkLee AI to convert later. `crop`: cut the formulas the
 * text layer cannot hold from the page, which only a document to save needs.
 */
/**
 * The pictures printed in the same place on three pages or more, in the top or bottom margin, as a publisher's or a
 * sharing site's mark is: page decoration, left out. Each is the same bitmap in the PDF each time, where a question's
 * figure is not printed again in the same place. By the ID of its block.
 */
function marginMarks(read: readonly ImportUnit[]): Set<string> {
  const near = (a: readonly number[], b: readonly number[]) => a.every((value, index) => Math.abs(value - b[index]) <= 15);
  const found = new Map<string, { page: number; box: readonly number[]; id: string }[]>();
  for (const unit of read) for (const region of ruleLayer(unit)?.regions ?? []) {
    const [, top, , height] = region.box;
    if (!("figure" in region && region.figure) || !unit.page || top < 880 && top + height > 120) continue;
    const image = unit.images.find(image => image.id !== unit.id && image.pageBounds && near(image.pageBounds, region.box));
    if (!image) continue;
    const hash = createHash("sha256").update(image.dataUrl).digest("hex");
    found.set(hash, [...found.get(hash) ?? [], { page: unit.page, box: region.box, id: `${region.ref}_image` }]);
  }
  return new Set([...found.values()].flatMap(places => new Set(places.map(place => place.page)).size >= 3 && places.every(place => near(place.box, places[0].box)) ? places.map(place => place.id) : []));
}

function pdfPagesByText(input: PreparedImport, crop = true, recognized: RecognizedPages = new Map()): { units: ImportUnit[]; kept: number[] } {
  const kept: number[] = [];
  const units = input.units.map(unit => {
    const page = unit.images.find(image => image.id === unit.id);
    if (!page) throw new Error(`${unit.label}没有可用的页面图像，请重新转换。`);
    if (readable(unit)) return { ...unit, nativeReferences: true, ...textLayerBlocks(unit, page, crop) };
    const read = recognized.get(unit.id);
    if (read) return { ...read, nativeReferences: true };
    kept.push(unit.page!);
    const preserved = preserveImportPage(unit, page);
    return { ...unit, nativeReferences: true, blocks: preserved.blocks, images: [{ ...page, id: preserved.asset.id }] };
  });
  const marks = marginMarks(input.units);
  for (const unit of units) unit.blocks = unit.blocks.filter(block => block.type !== "image" || !marks.has(String(block.attrs?.id)));
  joinParagraphsAcrossPages(units, input.units);
  placeCaptionedFigures(units);
  if (kept.length < units.length) assignPdfSourceRoles(units, compileSplitRules(input.splitRules!));
  return { units, kept };
}

/**
 * The one reading of an original by rules, for converting and for trying the markers first: its pages read from the
 * text layer when it is a PDF, then the program organizes the questions. `undefined` when no page can be read.
 */
function organizeByRules(input: PreparedImport, sourcePath: string, title: string, crop: boolean, recognized?: RecognizedPages) {
  let kept: number[] = [];
  if (input.units.some(unit => unit.page)) {
    const pages = pdfPagesByText({ ...input, units: input.units.filter(unit => unit.page) }, crop, recognized);
    if (pages.kept.length === input.units.length) return undefined;
    const prepared = new Map(pages.units.map(unit => [unit.id, unit]));
    input = { ...input, units: input.units.map(unit => prepared.get(unit.id) ?? unit) }; kept = pages.kept;
  }
  input = { ...input, units: splitOptionRuns(input.units) };
  const template = makeDocument(title, input, sourcePath);
  // EE distinguishes a numbered list of notes from exercises. Keep these paragraphs
  // in source order, outside questions, even when their numbers look identical.
  const draft = newAutonomousDraft();
  const prose = new Set(input.units.flatMap(unit => unit.proseRefs ?? []));
  if (prose.size) referenceSourceEntries(input).forEach(({ ref, unitId }, order) => {
    if (prose.has(ref)) draft.fragments.push({ key: `prose_${order}`, order, unitIds: [unitId], blocks: [{ ref }], continuesPrevious: false, warnings: [] });
  });
  const filled = organizeRemainingReferences(input, template, draft, { inlineOptions: true });
  if (input.joined?.length && !kept.length && !filled.left.length) {
    // The entire paper was read. A title or instruction left as prose does not mean pages are missing.
    // Keep a number on its own line with its solution so it never becomes an empty, competing answer.
    const entries = referenceSourceEntries(input);
    const complete = withOriginalParagraphs(input, filled.draft);
    const fragments = [...filled.draft.fragments];
    for (const fragment of complete.fragments.slice(fragments.length)) {
      const entry = entries[fragment.order], previous = fragments.at(-1);
      if (entry?.questionNumber && (entry.role === "answer" || entry.role === "analysis")) {
        filled.parts.set(entry.ref, { part: entry.role });
        if (previous?.key.startsWith("original_") && previous.order + previous.blocks.length === fragment.order &&
          entries[previous.order].unitId === entry.unitId && entries[previous.order].questionNumber === entry.questionNumber &&
          entries[previous.order].role === entry.role) {
          previous.blocks.push(...fragment.blocks);
          continue;
        }
      }
      fragments.push(fragment);
    }
    filled.draft = { ...complete, fragments };
  }
  return { input, kept, template, filled };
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
  // A figure taken to its question on another page is still printed where it was cut from.
  const cut = new Map(input.units.flatMap(unit => (ruleLayer(unit)?.regions ?? []).map(region => [`${region.ref}_image` as string, { page: unit.page, box: region.box }] as const)));
  const entries = new Map<string, ReturnType<typeof referenceSourceEntries>>();
  for (const entry of referenceSourceEntries(input)) entries.set(entry.unitId, [...entries.get(entry.unitId) ?? [], entry]);
  const lines = input.units.flatMap((unit): RuleLine[] => {
    if (unit.page && kept.includes(unit.page)) return [{ text: `第 ${unit.page} 页`, kind: "kept", doubt: KEPT_PAGE, page: unit.page }];
    // Formulas the text layer cannot hold are kept as pictures cut from the page; the rest are figures.
    const layer = ruleLayer(unit);
    const formulas = new Set(layer?.regions?.filter(region => !("figure" in region && region.figure)).map(region => `${region.ref}_image`));
    const tables = new Set(input.units.flatMap(other => ruleLayer(other)?.regions?.filter(region => "table" in region && region.table).map(region => `${region.ref}_image`) ?? []));
    const boxes = new Map<string, [number, number, number, number]>([...layer?.lines.map(line => [line.ref, line.box] as const) ?? [], ...layer?.regions?.map(region => [`${region.ref}_image`, region.box] as const) ?? []]);
    return (entries.get(unit.id) ?? []).flatMap((entry): RuleLine[] => {
      const text = entry.text.replace(/\[图片 ([^\]]*)\]/g, (_, id: string) => formulas.has(id) ? "［公式］" : tables.has(id) ? "［表格］" : "［图片］").split("\n").map(line => line.trim()).filter(Boolean).join(" ");
      if (!text) return [];
      const part = filled.parts.get(entry.ref);
      const kind = part?.part === "section" ? "heading" : part ? part.part : entry.role === "heading" ? "heading" : isConfiguredNonQuestion(text, compiled) ? "ignore" : "paragraph";
      const box = cut.get(entry.ref)?.box ?? boxes.get(entry.ref) ?? boxes.get(entry.ref.replace(/_figure$|_choice_[A-H]$/, "")), page = cut.get(entry.ref)?.page ?? unit.page;
      return [{ text, kind, ...(part?.part === "question" ? { label: part.label } : {}), ...(doubts.has(entry.ref) ? { doubt: doubts.get(entry.ref) } : {}),
        ...(page ? { page } : {}), ...(box ? { box } : {}) }];
    });
  });
  return { lines, questions: filled.organized.length };
}

const withMarkers = (prepared: PreparedImport): PreparedImport => prepared.splitRules ? prepared : { ...prepared, splitRules: compileMarkerRules(normalizeMarkerRules(undefined)) };

/**
 * An original as the rules read it for its starting document, each paragraph a ref the starting plan cites: the pages a
 * text layer holds read from it, a scan's from what recognized them. `undefined` when no page can be read.
 */
export function ruleStartInput(prepared: PreparedImport, sourcePath: string, title: string, recognized?: RecognizedPages): PreparedImport | undefined {
  return organizeByRules(withMarkers(prepared), sourcePath, title, true, recognized)?.input;
}

/**
 * A place converting by rules was not sure how the paper divides: the printed number, the page, the line's words and why,
 * and the question it went in (or the block, outside any question).
 */
export interface RuleStartPlace { question?: string; page?: number; text?: string; reason: string; nodeId?: string }

/**
 * What converting by rules makes of an original, nothing saved: its document and pictures as a conversion saves them,
 * for an external AI to go on from rather than writing the whole document. Besides the document: the pages kept as their
 * image, the pictures cut where the text layer cannot hold a formula or a table, and the places it was not sure of.
 * `undefined` when no page can be read, as with a scan.
 */
export async function ruleStartDocument(root: string, prepared: PreparedImport, sourcePath: string, title: string, signal: AbortSignal, recognized?: RecognizedPages) {
  const organized = organizeByRules(withMarkers(prepared), sourcePath, title, true, recognized);
  if (!organized) return undefined;
  const { input, kept, template, filled } = organized;
  const compiled = compileUnfinishedReferenceDraft(input, template, filled.draft);
  const used = chalkLeeReferencedAssetIds(compiled.document);
  let assets = compiled.assets.filter(asset => used.has(asset.id));
  assets = await sharpenPdfFigures(input, assets, async () => new Uint8Array((await readConversionSource(root, input.sourceSnapshotPath ?? input.sourcePath, input.sourceHash)).bytes.data), signal);
  assets = await compactConvertedPictures(assets, signal);
  signal.throwIfAborted();
  const bytes = await validatedImportArchive(compiled.document, assets);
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
  const unsure = filled.doubts.flatMap((doubt): RuleStartPlace[] => {
    const line = lines.get(doubt.ref);
    if (!line) return [];
    const text = line.text.replace(/\[图片 [^\]]*\]/g, "［图片］").replace(/\s+/g, " ").trim();
    const page = pages.get(line.unitId), node = compiled.sourceNodes.get(doubt.ref), nodeId = node && owners.get(node);
    return [{ ...(doubt.number ? { question: doubt.number } : {}), ...(page ? { page } : {}), text: text.length > 60 ? `${text.slice(0, 60)}…` : text, reason: doubt.reason, ...(nodeId ? { nodeId } : {}) }];
  });
  return { bytes, questions: filled.organized.length, imagePages: kept, pictures, unsure, input };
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
