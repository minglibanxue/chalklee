import type { ChalkLeeDocument, ChalkLeeKnowledgeMark } from "@chalklee/format";
import { knowledgeColumnContent, knowledgeKindOf, knowledgeMarkOf, knowledgeRanges, knowledgeReadingOrder, knowledgeTitleWords } from "./knowledge";
import { isQuestionContextTag, nodeText, questionGradeLabel, questionTagContext } from "./search";

/**
 * Knowledge marked on a document's blocks (`attrs.knowledge`, read once `metadata.knowledgeMarked` is set): the
 * outline ChalkLee AI or an AI app reads to mark it, and the marks written, changed and put back.
 */

type JsonNode = { type?: string; text?: string; attrs?: Record<string, any>; content?: JsonNode[] };

/** What counts as knowledge, told alike to ChalkLee AI and to an AI app outside ChalkLee. */
export const KNOWLEDGE_KINDS = "考点讲解、定义定理、公式规律、方法技巧、解题模型、易错提醒，例题之间或之后的“小结”“方法总结”“归纳”，语言学科的词汇表、短语表（只是一张表格也算）、重点句型、语法讲解、写作方法和范文、文化常识等";
export const KNOWLEDGE_GROUPING = "按文档自己的分节分条，一条讲一个考点或方法：从讲它的标题开始，连同下面的段落、框、表格、图，以及“方法提炼”“大招”“注意”“归纳”这类属于它的小标题，到下一个同级或更高级的标题为止；标题下面的几个小标题各讲一个考点时（如“一、动词”下面的“1. 动词时态”“2. 非谓语动词”），按小标题分条；一节里没有再用标题分开的讲解算一条，不按段落拆开；只有没有标题的长段讲解才按考点分开";
/** When a piece of knowledge is given a name of its own, told alike to ChalkLee AI and to an AI app. */
export const KNOWLEDGE_NAMING = "只有标题已点明具体讲什么（如“考点3｜不等式的性质”“现在完成时”）才不用写；标题是“知识要点和基本方法”“要点梳理”“方法提炼”“第一部分”这类放在哪一讲都成立的话、在文档里重复出现，或没有标题时，一定要写";
export const KNOWLEDGE_EXCLUDED = "文档标题、姓名班级栏、目录、学习目标、单元导航；试卷的大题标题和作答说明（如“一、选择题”“本大题共…”）；练习、例题、答案的标题（如“课后作业”“例题精讲”“参考答案”）；只是引出下面题目的一句话；课文原文、阅读材料、题目的一部分和题目的答案解析";

const isQuestion = (node: JsonNode) => node.type === "question" || node.type === "questionGroup";
const holdsQuestion = (node: JsonNode): boolean => isQuestion(node) || (node.content ?? []).some(holdsQuestion);
const holdsPicture = (node: JsonNode): boolean => ["image", "imageInline", "graphic"].includes(node.type ?? "") || (node.content ?? []).some(holdsPicture);
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const clip = (text: string, length: number) => text.length > length ? `${text.slice(0, length)}…` : text;

export type KnowledgeBlockKind = "heading" | "paragraph" | "box" | "question" | "other";

/** A piece of knowledge to mark: its first and last top-level block, with what it teaches when that is said. */
export interface KnowledgeMarkItem { id: string; lastBlockId: string; title?: string; tags?: string[] }

/** A document's top-level blocks as a model reads them: one line each, `b12 H2 考点一……`; questions in a row share one. */
export interface KnowledgeOutline {
  /** The lines, cut into parts no longer than the budget, each starting at a heading where one is near. */
  parts: string[];
  /** Each top-level block by its label, `b12`. */
  labels: ReadonlyMap<string, number>;
  /** Each top-level block in order; a heading with its level and words, a box with its title. */
  blocks: ReadonlyArray<{ id: string; kind: KnowledgeBlockKind; level?: number; words?: string }>;
  /** The knowledge points the document's questions are tagged with, most used first. */
  documentTags: string[];
}

/** About eight thousand tokens a part: a long book is read in several requests, a handout in one. */
export const KNOWLEDGE_OUTLINE_PART = 24_000;

