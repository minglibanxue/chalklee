import { randomUUID } from "node:crypto";
import type { ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeInlineNode, ChalkLeeQuestionGroupNode, ChalkLeeQuestionNode } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";

type Region = Extract<ChalkLeeQuestionGroupNode["content"][number], { type: "questionAnswer" | "questionAnalysis" }>;
type Paragraph = Extract<ChalkLeeBlockNode, { type: "paragraph" }>;

/** "【小问2详解】" names its part whatever else is numbered around it. */
const NAMED = /^\s*【\s*小[问题]\s*(\d{1,2})\s*(?:详解|解析|解答)?\s*】/;
/** "（2）" opens a part; "由（1）知", "（2）中" and "（3）的结论" speak of one. */
const SPOKEN_OF = "(?!\\s*(?:[知得可的问题式]|小[问题]|步(?!骤)|中(?![国华])|[和与或、]))";
const OPENS = `[（(]\\s*\\d{1,2}\\s*[）)]${SPOKEN_OF}`;
const BARE = new RegExp(`^\\s*[（(]\\s*(\\d{1,2})\\s*[）)]${SPOKEN_OF}`);
/** Further parts run on in the same paragraph, each after the end of the one before: "（1）3；（2）略". */
const RUN_ON = new RegExp(`([;；。．])\\s*(?=${OPENS})`, "g");
/** They can also run on with only a space between them, or right after a picture or the words before: "(1) 较大 (2) 图(3) 羧基". */
const ANYWHERE = new RegExp(`(?<![由据从第图表式问题步中在与和或、（(])(?=${OPENS})`, "g");
/** What is printed after all the parts is about the whole question. */
const WHOLE = /^\s*【\s*(?:点睛|点评|总结|归纳|名师|方法|规律|拓展|知识|考点)/;

/** A block's words with a mark for each picture: "(4) 图 或 图" is an answer, and "(4) 或" speaks of a part. */
const wordsOf = (block: ChalkLeeBlockNode) => block.type !== "paragraph" ? importText(block)
  : (block.content ?? []).map(node => node.type === "imageInline" ? "\uFFFC" : importText(node)).join(" ");
const numberOf = (block: ChalkLeeBlockNode, label: RegExp) => Number(wordsOf(block).match(label)?.[1] ?? NaN);
const same = (numbers: readonly number[], expected: readonly number[]) => numbers.length === expected.length && numbers.every((number, index) => number === expected[index]);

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

/** What of a region is which of the parts numbered so, and what stays with the whole question; undefined where that is not plain. */
function partsOf(blocks: readonly ChalkLeeBlockNode[], numbers: readonly number[]) {
  const end = blocks.findIndex((block, index) => index > 0 && WHOLE.test(importText(block)));
  const inside = end < 0 ? blocks : blocks.slice(0, end), after = end < 0 ? [] : blocks.slice(end);
  const named = inside.flatMap((block, index) => Number.isNaN(numberOf(block, NAMED)) ? [] : [index]);
  const byName = same(named.map(index => numberOf(inside[index], NAMED)), numbers);
  if (named.length && !byName) return undefined;
  // Numbers alone are the parts' only from the first line on: further down they may be cases or steps.
  const open = byName ? inside.slice(0, named[0]) : inside;
  const bare = open.flatMap((block, index) => Number.isNaN(numberOf(block, BARE)) ? [] : [index]);
  const byNumber = bare[0] === 0 && same(bare.map(index => numberOf(open[index], BARE)), numbers);
  if (!byName && !byNumber) return undefined;
  const parts = numbers.map((_, part): ChalkLeeBlockNode[] => [
    ...byNumber ? withoutLabel(open.slice(bare[part], bare[part + 1])) : [],
    ...byName ? inside.slice(named[part], named[part + 1]) : []
  ]);
  return { parts, whole: [...byNumber ? [] : open, ...after], byName };
}

