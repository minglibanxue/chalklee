import { createHash } from "node:crypto";
import type { ChalkLeeArchiveAssetInput, ChalkLeeBlockNode, ChalkLeeConvertedPart, ChalkLeeDocument, ChalkLeeQuestionNode } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";
import { isImportAnswerHeading } from "../../shared/conversion/answerSource";
import { joinPageRanges, pageRangesInclude, partlyConverted, remainingPages } from "../../shared/conversion/parts";
import type { ImportAnswerReport, ImportFollowUp, ImportFollowUpItem, ImportNotice, ImportPart, ImportPendingAnswer, ImportRecord, PartialOriginal } from "../../shared/conversion/types";
import { reconcileImportAnswers, type ImportAnswerEntry } from "./answers";
import { dropTrailingRepeatedTitles, reconcileRepeatedQuestions } from "./repeatedQuestions";

type Node = any;
const isQuestion = (node: Node) => node.type === "question" || node.type === "questionGroup";
const walk = (node: Node, visit: (node: Node) => void) => { visit(node); node.content?.forEach((child: Node) => walk(child, visit)); };
const idsIn = (node: Node) => { const ids: string[] = []; walk(node, child => { if (typeof child.attrs?.id === "string") ids.push(child.attrs.id); }); return ids; };
/** The page named by the id of recognized content. */
const recognizedPage = (id: unknown) => { const match = typeof id === "string" ? id.match(/^page_(\d+)(?:_|$)/) : null; return match ? Number(match[1]) : undefined; };

interface Piece { id: string; page?: number; text: string; asset?: string }
/** The paragraphs, tables and pictures a block is made of. */
function piecesOf(block: Node): Piece[] {
  const pieces: Piece[] = [];
  const visit = (node: Node) => {
    if (["paragraph", "heading", "table", "blockMath", "image", "graphic"].includes(node.type)) {
      const id = node.attrs?.id ?? "", text = importText(node).replace(/\s/g, "");
      if (text || node.attrs?.assetId) pieces.push({ id, page: recognizedPage(id), text, ...(node.attrs?.assetId ? { asset: node.attrs.assetId } : {}) });
    } else node.content?.forEach(visit);
  };
  visit(block);
  return pieces;
}
/** The same text from the same page, or its beginning or end where a sentence was joined across pages. */
const samePiece = (piece: Piece, other: Piece) => (piece.page === undefined || other.page === undefined || piece.page === other.page || !!piece.text && piece.text !== other.text)
  && (piece.text ? piece.text === other.text || piece.text.length >= 8 && (other.text.startsWith(piece.text) || other.text.endsWith(piece.text))
    : !!piece.asset && piece.asset === other.asset);
/** Everything in `pieces` is in `blocks` as well, so taking the first out loses nothing. */
const coveredBy = (pieces: readonly Piece[], blocks: readonly Node[]) => {
  const others = blocks.flatMap(piecesOf);
  return pieces.length > 0 && pieces.every(piece => others.some(other => samePiece(piece, other)));
};

/** How much of the original is here when it is converted on its own, before it joins the rest; undefined for all of it. */
export function partialOriginal(input: { part?: ImportPart; pageCount?: number }): PartialOriginal | undefined {
  if (!input.part || input.part.from === 1 && input.part.to === input.pageCount) return undefined;
  return { through: input.part.from === 1 ? input.part.to : 0 };
}

/** A conversion of some of the original's pages, or of all those converted so far. */
export interface ConvertedPages {
  document: ChalkLeeDocument;
  pending: readonly ImportPendingAnswer[];
  keyTitles: readonly string[];
}

export interface ComposedPages extends ConvertedPages {
  report: ImportAnswerReport;
  notices: ImportNotice[];
  /** Questions begun in an earlier part that this one completes, by the id they keep. */
  extended: Set<string>;
  /** Ids this part's blocks were given because an earlier part used theirs. */
  renamed: ReadonlyMap<string, string>;
  complete: boolean;
}