export function knowledgeOutline(document: Pick<ChalkLeeDocument, "content">, budget = KNOWLEDGE_OUTLINE_PART, selected?: ReadonlySet<string>): KnowledgeOutline {
  const nodes = document.content.content as unknown as JsonNode[];
  const lines: Array<{ text: string; heading: boolean }> = [];
  const labels = new Map<string, number>();
  const blocks: Array<{ id: string; kind: KnowledgeBlockKind; level?: number; words?: string }> = [];
  const documentCounts = new Map<string, number>();
  let questions: { label: string; count: number; tags: Map<string, number> } | null = null;
  const flush = () => {
    if (!questions) return;
    const tags = [...questions.tags].sort((left, right) => right[1] - left[1]).slice(0, 4).map(([tag]) => tag);
    lines.push({ text: `${questions.label} Q×${questions.count}${tags.length ? ` [${tags.join("、")}]` : ""}`, heading: false });
    questions = null;
  };
  const countTags = (node: JsonNode, into: Map<string, number>) => {
    if (isQuestion(node)) {
      for (const tag of new Set<unknown>(Array.isArray(node.attrs?.tags) ? node.attrs!.tags : [])) {
        if (typeof tag === "string" && tag && (!selected || selected.has(tag)) && !isQuestionContextTag(tag)) into.set(tag, (into.get(tag) ?? 0) + 1);
      }
      return;
    }
    node.content?.forEach(child => countTags(child, into));
  };
  nodes.forEach((node, index) => {
    const label = `b${index + 1}`;
    const id = String(node.attrs?.id ?? "");
    labels.set(label, index);
    if (holdsQuestion(node)) {
      blocks.push({ id, kind: "question" });
      countTags(node, documentCounts);
      if (!questions) questions = { label, count: 0, tags: new Map() };
      questions.count++;
      countTags(node, questions.tags);
      return;
    }
    flush();
    const text = oneLine(nodeText(node));
    const picture = holdsPicture(node) ? " [图]" : "";
    switch (node.type) {
      case "heading": {
        const level = Math.max(1, Math.min(6, Number(node.attrs?.level) || 1));
        blocks.push({ id, kind: "heading", level, words: text });
        lines.push({ text: `${label} H${level} ${clip(text, 80)}`, heading: true });
        return;
      }
      case "paragraph":
        blocks.push({ id, kind: "paragraph" });
        if (text || picture) lines.push({ text: `${label} P ${clip(text, 60)}${picture}`, heading: false });
        return;
      case "box": {
        const title = typeof node.attrs?.label === "string" ? oneLine(node.attrs.label) : "";
        blocks.push({ id, kind: "box", ...(title ? { words: title } : {}) });
        lines.push({ text: `${label} BOX${title ? `[${clip(title, 20)}]` : ""} ${clip(text, 60)}${picture}`, heading: false });
        return;
      }
      case "table": blocks.push({ id, kind: "other" }); lines.push({ text: `${label} TABLE ${clip(text, 50)}`, heading: false }); return;
      case "image": case "graphic": blocks.push({ id, kind: "other" }); lines.push({ text: `${label} IMG`, heading: false }); return;
      case "blockMath": blocks.push({ id, kind: "other" }); lines.push({ text: `${label} MATH ${clip(text, 40)}`, heading: false }); return;
      default: blocks.push({ id, kind: "other" });
    }
  });
  flush();
  const parts: string[] = [];
  let part: typeof lines = [], size = 0;
  for (const line of lines) {
    if (part.length && size + line.text.length + 1 > budget) {
      // A part ends before its last heading when that keeps most of it, so a 考点 is read whole.
      const cut = part.findLastIndex(entry => entry.heading);
      const keep = cut > part.length / 2 ? cut : part.length;
      parts.push(part.slice(0, keep).map(entry => entry.text).join("\n"));
      part = part.slice(keep);
      size = part.reduce((total, entry) => total + entry.text.length + 1, 0);
    }
    part.push(line);
    size += line.text.length + 1;
  }
  if (part.length) parts.push(part.map(entry => entry.text).join("\n"));
  const documentTags = [...documentCounts].sort((left, right) => right[1] - left[1]).map(([tag]) => tag);
  return { parts, labels, blocks, documentTags };
}

