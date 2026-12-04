import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

/** Stands for a formula or picture among a block's words, on either side: words before and after it are not run together. */
export const SOURCE_TEXT_BREAK = "\uFFFC";

/** Letters and digits only, alike as both sides print them: spacing, punctuation, numbering's dots and widths do not count. */
export const sourceTextKey = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\uFFFC]/gu, "");

/** A block of a Word original as it is printed, in reading order. */
export interface WordSourceBlock { id: string; text: string }
/** A block of the document, in document order; `answer` for one in a question's answer or analysis. */
export interface DocTextBlock { nodeId: string; text: string; answer?: boolean }
/**
 * A block of the document found printed in the Word original: in its `index`-th block, `at` that share of the way through
 * its words. Several of the document's blocks can be in one block of the original, as options printed on one line.
 */
export interface WordSourceLink { nodeId: string; block: string; index: number; at: number }

/** A block of words of a ChalkLee document: where it is in the document, and whether in a question's answer or analysis. */
export interface DocumentTextBlock extends DocTextBlock { position: number; answer: boolean }
const documentBlocksOf = new WeakMap<ProseMirrorNode, DocumentTextBlock[]>();

/**
 * Each block of words of a document, in order, with a formula, picture or blank standing among its words as in the
 * original; the same list while the document is unchanged.
 */
export function documentTextBlocks(doc: ProseMirrorNode): readonly DocumentTextBlock[] {
  const known = documentBlocksOf.get(doc);
  if (known) return known;
  const blocks: DocumentTextBlock[] = [];
  const walk = (node: ProseMirrorNode, position: number, answer: boolean) => {
    node.forEach((child, offset) => {
      const at = position + offset, inAnswer = answer || child.type.name === "questionAnswer" || child.type.name === "questionAnalysis";
      if (!child.isTextblock) { if (!child.isLeaf) walk(child, at + 1, inAnswer); return; }
      if (typeof child.attrs?.id !== "string" || !child.attrs.id) return;
      let text = "";
      child.forEach(inline => { text += inline.isText ? inline.text ?? "" : inline.type.name === "hardBreak" ? "" : SOURCE_TEXT_BREAK; });
      blocks.push({ nodeId: child.attrs.id, text, position: at, answer: inAnswer });
    });
  };
  walk(doc, 0, false);
  documentBlocksOf.set(doc, blocks);
  return blocks;
}

/** Fewer letters and digits than this are found in too many places to tell where. */
const SHORTEST = 6;
/** Looked for first with this many, then with more where they are printed more than once. */
const LENGTHS = [24, 64];
const GRAM = SHORTEST;

interface Printed { stream: string; starts: number[]; lengths: number[]; grams: Map<string, number[]> }
const printedOf = new WeakMap<readonly WordSourceBlock[], Printed>();

/** The original's words run on block after block, as a paragraph the conversion joined from two lines reads across them. */
function printed(source: readonly WordSourceBlock[]): Printed {
  const known = printedOf.get(source);
  if (known) return known;
  const keys = source.map(block => sourceTextKey(block.text)), starts: number[] = [];
  let length = 0;
  for (const key of keys) { starts.push(length); length += key.length; }
  const stream = keys.join(""), grams = new Map<string, number[]>();
  for (let at = 0; at + GRAM <= stream.length; at++) {
    const gram = stream.slice(at, at + GRAM);
    if (gram.includes(SOURCE_TEXT_BREAK)) continue;
    const places = grams.get(gram);
    if (places) places.push(at); else grams.set(gram, [at]);
  }
  const result = { stream, starts, lengths: keys.map(key => key.length), grams };
  printedOf.set(source, result);
  return result;
}

/**
 * Where each block of the document is printed in a Word original, by its words: its first run of words between formulas
 * and pictures long enough to tell, found once. Words printed more than once are taken where they are printed between the
 * blocks before and after them, when only one of those places is. Blocks not found, as answers written by AI, are left out.
 */
