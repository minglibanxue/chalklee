import { remapPictureAnchors } from "./pictureAnchor";
import { CHALKLEE_SCHEMA_VERSION, chalkLeeCategoryNumberText, chalkLeeQuestionNumbering, chalkLeeQuestionCounter, type ChalkLeeStyleTable, type ChalkLeeArchiveAssetInput, type ChalkLeeDocument, type ChalkLeeFrameNumber, type ChalkLeeFrameNumberSource, type ChalkLeeManifestAsset, type ChalkLeeSource, type ChalkLeeSourceAnchor } from "@chalklee/format";
import { holdsPaperAndAnswers, isAnswerFileName, withoutVersionMark } from "../conversion/answerFiles";
import { carryQuestionSource, inheritedRegion, sourceForPaperPart } from "../questionBank/regions";
import { carryBlankPaperContext, questionOrigins, questionPaperSource } from "../questionBank/search";

/** A saved ChalkLee read from the workspace, with where it lives. */
export interface CombineSource {
  document: ChalkLeeDocument;
  assets: readonly ChalkLeeManifestAsset[];
  data: Readonly<Record<string, Uint8Array>>;
  /** Relative to the workspace root, with "/". */
  relativePath: string;
}

export interface CombinedDocument {
  document: ChalkLeeDocument;
  assets: ChalkLeeArchiveAssetInput[];
}

/** One part of a split: the top-level blocks from `firstId` to `lastId`, both included; without `lastId`, up to the next part. */
export interface ChalkLeeSplitPart { name: string; firstId: string; lastId?: string }

type Node = { type?: string; attrs?: Record<string, unknown>; content?: Node[]; [key: string]: unknown };
/** What a question printed: its place among the paper's numbers, a frame's number, or its class's number (例2). */
type Printed = { place: number | null; frame: ChalkLeeFrameNumber | null; name?: string };

const STYLE_TABLES: Record<string, "questionStyles" | "optionStyles" | "answerStyles" | "analysisStyles" | "boxStyles"> = {
  question: "questionStyles", questionGroup: "questionStyles", optionGroup: "optionStyles", option: "optionStyles",
  questionAnswer: "answerStyles", questionAnalysis: "analysisStyles", box: "boxStyles"
};

const isQuestion = (node: Node) => node.type === "question" || node.type === "questionGroup";
const fileNameOf = (relativePath: string) => relativePath.split("/").pop() ?? relativePath;

/** Questions and groups the paper's numbers count, boxes included, in reading order. */
function paperQuestions(blocks: readonly Node[]): Node[] {
  return blocks.flatMap(block => block.type === "box" ? (block.content ?? []).filter(isQuestion) : isQuestion(block) ? [block] : []);
}

const subQuestions = (group: Node): Node[] => group.content?.find(child => child.type === "subQuestionList")?.content?.filter(part => part.type === "question") ?? [];

/** What every question and box prints, as the paper counts them: its number and, for boxes numbered by their title, as 例1, that. */
function printedNumbers(blocks: readonly Node[], styles: ChalkLeeFrameNumberSource): Map<Node, Printed> {
  const counter = chalkLeeQuestionCounter(styles);
  const printed = new Map<Node, Printed>();
  const table = styles.styles as ChalkLeeStyleTable | undefined;
  const count = (question: Node) => {
    const place = counter.next(question), frame = counter.frame(question);
    // 二类、三类 count their own questions, which print the class's prefix: 例2.
    const category = counter.category(question), look = category ? chalkLeeQuestionNumbering(table, question.attrs) : null;
    const mode = (question.attrs?.number as { mode?: string } | undefined)?.mode;
    const name = category && look && mode !== "fixed" && mode !== "none" ? chalkLeeCategoryNumberText(look, category.count, category.lead) : undefined;
    printed.set(question, { place, frame, ...(name ? { name } : {}) });
    if (question.type !== "questionGroup") return;
    const next = counter.group(question);
    for (const sub of subQuestions(question)) { printed.set(sub, { place: next(), frame: null }); counter.category(sub); }
  };
  for (const block of blocks) {
    if (block.type === "box") {
      printed.set(block, { place: null, frame: counter.box(block, block.content ?? []) });
      (block.content ?? []).filter(isQuestion).forEach(count);
    } else if (isQuestion(block)) count(block);
  }
  return printed;
}