/**
 * The pieces a reply names, as they can be marked: a start that is a heading, paragraph or box, running to its end or
 * to just before the first question; later ones overlapping an earlier one are left out. A table, picture or formula
 * named as the start begins with what leads into it, and a piece left unnamed under a heading the document repeats, as
 * each lecture's “一、知识要点和基本方法”, is named for the section it is in.
 */
export function knowledgeItemsFrom(outline: KnowledgeOutline, reply: unknown, allowedTags: ReadonlySet<string> | null, strict = false): KnowledgeMarkItem[] {
  const list = (reply as { knowledge?: unknown } | null)?.knowledge;
  if (!Array.isArray(list)) throw new Error("回复中没有 knowledge 列表。");
  // Named by labels in a model's reply, by block ids from an AI app reading the document's outline.
  const lookup = strict ? new Map(outline.blocks.map((block, index) => [block.id, index])) : outline.labels;
  const found: Array<KnowledgeMarkItem & { from: number; to: number }> = [];
  const startable = (index: number) => ["heading", "paragraph", "box"].includes(outline.blocks[index].kind);
  // A vocabulary table named alone starts at its heading: back over the paragraphs before it, never into a question,
  // a box or a piece already found.
  const leadInto = (index: number) => {
    let at = index;
    while (at > 0) {
      const before = outline.blocks[at - 1];
      if (before.kind === "question" || before.kind === "box" || found.some(item => at - 1 >= item.from && at - 1 <= item.to)) break;
      at--;
      if (before.kind === "heading") break;
    }
    return startable(at) ? at : undefined;
  };
  for (const entry of list) {
    const value = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    const named = lookup.get(String(value.start ?? ""));
    const from = named === undefined ? undefined : startable(named) ? named : outline.blocks[named].kind === "other" ? leadInto(named) : undefined;
    if (from === undefined) {
      if (strict) throw new Error(`知识的 start「${String(value.start ?? "")}」须是正文顶层的标题、段落或不含题目的框，id 来自 document_outline。`);
      continue;
    }
    if (strict && value.end !== undefined && !lookup.has(String(value.end))) throw new Error(`知识的 end「${String(value.end)}」不是正文顶层内容的 id。`);
    let to = lookup.get(String(value.end ?? value.start)) ?? from;
    if (to < from) to = from;
    for (let index = from + 1; index <= to; index++) if (outline.blocks[index].kind === "question") { to = index - 1; break; }
    // A heading leads into what follows it: one at the end, as “二、例题精讲” before the examples, is not part of it.
    while (to > from && outline.blocks[to].kind === "heading") to--;
    const title = typeof value.title === "string" ? oneLine(value.title).slice(0, 40) : "";
    const tags = Array.isArray(value.points) ? [...new Set(value.points.filter((tag): tag is string => typeof tag === "string").map(tag => tag.trim()))]
      .filter(tag => tag && tag.length <= 20 && (!allowedTags || allowedTags.has(tag)) && !isQuestionContextTag(tag)).slice(0, 3) : [];
    found.push({ id: outline.blocks[from].id, lastBlockId: outline.blocks[to].id, from, to,
      ...(title && title !== "null" ? { title } : {}), ...(tags.length ? { tags } : {}) });
  }
  found.sort((left, right) => left.from - right.from || right.to - left.to);
  const kept: typeof found = [];
  for (const item of found) if (!kept.length || item.from > kept[kept.length - 1].to) kept.push(item);
  const sectionNames = repeatedTitleNames(outline);
  return kept.filter(item => item.id && item.lastBlockId).map(({ from, to: _to, ...item }) => item.title || !sectionNames.has(from) ? item : { ...item, title: sectionNames.get(from)! });
}

/**
 * For each heading or box whose words the document repeats, the name of the section it is in: the nearest heading above
 * it, at a higher level, that the document does not repeat, without its numbering (“第一讲 找规律填图形” → “找规律填图形”).
 */