type Breaks = { block: ChalkLeeBlockNode; blocks: ChalkLeeBlockNode[]; added: string[] }[];
const broken = (blocks: readonly ChalkLeeBlockNode[], breaks: RegExp): Breaks => blocks.map(block => ({ block, ...splitParts(block, breaks) }));

/** A region taken apart into the parts numbered so, each with something of its own; undefined where that is not plain. */
function taken(blocks: readonly ChalkLeeBlockNode[], numbers: readonly number[], type: Region["type"]) {
  const attempt = (breaks: RegExp) => {
    const split = broken(blocks, breaks), found = partsOf(split.flatMap(item => item.blocks), numbers);
    return found && !found.parts.some(items => !items.length) ? { split, ...found } : undefined;
  };
  // A number in the middle of a part can look like the next one's; then the parts are not in order, and stay together.
  return attempt(RUN_ON) ?? (type === "questionAnswer" ? attempt(ANYWHERE) : undefined);
}

/** The blocks with a part's number before them, as it was printed before the number was left out: "8, 7 (2) 5" of (1). */
function labelled(blocks: readonly ChalkLeeBlockNode[], number: number): ChalkLeeBlockNode[] {
  const [first, ...rest] = blocks;
  if (first?.type !== "paragraph" || !first.content?.length || BARE.test(wordsOf(first)) || NAMED.test(wordsOf(first))) return [];
  return [{ ...first, content: [{ type: "text", text: `(${number})` }, ...first.content] }, ...rest];
}

const saysNothing = (blocks: readonly ChalkLeeBlockNode[]) => blocks.every(block => block.type === "paragraph" && !block.content?.length);

/**
 * Puts the answers and solutions of a question's parts with their parts. An original prints them one after another under
 * the question, each with its part's number, and a model that organizes the paper leaves them there one time, sets them
 * apart the next, and gives them all to the first part another time. They are moved only where each part is named once
 * and in order, and has none of its own yet; several parts' that cannot be told apart, given to the first of them, go to
 * the question. A part's own number before its answer is left out: the paper writes it there.
 */