/**
 * Questions print the numbers they had where they came from: one whose automatic number or frame count would now
 * come out differently is written with that number, as a converted paper keeps its printed numbers. `before` maps
 * the copied questions to what they printed.
 */
function keepPrintedNumbers(blocks: readonly Node[], styles: ChalkLeeFrameNumberSource, before: ReadonlyMap<Node, Printed>) {
  for (const [node, now] of printedNumbers(blocks, styles)) {
    const was = before.get(node);
    if (!was || !node.attrs) continue;
    const number = node.attrs.number as { mode?: string } | undefined;
    const automatic = !number || number.mode === "auto";
    if (automatic && was.place !== null && now.place !== was.place) node.attrs.number = { mode: "fixed", label: String(was.place) };
    else if (automatic && was.name && now.name !== was.name) node.attrs.number = { mode: "fixed", label: was.name };
    if (node.type !== "box" || !was.frame || !now.frame || !was.frame.title || was.frame.name === now.frame.name) continue;
    // A box's title that names its number (例3) is printed as written and still counts; around a single question of a
    // 题类, the number is the question's, which keeps it so.
    const held = (node.content ?? []).filter(isQuestion);
    if (was.frame.label === undefined) node.attrs.label = was.frame.name;
    else if (held.length === 1 && held[0].attrs) held[0].attrs.number = { mode: "fixed", label: was.frame.name };
  }
}

/** What each copy's question printed in the whole document it was copied from (`kept` are blocks of `source`). */
function printedOfCopies(source: readonly Node[], kept: readonly Node[], copies: readonly Node[], styles: ChalkLeeFrameNumberSource): Map<Node, Printed> {
  const original = printedNumbers(source, styles);
  const result = new Map<Node, Printed>();
  const pair = (from: Node, to: Node) => {
    const printed = original.get(from);
    if (printed) result.set(to, printed);
    from.content?.forEach((child, index) => { const copy = to.content?.[index]; if (copy) pair(child, copy); });
  };
  kept.forEach((block, index) => pair(block, copies[index]));
  return result;
}

const isEmptyParagraph = (node: Node) => node.type === "paragraph" && !(node.content ?? []).some(child => child.type !== "text" || String(child.text ?? "").trim());
const isSeparator = (node: Node) => node.type === "pageBreak" || node.type === "divider";

/** Without the empty paragraphs, page breaks and dividers at its ends, which only separated it from what was around it. */
function trimmed(blocks: Node[]): Node[] {
  let start = 0, end = blocks.length;
  while (start < end && (isSeparator(blocks[start]) || isEmptyParagraph(blocks[start]))) start++;
  while (end > start && (isSeparator(blocks[end - 1]) || isEmptyParagraph(blocks[end - 1]))) end--;
  return blocks.slice(start, end);
}

function visit(nodes: readonly Node[] | undefined, action: (node: Node) => void) {
  for (const node of nodes ?? []) { action(node); visit(node.content, action); }
}

/** Assets the blocks show, by ID; with `withPage`, the page background's picture too. */
function usedAssetIds(blocks: readonly Node[], document?: ChalkLeeDocument): Set<string> {
  const ids = new Set<string>();
  visit(blocks, node => { if (typeof node.attrs?.assetId === "string") ids.add(node.attrs.assetId); });
  const background = document?.appearance.page.background;
  if (background?.type === "image") ids.add(background.assetId);
  return ids;
}

const extensionOf = (asset: ChalkLeeManifestAsset) => asset.path.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? "bin";

/** Collects pictures into one archive: the same picture once, an ID or path already taken renamed. */
class AssetCollector {
  readonly assets: ChalkLeeArchiveAssetInput[] = [];
  private readonly bySha = new Map<string, string>();
  private readonly ids = new Set<string>();
  private readonly paths = new Set<string>();
  constructor(private readonly createId: () => string) {}