function repeatedTitleNames(outline: KnowledgeOutline): Map<number, string> {
  const wordsAt = (index: number) => {
    const words = outline.blocks[index].words;
    return words ? knowledgeTitleWords(words) : "";
  };
  const counts = new Map<string, number>();
  outline.blocks.forEach((_block, index) => {
    const words = wordsAt(index);
    if (words) counts.set(words, (counts.get(words) ?? 0) + 1);
  });
  const repeated = (index: number) => (counts.get(wordsAt(index)) ?? 0) > 1;
  const names = new Map<number, string>();
  outline.blocks.forEach((block, index) => {
    if (!wordsAt(index) || !repeated(index)) return;
    let level = block.kind === "heading" ? block.level ?? 1 : 7;
    for (let at = index - 1; at >= 0; at--) {
      const above = outline.blocks[at];
      if (above.kind !== "heading" || (above.level ?? 1) >= level) continue;
      if (!repeated(at) && wordsAt(at)) { names.set(index, wordsAt(at).slice(0, 40)); return; }
      level = above.level ?? 1;
    }
  });
  return names;
}

/** Whether a document's knowledge is marked, and each mark by the id of the block it is on. */
export interface KnowledgeMarkState { marked: boolean; marks: Record<string, ChalkLeeKnowledgeMark> }

export function knowledgeMarkState(document: Pick<ChalkLeeDocument, "content" | "metadata">): KnowledgeMarkState {
  const marks: Record<string, ChalkLeeKnowledgeMark> = {};
  const read = (node: JsonNode) => {
    if (node.attrs?.knowledge && typeof node.attrs.id === "string") marks[node.attrs.id] = structuredClone(node.attrs.knowledge);
  };
  for (const node of document.content.content as unknown as JsonNode[]) {
    read(node);
    knowledgeColumnContent(node)?.forEach(read);
  }
  return { marked: document.metadata?.knowledgeMarked === true, marks };
}

export const sameKnowledgeMarks = (left: KnowledgeMarkState, right: KnowledgeMarkState) =>
  left.marked === right.marked && JSON.stringify(Object.entries(left.marks).sort()) === JSON.stringify(Object.entries(right.marks).sort());

/** The document with these marks and none other on its top-level blocks; with `marked`, they are its knowledge. */
export function withKnowledgeMarks<T extends Pick<ChalkLeeDocument, "content" | "metadata">>(document: T, state: KnowledgeMarkState): T {
  const apply = (node: JsonNode): JsonNode => {
    const id = typeof node.attrs?.id === "string" ? node.attrs.id : "";
    const mark = id ? state.marks[id] : undefined;
    if (!mark && !node.attrs?.knowledge) return node;
    const { knowledge: _old, ...attrs } = node.attrs ?? {};
    return { ...node, attrs: mark ? { ...attrs, knowledge: structuredClone(mark) } : attrs };
  };
  const content = (document.content.content as unknown as JsonNode[]).map(node => {
    const children = knowledgeColumnContent(node);
    return children ? { ...apply(node), content: children.map(apply) } : apply(node);
  });
  const { knowledgeMarked: _marked, ...metadata } = document.metadata;
  return { ...document, metadata: { ...metadata, ...(state.marked ? { knowledgeMarked: true } : {}) }, content: { ...document.content, content } } as T;
}

/** Marks for these pieces, as ChalkLee AI or an AI app chose them, replacing any the document had. */
export function knowledgeMarksFor(items: readonly KnowledgeMarkItem[]): KnowledgeMarkState {
  return { marked: true, marks: Object.fromEntries(items.map(item => [item.id, {
    ...(item.title ? { title: item.title } : {}), ...(item.tags?.length ? { tags: [...item.tags] } : {}), lastBlockId: item.lastBlockId
  }])) };
}

/** The marks on blocks that are knowledge by their kind, which say how each is named or that it is out of the bank. */
function kindMarks(document: Pick<ChalkLeeDocument, "content">): KnowledgeMarkState["marks"] {
  return Object.fromEntries((document.content.content as unknown as JsonNode[]).flatMap(node =>
    knowledgeKindOf(node) !== null && node.attrs?.knowledge ? [[String(node.attrs.id), structuredClone(node.attrs.knowledge) as ChalkLeeKnowledgeMark]] : []));
}

const kindIds = (document: Pick<ChalkLeeDocument, "content">) =>
  new Set((document.content.content as unknown as JsonNode[]).flatMap(node => knowledgeKindOf(node) !== null ? [String(node.attrs?.id)] : []));