export function placePartSolutions(document: ChalkLeeDocument): void {
  let changed = false;
  const place = (group: ChalkLeeQuestionGroupNode) => {
    const list = group.content.find(region => region.type === "subQuestionList");
    const parts = list?.type === "subQuestionList" ? list.content as ChalkLeeBlockNode[] : [];
    const numbers = parts.map(part => part.type === "question" && part.attrs.number.mode === "fixed" ? Number(part.attrs.number.label.match(/^\s*[（(]?\s*(\d{1,2})\s*[）)]?\s*$/)?.[1] ?? NaN) : NaN);
    if (parts.length < 2 || !numbers.every((number, index) => number === index + 1)) return;
    const questions = parts as ChalkLeeQuestionNode[];
    const anchors = document.provenance?.anchors;
    // Where each was printed goes with it.
    const copyAnchors = (from: string, to: string) => anchors?.push(...anchors.filter(anchor => anchor.nodeId === from).map(anchor => ({ ...anchor, nodeId: to })));
    for (const type of ["questionAnswer", "questionAnalysis"] as const) {
      const own = (question: ChalkLeeQuestionNode) => question.content.find(region => region.type === type) as Region | undefined;
      const give = (question: ChalkLeeQuestionNode, blocks: ChalkLeeBlockNode[], from: Region) => {
        // A number with nothing after it answers nothing.
        if (saysNothing(blocks)) return;
        const region = { type, attrs: { id: `node_${randomUUID()}` }, content: blocks } as Region;
        copyAnchors(from.attrs.id, region.attrs.id);
        // An answer stands before its solution.
        const solution = type === "questionAnswer" ? question.content.findIndex(item => item.type === "questionAnalysis") : -1;
        question.content.splice(solution < 0 ? question.content.length : solution, 0, region as never);
      };
      const drop = (holder: ChalkLeeQuestionGroupNode | ChalkLeeQuestionNode, region: Region) => { holder.content = holder.content.filter(item => item !== region) as never; };
      const settleAnchors = (split: Breaks) => { for (const { block, added } of split) for (const id of added) copyAnchors(block.attrs.id, id); changed = true; };
      const regions = group.content.filter((region): region is Region => region.type === type);
      const missing = questions.flatMap((question, index) => own(question) ? [] : [index]);
      const result = regions.length === 1 && missing.length ? taken(regions[0].content as ChalkLeeBlockNode[], missing.map(index => index + 1), type) : undefined;
      if (result) {
        settleAnchors(result.split);
        missing.forEach((index, at) => give(questions[index], result.parts[at], regions[0]));
        if (result.whole.length) regions[0].content = result.whole as never;
        else drop(group, regions[0]);
      }
      // What is about the whole question, or cannot be told apart, is the question's; its answer stands before its solution.
      const giveWhole = (region: Region) => {
        const solution = type === "questionAnswer" ? group.content.findIndex(item => item.type === "questionAnalysis") : -1;
        group.content.splice(solution < 0 ? group.content.length : solution, 0, region as never);
      };
      const whole = () => group.content.find(region => region.type === type) as Region | undefined;
      questions.forEach((question, index) => {
        const region = own(question);
        if (!region) return;
        const blocks = region.content as ChalkLeeBlockNode[], number = index + 1;
        const followers: number[] = [];
        for (let next = index + 1; next < questions.length && !own(questions[next]); next++) followers.push(next + 1);
        for (let count = followers.length; count > 0; count--) {
          const expected = [number, ...followers.slice(0, count)], unnumbered = labelled(blocks, number);
          let found = taken(blocks, expected, type);
          if (!found && unnumbered.length) { found = taken(unnumbered, expected, type); if (found?.byName) found = undefined; }
          if (!found || found.whole.length && whole()) continue;
          const { split, parts, whole: rest } = found;
          settleAnchors(split);
          parts.slice(1).forEach((items, at) => give(questions[expected[at + 1] - 1], items, region));
          if (rest.length) {
            const shared = { type, attrs: { id: `node_${randomUUID()}` }, content: rest } as Region;
            copyAnchors(region.attrs.id, shared.attrs.id);
            giveWhole(shared);
          }
          if (saysNothing(parts[0])) drop(question, region);
          else region.content = parts[0] as never;
          return;
        }
        const printed = broken(blocks, ANYWHERE).flatMap(item => item.blocks).map(block => numberOf(block, BARE)).filter(found => !Number.isNaN(found));
        if (printed[0] !== number || numberOf(blocks[0], BARE) !== number) return;
        if (printed.length === 1) {
          const rest = withoutLabel(blocks);
          if (saysNothing(rest)) return;
          region.content = rest as never;
          changed = true;
        } else if (printed.some(found => followers.includes(found)) && !whole() && questions.slice(0, index).every(earlier => !own(earlier))) {
          drop(question, region);
          giveWhole(region);
          changed = true;
        }
      });
    }
  };
  const visit = (block: ChalkLeeBlockNode) => {
    if (block.type !== "questionGroup") return;
    for (const region of block.content) if (region.type === "subQuestionList") (region.content as ChalkLeeBlockNode[]).forEach(visit);
    place(block);
  };
  document.content.content.forEach(visit);
  if (!changed || !document.provenance?.anchors) return;
  // A region that is empty now, and a line that was only a part's number, are gone.
  const ids = new Set<string>();
  const collect = (node: { attrs?: { id?: string }; content?: unknown[] }) => {
    if (node.attrs?.id) ids.add(node.attrs.id);
    node.content?.forEach(child => collect(child as never));
  };
  collect(document.content as never);
  document.provenance.anchors = document.provenance.anchors.filter(anchor => ids.has(anchor.nodeId));
}