  /** The IDs these assets have in the archive, by their IDs in `source`. */
  add(source: CombineSource, used: ReadonlySet<string>): Map<string, string> {
    const map = new Map<string, string>();
    for (const asset of source.assets) {
      if (!used.has(asset.id)) continue;
      const known = this.bySha.get(asset.sha256);
      if (known) { map.set(asset.id, known); continue; }
      const data = source.data[asset.id];
      if (!data) throw new Error(`《${fileNameOf(source.relativePath)}》中的图片缺失，请打开这份文档检查后重试。`);
      let id = asset.id, path = asset.path;
      if (this.ids.has(id) || this.paths.has(path)) { id = this.createId(); path = `assets/${id}.${extensionOf(asset)}`; }
      this.ids.add(id); this.paths.add(path); this.bySha.set(asset.sha256, id);
      this.assets.push({ id, path, mediaType: asset.mediaType, data });
      map.set(asset.id, id);
    }
    for (const id of used) if (!map.has(id)) throw new Error(`《${fileNameOf(source.relativePath)}》中的图片缺失，请打开这份文档检查后重试。`);
    return map;
  }
}

function remapAssets(blocks: readonly Node[], assets: ReadonlyMap<string, string>) {
  visit(blocks, node => {
    if (node.attrs && typeof node.attrs.assetId === "string") node.attrs.assetId = assets.get(node.attrs.assetId) ?? node.attrs.assetId;
  });
}

/**
 * IDs stay as they were unless an earlier part already uses them: those get new ones, and the links inside the part
 * (a subquestion's blank, a pair of pictures) follow. Returns the new IDs by old, for the provenance.
 */
function claimIds(blocks: readonly Node[], used: Set<string>, usedPairs: Set<string>, createId: () => string): Map<string, string> {
  const ids = new Map<string, string>();
  const pairs = new Map<string, string>();
  visit(blocks, node => {
    const id = node.attrs?.id;
    if (typeof id !== "string") return;
    if (used.has(id)) { const next = createId(); ids.set(id, next); used.add(next); }
    else used.add(id);
  });
  const partPairs = new Set<string>();
  visit(blocks, node => {
    const attrs = node.attrs;
    if (!attrs) return;
    if (typeof attrs.id === "string" && ids.has(attrs.id)) attrs.id = ids.get(attrs.id);
    if (typeof attrs.sourceBlankId === "string" && ids.has(attrs.sourceBlankId)) attrs.sourceBlankId = ids.get(attrs.sourceBlankId);
    remapPictureAnchors(attrs, ids, true);
    if (typeof attrs.besideQuestionId === "string" && ids.has(attrs.besideQuestionId)) attrs.besideQuestionId = ids.get(attrs.besideQuestionId);
    if (typeof attrs.imagePairId === "string") {
      const pair = attrs.imagePairId;
      if (!pairs.has(pair)) pairs.set(pair, usedPairs.has(pair) ? createId() : pair);
      attrs.imagePairId = pairs.get(pair);
      partPairs.add(pairs.get(pair)!);
    }
  });
  partPairs.forEach(pair => usedPairs.add(pair));
  return ids;
}

/** A part's own styles that the combined document lacks come along, so its frames and boxes keep their look. */
function carryStyles(target: ChalkLeeDocument, source: ChalkLeeDocument, blocks: readonly Node[]) {
  const into = target.appearance as unknown as Record<string, Record<string, unknown> | undefined>;
  const from = source.appearance as unknown as Record<string, Record<string, unknown> | undefined>;
  visit(blocks, node => {
    const table = STYLE_TABLES[node.type ?? ""];
    const ref = node.attrs?.styleRef;
    if (!table || typeof ref !== "string" || into[table]?.[ref]) return;
    const style = from[table]?.[ref];
    if (style) into[table] = { ...into[table], [ref]: structuredClone(style) };
  });
}

/** Records where each copied question came from, as a question inserted from the library does, but as brought along with its file. */
class ProvenanceRecorder {
  readonly sources: ChalkLeeSource[] = [];
  readonly anchors: ChalkLeeSourceAnchor[] = [];
  constructor(private readonly createId: () => string) {}
  add(relativePath: string, blocks: readonly Node[], originalIds: ReadonlyMap<string, string>) {
    const questions = paperQuestions(blocks);
    if (!questions.length) return;
    const source: ChalkLeeSource = { id: this.createId(), type: "chalklee", fileName: fileNameOf(relativePath), relativePath, combined: true };
    this.sources.push(source);
    for (const question of questions) {
      const id = String(question.attrs?.id);
      this.anchors.push({ nodeId: id, sourceId: source.id, locator: { kind: "chalklee", nodeId: originalIds.get(id) ?? id } });
    }
  }
}