/** The document's knowledge of no kind as marks, as it was found, beside the marks its kinds carry. */
const foundAsMarks = (document: ChalkLeeDocument, ranges: ReturnType<typeof knowledgeRanges>): KnowledgeMarkState => ({
  marked: true, marks: { ...kindMarks(document), ...knowledgeMarksFor(ranges.filter(range => !range.kind).map(range => ({ id: range.id, lastBlockId: range.lastId }))).marks }
});

/**
 * Blocks of knowledge out of the question bank, or back in it: their words stay in the document, and the mark on each
 * says so. Null when none of them is one, or all are so already.
 */
export function withKnowledgeRemoved(document: ChalkLeeDocument, ids: Iterable<string>, removed: boolean): KnowledgeMarkState | null {
  const state = knowledgeMarkState(document), kinds = kindIds(document);
  const marks = { ...state.marks };
  let changed = false;
  for (const id of ids) {
    if (!kinds.has(id) || (marks[id]?.removed === true) === removed) continue;
    const { removed: _removed, ...mark } = marks[id] ?? {};
    changed = true;
    if (removed) marks[id] = { ...mark, removed: true };
    else if (Object.keys(mark).length) marks[id] = mark;
    else delete marks[id];
  }
  return changed ? { ...state, marks } : null;
}

/**
 * The marks once a piece of knowledge is taken off: a block that is knowledge by its kind stays what it is and is out
 * of the bank; in a document found by its headings, the rest are marked as they
 * were found, so taking one off changes nothing else. Null when there is no such piece.
 */
export function withoutKnowledge(document: ChalkLeeDocument, relativePath: string, knowledgeId: string | readonly string[]): KnowledgeMarkState | null {
  const all = new Set<string>(Array.isArray(knowledgeId) ? knowledgeId : [knowledgeId]);
  if (!all.size) return null;
  const kinds = kindIds(document);
  const blocksGone = withKnowledgeRemoved(document, all, true);
  const gone = new Set([...all].filter(id => !kinds.has(id)));
  if (!gone.size) return blocksGone;
  const rest = withoutFoundKnowledge(blocksGone ? withKnowledgeMarks(document, blocksGone) : document, relativePath, gone);
  return rest ?? blocksGone;
}

function withoutFoundKnowledge(document: ChalkLeeDocument, relativePath: string, gone: ReadonlySet<string>): KnowledgeMarkState | null {
  const state = knowledgeMarkState(document);
  if (state.marked) {
    const blocks = knowledgeReadingOrder(document).content.content as unknown as JsonNode[];
    const present = [...gone].filter(id => state.marks[id] && knowledgeMarkOf(blocks.find(node => node.attrs?.id === id) ?? {}));
    if (!present.length) return null;
    const marks = { ...state.marks };
    for (const id of present) delete marks[id];
    return { marked: true, marks };
  }
  const ranges = knowledgeRanges(document, relativePath);
  const kept = ranges.filter(range => !gone.has(range.id));
  if (kept.length === ranges.length) return null;
  return foundAsMarks(document, kept);
}

/**
 * The marks a change by hand starts from: the document's own, or, in a document found by its headings, its knowledge
 * as it was found, so changing one piece changes nothing else.
 */
export function knowledgeMarksShown(document: ChalkLeeDocument, relativePath: string): KnowledgeMarkState {
  const state = knowledgeMarkState(document);
  return state.marked ? state : foundAsMarks(document, knowledgeRanges(document, relativePath));
}

/** The longest name a piece of knowledge keeps, as the format allows. */
export const KNOWLEDGE_TITLE_MAX = 40;
const KNOWLEDGE_TAGS_MAX = 6;

/** What a piece of knowledge can be given in its properties. */
export interface KnowledgeDetailsPatch {
  title?: string | null;
  /** Its knowledge points; a grade among them sets its grade, as on a question. */
  tags?: readonly string[];
  /** The grade it is for, 1–12; null for its document's. */
  grade?: number | null;
}

/**
 * The marks once a piece of knowledge is renamed, given other knowledge points or a grade. An empty name goes back to
 * its heading's or opening words, no knowledge points to those of the questions after it, and no grade to its
 * document's. A grade is kept among the mark's tags, as 八年级, and is not one of its knowledge points. Null when there
 * is no such piece or nothing changes.
 */