/**
 * The document of the pages converted so far with a new part in its place. Both are conversions as they were made,
 * without the teacher's changes: the caller brings the result into the teacher's copy, as when converting a paper again.
 * Were the part alone brought in, everything converted before it would look deleted.
 *
 * The converted pages beside the part were read along with it, so a question running over from or into them is in the
 * part as a whole, and takes the place of the piece converted before. Everything else on those pages stays as it is.
 * Converting pages again replaces only what they gave before. Answers then go to the questions that are now here.
 */
export function composeConvertedPart(base: ConvertedPages, next: ConvertedPages, part: ImportPart, pageCount: number, finished = true): ComposedPages {
  const document = structuredClone(base.document), added = structuredClone(next.document);
  const inPart = (page: number) => page >= part.from && page <= part.to;
  // Answers these pages gave to other questions come again with them.
  dropSolutions(document, inPart);
  const before = pageLookup(document), after = pageLookup(added);

  // Blocks without a page, such as a label the program writes, go with the block before them.
  let included = false;
  const own: Node[] = [], beside: Node[] = [];
  for (const block of added.content.content as Node[]) {
    const pages = after(block);
    if (pages.length) included = pages.some(inPart);
    (included || !pages.length && !own.length && !beside.length ? own : beside).push(block);
  }

  const old = document.content.content as Node[];
  const replaced = new Set<Node>(), extended = new Set<string>();
  const notices: ImportNotice[] = [];
  const repeats = (block: Node) => notices.push({ message: "这里和前后已转换的内容在同一道题上，没能自动合并，请核对有没有重复。", nodeId: block.attrs.id, page: part.from });
  for (const block of old) {
    const pages = before(block);
    if (!pages.some(inPart)) continue;
    if (pages.every(inPart)) { replaced.add(block); continue; }
    // What it has from the pages beside the part must be there again: in the part, or as those pages were read this time.
    const outside = piecesOf(block).filter(piece => piece.page === undefined || !inPart(piece.page));
    const back = beside.filter(item => coveredBy(piecesOf(item), [block]));
    if (!coveredBy(outside, [...own, ...back])) { repeats(block); continue; }
    replaced.add(block);
    if (!coveredBy(outside, own)) own.push(...back.filter(item => !own.includes(item)));
  }
  const takeOver = (block: Node, page: number, candidates: Node[]) => {
    let first: Node | undefined;
    for (const piece of candidates) {
      if (!coveredBy(piecesOf(piece), [block])) break;
      replaced.add(piece); first = piece;
    }
    if (first) {
      // The question keeps its place and id: its tags, links and a teacher's changes are found by it.
      if (first.type === block.type && isQuestion(block) && first.attrs.id !== block.attrs.id) renameIds(added, next.pending, new Map([[block.attrs.id, first.attrs.id]]));
      extended.add(block.attrs.id);
    } else if (!coveredBy(piecesOf(block).filter(piece => piece.page === page), old.filter(item => replaced.has(item)))) repeats(block);
  };
  const remaining = () => old.filter(block => !replaced.has(block));
  for (const page of part.context) {
    const crossing = own.filter(block => after(block).includes(page) && after(block).some(inPart));
    for (const block of page < part.from ? crossing : [...crossing].reverse()) {
      takeOver(block, page, page < part.from ? remaining().filter(piece => before(piece).includes(page)).reverse() : remaining().filter(piece => before(piece).includes(page)));
    }
  }

  // Restored pieces from beside the part were collected last: put everything in the order it is printed.
  const printed = new Map((added.content.content as Node[]).map((block, index) => [block, index]));
  own.sort((a, b) => printed.get(a)! - printed.get(b)!);
  // Converted again, a question keeps its id: a teacher's changes to it are found by it.
  const again = old.filter(block => replaced.has(block) && isQuestion(block) && !extended.has(block.attrs.id));
  for (const block of own) {
    if (!isQuestion(block) || extended.has(block.attrs.id)) continue;
    const index = again.findIndex(item => item.type === block.type && JSON.stringify(item.attrs.number) === JSON.stringify(block.attrs.number)
      && before(item).some(page => after(block).includes(page)));
    if (index < 0) continue;
    const [item] = again.splice(index, 1);
    if (item.attrs.id !== block.attrs.id) renameIds(added, [], new Map([[block.attrs.id, item.attrs.id]]));
  }
  const rest = remaining();
  let at = rest.findLastIndex(block => { const pages = before(block); return pages.length > 0 && Math.max(...pages) < part.from; }) + 1;
  while (at > 0 && at < rest.length && !before(rest[at]).length) at++;

  // Both were numbered on their own. A block kept from each under one id would break links and answers.
  const taken = new Set(rest.flatMap(idsIn));
  const clashes = new Map<string, string>();
  for (const id of own.flatMap(idsIn)) if (taken.has(id)) clashes.set(id, `${id}_part${part.from}`);
  const pendingNext = renameIds({ content: { content: own } } as Node, next.pending, clashes);
  const keyTitles = [...base.keyTitles, ...next.keyTitles.map(id => clashes.get(id) ?? id)];

  document.content.content = [...rest.slice(0, at), ...own, ...rest.slice(at)] as ChalkLeeBlockNode[];
  assertPlacedOnce(document, [...rest, ...own]);
  const present = new Set(idsIn(document.content));
  const anchors = [...document.provenance?.anchors ?? [], ...(added.provenance?.anchors ?? []).map(anchor => ({ ...anchor, nodeId: clashes.get(anchor.nodeId) ?? anchor.nodeId }))];
  const seen = new Set<string>();
  document.provenance = { ...document.provenance!, anchors: anchors.filter(anchor => {
    const key = JSON.stringify([anchor.nodeId, anchor.sourceId, anchor.locator]);
    return present.has(anchor.nodeId) && !seen.has(key) && !!seen.add(key);
  }) };
  document.appearance = { ...document.appearance, questionStyles: { ...added.appearance.questionStyles, ...document.appearance.questionStyles } };
  // A paper's solved copy printed after it can run over into these pages, or start in them: a question of it here was
  // not seen with the paper when converted, and joins it now as it would have then.
  const questions = rest.filter(isQuestion), answered = answerPages(document), last = part.from - 1;
  const continued = questions.some((block, index) => answered(block).includes(last)
    && questions.slice(index + 1).some(later => before(later).length > 0 && Math.max(...before(later)) < last));
  // An answer waiting for its question is its label, then each region's title and blocks, as they are settled.
  const waiting = new Set<string>();
  for (const answer of pendingNext) {
    const index = own.findIndex(block => block.attrs?.id === answer.nodeId);
    if (index < 0) continue;
    let at = index + 1;
    for (const region of answer.regions) at += 1 + region.blocks;
    own.slice(index, at).forEach(block => waiting.add(block.attrs?.id));
  }
  const converted = recordConvertedPart(document, added, part, pageCount, finished && !own.length, finished);
  const complete = !remainingPages(pageCount, converted).length;
  const repeated = reconcileRepeatedQuestions(document, [], [], { added: new Set(own.map(block => block.attrs.id).filter(id => !waiting.has(id))), continued }, !complete);
  notices.push(...repeated.notices.map(notice => ({ message: notice.message, ...(notice.questionIds?.length ? { nodeId: notice.questionIds[0] } : {}), page: part.from })));
  const kept = new Set(idsIn(document.content));

  const [first] = joinPageRanges(converted);
  const answers = [...base.pending, ...pendingNext].filter(answer => kept.has(answer.nodeId));
  const settled = settlePendingAnswers(document, answers, complete ? undefined : { through: first?.from === 1 ? first.to : 0 });
  settled.report.links.push(...repeated.links);
  const titles = [...new Set([...keyTitles, ...settled.keyTitles])];
  if (complete) { dropEmptyKeyTitles(document, new Set(titles)); dropTrailingRepeatedTitles(document); }
  return { document, pending: settled.pending, keyTitles: titles, report: settled.report, notices: [...notices, ...settled.notices], extended, renamed: clashes, complete };
}

