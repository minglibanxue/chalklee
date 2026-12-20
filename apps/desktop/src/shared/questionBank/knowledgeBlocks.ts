import type { ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeKnowledgeMark } from "@chalklee/format";
import { CHALKLEE_KNOWLEDGE_KIND, chalkLeeBoxGroup, chalkLeeBoxStyleForKind, chalkLeeBoxStyleShows, chalkLeeBoxTitleWord, chalkLeeKindName } from "../document/blockKinds";
import { CHALKLEE_BOX_PRESETS, CHALKLEE_KNOWLEDGE_BOX_PRESET, chalkLeeBoxPresetStyleName } from "../document/boxPresets";
import { knowledgeKindOf, knowledgeMarkOf, knowledgeRangeEnd, knowledgeRanges } from "./knowledge";
import type { KnowledgeMarkItem } from "./knowledgeMarks";
import { nodeText } from "./search";

/**
 * Explanations set as blocks of knowledge: what ChalkLee AI, an AI app or the headings of an original find becomes
 * blocks a teacher sees and can set back to 正文. Headings lead into a block and stay outside, as questions do; a frame
 * the original drew is the block itself, and words it left open get a light fill.
 */

type JsonNode = { type?: string; text?: string; attrs?: Record<string, any>; content?: JsonNode[] };

/** What a block of knowledge may hold beside a frame's own questions, which are never put in one. */
export const KNOWLEDGE_HOLDS: ReadonlySet<string> = new Set(["paragraph", "blockMath", "image", "graphic", "table"]);
const SHOWN = new Set(["image", "imageInline", "graphic", "table", "blockMath", "mathInline"]);
/** Whether a block has anything to see: words, a formula, a picture or a table. */
const shows = (node: JsonNode): boolean => SHOWN.has(node.type ?? "") || (node.type === "text" ? Boolean(node.text?.trim()) : (node.content ?? []).some(shows));
/** Whether it has words, formulas or a table, not pictures alone. */
const says = (node: JsonNode): boolean => ["table", "blockMath", "mathInline"].includes(node.type ?? "") || (node.type === "text" ? Boolean(node.text?.trim()) : (node.content ?? []).some(says));
/** Whether a block is seen by itself: a picture set for words to run round belongs to the words beside it. */
export const knowledgeBlockStands = (node: JsonNode): boolean => shows(node) && !(node.type === "image" && String(node.attrs?.layout ?? "").startsWith("wrap-"));
const holdsQuestion = (node: JsonNode): boolean => node.type === "question" || node.type === "questionGroup" || (node.content ?? []).some(holdsQuestion);
const words = (node: JsonNode) => nodeText(node).replace(/\s+/g, "");

/** A title that says only what kind of block it is, as 方法总结, 易错警示 and 知识清单 do, not what it is about. */
const KIND_TITLE = /^(?:知识|考点|要点|重点|难点|疑点|核心|基础|常用|方法|技巧|规律|模型|解题|思路|策略|归纳|总结|小结|反思|梳理|整理|清单|回顾|点拨|点睛|提炼|拓展|延伸|链接|补充|注意|易错|易混|易忘|警示|警告|提醒|提示|温馨|特别|误区|陷阱|辨析|口诀|记忆|必记|必背|必会|结论|定义|定理|性质|公式|概念|法则|推论|判定|点|与|和|及|、)+$/;

/**
 * What kind of block an original's frame is by the title it prints: the title where it names a kind or the original
 * prints it more than once (记忆口诀), else a 知识要点 that keeps its title.
 */
export function knowledgeKindForTitle(title: string, repeated = false): string {
  const name = chalkLeeKindName(title);
  return name && (repeated || KIND_TITLE.test(name)) ? name : CHALKLEE_KNOWLEDGE_KIND;
}

/** The style words set as knowledge take: the document's own for 知识要点, else a light fill added to it. */
function styleForWords(appearance: ChalkLeeDocument["appearance"]): { ref: string | null; appearance: ChalkLeeDocument["appearance"] } {
  const styles = appearance.boxStyles ?? {}, defaultRef = appearance.defaults?.boxStyleRef;
  const own = chalkLeeBoxStyleForKind(styles, defaultRef, CHALKLEE_KNOWLEDGE_KIND);
  if (own) return { ref: own === defaultRef ? null : own, appearance };
  if (defaultRef && styles[defaultRef]) return { ref: null, appearance };
  const ref = chalkLeeBoxPresetStyleName(CHALKLEE_KNOWLEDGE_BOX_PRESET);
  if (styles[ref]) return { ref, appearance };
  const preset = CHALKLEE_BOX_PRESETS.find(item => item.id === CHALKLEE_KNOWLEDGE_BOX_PRESET)!;
  return { ref, appearance: { ...appearance, boxStyles: { ...styles, [ref]: structuredClone(preset.style) } } };
}

