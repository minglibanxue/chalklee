import { randomUUID } from "node:crypto";
import type { ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeQuestionGroupNode, ChalkLeeQuestionNode } from "@chalklee/format";
import { importSectionLabel } from "../../shared/conversion/answerSource";
import { importText } from "../../shared/conversion/importDocument";

/** "完成10~14题" says which questions a material is for, "完成下面三题" how many, and "完成下面小题" only that they follow. */
const RANGE = /(?:完成|回答)\s*第?\s*(\d{1,3})\s*[~～—–\-－至到]+\s*(\d{1,3})\s*小?题/;
const FOLLOWING = /(?:完成|回答)(?:下面|下列|后面|以下)的?(?:([两二三四五六])[个道]?小?题|各?小题|各题)/;
const COUNTS: Record<string, number> = { 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
/** A short line such as "阅读下面的文言文，完成10~14题。" stays over the group, as a section's instructions do. */
const INSTRUCTION = /^\s*(?:阅读|根据|结合|请)/;
/** How much a material says where it has nothing but words. "听第二段对话，回答第8~9小题。" is none. */
const LEAST_WORDS = 40;
const MATERIAL = new Set(["paragraph", "image", "graphic", "table", "blockMath", "heading"]);

type Asked = { from?: number; to?: number; count?: number };
function asks(block: ChalkLeeBlockNode | undefined): Asked | undefined {
  if (block?.type !== "paragraph") return undefined;
  const text = importText(block), range = text.match(RANGE), following = range ? null : text.match(FOLLOWING);
  return range ? { from: Number(range[1]), to: Number(range[2]) } : following ? { ...(following[1] ? { count: COUNTS[following[1]] } : {}) } : undefined;
}

const numberOf = (block: ChalkLeeBlockNode | undefined) => block?.type === "question" && block.attrs.number.mode === "fixed"
  ? Number(block.attrs.number.label.match(/^\s*(\d{1,3})\s*[.．、]?\s*$/)?.[1] ?? NaN) : NaN;

/** How many of the questions after a material are its own; 0 where the paper does not say it plainly. */
function members(asked: Asked, run: readonly ChalkLeeBlockNode[], before: ChalkLeeBlockNode | undefined, after: ChalkLeeBlockNode | undefined): number {
  if (asked.from !== undefined && asked.to !== undefined) {
    const count = asked.to - asked.from + 1;
    return count >= 2 && count <= 12 && numberOf(run[0]) === asked.from && run.length >= count ? count : 0;
  }
  if (asked.count) return run.length >= asked.count ? asked.count : 0;
  // All that a section has, from its title to the next.
  if (before?.type === "heading" && (!after || after.type === "heading")) return run.length >= 2 && run.length <= 6 ? run.length : 0;
  // A few choices up to the next material or title. Other questions may be ones of their own.
  const choices = run.every(question => question.type === "question" && question.content.some(region => region.type === "optionGroup"));
  return choices && run.length >= 2 && run.length <= 4 && (after?.type === "heading" || after?.type === "questionGroup" || asks(after)) ? run.length : 0;
}

/**
 * A material and the questions it says it is for are one group, as they are when the model organizes them so; left apart,
 * a question put into the question bank would be without its material. The material begins at the line that says so:
 * where something else stands right before it, it may have begun there, and is left as it is.
 */
export function groupMaterials(document: ChalkLeeDocument): void {
  const blocks = document.content.content as ChalkLeeBlockNode[], anchors = document.provenance?.anchors;
  // Where everything in a new part of the document was printed, each place once.
  const copyAnchors = (from: readonly ChalkLeeBlockNode[], to: string) => {
    const ids = new Set(from.map(block => block.attrs.id)), seen = new Set<string>();
    anchors?.push(...anchors.filter(anchor => ids.has(anchor.nodeId) && !anchor.locator.note).flatMap(anchor => {
      const copy = { ...anchor, nodeId: to }, key = JSON.stringify(copy);
      if (seen.has(key)) return [];
      seen.add(key);
      return [copy];
    }));
  };
  for (let start = 0; start < blocks.length; start++) {
    const asked = asks(blocks[start]), before = blocks[start - 1];
    if (!asked || before && !["question", "questionGroup", "heading"].includes(before.type)) continue;
    let first = start + 1;
    while (first < blocks.length && MATERIAL.has(blocks[first].type) && !asks(blocks[first]) && !(blocks[first].type === "heading" && importSectionLabel(importText(blocks[first])))) first++;
    let end = first;
    while (numberOf(blocks[end]) > 0 && (end === first || numberOf(blocks[end]) === numberOf(blocks[end - 1]) + 1)) end++;
    const count = members(asked, blocks.slice(first, end), before, blocks[end]);
    const from = first > start + 1 && INSTRUCTION.test(importText(blocks[start])) && importText(blocks[start]).length <= LEAST_WORDS ? start + 1 : start;
    const material = blocks.slice(from, first);
    if (!count || !material.some(block => ["image", "graphic", "table"].includes(block.type) || JSON.stringify(block).includes('"imageInline"'))
      && material.reduce((sum, block) => sum + importText(block).length, 0) < LEAST_WORDS) continue;
    const questions = blocks.slice(first, first + count) as ChalkLeeQuestionNode[];
    const id = () => `node_${randomUUID()}`, group = id(), region = id(), list = id();
    // A material has no headings of its own; the title or source of a passage is a line of it.
    const lines = material.map(block => block.type === "heading" ? { type: "paragraph", attrs: { id: block.attrs.id, ...(block.attrs.textAlign ? { textAlign: block.attrs.textAlign } : {}) }, content: block.content } : block);
    blocks.splice(from, first + count - from, { type: "questionGroup", attrs: { id: group, kind: "reading", number: { mode: "continue" } }, content: [
      { type: "questionMaterial", attrs: { id: region }, content: lines }, { type: "subQuestionList", attrs: { id: list }, content: questions }] } as ChalkLeeQuestionGroupNode);
    copyAnchors([...material, ...questions], group);
    copyAnchors(material, region);
    copyAnchors(questions, list);
    start = from;
  }
}
