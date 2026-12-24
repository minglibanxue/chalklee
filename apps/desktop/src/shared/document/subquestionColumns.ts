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

/** The inline nodes from one place in a paragraph to another, with no spaces or line breaks left at either end. */
function cut(block: Block, from: { child: number; offset: number }, to: { child: number; offset: number } | null): Block[] {
  const content = block.content ?? [], result: Block[] = [];
  content.forEach((node, child) => {
    if (child < from.child || to && child > to.child) return;
    const start = child === from.child ? from.offset : 0;
    if (node.type !== "text") { if (!to || child < to.child) result.push(node); return; }
    const text = (node.text ?? "").slice(start, to && child === to.child ? to.offset : undefined);
    if (text) result.push({ ...node, text });
  });
  const trim = (side: "start" | "end") => {
    for (;;) {
      const at = side === "start" ? 0 : result.length - 1, node = result[at];
      if (node?.type === "hardBreak") { result.splice(at, 1); continue; }
      if (node?.type !== "text") return;
      const text = (side === "start" ? node.text!.replace(/^[\s　]+/u, "") : node.text!.replace(/[\s　]+$/u, ""));
      if (!text) { result.splice(at, 1); continue; }
      result[at] = { ...node, text };
      return;
    }
  };
  trim("start"); trim("end");
  return result;
}

/** What stands before the first part and each part without its mark; null where fewer than two are written. */
function readParts(source: readonly Block[], createId: () => string): { lead: Block[]; parts: Part[] } | null {
  const blocks = withoutPartTables(source), places = partPlaces(blocks);
  if (!places.length) return null;
  const lead: Block[] = [], parts: Part[] = places.map(() => []);
  blocks.forEach((block, index) => {
    const here = places.flatMap((place, part) => place.block === index ? [{ ...place, part }] : []);
    const current = places.filter(place => place.block < index).length - 1;
    if (!here.length) { (current < 0 ? lead : parts[current]).push(block); return; }
    let used = false;
    const piece = (content: Block[], to: Block[]) => {
      if (!content.length) return;
      const { listType: _list, listStart: _start, firstLineIndentPt: _indent, firstLineIndentChars: _characters, ...attrs } = block.attrs ?? {};
      to.push({ ...block, attrs: { ...(to === lead ? block.attrs : attrs), id: used ? createId() : block.attrs?.id }, content });
      used = true;
    };
    piece(cut(block, { child: 0, offset: 0 }, here[0]), current < 0 ? lead : parts[current]);
    here.forEach((place, at) => piece(cut(block, { child: place.child, offset: place.offset + place.length }, here[at + 1] ?? null), parts[place.part]));
  });
  for (const list of [lead, ...parts]) while (list.length && empty(list.at(-1)!)) list.pop();
  while (lead.length && empty(lead[0])) lead.shift();
  return { lead, parts };
}

/** An answer without the mark that set it off from the next one: "3；（2）". */
function withoutSeparator(part: Part): Part {
  const last = part.at(-1)!, end = last.content?.at(-1);
  if (last.type !== "paragraph" || end?.type !== "text") return part;
  const text = end.text!.replace(/\s*[；;，,、]$/u, "");
  if (text === end.text || !text && last.content!.length === 1) return part;
  return [...part.slice(0, -1), { ...last, content: [...last.content!.slice(0, -1), ...(text ? [{ ...end, text }] : [])] }];
}

const isRows = (block: Block) => block.type === "answerLines";
const writtenOn = (block: Block): boolean => block.type === "text" ? /\S/.test(block.text ?? "") : (block.content ?? []).some(child => child.type !== "text" && child.type !== "answerLine" || writtenOn(child));
const isPicture = (block: Block) => block.type === "image" || block.type === "graphic";

/** Whether 小题排列 can make subquestions of what a saved question says. */
export function canSplitQuestionParts(question: unknown): boolean {
  return splitParts(question as Block, () => "") !== null;
}

function splitParts(question: Block, createId: () => string) {
  if (question?.type !== "question" || question.attrs?.sourceBlankId || partOf(question, "optionGroup")?.content?.length) return null;
  const stem = partOf(question, "questionStem");
  if (!stem?.content?.length) return null;
  // Room the paper gives on screen is not the question's: the paper gives each part its own.
  const blocks = stem.content.filter(block => !(isRows(block) && block.attrs?.runtimeAuto != null));
  const rows: Block[] = [], pictures: Block[] = [];
  while (blocks.length && (isRows(blocks.at(-1)!) || empty(blocks.at(-1)!))) { const last = blocks.pop()!; if (isRows(last)) rows.unshift(last); }
  // A picture under the last part is the whole question's.
  while (blocks.length && isPicture(blocks.at(-1)!)) pictures.unshift(blocks.pop()!);
  const read = readParts(blocks, createId);
  return read && read.parts.every(part => part.length) ? { ...read, lead: [...read.lead, ...pictures], rows } : null;
}