/** The id of the block the words from this one on are put in: the same each time, so a later conversion finds it again. */
const blockIdFor = (first: JsonNode, taken: ReadonlySet<string>) => {
  const base = `${String(first.attrs?.id ?? "node")}_knowledge`;
  let id = base;
  for (let suffix = 2; taken.has(id); suffix++) id = `${base}_${suffix}`;
  return id;
};

/**
 * The document with these pieces as blocks of knowledge, and nothing else in it taken for one but the blocks that
 * already are. `marks` false leaves the names and knowledge points off, for the copy a later conversion compares with.
 * A frame outside them is 正文 with a frame, as 说明, unless its title names a kind of knowledge. With `rest` kept, as
 * when pieces are added to a paper in use, everything outside them stays as it is. With `pictures`, a piece that is only a
 * picture on its own line becomes a block too: a teacher has it as knowledge already, so it is no title drawn as one.
 */
export function withKnowledgeBlocks<T extends ChalkLeeDocument>(document: T, items: readonly KnowledgeMarkItem[], options: { marks?: boolean; rest?: "keep"; pictures?: boolean } = {}): T {
  const blocks = document.content.content as unknown as JsonNode[];
  const at = new Map(blocks.map((block, index) => [String(block.attrs?.id ?? ""), index]));
  const taken = new Set<string>();
  const note = (node: JsonNode) => { if (node.attrs?.id) taken.add(String(node.attrs.id)); node.content?.forEach(note); };
  blocks.forEach(note);
  const titles = new Map<string, number>();
  for (const block of blocks) if (block.type === "box" && typeof block.attrs?.label === "string") {
    const title = chalkLeeBoxTitleWord(block.attrs.label);
    if (title) titles.set(title, (titles.get(title) ?? 0) + 1);
  }
  const itemAt = new Map<number, KnowledgeMarkItem>();
  for (const item of items) {
    const from = at.get(item.id), to = at.get(item.lastBlockId);
    if (from === undefined) continue;
    for (let index = from; index <= Math.max(from, to ?? from); index++) if (!itemAt.has(index)) itemAt.set(index, item);
  }
  let appearance = document.appearance, wordsRef: string | null | undefined;
  const named = new Set<KnowledgeMarkItem>();
  // A piece's name goes to its first block, and to a later one no heading sets apart from it; its points to all of them.
  const markFor = (item: KnowledgeMarkItem, apart: boolean, own?: ChalkLeeKnowledgeMark): ChalkLeeKnowledgeMark | undefined => {
    if (options.marks === false) return own;
    const { lastBlockId: _last, ...kept } = own ?? {};
    const title = kept.title ?? (!named.has(item) || !apart ? item.title : undefined);
    named.add(item);
    const tags = kept.tags ?? item.tags;
    const mark = { ...kept, ...(title ? { title } : {}), ...(tags?.length ? { tags: [...tags] } : {}) };
    return Object.keys(mark).length ? mark : undefined;
  };
  const content: JsonNode[] = [];
  let run: JsonNode[] = [], of: KnowledgeMarkItem | undefined, apart = false;
  const flush = () => {
    const held = run, item = of;
    run = [];
    // Empty lines round the words are the space the paper leaves, not part of the block.
    let from = 0, to = held.length;
    while (from < to && !shows(held[from])) from++;
    while (to > from && !shows(held[to - 1])) to--;
    // A picture alone, as a title drawn as one, explains nothing by itself.
    if (from === to || !item || !held.some(options.pictures ? knowledgeBlockStands : says)) { content.push(...held.map(unmarked)); return; }
    if (wordsRef === undefined) { const style = styleForWords(appearance); wordsRef = style.ref; appearance = style.appearance; }
    const id = blockIdFor(held[from], taken);
    taken.add(id);
    const knowledge = markFor(item, apart);
    // No name is printed on it, but where its style draws nothing else to see it by.
    const label = chalkLeeBoxStyleShows(appearance.boxStyles?.[wordsRef ?? appearance.defaults?.boxStyleRef ?? ""]) ? "" : CHALKLEE_KNOWLEDGE_KIND;
    content.push(...held.slice(0, from), { type: "box", attrs: { id, kind: CHALKLEE_KNOWLEDGE_KIND, label, ...(wordsRef ? { styleRef: wordsRef } : {}), ...(knowledge ? { knowledge } : {}) },
      content: held.slice(from, to).map(unmarked) }, ...held.slice(to));
    apart = false;
  };
  blocks.forEach((block, index) => {
    const item = itemAt.get(index);
    if (item !== of) { flush(); of = item; apart = false; }
    if (!item && options.rest === "keep") { content.push(block); return; }
    if (item && KNOWLEDGE_HOLDS.has(block.type ?? "")) { run.push(block); return; }
    flush();
    if (block.type === "heading") apart = true;
    if (block.type !== "box" || holdsQuestion(block)) { content.push(unmarked(block)); return; }
    const title = typeof block.attrs?.label === "string" ? chalkLeeBoxTitleWord(block.attrs.label) : "";
    const isKnowledge = knowledgeKindOf(block) !== null;
    if (isKnowledge || item || KIND_TITLE.test(title)) {
      if (title && chalkLeeBoxGroup(title) === "body" && !isKnowledge) { content.push(unmarked(block)); return; }
      const { knowledge: own, ...attrs } = block.attrs ?? {};
      const knowledge = item ? markFor(item, apart, own) : own;
      content.push({ ...block, attrs: { ...attrs, ...(isKnowledge ? {} : { kind: knowledgeKindForTitle(title, (titles.get(title) ?? 0) > 1), ...(title ? {} : { label: "" }) }),
        ...(knowledge ? { knowledge } : {}) } });
      apart = false;
      return;
    }
    const { knowledge: _mark, ...attrs } = block.attrs ?? {};
    content.push({ ...block, attrs: attrs.kind || title && chalkLeeBoxGroup(title) === "body" ? attrs : { ...attrs, kind: "说明", ...(title ? {} : { label: "" }) } });
  });
  flush();
  return { ...document, appearance, metadata: options.rest === "keep" ? document.metadata : { ...document.metadata, knowledgeMarked: true }, content: { ...document.content, content: content as unknown as ChalkLeeBlockNode[] } };
}