const reversed = (ids: ReadonlyMap<string, string>) => new Map([...ids].map(([from, to]) => [to, from]));

/** A cover that repeated the document's title follows the new one. */
function retitled(document: ChalkLeeDocument, title: string, createdAt: string): ChalkLeeDocument {
  const appearance = structuredClone(document.appearance);
  if (appearance.cover?.title !== undefined && appearance.cover.title.trim() === document.metadata.title.trim()) delete appearance.cover.title;
  return {
    schemaVersion: CHALKLEE_SCHEMA_VERSION,
    id: `document_${crypto.randomUUID()}`,
    metadata: { ...structuredClone(document.metadata), title, createdAt, updatedAt: createdAt },
    content: { type: "doc", content: [] },
    appearance
  };
}

/**
 * Several ChalkLee as one, in the order given: the first one's page, styles, header and cover, every later one
 * starting on a new page. Nothing is renumbered: each question prints the number it had. Pictures are shared,
 * and every question records the document it was copied from, so the library counts it once. Papers with different
 * citations make a mixed one: each question then takes its paper's citation, printed after its number.
 */
export function mergeChalkLeeDocuments(
  sources: readonly CombineSource[],
  title: string,
  createId: () => string = () => `node_${crypto.randomUUID()}`,
  now = new Date().toISOString()
): CombinedDocument {
  if (sources.length < 2) throw new Error("请选择至少两份 ChalkLee。");
  const document = retitled(sources[0].document, title, now);
  const collector = new AssetCollector(() => `asset_${crypto.randomUUID()}`);
  const provenance = new ProvenanceRecorder(createId);
  const used = new Set<string>(), usedPairs = new Set<string>();
  const content: Node[] = [];
  const before = new Map<Node, Printed>();
  // Where each paper comes from, respecting a deliberately blank citation.
  const papers = sources.map(source => questionPaperSource(source.document, source.relativePath));
  const mixedRegions = papers.some(paper => paper.region !== papers[0].region);
  const mixed = papers.some(paper => paper.citation !== papers[0].citation);
  // One paper in parts keeps where it comes from, though the merged file's name may no longer say it.
  if (sources.some(source => source.document.metadata.citation === "")) document.metadata.citation = "";
  else if (mixed) delete document.metadata.citation;
  else if (papers[0].citation) document.metadata.citation = papers[0].citation;
  // Only keep an explicit choice if all the documents actually had that setting.
  for (const key of ["year", "grade", "subject"] as const) {
    if (document.metadata[key] === "" && !sources.every(source => source.document.metadata[key] === "")) delete document.metadata[key];
  }
  if (!sources.every(source => source.document.metadata.region === document.metadata.region)) delete document.metadata.region;
  if (document.metadata.region == null) {
    delete document.metadata.regionSource;
    const inherited = !mixedRegions && inheritedRegion(papers[0].regionSource, document.metadata.citation);
    if (inherited) document.metadata.regionSource = inherited;
  }
  sources.forEach((source, index) => {
    const original = source.document.content.content as Node[];
    const kept = trimmed(original);
    const blocks = structuredClone(kept);
    printedOfCopies(original, kept, blocks, source.document.appearance).forEach((printed, node) => before.set(node, printed));
    // Read the old anchors before renaming IDs that collide with a preceding paper.
    const origins = questionOrigins(source.document.provenance);
    const { regionSource, citation } = papers[index];
    const carried = {
      regionSource: mixedRegions || mixed ? regionSource : sourceForPaperPart(source.relativePath),
      citation: mixed ? citation : null
    };
    for (const question of paperQuestions(blocks)) {
      const attrs = question.attrs ??= {};
      if (mixed || source.document.metadata.year !== document.metadata.year || source.document.metadata.grade !== document.metadata.grade) {
        carryBlankPaperContext(attrs, source.document.metadata);
      }
      carryQuestionSource(attrs, carried, origins.get(String(attrs.id))?.relativePath);
    }
    const ids = claimIds(blocks, used, usedPairs, createId);
    remapAssets(blocks, collector.add(source, usedAssetIds(blocks, index === 0 ? source.document : undefined)));
    if (index > 0) carryStyles(document, source.document, blocks);
    provenance.add(source.relativePath, blocks, reversed(ids));
    if (index > 0 && blocks.length) {
      const id = createId();
      used.add(id);
      content.push({ type: "pageBreak", attrs: { id } });
    }
    content.push(...blocks);
  });
  keepPrintedNumbers(content, document.appearance, before);
  // Typing room after the last part, as a new document has.
  content.push({ type: "paragraph", attrs: { id: createId() } });
  document.content.content = content as ChalkLeeDocument["content"]["content"];
  document.provenance = { method: "manual", sources: provenance.sources, anchors: provenance.anchors };
  return { document, assets: collector.assets };
}