/**
 * The conversion as made, with only the parts still in the teacher's document. After a part is undone, or an earlier
 * version restored, it would otherwise look as if the teacher had deleted its content, and converting it again would
 * bring none of it back.
 */
export function keepConvertedParts(pages: ConvertedPages, parts: readonly ChalkLeeConvertedPart[]): ConvertedPages {
  const source = pages.document.provenance?.sources.find(item => Array.isArray(item.convertedParts));
  const gone = (source?.convertedParts ?? []).filter(part => !parts.some(item => item.from === part.from && item.to === part.to));
  if (!source || !gone.length) return pages;
  const document = structuredClone(pages.document);
  const missing = (page: number) => pageRangesInclude(gone, page) && !pageRangesInclude(parts, page);
  dropSolutions(document, missing);
  const lookup = pageLookup(document);
  document.content.content = document.content.content.filter(block => { const on = lookup(block); return !on.length || !on.every(missing); });
  const ids = new Set(idsIn(document.content));
  document.provenance = { ...document.provenance!, anchors: document.provenance!.anchors?.filter(anchor => ids.has(anchor.nodeId)),
    sources: document.provenance!.sources.map(item => item.id === source.id ? { ...item, convertedParts: [...parts] } : item) };
  return { document, pending: pages.pending.filter(answer => ids.has(answer.nodeId)), keyTitles: pages.keyTitles.filter(id => ids.has(id)) };
}