/** A block without the mark of a piece it began, which its words now are by the block they are in. */
function unmarked(block: JsonNode): JsonNode {
  if (!block.attrs?.knowledge) return block;
  const { knowledge: _mark, ...attrs } = block.attrs;
  return { ...block, attrs };
}

/**
 * What becomes of older knowledge, marked from its heading on, when some of its blocks are framed as a kind: `runs` are
 * the blocks about to be framed, each with its frame's id. A piece with nothing left outside its frames but headings and
 * a picture its words run round is those frames from then on, its name on the first and its knowledge points on each, and
 * its own mark goes, so it neither stays in the bank beside them nor comes back when a frame is taken off; framed as
 * 学习目标 or 说明 it is no knowledge any more. One with words left keeps its name and its mark, up to the frame where its
 * last block went in.
 */
export function knowledgeOnceFramed(blocks: readonly JsonNode[], runs: ReadonlyArray<{ id: string; from: number; to: number }>, kind: string) {
  /** The marks of the frames, by their ids, and of the blocks older pieces begin with: null where it goes. */
  const frames = new Map<string, ChalkLeeKnowledgeMark>(), starts = new Map<string, ChalkLeeKnowledgeMark | null>();
  const runAt = (index: number) => runs.find(run => index >= run.from && index <= run.to);
  blocks.forEach((block, start) => {
    const mark = knowledgeKindOf(block) === null ? knowledgeMarkOf(block) : null;
    if (!mark) return;
    const end = knowledgeRangeEnd(blocks, start, mark.lastBlockId);
    const taken = runs.filter(run => run.from < end && run.to >= start);
    if (!taken.length) return;
    const left = blocks.slice(start, end).some((other, index) => other.type !== "heading" && !runAt(start + index) && knowledgeKindOf(other) === null && knowledgeBlockStands(other));
    const whole = !left || runAt(start) !== undefined;
    if (chalkLeeBoxGroup(kind) === "knowledge") taken.forEach((run, index) => {
      const own = frames.get(run.id), title = own?.title ?? (whole && index === 0 ? mark.title : undefined);
      const tags = [...new Set([...own?.tags ?? [], ...mark.tags ?? []])];
      if (title || tags.length) frames.set(run.id, { ...(title ? { title } : {}), ...(tags.length ? { tags } : {}) });
    });
    const last = mark.lastBlockId ? runAt(blocks.findIndex(other => other.attrs?.id === mark.lastBlockId)) : undefined;
    if (whole) starts.set(String(block.attrs?.id), null);
    else if (last) starts.set(String(block.attrs?.id), { ...block.attrs!.knowledge, lastBlockId: last.id });
  });
  return { frames, starts };
}

