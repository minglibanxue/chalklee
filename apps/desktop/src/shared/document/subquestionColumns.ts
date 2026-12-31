import { chalkLeeNumberKeepingStart } from "./numbering";
import { ANSWER_ROWS_EDGE_PT, ANSWER_ROW_PT, answerRowsHeightPt } from "./questionRoom";

/**
 * 小题排列: the parts of a question side by side in columns of one width, as (1)(2) on a row and (3)(4) under them, with
 * room to work each one out below it. A question that has its parts as subquestions keeps how many go to a row on their
 * list; one that has them written on in its stem is first made a group of subquestions, as it is saved: every word,
 * formula and picture stays, and the question keeps its id, number, score, tags and the like.
 */

type Block = { type: string; attrs?: Record<string, any>; content?: Block[]; text?: string; marks?: unknown[]; [key: string]: unknown };

export const SUBQUESTION_COLUMNS = [1, 2, 3, 4] as const;
export type SubquestionColumns = (typeof SUBQUESTION_COLUMNS)[number];
export const isSubquestionColumns = (value: unknown): value is SubquestionColumns => SUBQUESTION_COLUMNS.includes(value as SubquestionColumns);

const MARK = /[（(]\s*(\d{1,2})\s*[)）]|([①②③④⑤⑥⑦⑧⑨⑩])/g;
/** What the first part's mark follows inside a line: the end of a sentence, or a space. */
const AFTER_WORDS = /(?:^|[\s　:：;；,，。.．、?？!！)）])$/u;
/** A mark that names a part, a figure or a value where it stands: "由(1)", "如图 (1)", "f(2)", "(1)和(2)"; and "(1)的条件", "(1)可知". */
const NAMES_ONE = /[图题由据知第在从中式问见如和与及或A-Za-z]\s*$/u, NAMED = /^\s*(?:[、和与及或的中得知]|可[知得]|所示|小?[问题])/u;

type Place = { block: number; child: number; offset: number; length: number };
type Part = Block[];

const empty = (block: Block) => block.type === "paragraph" && !(block.content ?? []).some(node => node.type !== "text" && node.type !== "hardBreak" || node.type === "text" && /\S/.test(node.text ?? ""));
const partOf = (node: Block, type: string) => node.content?.find(child => child.type === type);

/** Rows of cells without lines, one part to a cell, are how parts were set side by side before: each cell gives its blocks. */
function withoutPartTables(blocks: readonly Block[]): Block[] {
  return blocks.flatMap(block => {
    if (block.type !== "table" || block.attrs?.borderless !== true) return [block];
    const cells = (block.content ?? []).flatMap(row => row.content ?? []).map(cell => cell.content ?? []).filter(cell => !cell.every(empty));
    const marked = cells.length > 1 && cells.every(cell => {
      const first = cell[0]?.content?.[0];
      return cell[0]?.type === "paragraph" && first?.type === "text" && /^\s*(?:[（(]\s*\d{1,2}\s*[)）]|[①-⑩])/.test(first.text ?? "");
    });
    return marked ? cells.flat() : [block];
  });
}

/** Where the parts numbered from 1 up begin, numbered (1)(2)(3) or, where there are none, ①②③. */
function partPlaces(blocks: readonly Block[]): Place[] {
  const found: { place: Place; value: number; circled: boolean; opens: boolean }[] = [];
  blocks.forEach((block, blockIndex) => {
    if (block.type !== "paragraph") return;
    let before = "";
    (block.content ?? []).forEach((node, child) => {
      if (node.type !== "text") { before = node.type === "hardBreak" ? "" : node.type === "mathInline" || node.type === "imageInline" ? ")" : before + "x"; return; }
      const text = node.text ?? "";
      for (const match of text.matchAll(MARK)) {
        const words = before + text.slice(0, match.index);
        if (NAMES_ONE.test(words) || NAMED.test(text.slice(match.index + match[0].length))) continue;
        found.push({ opens: AFTER_WORDS.test(words), value: match[1] ? Number(match[1]) : "①②③④⑤⑥⑦⑧⑨⑩".indexOf(match[2]) + 1, circled: !match[1],
          place: { block: blockIndex, child, offset: match.index, length: match[0].length } });
      }
      before += text;
    });
  });
  for (const circled of [false, true]) {
    const places: Place[] = [];
    // Once the first has opened, the next may stand right after an answer: "（1）7（2）11".
    for (const { place, value, circled: own, opens } of found) if (own === circled && value === places.length + 1 && (places.length || opens)) places.push(place);
    if (places.length > 1) return places;
  }
  return [];
}