/**
 * Pages read again can give a different picture under the id it had before. The part's own gets another id, the same
 * each time for the same picture, so that neither shows up in the other's place.
 */
export function separatePartAssets(documents: ChalkLeeDocument[], assets: readonly ChalkLeeArchiveAssetInput[], existing: (id: string) => Uint8Array | undefined): ChalkLeeArchiveAssetInput[] {
  const digest = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
  const renamed = new Map<string, string>();
  const separate = assets.map(asset => {
    const data = new Uint8Array(asset.data as ArrayLike<number>), old = existing(asset.id);
    if (!old || digest(old) === digest(data)) return asset;
    const id = `${asset.id}_${digest(data).slice(0, 8)}`;
    renamed.set(asset.id, id);
    return { ...asset, id, path: asset.path.replace(/[^/]*(\.[^./]+)$/, `${id}$1`) };
  });
  if (renamed.size) for (const document of documents) walk(document.content, node => {
    if (renamed.has(node.attrs?.assetId)) node.attrs.assetId = renamed.get(node.attrs.assetId);
  });
  return separate;
}

/**
 * One record for the whole document: what earlier parts left to check, spent and couldn't do stays next to this part's.
 * What was noted about pages converted again is replaced by the new notes. `ids` are those the part's blocks got.
 */