export function linkWordSource(doc: readonly DocTextBlock[], source: readonly WordSourceBlock[]): WordSourceLink[] {
  const { stream, starts, lengths, grams } = printed(source);
  const found = doc.map(block => {
    const words = sourceTextKey(block.text).split(SOURCE_TEXT_BREAK).find(run => run.length >= SHORTEST);
    if (!words) return [];
    let places: number[] = [];
    for (const length of LENGTHS) {
      const probe = words.slice(0, length);
      places = (grams.get(probe.slice(0, GRAM)) ?? []).filter(at => stream.startsWith(probe, at));
      if (places.length <= 1 || probe.length === words.length) break;
    }
    return places;
  });
  const at = found.map(places => places.length === 1 ? places[0] : undefined);
  // Between the blocks found once before and after it: printed there only once.
  found.forEach((places, index) => {
    if (places.length < 2) return;
    let before = -1, after = stream.length;
    for (let other = index - 1; other >= 0; other--) if (found[other].length === 1) { before = found[other][0]; break; }
    for (let other = index + 1; other < found.length; other++) if (found[other].length === 1) { after = found[other][0]; break; }
    const between = places.filter(place => place > before && place < after);
    if (between.length === 1) at[index] = between[0];
  });
  const links: WordSourceLink[] = [];
  doc.forEach((block, index) => {
    const place = at[index];
    if (place === undefined) return;
    const low = blockAt(starts, place);
    links.push({ nodeId: block.nodeId, block: source[low].id, index: low, at: lengths[low] ? (place - starts[low]) / lengths[low] : 0 });
  });
  return links;
}

/** The block of the original whose words run on at this place down them all. */
function blockAt(starts: readonly number[], place: number) {
  let low = 0, high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= place) low = middle; else high = middle - 1;
  }
  return low;
}

/**
 * The blocks found in both, in the longest run going down both alike, each with where its words start down the
 * document's words and the original's. Answers do not go in it where the original prints the questions too, as they are
 * printed at its back as often as not; with `answers`, only answers go in it, for placing an answer among them. The words
 * of blocks left out of it do not count down the document either, as the original does not print them among those in it.
 */
function alongBoth(doc: readonly DocTextBlock[], source: readonly WordSourceBlock[], allLinks: readonly WordSourceLink[], answers = false) {
  const { starts, lengths } = printed(source);
  const answerIds = new Set(doc.filter(block => block.answer).map(block => block.nodeId));
  const questionsOnly = !answers && allLinks.some(link => !answerIds.has(link.nodeId));
  const links = answers ? allLinks.filter(link => answerIds.has(link.nodeId)) : questionsOnly ? allLinks.filter(link => !answerIds.has(link.nodeId)) : allLinks;
  const counts = (block: DocTextBlock) => answers ? !!block.answer : !(questionsOnly && block.answer);
  const docStarts: number[] = [], docLengths: number[] = [], docIndex = new Map<string, number>();
  let length = 0;
  doc.forEach((block, index) => { docStarts.push(length); docIndex.set(block.nodeId, index); docLengths.push(counts(block) ? sourceTextKey(block.text).length : 0); length += docLengths[index]; });
  const points = links.flatMap(link => {
    const index = docIndex.get(link.nodeId);
    return index === undefined ? [] : [{ doc: docStarts[index], stream: starts[link.index] + link.at * lengths[link.index], link }];
  }).sort((a, b) => a.doc - b.doc || b.stream - a.stream);
  const tails: number[] = [], before: number[] = [];
  points.forEach((point, index) => {
    let low = 0, high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (points[tails[middle]].stream < point.stream) low = middle + 1; else high = middle;
    }
    before[index] = low ? tails[low - 1] : -1;
    tails[low] = index;
  });
  const run: typeof points = [];
  for (let index = tails.length ? tails[tails.length - 1] : -1; index >= 0; index = before[index]) run.unshift(points[index]);
  return { run, docStarts, docLengths, docIndex, starts, lengths };
}

/** The two of the run either side of a place, by `of` (the document's words or the original's), when both are there. */
const around = <T extends { doc: number; stream: number }>(run: readonly T[], of: "doc" | "stream", at: number) => {
  const next = run.findIndex(point => point[of] > at);
  return next > 0 ? [run[next - 1], run[next]] as const : undefined;
};

/**
 * Where a block of the document the caret is in is printed in a Word original: the innermost of `ids` found there; one
 * not found, as an option too short to tell where it is printed, as far between the blocks found around it as it is
 * between them in the document; an answer not found, so between the answers found around it, as a key printed at the
 * back.
 */
export function wordPlaceOf(doc: readonly DocTextBlock[], source: readonly WordSourceBlock[], links: readonly WordSourceLink[], ids: readonly string[]): { block: string; index: number; at: number } | undefined {
  for (const id of ids) {
    const link = links.find(link => link.nodeId === id);
    if (link) return { block: link.block, index: link.index, at: link.at };
  }
  const own = ids.map(id => doc.find(block => block.nodeId === id)).find(block => block);
  const { run, docStarts, docIndex, starts, lengths } = alongBoth(doc, source, links, !!own?.answer);
  const index = ids.map(id => docIndex.get(id)).find(index => index !== undefined);
  const pair = index === undefined ? undefined : around(run, "doc", docStarts[index]);
  if (!pair || index === undefined) return undefined;
  const [before, after] = pair;
  const stream = Math.min(before.stream + (docStarts[index] - before.doc) / (after.doc - before.doc) * (after.stream - before.stream), lastBefore(starts, after.stream));
  const block = blockAt(starts, Math.max(before.stream, stream));
  return { block: source[block].id, index: block, at: lengths[block] ? Math.min(1, Math.max(0, stream - starts[block]) / lengths[block]) : 0 };
}

