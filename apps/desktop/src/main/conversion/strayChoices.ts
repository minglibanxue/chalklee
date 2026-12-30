import { randomUUID } from "node:crypto";
import type { ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeOptionNode, ChalkLeeParagraphNode, ChalkLeeQuestionNode } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";

const LABEL = /^\s*([A-H])\s*[.．、:：)）]\s*/;

/** A question itself, or the last part of a group. */
function lastQuestion(block: ChalkLeeBlockNode): ChalkLeeQuestionNode | undefined {
  if (block.type === "question") return block;
  const list = block.type === "questionGroup" ? block.content.find(region => region.type === "subQuestionList") : undefined;
  const last = list?.type === "subQuestionList" ? (list.content as ChalkLeeBlockNode[]).at(-1) : undefined;
  return last && lastQuestion(last);
}

/** A paragraph that opens with this letter as its label, and has something after it. */
const opensWith = (block: ChalkLeeBlockNode | undefined, letter: string): block is ChalkLeeParagraphNode => {
  if (block?.type !== "paragraph" || block.content?.[0]?.type !== "text") return false;
  return block.content[0].text.match(LABEL)?.[1] === letter && block.content.length + importText(block).replace(LABEL, "").trim().length > 1;
};

function choice(line: ChalkLeeParagraphNode, label: string): ChalkLeeOptionNode {
  const [first, ...rest] = line.content!;
  const content = [...rest];
  if (first.type === "text") {
    const text = first.text.replace(LABEL, "");
    if (text) content.unshift({ ...first, text });
  }
  return { type: "option", attrs: { label, id: `node_${randomUUID()}` }, content: [{ ...line, content }] };
}

/** A choice can be set as four paragraphs at the end of the stem, even with its answer already printed.
 * Require a place for the answer before the complete run. Keep diagrams with the stem and leave lists in prose alone. */
function choicesInsideStem(block: ChalkLeeBlockNode, moved: Map<string, string>) {
  if (block.type === "questionGroup") {
    for (const region of block.content) if (region.type === "subQuestionList") region.content.filter(item => item.type === "question").forEach(part => choicesInsideStem(part, moved));
    return;
  }
  if (block.type !== "question" || block.content.some(region => region.type === "optionGroup")) return;
  const stem = block.content[0].content;
  if (stem.length < 5) return;
  const lines = stem.slice(-4);
  if (!lines.every((line, i): line is ChalkLeeParagraphNode => opensWith(line, "ABCD"[i]))) return;
  const before = stem.slice(0, -4).map(importText).join(" ");
  if (!/[（(]\s*(?:(?:[A-D]\s*){0,4}|\\textbf\{[A-D]{1,4}\}\s*)[）)]\s*[。.]?\s*$/.test(before)) return;
  const options = lines.map((line, i) => choice(line, "ABCD"[i]));
  stem.splice(-4);
  block.content.splice(1, 0, { type: "optionGroup", attrs: { id: `node_${randomUUID()}`, layout: "auto" }, content: options });
  options.forEach((option, i) => moved.set(lines[i].attrs.id, option.attrs.id));
}

/**
 * A question that goes over a page can be given only its first choices, with the others left as lines after it: A and B
 * in question 13, then "C. …" and "D. …" before question 14. Where the lines right after it take the letters up from
 * its last choice, they are its choices too. A question with four or more may be followed by anything, as "E. coli".
 */
export function takeBackChoices(document: ChalkLeeDocument): void {
  const blocks = document.content.content as ChalkLeeBlockNode[], anchors = document.provenance?.anchors;
  const moved = new Map<string, string>();
  for (const block of blocks) choicesInsideStem(block, moved);
  for (let index = 0; index < blocks.length - 1; index++) {
    const question = lastQuestion(blocks[index]), groups = question?.content.filter(region => region.type === "optionGroup") ?? [];
    if (groups.length !== 1) continue;
    const group = groups[0] as Extract<ChalkLeeQuestionNode["content"][number], { type: "optionGroup" }>, choices = group.content;
    if (choices.length < 2 || choices.length > 3 || choices.some((choice, at) => choice.attrs.label !== String.fromCharCode(65 + at))) continue;
    while (index + 1 < blocks.length) {
      const line = blocks[index + 1], label = String.fromCharCode(65 + choices.length);
      if (!opensWith(line, label)) break;
      const option = choice(line, label);
      blocks.splice(index + 1, 1);
      choices.push(option);
      moved.set(line.attrs.id, option.attrs.id);
    }
  }
  // Each new option shares the page of its paragraph. Read the book's anchors just once.
  if (moved.size) anchors?.forEach(anchor => {
    const nodeId = moved.get(anchor.nodeId);
    if (nodeId) anchors.push({ ...anchor, nodeId });
  });
}
