import { randomUUID } from "node:crypto";
import type { ChalkLeeBlockNode, ChalkLeeDocument, ChalkLeeQuestionNode } from "@chalklee/format";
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
const opensWith = (block: ChalkLeeBlockNode | undefined, letter: string) => {
  const label = block?.type === "paragraph" && block.content?.[0]?.type === "text" ? block.content[0].text.match(LABEL) : null;
  return label?.[1] === letter && (block as Extract<ChalkLeeBlockNode, { type: "paragraph" }>).content!.length + importText(block).replace(LABEL, "").trim().length > 1;
};

/**
 * A question that goes over a page can be given only its first choices, with the others left as lines after it: A and B
 * in question 13, then "C. …" and "D. …" before question 14. Where the lines right after it take the letters up from
 * its last choice, they are its choices too. A question with four or more may be followed by anything, as "E. coli".
 */
export function takeBackChoices(document: ChalkLeeDocument): void {
  const blocks = document.content.content as ChalkLeeBlockNode[], anchors = document.provenance?.anchors;
  for (let index = 0; index < blocks.length - 1; index++) {
    const question = lastQuestion(blocks[index]), groups = question?.content.filter(region => region.type === "optionGroup") ?? [];
    if (groups.length !== 1) continue;
    const group = groups[0] as Extract<ChalkLeeQuestionNode["content"][number], { type: "optionGroup" }>, choices = group.content;
    if (choices.length < 2 || choices.length > 3 || choices.some((choice, at) => choice.attrs.label !== String.fromCharCode(65 + at))) continue;
    while (opensWith(blocks[index + 1], String.fromCharCode(65 + choices.length))) {
      const [line] = blocks.splice(index + 1, 1) as Extract<ChalkLeeBlockNode, { type: "paragraph" }>[], [first, ...rest] = line.content!;
      const text = first.type === "text" ? first.text.replace(LABEL, "") : "", id = `node_${randomUUID()}`;
      choices.push({ type: "option", attrs: { label: String.fromCharCode(65 + choices.length), id }, content: [{ ...line, content: [...(text ? [{ ...first, text }] : []), ...rest] }] } as never);
      // Where it was printed goes with it.
      anchors?.push(...anchors.filter(anchor => anchor.nodeId === line.attrs.id).map(anchor => ({ ...anchor, nodeId: id })));
    }
  }
}