export function mergePartRecord(previous: ImportRecord, next: ImportRecord, document: ChalkLeeDocument, composed: ComposedPages, part: ImportPart, ids: ReadonlyMap<string, string>): ImportRecord {
  const inPart = (page: number | undefined) => page !== undefined && page >= part.from && page <= part.to;
  const beside = (page: number | undefined) => page !== undefined && part.context.includes(page);
  const present = new Set(idsIn(document.content));
  const source = document.provenance?.sources.find(item => Array.isArray(item.convertedParts) && item.sha256 === next.sourceHash);
  const before = previous.conversion, after = next.conversion!;
  let questions = 0;
  walk(document.content, node => { if (node.type === "question") questions++; });
  const rename = (id: string) => ids.get(id) ?? id;
  const links = [...before?.answers?.links ?? [], ...after.answers?.links ?? [], ...composed.report.links]
    .map(link => ({ ...link, questionNodeId: rename(link.questionNodeId) })).filter(link => present.has(link.questionNodeId));
  const units = [...(before?.units ?? []).filter(unit => !inPart(unit.page)), ...(after.units ?? []).filter(unit => inPart(unit.page))].sort((a, b) => (a.page ?? 0) - (b.page ?? 0));
  const followUp = mergeFollowUps(before?.followUp, after.followUp, page => inPart(page) ? "part" : beside(page) ? "beside" : "other",
    composed.notices.map(notice => ({ ...(notice.page ? { page: notice.page } : {}), ...(notice.nodeId ? { nodeId: rename(notice.nodeId) } : {}), reason: notice.message })));
  const sum = (values: (number | undefined)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);
  const tags = [before?.tags, after.tags].filter(item => !!item), tidied = [before?.requirements, after.requirements].filter(item => !!item);
  return {
    ...next, createdAt: previous.createdAt, questionCount: questions, unitCount: units.length,
    ...(source?.pageCount ? { pages: { count: source.pageCount, parts: source.convertedParts ?? [] } } : {}),
    warnings: [...previous.warnings.filter(notice => (notice.nodeId ? present.has(notice.nodeId) : !inPart(notice.page)) && !next.warnings.some(item => item.message === notice.message && item.nodeId === notice.nodeId)), ...next.warnings],
    conversion: {
      ...after, followUp, units, calls: [...before?.calls ?? [], ...after.calls], cachedUnits: sum([before?.cachedUnits, after.cachedUnits]),
      answers: { entries: links.length + composed.pending.length, matched: links.length, unmatched: composed.report.unmatched, conflicting: composed.report.conflicting,
        ...(composed.report.waiting ? { waiting: composed.report.waiting } : {}), links,
        ...(composed.complete ? {} : { pending: composed.pending.map(answer => ({ ...answer, nodeId: rename(answer.nodeId), regions: answer.regions.map(region => ({ ...region, id: rename(region.id) })) })), keyTitles: composed.keyTitles.map(rename) }) },
      ...(before?.sourceRevisions || after.sourceRevisions ? { sourceRevisions: [...before?.sourceRevisions ?? [], ...after.sourceRevisions ?? []] } : {}),
      ...(tags.length ? { tags: { course: tags.at(-1)!.course, questions: sum(tags.map(item => item.questions)) } } : {}),
      ...(tidied.length ? { requirements: { ...tidied.at(-1)!, changed: sum(tidied.map(item => item.changed)), rejected: sum(tidied.map(item => item.rejected)),
        notDone: tidied.flatMap(item => item.notDone).filter((item, index, all) => all.findIndex(other => other.requirement === item.requirement) === index) } } : {}),
      ...(before?.timing && after.timing ? { timing: Object.fromEntries(Object.keys({ ...before.timing, ...after.timing }).map(key => [key, sum([(before.timing as any)[key], (after.timing as any)[key]])])) as typeof after.timing } : {})
    }
  };
}

/** The places to check, under the ids their paragraphs and pictures have in the document. */
export function renameFollowUp(followUp: ImportFollowUp | undefined, node: (id: string) => string, asset: (id: string) => string = id => id): ImportFollowUp | undefined {
  return followUp?.items ? { ...followUp, items: followUp.items.map(item => ({ ...item, ...(item.nodeId ? { nodeId: node(item.nodeId) } : {}), ...(item.assetId ? { assetId: asset(item.assetId) } : {}) })) } : followUp;
}

/** The places to check from all parts. Those on the page beside this part were listed when that page was converted. */
function mergeFollowUps(before: ImportFollowUp | undefined, after: ImportFollowUp | undefined, where: (page: number | undefined) => "part" | "beside" | "other", joined: ImportFollowUpItem[]): ImportFollowUp | undefined {
  const items = [...(before?.items ?? []).filter(item => where(item.page) !== "part"), ...(after?.items ?? []).filter(item => where(item.page) !== "beside"), ...joined]
    .filter((item, index, all) => all.findIndex(other => JSON.stringify(other) === JSON.stringify(item)) === index);
  const pages = [...new Set([...(before?.pages ?? []).filter(page => where(page) !== "part"), ...(after?.pages ?? []).filter(page => where(page) !== "beside")])].sort((a, b) => a - b);
  if (!items.length && !pages.length && !after?.service) return undefined;
  return { questions: [...new Set(items.flatMap(item => item.question ? [item.question] : []))], pages, items,
    ...(after?.service ? { service: after.service } : {}), ...(before?.rerun || after?.rerun ? { rerun: true } : {}) };
}