const withoutId = ({ id: _id, ...attrs }: Record<string, any>) => attrs;

/** Keep the gaps removed from a piece so joining can restore the exact spaces and manual breaks. */
function cut(block: Block, from: Place | null, to: Place | undefined, solution: boolean) {
  const result: Block[] = [];
  block.content?.forEach((node, child) => {
    if (from && child < from.child || to && child > to.child) return;
    if (node.type !== "text") { if (!to || child < to.child) result.push(node); return; }
    const start = from && child === from.child ? from.offset + from.length : 0;
    const text = (node.text ?? "").slice(start, to && child === to.child ? to.offset : undefined);
    if (text) result.push({ ...node, text });
  });
  const trim = (side: "start" | "end") => {
    let gap = "";
    const left = side === "start";
    for (;;) {
      const at = left ? 0 : result.length - 1, node = result[at];
      if (node?.type !== "text" && node?.type !== "hardBreak") return gap;
      const text = node.type === "hardBreak" ? "\n" : node.text!;
      const kept = left ? text.trimStart() : text.trimEnd();
      gap = left ? gap + text.slice(0, text.length - kept.length) : text.slice(kept.length) + gap;
      if (!kept) { result.splice(at, 1); continue; }
      node.text = kept;
      return gap;
    }
  };
  // Whitespace before the first number belongs to that number, even on an otherwise empty line.
  let trailing = trim("end");
  const leading = trim("start"), last = result.at(-1);
  // Only punctuation immediately before another answer on the same line separates the two.
  if (solution && to && !trailing.includes("\n") && last?.type === "text") {
    const text = last.text!, kept = text.replace(/\s*[；;，,、]$/u, "");
    if (kept || result.length > 1) {
      trailing = text.slice(kept.length) + trailing;
      if (kept) last.text = kept;
      else result.pop();
    }
  }
  return { content: result, leading, trailing };
}

/** Enough to put the current words back on their original lines while editing, without caching the words. */
export type PartWriting = { kind: "part-number"; line: string; marker: string; before: string; after: string };

function partWriting(line: Block, { child, offset, length }: Place, before: string, after: string): PartWriting {
  const marker = line.content![child].text!.slice(offset, offset + length);
  return { kind: "part-number", line: line.attrs!.id, marker, before, after };
}