/**
 * A ChalkLee as several, one per part: each keeps the page, styles, header and the numbers its questions printed,
 * and only the pictures it shows. The document itself stays as it is.
 */
export function splitChalkLeeDocument(
  source: CombineSource,
  parts: readonly ChalkLeeSplitPart[],
  createId: () => string = () => `node_${crypto.randomUUID()}`,
  now = new Date().toISOString()
): CombinedDocument[] {
  const blocks = source.document.content.content as Node[];
  const indexOf = (id: string) => blocks.findIndex(block => block.attrs?.id === id);
  if (!parts.length) throw new Error("请至少选择一部分。");
  const starts = parts.map(part => indexOf(part.firstId));
  // Each part still comes from the paper, whatever its own name says.
  const { citation, regionSource } = questionPaperSource(source.document, source.relativePath);
  const origins = questionOrigins(source.document.provenance);
  const carried = { regionSource: sourceForPaperPart(source.relativePath) };
  return parts.map(part => {
    const first = indexOf(part.firstId);
    const next = Math.min(...starts.filter(start => start > first), blocks.length);
    const last = part.lastId === undefined ? next - 1 : indexOf(part.lastId);
    if (first < 0 || last < first) throw new Error("文档内容已经变化，请重新拆分。");
    const kept = trimmed(blocks.slice(first, last + 1));
    if (!kept.length) throw new Error(`“${part.name}”中没有内容。`);
    const copies = structuredClone(kept);
    const document = retitled(source.document, part.name, now);
    if (citation) document.metadata.citation = citation;
    if (document.metadata.region == null) {
      const inherited = inheritedRegion(regionSource, citation);
      if (inherited) document.metadata.regionSource = inherited;
      else delete document.metadata.regionSource;
    }
    for (const question of paperQuestions(copies)) {
      const attrs = question.attrs ??= {};
      carryQuestionSource(attrs, carried, origins.get(String(attrs.id))?.relativePath);
    }
    const collector = new AssetCollector(() => `asset_${crypto.randomUUID()}`);
    remapAssets(copies, collector.add(source, usedAssetIds(copies, source.document)));
    keepPrintedNumbers(copies, document.appearance, printedOfCopies(blocks, kept, copies, source.document.appearance));
    const provenance = new ProvenanceRecorder(createId);
    provenance.add(source.relativePath, copies, new Map());
    // Typing room after the last block, as a new document has.
    document.content.content = [...copies, { type: "paragraph", attrs: { id: createId() } }] as ChalkLeeDocument["content"]["content"];
    document.provenance = { method: "manual", sources: provenance.sources, anchors: provenance.anchors };
    return { document, assets: collector.assets };
  });
}

const stemOf = (name: string) => name.replace(/\.[^./\\]+$/, "");

const DIGITS: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** A number written in Chinese, up to the hundreds: 一, 十二, 二十, 一百零五. */
function chineseNumber(text: string): number {
  let total = 0, digit = 0;
  for (const char of text) {
    if (char in DIGITS) digit = DIGITS[char];
    else { total += (digit || 1) * (char === "百" ? 100 : 10); digit = 0; }
  }
  return total + digit;
}
const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

const NUMBER_RUN = /\d+|[零〇一二两三四五六七八九十百]+/g;
/**
 * Names alike but for one number, as one name with the numbers joined: Unit 1–3 练习, 第一、二单元, 第一至三单元.
 * Null when they differ otherwise.
 */