/** Takes out the answers and analyses that came from the given pages. */
function dropSolutions(document: ChalkLeeDocument, from: (page: number) => boolean) {
  const anchors = new Map<string, number[]>();
  for (const { nodeId, locator } of document.provenance?.anchors ?? []) if (locator.kind === "pdf" && locator.page) anchors.set(nodeId, [...anchors.get(nodeId) ?? [], locator.page]);
  const printedOn = (node: Node) => {
    const recognized = new Set<number>(), anchored = new Set<number>();
    walk(node, child => {
      const page = recognizedPage(child.attrs?.id);
      if (page) recognized.add(page); else for (const at of anchors.get(child.attrs?.id) ?? []) anchored.add(at);
    });
    return [...recognized.size ? recognized : anchored];
  };
  walk(document.content, node => {
    if (!isQuestion(node)) return;
    const question = new Set((node.content as Node[]).filter(region => region.type !== "questionAnswer" && region.type !== "questionAnalysis").flatMap(printedOn));
    node.content = (node.content as Node[]).filter(region => {
      if (region.type !== "questionAnswer" && region.type !== "questionAnalysis") return true;
      const pages = printedOn(region);
      // A solution printed with its question goes wherever the question goes.
      return !pages.length || !pages.every(page => from(page) && !question.has(page));
    });
  });
}

/** Notes the part in the original's source, where versions and other computers find it too. Returns all converted pages. */
export function recordConvertedPart(document: ChalkLeeDocument, from: ChalkLeeDocument, part: ImportPart, pageCount: number, empty: boolean, finished = true): ChalkLeeConvertedPart[] {
  const source = document.provenance?.sources.find(item => item.id === from.provenance?.sources[0]?.id);
  if (!source) throw new Error("文档中没有这份原稿的记录，无法继续转换。");
  const parts = partlyConverted(document.provenance, source.sha256)?.parts ?? [];
  const run: ChalkLeeConvertedPart = { from: part.from, to: part.to, ...(empty ? { empty: true } : {}) };
  // A part that fell short is still to be converted, and one converted again is recorded once.
  const others = parts.filter(item => !(item.from >= part.from && item.to <= part.to));
  const covered = others.some(item => item.from <= part.from && item.to >= part.to);
  source.convertedParts = [...others, ...(finished && !covered ? [run] : [])].sort((a, b) => a.from - b.from);
  source.pageCount = pageCount;
  source.coverage = remainingPages(pageCount, source.convertedParts).length ? "partial" : "whole";
  return source.convertedParts;
}

/** The pages a block's question is printed on. Its answers may come from the end of the book. */
function pageLookup(document: ChalkLeeDocument) {
  const pages = new Map<string, number[]>();
  for (const { nodeId, locator } of document.provenance?.anchors ?? []) {
    if (locator.kind === "pdf" && locator.page) pages.set(nodeId, [...pages.get(nodeId) ?? [], locator.page]);
  }
  const cache = new Map<Node, number[]>();
  return (block: Node): number[] => {
    let found = cache.get(block);
    if (found) return found;
    const recognized = new Set<number>(), anchored = new Set<number>();
    const visit = (node: Node) => {
      if (node.type === "questionAnswer" || node.type === "questionAnalysis") return;
      const id: string = node.attrs?.id ?? "";
      // Content organized together is anchored to all its pages; the ids of what was recognized name the one each is on.
      const page = recognizedPage(id);
      if (page) recognized.add(page);
      // A question also points to where its answer was, so only its contents say where it is printed.
      else if (!isQuestion(node)) for (const page of pages.get(id) ?? []) anchored.add(page);
      node.content?.forEach(visit);
    };
    visit(block);
    const home = recognized.size ? recognized : anchored.size ? anchored : new Set(pages.get(block.attrs?.id) ?? []);
    found = [...home].sort((a, b) => a - b);
    cache.set(block, found);
    return found;
  };
}

/** The pages a question's answers and analyses were printed on. */
function answerPages(document: ChalkLeeDocument) {
  const pages = new Map<string, number[]>();
  for (const { nodeId, locator } of document.provenance?.anchors ?? []) {
    if (locator.kind === "pdf" && locator.page) pages.set(nodeId, [...pages.get(nodeId) ?? [], locator.page]);
  }
  return (block: Node): number[] => {
    const found = new Set<number>();
    walk(block, node => {
      if (node.type !== "questionAnswer" && node.type !== "questionAnalysis") return;
      walk(node, child => { const id = child.attrs?.id; for (const page of [recognizedPage(id), ...pages.get(id) ?? []]) if (page) found.add(page); });
    });
    return [...found];
  };
}