/** What stands before the first part, whether on its line, and each part without its mark; null where fewer than two are written. */
function readParts(source: readonly Block[], createId: () => string, { stem, rememberWriting }: { stem?: boolean; rememberWriting?: boolean }): { lead: Block[]; parts: Part[]; onLine: boolean } | null {
  const blocks = withoutPartTables(source), places = partPlaces(blocks);
  if (!places.length) return null;
  const lead: Block[] = [], parts: Part[] = places.map(() => []);
  blocks.forEach((block, index) => {
    const here = places.flatMap((place, part) => place.block === index ? [{ ...place, part }] : []);
    const current = places.filter(place => place.block < index).length - 1;
    if (!here.length) { (current < 0 ? lead : parts[current]).push(block); return; }
    let used = false, gap = "";
    const piece = (to: Block[], marker: Place | null, next?: Place) => {
      const { content, leading, trailing } = cut(block, marker, next, !stem);
      const before = gap;
      gap = trailing;
      if (!content.length) return;
      const { listType: _list, listStart: _start, firstLineIndentPt: _indent, firstLineIndentChars: _characters, ...attrs } = block.attrs ?? {};
      const line: Record<string, unknown> = { ...(to === lead ? block.attrs : attrs), id: used ? createId() : block.attrs?.id };
      if (marker && rememberWriting && block.attrs?.id) line.runtimeAuthoringSource = partWriting(block, marker, before, leading);
      to.push({ ...block, attrs: line, content });
      used = true;
    };
    piece(current < 0 ? lead : parts[current], null, here[0]);
    here.forEach((place, at) => piece(parts[place.part], place, here[at + 1]));
  });
  for (const list of [lead, ...parts]) while (list.length && empty(list.at(-1)!)) list.pop();
  // Keep the line carrying just the number, even when the teacher wrote the words below it.
  places.forEach((place, index) => {
    const keepLine = parts[index].length ? rememberWriting : stem;
    if (!keepLine) return;
    const { block, child, offset, length } = place;
    const line = blocks[block], words = line.content?.[child]?.text;
    if (line.content?.length === 1 && words?.trim().length === length) {
      const attrs = { ...line.attrs };
      if (rememberWriting && attrs.id) attrs.runtimeAuthoringSource = partWriting(line, place, words.slice(0, offset), words.slice(offset + length));
      parts[index].unshift({ ...line, attrs, content: [] });
    }
  });
  while (lead.length && empty(lead[0])) lead.shift();
  const first = places[0], before = blocks[first.block].content!.slice(0, first.child);
  return { lead, parts, onLine: lead.length === 1 && blocks.slice(0, first.block).every(empty) && !before.some(node => node.type === "hardBreak") };
}

const isRows = (block: Block) => block.type === "answerLines";
const writtenOn = (block: Block): boolean => block.type === "text" ? /\S/.test(block.text ?? "") : (block.content ?? []).some(child => child.type !== "text" && child.type !== "answerLine" || writtenOn(child));
const isPicture = (block: Block) => block.type === "image" || block.type === "graphic";

/** The widest a stem may be, in ems, to share its line with the first row: “计算：”, “解下列方程：”, not a story. */
const STEM_ON_ROW_EM = 14;
/** The most of the width such a stem may take, and the space after it, as question-regions.css sets it. */
export const SUBQUESTION_STEM_SHARE = .4;
export const SUBQUESTION_STEM_GAP_PT = 4;

/** Whether a saved group's stem is one short line of words, which the first row of subquestions can go on after. */
function stemIsShort(group: Block): boolean {
  const blocks = partOf(group, "questionMaterial")?.content ?? [], line = blocks[0]?.content ?? [];
  if (blocks.length !== 1 || blocks[0].type !== "paragraph" || empty(blocks[0]) || line.some(node => node.type !== "text" && node.type !== "mathInline")) return false;
  const em = line.reduce((sum, node) => sum + (node.type === "text" ? [...node.text ?? ""].reduce((width, character) => width + (character >= "\u2e80" ? 1 : .5), 0)
    : String(node.attrs?.latex ?? "").replace(/\\[a-zA-Z]+/g, "x").replace(/[{}^_\s]/g, "").length * .55), 0);
  return em <= STEM_ON_ROW_EM;
}

/** Whether 分成小题 can split the numbered text of this stem. */
export function canSplitQuestionParts(question: unknown): boolean {
  return splitParts(question as Block, () => "") !== null;
}

function splitParts(question: Block, createId: () => string, rememberWriting = false) {
  if (question?.type !== "question" || question.attrs?.sourceBlankId || partOf(question, "optionGroup")?.content?.length) return null;
  const stem = partOf(question, "questionStem");
  if (!stem?.content?.length) return null;
  // Room the paper gives on screen is not the question's: the paper gives each part its own.
  const blocks = stem.content.filter(block => !(isRows(block) && block.attrs?.runtimeAuto != null));
  const rows = (question.content ?? []).filter(block => isRows(block) && block.attrs?.runtimeAuto == null), pictures: Block[] = [];
  while (blocks.length && (isRows(blocks.at(-1)!) || empty(blocks.at(-1)!))) { const last = blocks.pop()!; if (isRows(last)) rows.unshift(last); }
  // A picture under the last part is the whole question's.
  while (blocks.length && isPicture(blocks.at(-1)!)) pictures.unshift(blocks.pop()!);
  const read = readParts(blocks, createId, { stem: true, rememberWriting });
  return read && read.parts.every(part => part.length) ? { ...read, lead: [...read.lead, ...pictures], rows } : null;
}