function seriesName(stems: readonly string[]): string | null {
  const shapes = stems.map(stem => ({ text: stem.split(NUMBER_RUN), numbers: stem.match(NUMBER_RUN) ?? [] }));
  const [first] = shapes;
  const join = (runs: readonly string[]) => {
    const chinese = !/\d/.test(runs[0]);
    if (runs.some(run => /\d/.test(run) === chinese)) return null;
    const values = runs.map(run => chinese ? chineseNumber(run) : Number(run));
    const consecutive = values.every((value, index) => !index || value === values[index - 1] + 1);
    return consecutive && runs.length > (chinese ? 2 : 1) ? `${runs[0]}${chinese ? "至" : "–"}${runs.at(-1)}` : runs.length <= 3 ? runs.join("、") : null;
  };
  const alike = shapes.every(shape => shape.text.join("\u0000") === first.text.join("\u0000") && shape.numbers.length === first.numbers.length);
  if (alike) {
    const varying = first.numbers.flatMap((_, index) => shapes.some(shape => shape.numbers[index] !== first.numbers[index]) ? [index] : []);
    const joined = varying.length === 1 ? join(shapes.map(shape => shape.numbers[varying[0]])) : null;
    return joined === null ? null : first.text.map((piece, index) => index < first.numbers.length ? piece + (index === varying[0] ? joined : first.numbers[index]) : piece).join("");
  }
  // Names that go on differently after a numbered start: 专题一｜…, 专题二｜… are 专题一至二; 第3讲 …, 第4讲 … are 第3–4讲.
  if (!first.text[0] || !/[\p{L}]/u.test(first.text[0]) || shapes.some(shape => shape.text[0] !== first.text[0] || !shape.numbers.length)) return null;
  const starts = shapes.map(shape => shape.numbers[0]!);
  const joined = join(starts);
  if (joined === null || new Set(starts).size !== shapes.length) return null;
  let after = first.text[1] ?? "";
  for (const shape of shapes) { let length = 0; while (length < after.length && after[length] === (shape.text[1] ?? "")[length]) length++; after = after.slice(0, length); }
  after = after.replace(/^([^\s_\-—–·.,，、|｜:：()（）[\]【】]*).*$/u, "$1");
  return `${first.text[0]}${joined}${after}`;
}

/**
 * The order files are merged in at first: by the numbers in their names, Chinese ones too (专题一 before 专题二, which
 * name order puts last), a paper before its answers; else as given.
 */
export function mergeOrder(names: readonly string[]): number[] {
  const stems = names.map(stemOf);
  const keys = stems.map(stem => stem.replace(/[零〇一二两三四五六七八九十百]+/g, run => String(chineseNumber(run)).padStart(4, "0")));
  const indices = names.map((_, index) => index).sort((left, right) => collator.compare(keys[left], keys[right]) || left - right);
  if (names.length === 2) {
    const answer = indices.findIndex(index => isAnswerFileName(stems[index]));
    if (answer === 0 && !isAnswerFileName(stems[indices[1]])) indices.reverse();
  }
  return indices;
}

/**
 * The name a merge suggests: a paper and its answers keep the paper's name, marked as holding both (so they are
 * not paired again with the answer file); files named in a series keep what they share (扫描件001, 扫描件002 →
 * 扫描件); otherwise the first file's name and how many there are.
 */
export function mergedName(names: readonly string[]): string {
  const stems = names.map(stemOf);
  if (stems.length === 2) {
    const answer = stems.findIndex(isAnswerFileName);
    const paper = stems[1 - answer];
    if (answer >= 0 && !isAnswerFileName(paper) && !stems.some(holdsPaperAndAnswers)) {
      const base = withoutVersionMark(paper).replace(/[\s_\-—·.]*(?:试卷|试题|原卷版|原卷|学生版|题目)$/, "").trim() || withoutVersionMark(paper);
      return `${base}（含答案）`;
    }
  }
  const series = seriesName(stems);
  if (series) return series;
  let prefix = stems[0];
  for (const stem of stems.slice(1)) {
    let length = 0;
    while (length < prefix.length && length < stem.length && prefix[length] === stem[length]) length++;
    prefix = prefix.slice(0, length);
  }
  prefix = prefix.replace(/[\s_\-—·.,，、()（）[\]【】第\d]+$/, "").trim();
  if ([...prefix].length >= 2 && /[\p{L}]/u.test(prefix)) return prefix;
  return `${stems[0]}等 ${stems.length} 份`;
}
