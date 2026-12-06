import type { ChalkLeeDocument } from "@chalklee/format";
import { importLetteredLabel, importQuestionLabel } from "../../shared/conversion/questionAnchors";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };

/**
 * What worked examples and the practice after them are printed with: 例1, 【典例2】, 变式1-1, 跟踪训练3, 【练2】, and a
 * handout's 辨1 (辨析) and 拓2 (拓展). Plain exercise numbers (练习4, 习题5, 第6题) are the paper's own numbering, not a kind
 * of question of their own.
 */
const NAMES = "典型例题|典例|例题?|变式(?:训练|练习|演练|题)?|(?:跟踪|对点|针对|即时|巩固|课堂|随堂|当堂|拓展|迁移)(?:训练|练习|检测|演练|应用)|举一反三|练|辨析?|拓展?";
const PRINTED = new RegExp(`^([【\\[〔]?)\\s*(${NAMES})\\s*(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,2}))?\\s*([】\\]〕]?)\\s*[.．、:：]?$`);

interface PrintedLabel { name: string; number: number; sub?: number; brackets: boolean }

/** 例1, 【例1】, 例 1．, 变式1-2: the kind of question a label names and its number as printed. */
export function importPrintedExampleLabel(text: string): PrintedLabel | undefined {
  const found = PRINTED.exec(text.normalize("NFKC").trim());
  if (!found || !found[1] !== !found[5]) return undefined;
  return { name: found[2], number: Number(found[3]), ...(found[4] ? { sub: Number(found[4]) } : {}), brackets: Boolean(found[1]) };
}

/** A label as a question's number prints it: 例1, 【例1】, 变式1-1, without the stop after it. */
const writtenLabel = (label: PrintedLabel) => {
  const name = `${label.name}${label.number}${label.sub !== undefined ? `-${label.sub}` : ""}`;
  return label.brackets ? `【${name}】` : name;
};

/** Leading text nodes of a paragraph, up to the first formula, picture or other inline node. */
export const leadingText = (paragraph: Node) => {
  let text = "";
  for (const node of paragraph.content ?? []) {
    if (node.type !== "text") break;
    text += node.text ?? "";
  }
  return text;
};

/** Takes the first `length` characters, all in leading text nodes, off a paragraph, and the space after them. */
export function dropLeadingText(paragraph: Node, length: number) {
  let left = length;
  const content = [...paragraph.content ?? []];
  while (content.length && content[0].type === "text") {
    const text = content[0].text ?? "";
    if (left >= text.length) { left -= text.length; content.shift(); continue; }
    const rest = text.slice(left).replace(/^[\s　]+/, "");
    if (rest) content[0] = { ...content[0], text: rest };
    else content.shift();
    left = 0;
    break;
  }
  if (left > 0) return;
  if (content[0]?.type === "text") {
    const rest = content[0].text!.replace(/^[\s　]+/, "");
    if (rest) content[0] = { ...content[0], text: rest };
    else content.shift();
  }
  paragraph.content = content;
}

/** Where a question's printed label can sit in its words: the first paragraph of its stem, or of a group's material. */
const openingParagraph = (node: Node) => {
  const region = node.content?.find(child => child.type === (node.type === "question" ? "questionStem" : "questionMaterial"));
  const first = region?.content?.[0];
  return region && first?.type === "paragraph" ? { region, paragraph: first } : undefined;
};

/** "A1 ", "B2．": a lettered label at the start of the words, as printed, with the stop and space after it. */
const LETTERED_PRINTED = /^[ \t]*[A-Z][0-9０-９]{1,2}[ \t]*[.．、:：]?/;
const LETTERED_NUMBER = /^([A-Z])(\d{1,2})$/;

/** The same label however it is spaced or stopped: "例 1．" and "例1", "【例1】" and "[例1]". */
const sameLabel = (left: string, right: string) => {
  const plain = (text: string) => text.normalize("NFKC").replace(/\s+/g, "").replace(/[.．、:：]+$/, "").replace(/^\[(.*)\]$/, "【$1】");
  return plain(left) === plain(right);
};

/**
 * Questions numbered with a label the original prints (例1, 【变式1-1】, 跟踪训练2, 练1, a handout's 辨1 and 拓2, and
 * homework numbered by level, A1, A2…) take it as their own number, printed as written where a number goes: the
 * teacher reads it in the outline, edits it among the question's properties and steps through it like any number, and
 * the label leaves the words. A letter numbers questions once it numbers a run (its 1 and its 2), so a lone
 * "H2 在空气中燃烧" stays words. A label given as the number and printed again at the start of the words is taken off
 * them. Plain exercise numbers (练习4, 第6题) stay in the words, as the paper's own numbering.
 */
export function numberImportPrintedLabels(document: ChalkLeeDocument) {
  type Found = { node: Node; region: Node; paragraph: Node; length: number; label: string; letter?: { letter: string; number: number } };
  const found: Found[] = [];
  const runs = new Map<string, Set<number>>();
  const count = (letter: string, number: number) => runs.set(letter, (runs.get(letter) ?? new Set()).add(number));
  for (const node of document.content.content as Node[]) {
    if (node.type !== "question" && node.type !== "questionGroup") continue;
    const number = node.attrs?.number, opening = openingParagraph(node);
    const text = opening ? leadingText(opening.paragraph) : "";
    if (number?.mode === "fixed") {
      const fixed = String(number.label ?? "").trim(), lettered = fixed.match(LETTERED_NUMBER);
      if (lettered) count(lettered[1], Number(lettered[2]));
      if (!opening || !fixed || /^\d+$/.test(fixed)) continue;
      const printed = importQuestionLabel(text)?.label ?? text.match(LETTERED_PRINTED)?.[0];
      if (printed && sameLabel(printed, fixed)) found.push({ node, ...opening, length: text.indexOf(printed.trim()) + printed.trim().length, label: fixed });
      continue;
    }
    if ((number && number.mode !== "none") || !opening) continue;
    const printed = importQuestionLabel(text), example = printed && importPrintedExampleLabel(printed.label);
    if (example) {
      found.push({ node, ...opening, length: text.indexOf(printed!.label) + printed!.label.length, label: writtenLabel(example) });
      continue;
    }
    const lettered = importLetteredLabel(text);
    if (!lettered) continue;
    count(lettered.letter, lettered.number);
    found.push({ node, ...opening, length: text.match(LETTERED_PRINTED)![0].length, label: lettered.label, letter: lettered });
  }
  for (const { node, region, paragraph, length, label, letter } of found) {
    if (letter && !(runs.get(letter.letter)?.has(1) && runs.get(letter.letter)?.has(2))) continue;
    dropLeadingText(paragraph, length);
    // A label printed on a line of its own leaves nothing there.
    if (!(paragraph.content ?? []).length && (region.content ?? []).length > 1) region.content!.shift();
    node.attrs = { ...node.attrs, number: { mode: "fixed", label } };
  }
}