/**
 * The saved question as a group of its parts, `columns` to a row; null when its stem does not write two parts or more.
 * An answer or analysis that goes through the same parts is shared among them, any other stays the whole question's. The
 * room under the question is shared among the rows of parts.
 */
export function splitQuestionParts(question: unknown, columns: SubquestionColumns, createId: () => string, { rememberWriting = false } = {}): Block | null {
  const source = question as Block, split = splitParts(source, createId, rememberWriting);
  if (!split) return null;
  const { lead, parts, rows, onLine } = split, lines = Math.ceil(parts.length / columns);
  const { roomPt, answerSpace, sourceBlankId: _blank, number, ...attrs } = source.attrs ?? {};
  // The student's paper would otherwise leave what the solved one does under the question, besides that of its parts.
  if (attrs.solvedRoomPt != null) attrs.roomPt = 0;
  const own = typeof roomPt === "number" && roomPt > 0 ? Math.round(roomPt / lines * 2) / 2 : roomPt === 0 ? 0 : null;
  const written = rows.some(writtenOn);
  const shareRows = (part: number): Block[] => {
    if (written) return part === parts.length - 1 ? rows : [];
    return rows.slice(0, 1).map(block => {
      const total = rows.reduce((height, each) => height + answerRowsHeightPt(each.content?.length ?? 0, each.attrs?.spacingPt), 0);
      const spacing = Number(block.attrs?.spacingPt) || ANSWER_ROW_PT, count = Math.max(2, Math.round((total / lines - ANSWER_ROWS_EDGE_PT) / spacing));
      return { type: "answerLines", attrs: { ...withoutId(block.attrs ?? {}), id: createId() }, content: Array.from({ length: count }, () => ({ type: "answerLine", attrs: { id: createId() } })) };
    });
  };
  const regions = ["questionAnswer", "questionAnalysis"].map(type => {
    const region = partOf(source, type), read = region && readParts(region.content ?? [], createId, { rememberWriting });
    const shared = read && read.parts.length === parts.length && !read.lead.length && read.parts.every(part => part.length) ? read.parts : null;
    return { type, region, shared };
  });
  const subquestions = parts.map((content, part): Block => ({
    type: "question",
    attrs: { id: createId(), number: { mode: "auto" }, ...(own === null ? {} : { roomPt: own }), ...(answerSpace == null ? {} : { answerSpace }) },
    content: [
      { type: "questionStem", attrs: { id: createId() }, content: [...content, ...shareRows(part)] },
      ...regions.flatMap(({ type, region, shared }) => shared ? [{ type, attrs: { ...withoutId(region!.attrs ?? {}), id: createId() }, content: shared[part] }] : [])
    ]
  }));
  const plainNumber = !number || number.mode === "continue" ? chalkLeeNumberKeepingStart({ mode: "auto" }, number) : number;
  const group: Block = {
    type: "questionGroup",
    attrs: { ...attrs, number: plainNumber },
    content: [
      { type: "questionMaterial", attrs: { ...withoutId(partOf(source, "questionStem")!.attrs ?? {}), id: partOf(source, "questionStem")!.attrs?.id ?? createId() },
        content: lead.length ? lead : [{ type: "paragraph", attrs: { id: createId() } }] },
      { type: "subQuestionList", attrs: { id: createId(), ...(columns > 1 ? { columns } : {}) }, content: subquestions },
      ...regions.flatMap(({ region, shared }) => region && !shared ? [region] : [])
    ]
  };
  // “计算：（1）…（2）…” was written on one line, and stays on one.
  if (onLine && stemIsShort(group)) partOf(group, "subQuestionList")!.attrs!.besideStem = true;
  return group;
}

/**
 * How many subquestions go to a row in a saved question whose parts can be arranged; null where there is nothing to
 * arrange: fewer than two, options they share (matching sets them beside its own list), or blanks of a passage.
 */