function renameIds(document: Node, pending: readonly ImportPendingAnswer[], renamed: ReadonlyMap<string, string>): ImportPendingAnswer[] {
  const rename = (id: string) => renamed.get(id) ?? id;
  if (renamed.size) {
    for (const block of document.content.content) walk(block, node => {
      if (node.attrs?.id) node.attrs.id = rename(node.attrs.id);
      if (node.attrs?.sourceBlankId) node.attrs.sourceBlankId = rename(node.attrs.sourceBlankId);
    });
    for (const anchor of document.provenance?.anchors ?? []) anchor.nodeId = rename(anchor.nodeId);
  }
  return pending.map(answer => ({ ...answer, nodeId: rename(answer.nodeId), regions: answer.regions.map(region => ({ ...region, id: rename(region.id) })) }));
}

/** Every block that was to stay or be added is there exactly once, and so is everything in it. */
function assertPlacedOnce(document: ChalkLeeDocument, blocks: Node[]) {
  const content = new Set<Node>(document.content.content);
  const ids = idsIn(document.content);
  if (content.size !== blocks.length || document.content.content.length !== blocks.length || blocks.some(block => !content.has(block)) || new Set(ids).size !== ids.length) {
    throw new Error("这几页没能完整放进文档，文档没有改动，请重试。");
  }
}

/**
 * Tries again to bring the answers still in place to their questions: each is put back together from its paragraphs and
 * goes through the same matching as in a conversion. Those that still can't be matched are left as they were.
 */
function settlePendingAnswers(document: ChalkLeeDocument, pending: readonly ImportPendingAnswer[], partial: PartialOriginal | undefined) {
  const blocks = document.content.content as Node[], answers = new Map(pending.map(answer => [answer.nodeId, answer]));
  const content: Node[] = [], entries: ImportAnswerEntry[] = [];
  for (let index = 0; index < blocks.length; index++) {
    const answer = answers.get(blocks[index].attrs?.id);
    const regions: Node[] = [];
    let at = index + 1;
    for (const region of answer?.regions ?? []) {
      if (blocks[at]?.attrs?.id !== region.id || region.blocks > blocks.length - at - 1) break;
      regions.push({ type: region.type, attrs: { id: region.id }, content: blocks.slice(at + 1, at + 1 + region.blocks) });
      at += 1 + region.blocks;
    }
    if (!answer || !regions.length || regions.length !== answer.regions.length) { content.push(blocks[index]); continue; }
    content.push({ type: "question", attrs: { id: answer.nodeId, kind: "free-response", number: { mode: "fixed", label: answer.number } }, content: regions } as unknown as ChalkLeeQuestionNode);
    entries.push({ nodeId: answer.nodeId, parents: answer.parents, ...(answer.rootOnly ? { rootOnly: true } : {}), continuesPrevious: false, unit: "", unitIndex: 0 });
    index = at - 1;
  }
  document.content.content = content;
  return reconcileImportAnswers(document, entries, false, partial);
}

/** With all answers in their questions, the key's titles head nothing. One with other text under it stays. */
function dropEmptyKeyTitles(document: ChalkLeeDocument, titles: ReadonlySet<string>) {
  const blocks = document.content.content as Node[], kept: Node[] = [];
  let dropped = false;
  for (const block of [...blocks].reverse()) {
    const next = kept.at(-1), text = ["heading", "paragraph"].includes(block.type) ? importText(block).trim() : "";
    const title = titles.has(block.attrs?.id) || dropped && isImportAnswerHeading(text);
    if (title && (!next || next.type === "heading" || isQuestion(next) || titles.has(next.attrs?.id))) { dropped = true; continue; }
    kept.push(block);
  }
  document.content.content = kept.reverse();
}
