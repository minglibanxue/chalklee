import { randomUUID } from "node:crypto";
import type { ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeInlineNode, ChalkLeeQuestionGroupNode, ChalkLeeQuestionNode } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";

type Region = Extract<ChalkLeeQuestionGroupNode["content"][number], { type: "questionAnswer" | "questionAnalysis" }>;
type Paragraph = Extract<ChalkLeeBlockNode, { type: "paragraph" }>;

/** "【小问2详解】" names its part whatever else is numbered around it. */
const NAMED = /^\s*【\s*小[问题]\s*(\d{1,2})\s*(?:详解|解析|解答)?\s*】/;
/** "（2）" opens a part; "由（1）知", "（2）中" and "（3）的结论" speak of one. */
const BARE = /^\s*[（(]\s*(\d{1,2})\s*[）)](?!\s*(?:[知得中可的问题小步式]|和|与|或|、))/;
/** Further parts run on in the same paragraph, each after the end of the one before: "（1）3；（2）略". */
const RUN_ON = /([;；。．])\s*(?=[（(]\s*\d{1,2}\s*[）)](?!\s*(?:[知得中可的问题小步式]|和|与|或|、)))/g;
/** They can also run on with only a space between them, or right after a picture or the words before: "(1) 较大 (2) 图(3) 羧基". */
const ANYWHERE = /(?<![由据从第图表式问题步中在与和或、（(])(?=[（(]\s*\d{1,2}\s*[）)](?!\s*(?:[知得中可的问题小步式]|和|与|或|、)))/g;
/** What is printed after all the parts is about the whole question. */
const WHOLE = /^\s*【\s*(?:点睛|点评|总结|归纳|名师|方法|规律|拓展|知识|考点)/;

/** A block's words with a mark for each picture: "(4) 图 或 图" is an answer, and "(4) 或" speaks of a part. */
const wordsOf = (block: ChalkLeeBlockNode) => block.type !== "paragraph" ? importText(block)
  : (block.content ?? []).map(node => node.type === "imageInline" ? "\uFFFC" : importText(node)).join(" ");
const numberOf = (block: ChalkLeeBlockNode, label: RegExp) => Number(wordsOf(block).match(label)?.[1] ?? NaN);
const inOrder = (numbers: readonly number[], count: number) => numbers.length === count && numbers.every((number, index) => number === index + 1);

/** A paragraph of parts that run on, as one paragraph for each; the first keeps its id. */
function splitParts(block: ChalkLeeBlockNode, breaks: RegExp): { blocks: ChalkLeeBlockNode[]; added: string[] } {
  if (block.type !== "paragraph" || !BARE.test(wordsOf(block))) return { blocks: [block], added: [] };
  const pieces: ChalkLeeInlineNode[][] = [[]];
  for (const node of block.content ?? []) {
    if (node.type !== "text") { pieces[pieces.length - 1].push(node); continue; }
    let from = 0;
    for (const found of node.text.matchAll(breaks)) {
      const to = found.index! + found[0].length;
      // The first part's number opens the paragraph.
      if (!to && pieces.length === 1 && !pieces[0].length) continue;
      const text = node.text.slice(from, to).trimEnd();
      if (text) pieces[pieces.length - 1].push({ ...node, text });
      pieces.push([]);
      from = to;
    }
    if (from < node.text.length) pieces[pieces.length - 1].push({ ...node, text: node.text.slice(from) });
  }
  if (pieces.length === 1) return { blocks: [block], added: [] };
  const blocks = pieces.map((content, index): Paragraph => ({ ...block, attrs: { ...block.attrs, id: index ? `node_${randomUUID()}` : block.attrs.id }, content }) as Paragraph);
  return { blocks, added: blocks.slice(1).map(piece => piece.attrs.id) };
}

/** A part's blocks without its number, which the editor writes itself. */
function withoutLabel(blocks: readonly ChalkLeeBlockNode[]): ChalkLeeBlockNode[] {
  const [first, ...rest] = blocks;
  if (first?.type !== "paragraph" || first.content?.[0]?.type !== "text") return [...blocks];
  const [node, ...others] = first.content, text = node.text.replace(/^\s*[（(]\s*\d{1,2}\s*[）)]\s*/, "");
  const content = text ? [{ ...node, text }, ...others] : others;
  return !content.length && rest.length ? rest : [{ ...first, content } as ChalkLeeBlockNode, ...rest];
}

/** What of a region is which part's, and what stays with the whole question; undefined where that is not plain. */
function partsOf(blocks: readonly ChalkLeeBlockNode[], count: number) {
  const end = blocks.findIndex((block, index) => index > 0 && WHOLE.test(importText(block)));
  const inside = end < 0 ? blocks : blocks.slice(0, end), after = end < 0 ? [] : blocks.slice(end);
  const named = inside.flatMap((block, index) => Number.isNaN(numberOf(block, NAMED)) ? [] : [index]);
  const byName = inOrder(named.map(index => numberOf(inside[index], NAMED)), count);
  if (named.length && !byName) return undefined;
  // Numbers alone are the parts' only from the first line on: further down they may be cases or steps.
  const open = byName ? inside.slice(0, named[0]) : inside;
  const bare = open.flatMap((block, index) => Number.isNaN(numberOf(block, BARE)) ? [] : [index]);
  const byNumber = bare[0] === 0 && inOrder(bare.map(index => numberOf(open[index], BARE)), count);
  if (!byName && !byNumber) return undefined;
  const parts = Array.from({ length: count }, (_, part): ChalkLeeBlockNode[] => [
    ...byNumber ? withoutLabel(open.slice(bare[part], bare[part + 1])) : [],
    ...byName ? inside.slice(named[part], named[part + 1]) : []
  ]);
  return { parts, whole: [...byNumber ? [] : open, ...after] };
}

/**
 * Puts the answers and solutions of a question's parts with their parts. An original prints them one after another under
 * the question, each with its part's number, and a model that organizes the paper leaves them there one time and sets
 * them apart the next. They are moved only where each part is named once and in order, and has none of its own yet.
 */
export function placePartSolutions(document: ChalkLeeDocument): void {
  let moved = false;
  const place = (group: ChalkLeeQuestionGroupNode) => {
    const list = group.content.find(region => region.type === "subQuestionList");
    const parts = list?.type === "subQuestionList" ? list.content as ChalkLeeBlockNode[] : [];
    const numbers = parts.map(part => part.type === "question" && part.attrs.number.mode === "fixed" ? Number(part.attrs.number.label.match(/^\s*[（(]?\s*(\d{1,2})\s*[）)]?\s*$/)?.[1] ?? NaN) : NaN);
    if (parts.length < 2 || !inOrder(numbers, parts.length)) return;
    const questions = parts as ChalkLeeQuestionNode[];
    for (const type of ["questionAnswer", "questionAnalysis"] as const) {
      const regions = group.content.filter((region): region is Region => region.type === type);
      if (regions.length !== 1 || questions.some(question => question.content.some(region => region.type === type))) continue;
      const blocks = regions[0].content as ChalkLeeBlockNode[];
      const attempt = (breaks: RegExp) => {
        const split = blocks.map(block => ({ block, ...splitParts(block, breaks) })), found = partsOf(split.flatMap(item => item.blocks), parts.length);
        return found && !found.parts.some(items => !items.length) ? { split, found } : undefined;
      };
      // A number in the middle of a part can look like the next one's; then the parts are not in order, and stay together.
      const result = attempt(RUN_ON) ?? (type === "questionAnswer" ? attempt(ANYWHERE) : undefined);
      if (!result) continue;
      const { split, found } = result;
      const anchors = document.provenance?.anchors;
      // Where each was printed goes with it.
      const copyAnchors = (from: string, to: string) => anchors?.push(...anchors.filter(anchor => anchor.nodeId === from).map(anchor => ({ ...anchor, nodeId: to })));
      for (const { block, added } of split) for (const id of added) copyAnchors(block.attrs.id, id);
      questions.forEach((question, index) => {
        // A number with nothing after it answers nothing.
        if (found.parts[index].every(block => block.type === "paragraph" && !block.content?.length)) return;
        const region = { type, attrs: { id: `node_${randomUUID()}` }, content: found.parts[index] } as Region;
        copyAnchors(regions[0].attrs.id, region.attrs.id);
        // An answer stands before its solution.
        const solution = type === "questionAnswer" ? question.content.findIndex(item => item.type === "questionAnalysis") : -1;
        question.content.splice(solution < 0 ? question.content.length : solution, 0, region as never);
      });
      if (found.whole.length) regions[0].content = found.whole as never;
      else group.content = group.content.filter(region => region !== regions[0]) as ChalkLeeQuestionGroupNode["content"];
      moved = true;
    }
  };
  const visit = (block: ChalkLeeBlockNode) => {
    if (block.type !== "questionGroup") return;
    for (const region of block.content) if (region.type === "subQuestionList") (region.content as ChalkLeeBlockNode[]).forEach(visit);
    place(block);
  };
  document.content.content.forEach(visit);
  if (!moved || !document.provenance?.anchors) return;
  // A region that is empty now, and a line that was only a part's number, are gone.
  const ids = new Set<string>();
  const collect = (node: { attrs?: { id?: string }; content?: unknown[] }) => {
    if (node.attrs?.id) ids.add(node.attrs.id);
    node.content?.forEach(child => collect(child as never));
  };
  collect(document.content as never);
  document.provenance.anchors = document.provenance.anchors.filter(anchor => ids.has(anchor.nodeId));
}