/** Numbering this long at most is all a block can print before its first words found. */
const NUMBERING = 3;
/** The last place down the original's words before a block found at `next`, and the number printed before it. */
function lastBefore(starts: readonly number[], next: number) {
  const block = blockAt(starts, next);
  return (next - starts[block] <= NUMBERING ? starts[block] : next) - 1;
}

/**
 * The blocks of a Word original that the blocks with these ids, a question or its answer, are printed over, by reading
 * order: from the first of their places to where the last found runs on to, as a stem the original prints over two
 * lines, short of the next block found that is not one of them. Undefined when none of them is placed.
 */
export function wordQuestionRange(doc: readonly DocTextBlock[], source: readonly WordSourceBlock[], links: readonly WordSourceLink[], ids: readonly string[]): { from: number; to: number } | undefined {
  const { starts, lengths } = printed(source), wanted = new Set(ids);
  const placeOf = (link: { index: number; at: number }) => starts[link.index] + link.at * lengths[link.index];
  const others = links.filter(link => !wanted.has(link.nodeId)).map(placeOf);
  let from = Infinity, to = -Infinity;
  for (const block of doc) {
    if (!wanted.has(block.nodeId)) continue;
    const place = wordPlaceOf(doc, source, links, [block.nodeId]);
    if (!place) continue;
    from = Math.min(from, place.index);
    to = Math.max(to, place.index);
    if (!links.some(link => link.nodeId === block.nodeId)) continue;
    const start = placeOf(place), next = Math.min(...others.filter(other => other > start));
    to = Math.max(to, blockAt(starts, Math.max(start, Math.min(start + sourceTextKey(block.text).length - 1, Number.isFinite(next) ? lastBefore(starts, next) : Infinity))));
  }
  return from <= to ? { from, to } : undefined;
}

/**
 * The block of the document printed where the teacher clicks a Word original, `at` that share of the way down its
 * `index`-th block: the last of the document's blocks found there before the point, else the first there. On a block none
 * is found in, as a line of short options, the one starting nearest as far between the blocks found around it in the
 * document as the point is between them in the original; past them, the one found in the nearest block.
 */
export function wordNodeAt(doc: readonly DocTextBlock[], source: readonly WordSourceBlock[], links: readonly WordSourceLink[], index: number, at: number): string | undefined {
  if (links.some(link => link.index === index)) return wordSourceLinkAt(links, index, at)?.nodeId;
  const { run, docStarts, docLengths, starts, lengths } = alongBoth(doc, source, links);
  const pair = around(run, "stream", starts[index] + at * lengths[index]);
  if (!pair) return wordSourceLinkAt(links, index, at)?.nodeId;
  const [before, after] = pair;
  const target = before.doc + (starts[index] + at * lengths[index] - before.stream) / (after.stream - before.stream) * (after.doc - before.doc);
  // Of the blocks with words: an empty line is not where anything is printed.
  let nearest = -1;
  docStarts.forEach((start, block) => { if (docLengths[block] && (nearest < 0 || Math.abs(start - target) < Math.abs(docStarts[nearest] - target))) nearest = block; });
  return nearest < 0 ? undefined : doc[nearest].nodeId;
}

/**
 * The block of the document printed where the teacher clicks the original, `at` that share of the way down its `index`-th
 * block: the last of the document's blocks starting there before the point, else the first there; on a block none is found
 * in, as a formula on a line of its own, the one found in the nearest block, the next one where two are as near.
 */
export function wordSourceLinkAt(links: readonly WordSourceLink[], index: number, at: number): WordSourceLink | undefined {
  const here = links.filter(link => link.index === index).sort((a, b) => a.at - b.at);
  if (here.length) return [...here].reverse().find(link => link.at <= at + 1e-6) ?? here[0];
  let last: WordSourceLink | undefined, next: WordSourceLink | undefined;
  for (const link of links) {
    if (link.index < index && (!last || link.index > last.index || (link.index === last.index && link.at > last.at))) last = link;
    if (link.index > index && (!next || link.index < next.index || (link.index === next.index && link.at < next.at))) next = link;
  }
  if (!last || !next) return last ?? next;
  return next.index - index <= index - last.index ? next : last;
}