export function groupSubquestionColumns(group: unknown): SubquestionColumns | null {
  const node = group as Block, list = node?.type === "questionGroup" ? partOf(node, "subQuestionList") : undefined;
  if (!list || (list.content?.filter(child => child.type === "question").length ?? 0) < 2 || partOf(node, "optionGroup")?.content?.length || list.content!.some(part => part.attrs?.sourceBlankId)) return null;
  return isSubquestionColumns(list.attrs?.columns) ? list.attrs!.columns : 1;
}

/**
 * Whether the first row of a saved question's subquestions, set side by side, goes on the line of its stem; null where
 * it cannot: they stand one under another, or the stem is not one short line of words.
 */
export function groupSubquestionsBesideStem(group: unknown): boolean | null {
  const columns = groupSubquestionColumns(group);
  if (columns === null || columns === 1 || !stemIsShort(group as Block) || partOf(group as Block, "subQuestionList")?.content?.some(item => item.type === "questionMaterial")) return null;
  return partOf(group as Block, "subQuestionList")!.attrs?.besideStem === true;
}

/**
 * Sets how many subquestions of a saved question go to a row, its parts made subquestions first, and where it is given
 * whether the first row goes on the stem's line; null where it cannot.
 */
export function arrangedSubquestions(question: unknown, columns: SubquestionColumns, createId: () => string, besideStem?: boolean): Block | null {
  const source = question as Block;
  const group = source.type === "question" ? splitQuestionParts(source, columns, createId) : source;
  if (!group || groupSubquestionColumns(group) === null) return null;
  return { ...group, content: group.content!.map(part => {
    if (part.type !== "subQuestionList") return part;
    const { columns: _columns, besideStem: now, ...attrs } = part.attrs ?? {};
    return { ...part, attrs: { ...attrs, ...(columns > 1 ? { columns } : {}), ...(besideStem ?? now ? { besideStem: true } : {}) } };
  }) };
}

/** Space between two subquestions side by side, as question-regions.css sets it. */
export const SUBQUESTION_GAP_PT = 16;

/**
 * Whether a paragraph this wide reads well in a narrow column, one of three or four to a row: on one line, or on two or
 * three. A little over one line leaves a mark or a word alone on the next, and more than three are too many. Two to a
 * row hold however long they run.
 */
export const subquestionLineFits = (line: number, room: number) => line <= room || line >= room * 1.3 && line <= room * 3;

/**
 * What a subquestion takes: its widest formula or picture, and how long each of its paragraphs would be on one line;
 * `fills` where it holds a table or options, which take the width they are given.
 */
export type SubquestionWidths = { whole: number; lines: readonly number[]; fills?: boolean; startsRow?: boolean };

/** The least a column may be of what each would have in columns of one width: under a narrower one there is no room to work. */
const NARROWEST_SHARE = .6;

/**
 * How wide each column is where `items` go `columns` to a row this wide, `beside` of each taken by the number: of one
 * width where that holds them all; else each as wide as what stands in it with the same space after every one, as they
 * would be written on a line; null where neither does, for a formula or a picture too wide, words that would run on, or a column
 * left too narrow. `below` are the columns under the stem: on its line, nothing may take more lines than there.
 */
export function subquestionColumnWidths(items: readonly SubquestionWidths[], columns: number, width: number, gap: number, beside: number, below?: readonly number[]): { widths: number[]; even: boolean } | null {
  const free = width - gap * (columns - 1), share = free / columns, room = share - beside;
  const runsOn = (line: number, index: number) => below !== undefined && Math.ceil(line / room) > Math.ceil(line / (below[index % columns] - beside));
  if (items.every(({ whole, lines }, index) => whole <= room && lines.every(line => (columns <= 2 || subquestionLineFits(line, room)) && !runsOn(line, index)))) return { widths: Array(columns).fill(share), even: true };
  if (items.some(({ fills }) => fills)) return null;
  const own = Array<number>(columns).fill(beside);
  let column = 0;
  for (const { whole, lines, startsRow } of items) {
    if (startsRow) column = 0;
    own[column] = Math.max(own[column], beside + Math.max(whole, ...lines));
    column = (column + 1) % columns;
  }
  const over = free - own.reduce((sum, each) => sum + each, 0), widths = own.map(each => each + over / columns);
  return over >= 0 && Math.min(...widths) >= share * NARROWEST_SHARE ? { widths, even: false } : null;
}