/** Framed words that teach: points numbered one after another, or the words explanations are written in; not how to answer a paper. */
const POINT = /^\s*(?:\d{1,2}\s*[.．、](?!\d)|[（(]\s*\d{1,2}\s*[)）]|[①-⑳]|[一二三四五六七八九十]{1,2}、)/;
const TEACHES = /定义|定理|性质|公式|法则|概念|推论|判定|方法|技巧|规律|步骤|口诀|结论|叫做|叫作|称为|简称/;
const INSTRUCTS = /考试|试卷|答题|作答|满分|分钟|姓名|班级|准考证|阅读|选择|填空|方框/;
const explains = (block: JsonNode) => {
  const lines = (block.content ?? []).map(words), text = lines.join("");
  return [...text].length >= 24 && !INSTRUCTS.test(text) && (lines.filter(line => POINT.test(line)).length >= 2 || TEACHES.test(text));
};

/** The explanations a document's headings and frames tell of, where no AI has read it. */
export function knowledgeItemsByHeadings(document: ChalkLeeDocument, relativePath: string): KnowledgeMarkItem[] {
  const items = knowledgeRanges({ ...document, metadata: { ...document.metadata, knowledgeMarked: undefined } }, relativePath).filter(range => !range.kind && range.id && range.lastId)
    .map(range => ({ id: range.id, lastBlockId: range.lastId }));
  // A frame no heading leads into, as one under a picture of 要点梳理, tells by its own words.
  const blocks = document.content.content as unknown as JsonNode[], at = new Map(blocks.map((block, index) => [String(block.attrs?.id ?? ""), index]));
  const within = (index: number) => items.some(item => index >= (at.get(item.id) ?? Infinity) && index <= (at.get(item.lastBlockId) ?? -1));
  const framed = blocks.flatMap((block, index) => block.type === "box" && block.attrs?.id && !chalkLeeBoxTitleWord(String(block.attrs.label ?? "")) && !holdsQuestion(block)
    && !within(index) && explains(block) ? [{ id: String(block.attrs.id), lastBlockId: String(block.attrs.id) }] : []);
  return [...items, ...framed];
}

/**
 * A later copy of a converted document, read again without looking for its explanations, with those the first copy has
 * as blocks of knowledge set as such too: the words each held, by their ids or as they read, become the block again.
 * Compared with the first copy without them, every explanation would look taken out and its words put in anew.
 */
export function withKnowledgeBlocksOf<T extends ChalkLeeDocument>(document: T, first: ChalkLeeDocument): T {
  const blocks = document.content.content as unknown as JsonNode[];
  if (document.metadata.knowledgeMarked || blocks.some(block => knowledgeKindOf(block) !== null)) return document;
  const items: KnowledgeMarkItem[] = [], firstIds = new Map<string, string>();
  let after = 0;
  for (const block of first.content.content as unknown as JsonNode[]) {
    if (knowledgeKindOf(block) === null) continue;
    const ids = new Set((block.content ?? []).map(child => String(child.attrs?.id ?? "")).filter(Boolean));
    const texts = new Set((block.content ?? []).map(words).filter(text => text.length >= 8));
    const holds = (candidate: JsonNode) => candidate.attrs?.id === block.attrs?.id || ids.has(String(candidate.attrs?.id ?? "")) || texts.has(words(candidate));
    const from = blocks.findIndex((candidate, index) => index >= after && holds(candidate) && (KNOWLEDGE_HOLDS.has(candidate.type ?? "") || candidate.type === "box"));
    if (from < 0) continue;
    let to = from;
    for (let index = from + 1; index < blocks.length && KNOWLEDGE_HOLDS.has(blocks[index].type ?? ""); index++) if (holds(blocks[index])) to = index;
    after = to + 1;
    if (!blocks[from].attrs?.id || !blocks[to].attrs?.id) continue;
    items.push({ id: String(blocks[from].attrs!.id), lastBlockId: String(blocks[to].attrs!.id) });
    firstIds.set(`${String(blocks[from].attrs!.id)}_knowledge`, String(block.attrs!.id));
  }
  if (!items.length) return document;
  const made = withKnowledgeBlocks(document, items);
  for (const block of made.content.content as unknown as JsonNode[]) {
    const id = firstIds.get(String(block.attrs?.id ?? ""));
    if (id && block.type === "box") block.attrs = { ...block.attrs, id };
  }
  return made;
}