export function withKnowledgeDetails(document: ChalkLeeDocument, relativePath: string, knowledgeId: string, patch: KnowledgeDetailsPatch): KnowledgeMarkState | null {
  // A block that is knowledge by its kind is changed by itself; how the document's other knowledge is found stays.
  const byKind = kindIds(document).has(knowledgeId);
  const shown = byKind ? knowledgeMarkState(document) : knowledgeMarksShown(document, relativePath);
  const mark = shown.marks[knowledgeId] ?? (byKind ? {} : undefined);
  if (!mark) return null;
  const next: ChalkLeeKnowledgeMark = { ...mark };
  if ("title" in patch) {
    const title = Array.from(oneLine(patch.title ?? "")).slice(0, KNOWLEDGE_TITLE_MAX).join("");
    if (title) next.title = title; else delete next.title;
  }
  let tags = mark.tags ?? [];
  if ("tags" in patch) {
    const given = [...new Set((patch.tags ?? []).map(tag => tag.trim()).filter(Boolean))];
    const grades = given.filter(isQuestionContextTag);
    tags = [...given.filter(tag => !isQuestionContextTag(tag)).slice(0, KNOWLEDGE_TAGS_MAX), ...(grades.length ? grades : tags.filter(isQuestionContextTag))];
  }
  if ("grade" in patch) {
    const kept = tags.filter(tag => questionTagContext(tag).grade == null);
    const grade = Number.isInteger(patch.grade) && patch.grade! >= 1 && patch.grade! <= 12 ? patch.grade! : null;
    tags = grade == null ? kept : [...kept, questionGradeLabel(grade)];
  }
  if ("tags" in patch || "grade" in patch) {
    if (tags.length) next.tags = tags; else delete next.tags;
  }
  const state = { marked: byKind ? shown.marked : true, marks: { ...shown.marks, [knowledgeId]: next } };
  if (!Object.keys(next).length) delete (state.marks as Record<string, ChalkLeeKnowledgeMark>)[knowledgeId];
  return sameKnowledgeMarks(state, knowledgeMarkState(document)) ? null : state;
}

/**
 * The heading level a piece of knowledge put in before `index` starts at, to fit the document it goes into: beside a
 * piece of knowledge the document has before it, at the same level; under any other heading (the document's title, a
 * section such as “01 理解概念”), one level below it. Null with no heading before it, where it keeps its own.
 */
export function knowledgeInsertLevel(blocks: readonly JsonNode[], index: number, starts: ReadonlySet<string>, lastIds?: ReadonlyMap<string, string>): number | null {
  const levelOf = (block: JsonNode) => Math.max(1, Math.min(6, Number(block.attrs?.level) || 1));
  // The piece a block is in, by its start, when its range reaches that block.
  const pieceAt = (at: number) => {
    for (let start = at - 1; start >= 0; start--) {
      const id = String(blocks[start].attrs?.id ?? "");
      if (!starts.has(id)) continue;
      const last = lastIds?.get(id);
      return last && blocks.findIndex(block => block.attrs?.id === last) >= at ? start : null;
    }
    return null;
  };
  for (let at = Math.min(index, blocks.length) - 1; at >= 0; at--) {
    const block = blocks[at];
    if (block.type !== "heading") continue;
    if (starts.has(String(block.attrs?.id ?? ""))) return levelOf(block);
    // A heading inside a piece: beside the piece, not under its heading.
    const start = pieceAt(at);
    if (start !== null && blocks[start].type === "heading") return levelOf(blocks[start]);
    return Math.min(6, levelOf(block) + 1);
  }
  return null;
}

/** The blocks of a piece put in with its headings moved together, so that its first block, a heading, is at `level`. */
export function withKnowledgeLevel<T extends JsonNode>(nodes: readonly T[], level: number | null): T[] {
  const first = nodes[0];
  if (level === null || first?.type !== "heading") return [...nodes];
  const shift = level - Math.max(1, Math.min(6, Number(first.attrs?.level) || 1));
  if (!shift) return [...nodes];
  return nodes.map(node => node.type !== "heading" ? node
    : { ...node, attrs: { ...node.attrs, level: Math.max(1, Math.min(6, (Number(node.attrs?.level) || 1) + shift)) } });
}

export interface KnowledgeUndoResult { restored: number; kept: string[] }