/**
 * The saved question as a group of its parts, `columns` to a row; null when its stem does not write two parts or more.
 * An answer or analysis that goes through the same parts is shared among them, any other stays the whole question's. The
 * room under the question is shared among the rows of parts.
 */
export function splitQuestionParts(question: unknown, columns: SubquestionColumns, createId: () => string): Block | null {
  const source = question as Block, split = splitParts(source, createId);
  if (!split) return null;
  const { lead, parts, rows } = split, lines = Math.ceil(parts.length / columns);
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
    const region = partOf(source, type), read = region && readParts(region.content ?? [], createId);
    const shared = read && read.parts.length === parts.length && !read.lead.length && read.parts.every(part => part.length) ? read.parts.map(withoutSeparator) : null;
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
  return {
    type: "questionGroup",
    attrs: { ...attrs, number: plainNumber },
    content: [
      { type: "questionMaterial", attrs: { ...withoutId(partOf(source, "questionStem")!.attrs ?? {}), id: partOf(source, "questionStem")!.attrs?.id ?? createId() },
        content: lead.length ? lead : [{ type: "paragraph", attrs: { id: createId() } }] },
      { type: "subQuestionList", attrs: { id: createId(), ...(columns > 1 ? { columns } : {}) }, content: subquestions },
      ...regions.flatMap(({ region, shared }) => region && !shared ? [region] : [])
    ]
  };
}

/**
 * How many subquestions go to a row in a saved question whose parts can be arranged; null where there is nothing to
 * arrange: fewer than two, options they share (matching sets them beside its own list), or blanks of a passage.
 */
export function groupSubquestionColumns(group: unknown): SubquestionColumns | null {
  const node = group as Block, list = node?.type === "questionGroup" ? partOf(node, "subQuestionList") : undefined;
  if (!list || (list.content?.length ?? 0) < 2 || partOf(node, "optionGroup")?.content?.length || list.content!.some(part => part.attrs?.sourceBlankId)) return null;
  return isSubquestionColumns(list.attrs?.columns) ? list.attrs!.columns : 1;
}

/** Sets how many subquestions of a saved question go to a row, its parts made subquestions first; null where it cannot. */
export function arrangedSubquestions(question: unknown, columns: SubquestionColumns, createId: () => string): Block | null {
  const source = question as Block;
  if (source.type === "question") return splitQuestionParts(source, columns, createId);
  if (groupSubquestionColumns(source) === null) return null;
  return { ...source, content: source.content!.map(part => {
    if (part.type !== "subQuestionList") return part;
    const { columns: _columns, ...attrs } = part.attrs ?? {};
    return { ...part, attrs: columns > 1 ? { ...attrs, columns } : attrs };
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
 * How many subquestions of a saved list go to a row this wide, by the paper's own rule: fewer than were asked for
 * where a formula or a picture is wider than its column, or words would run on in a narrow one. `besidePt` is what the
 * number takes of each column.
 */
export function subquestionColumnsWithin(list: unknown, widthPt: number, besidePt: number, measure: { text(words: string): number; math(latex: string): number }): number {
  const node = list as Block, wanted = isSubquestionColumns(node.attrs?.columns) ? node.attrs!.columns as number : 1;
  if (wanted === 1) return 1;
  let whole = 0;
  const lines: number[] = [];
  const visit = (block: Block): number => {
    if (block.type === "table" || block.type === "optionGroup" || block.type === "questionAnswer" || block.type === "questionAnalysis") return 0;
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
  let columns = wanted;
  for (; columns > 1; columns--) {
    const room = (widthPt - SUBQUESTION_GAP_PT * (columns - 1)) / columns - besidePt;
    if (whole <= room && (columns === 2 || lines.every(line => subquestionLineFits(line, room)))) break;
  }
  return columns;
}

/** `items` of a list set `columns` to a row, row by row. */
export function subquestionRows<T>(items: readonly T[], columns: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / columns) }, (_, row) => items.slice(row * columns, (row + 1) * columns));
}