type SubquestionMeasure = { text(words: string): number; math(latex: string): number };

/**
 * How a saved group's subquestions stand on a line this wide, by the paper's own rule: how wide each column of a row is,
 * fewer than were asked for where they do not fit, and `stemPt`, the width of the stem where the first row goes on its
 * line, or 0 where it has a line of its own. `besidePt` is what the number takes of each column, `numberPt` what the
 * group's own does before its stem.
 */
export function subquestionLayoutWithin(group: unknown, widthPt: number, besidePt: number, numberPt: number, measure: SubquestionMeasure): { widthsPt: number[]; stemPt: number } {
  const node = group as Block, list = partOf(node, "subQuestionList");
  const items = (list?.content ?? []).flatMap((part, index, parts) => part.type === "question"
    ? [{ ...subquestionWidths(part, measure), startsRow: parts[index - 1]?.type === "questionMaterial" }] : []);
  let columns = isSubquestionColumns(list?.attrs?.columns) ? list!.attrs!.columns as number : 1;
  let layout: { widths: number[] } | null = null;
  for (; columns > 1; columns--) if ((layout = subquestionColumnWidths(items, columns, widthPt, SUBQUESTION_GAP_PT, besidePt))) break;
  if (!layout) return { widthsPt: [widthPt], stemPt: 0 };
  if (groupSubquestionsBesideStem(node)) {
    const stem = numberPt + subquestionWidths(partOf(node, "questionMaterial")!, measure).lines[0];
    const beside = stem <= widthPt * SUBQUESTION_STEM_SHARE && subquestionColumnWidths(items, columns, widthPt - stem - SUBQUESTION_STEM_GAP_PT, SUBQUESTION_GAP_PT, besidePt, layout.widths);
    if (beside) return { widthsPt: beside.widths, stemPt: stem };
  }
  return { widthsPt: layout.widths, stemPt: 0 };
}

function subquestionWidths(node: Block, measure: SubquestionMeasure): SubquestionWidths {
  let whole = 0, fills = false;
  const lines: number[] = [];
  const visit = (block: Block): number => {
    if (block.type === "questionAnswer" || block.type === "questionAnalysis") return 0;
    if (block.type === "table" || block.type === "optionGroup") { fills = true; return 0; }
    if (block.type === "text") return measure.text(block.text ?? "");
    if (block.type === "blank") return block.attrs?.shape ? measure.text("□") * 1.4 : Number(block.attrs?.widthPt) || 60;
    const own = block.type === "image" || block.type === "imageInline" ? Number(block.attrs?.widthPt) || 0
      : block.type === "mathInline" || block.type === "mathBlock" ? measure.math(String(block.attrs?.latex ?? "")) : 0;
    whole = Math.max(whole, own);
    const line = (block.content ?? []).reduce((sum, child) => sum + visit(child), 0);
    if (block.type !== "paragraph") return block.type === "mathInline" ? own : line;
    lines.push(line);
    return 0;
  };
  visit(node);
  return { whole, lines, fills };
}

/** `items` of a list set `columns` to a row, row by row. */
export function subquestionRows<T>(items: readonly T[], columns: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / columns) }, (_, row) => items.slice(row * columns, (row + 1) * columns));
}

/** A full-width passage ends a row, even when the last column was empty. */
export function subquestionRuns<T>(items: readonly T[], material: (item: T) => boolean): (T[] | T)[] {
  const runs: (T[] | T)[] = [];
  let questions: T[] = [];
  for (const item of items) {
    if (!material(item)) questions.push(item);
    else {
      if (questions.length) runs.push(questions);
      runs.push(item);
      questions = [];
    }
  }
  if (questions.length) runs.push(questions);
  return runs;
}
