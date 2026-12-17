import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  CHALKLEE_ORDINARY_CATEGORY, chalkLeeCategoryFromText, chalkLeeCategoryName, chalkLeeQuestionCategoryOf, chalkLeeStyleKeyFor, chalkLeeStyleSelector,
  isChalkLeeNumberedCategory, type ChalkLeeStyleTable
} from "@chalklee/format";
import { chalkLeeBoxKindMembers, chalkLeeIsBoxKind } from "./boxKinds";
import { chalkLeeBoxTitleWord } from "./boxNumbering";
import { chalkLeeStyleKeyLabel } from "./paragraphStyleEdits";
import { chalkLeeClassKind, chalkLeeClassOfKind } from "./questionCategories";

/**
 * 排版: what a click on the paper picks is never the one paragraph under the pointer but every paragraph of its kind —
 * all 标题 2, all 题干, all 答案 — as a paper is laid out by kinds. A part of a question is picked within its class:
 * 二类题的题干 (`q.2.stem`), or for 一类题 the questions' own 题干 (`q.stem`). `numbers` is the numbers of 一类题; a
 * number of 二类题 (例1) is picked with its class (`class.2`), whose page says how it numbers. A box is picked by its
 * frame or title, as every box of its kind (see boxKinds); what is in it is picked as anywhere else.
 */
export type ChalkLeeTypesetKind = string;
export const CHALKLEE_TYPESET_NUMBERS = "numbers";
/** A box under the pointer: its kind is read from the document once the box is found. */
export const CHALKLEE_TYPESET_BOX = "box";

export type ChalkLeeTypesetTarget = { kind: ChalkLeeTypesetKind; label: string; element: HTMLElement };

const within = (root: HTMLElement, element: HTMLElement | null) => element && root.contains(element) ? element : null;

/**
 * The kind under the pointer on the paper, the innermost that has a look of its own; null off the words. `styles`
 * names the document's 题类.
 */
export function chalkLeeTypesetTarget(target: EventTarget | null, root: HTMLElement | null, styles?: ChalkLeeStyleTable): ChalkLeeTypesetTarget | null {
  if (!(target instanceof Element) || !root || !root.contains(target)) return null;
  const box = within(root, target.closest<HTMLElement>(".chalklee-box[data-node-id]"));
  if (box && !target.closest(".chalklee-box-content > *")) {
    const word = chalkLeeBoxTitleWord(box.querySelector(".chalklee-question-frame-label-text")?.textContent ?? "");
    return { kind: CHALKLEE_TYPESET_BOX, label: word || "框", element: box };
  }
  // The class of the question under the pointer: the innermost that has one, a group's subquestions going with it.
  const question = within(root, target.closest<HTMLElement>(".chalklee-question-object"));
  const classed = question?.closest<HTMLElement>(".chalklee-question-object[data-chalklee-category]");
  const found = chalkLeeCategoryFromText(classed && root.contains(classed) ? classed.dataset.chalkleeCategory : undefined);
  const category = isChalkLeeNumberedCategory(found) ? found : CHALKLEE_ORDINARY_CATEGORY;
  const number = within(root, target.closest<HTMLElement>(".chalklee-question-number"));
  if (number) {
    if (category === CHALKLEE_ORDINARY_CATEGORY) return { kind: CHALKLEE_TYPESET_NUMBERS, label: "题号", element: number };
    return { kind: chalkLeeClassKind(category), label: chalkLeeCategoryName(styles, category), element: classed ?? number };
  }
  const option = within(root, target.closest<HTMLElement>("[data-chalklee-option]"));
  if (option) {
    const kind = chalkLeeClassKind(category, "option");
    return { kind, label: chalkLeeStyleKeyLabel(kind, styles), element: option };
  }
  const region = within(root, target.closest<HTMLElement>('[data-chalklee-region="stem"], [data-chalklee-region="answer"], [data-chalklee-region="analysis"]'));
  if (region) {
    const kind = chalkLeeClassKind(category, region.dataset.chalkleeRegion as "stem");
    return { kind, label: chalkLeeStyleKeyLabel(kind, styles), element: region };
  }
  // Elsewhere on a question of a class (its frame, the space between its parts): the class whole.
  if (classed && category !== CHALKLEE_ORDINARY_CATEGORY && target.closest(".chalklee-question-object") === classed) {
    return { kind: chalkLeeClassKind(category), label: chalkLeeCategoryName(styles, category), element: classed };
  }
  const paragraph = within(root, target.closest<HTMLElement>("[data-pstyle]"));
  const kind = paragraph?.dataset.pstyle;
  if (!paragraph || !kind) return null;
  // An empty line has no look to show.
  if (!paragraph.textContent?.trim() && !paragraph.querySelector("math-field, img, svg")) return null;
  return { kind, label: chalkLeeStyleKeyLabel(kind), element: paragraph };
}

/**
 * Where every paragraph of a kind is drawn, to show them all at once; null for a kind the paper has no place for. A
 * kind of box is its boxes, read from the document.
 */
export function chalkLeeTypesetSelector(kind: ChalkLeeTypesetKind, doc?: ProseMirrorNode): string | null {
  // 一类题's numbers: the numbers of questions no class numbers apart.
  if (kind === CHALKLEE_TYPESET_NUMBERS) return ".chalklee-question-number:not([data-chalklee-category]:not([data-chalklee-category=\"1\"]) *)";
  const whole = chalkLeeClassOfKind(kind);
  if (whole && !whole.part) {
    return whole.category === CHALKLEE_ORDINARY_CATEGORY
      ? '.chalklee-question-object:not([data-chalklee-category]):not(.chalklee-question-object .chalklee-question-object)'
      : `.chalklee-question-object[data-chalklee-category="${whole.category}"]`;
  }
  if (chalkLeeIsBoxKind(kind)) {
    const members = doc ? chalkLeeBoxKindMembers(doc, kind) : [];
    return members.length ? members.map(member => `.chalklee-box[data-node-id="${member.id.replace(/["\\]/g, "\\$&")}"]`).join(", ") : null;
  }
  return chalkLeeStyleSelector(kind);
}

const REGION_NODES: Readonly<Record<string, string>> = {
  "q.stem": "questionStem", "q.option": "option", "q.answer": "questionAnswer", "q.analysis": "questionAnalysis"
};
const REGIONS = new Set(["questionStem", "questionMaterial", "questionAnswer", "questionAnalysis", "option"]);

/** How many places of the kind the whole paper has, for 全部 标题 2（6 处）: read from the document, not the screen. */
export function chalkLeeTypesetCount(doc: ProseMirrorNode, kind: ChalkLeeTypesetKind): number {
  if (chalkLeeIsBoxKind(kind)) return chalkLeeBoxKindMembers(doc, kind).length;
  let count = 0;
  const picked = chalkLeeClassOfKind(kind);
  if (picked && picked.category !== CHALKLEE_ORDINARY_CATEGORY) {
    // Questions of the class on the paper and in its boxes, a group's subquestions going with their group; or the
    // parts of the kind in them.
    const node = picked.part ? REGION_NODES[`q.${picked.part}`] : null;
    const visit = (parent: ProseMirrorNode) => parent.forEach(child => {
      if (child.type.name === "box") { visit(child); return; }
      if (chalkLeeQuestionCategoryOf(child.attrs.category) !== picked.category) return;
      if (!node) { count += 1; return; }
      child.descendants(inner => { if (inner.type.name === node) count += 1; return true; });
    });
    visit(doc);
    return count;
  }
  if (picked && !picked.part) {
    doc.descendants(node => {
      if ((node.type.name === "question" || node.type.name === "questionGroup") && !isChalkLeeNumberedCategory(node.attrs.category)) count += 1;
      return node.type.name !== "question" && node.type.name !== "questionGroup";
    });
    return count;
  }
  const region = REGION_NODES[kind];
  doc.descendants(node => {
    if (kind === CHALKLEE_TYPESET_NUMBERS) {
      if ((node.type.name === "question" || node.type.name === "questionGroup") && !isChalkLeeNumberedCategory(node.attrs.category)) count += 1;
      return true;
    }
    if (region) {
      if (node.type.name === region) count += 1;
      return true;
    }
    // 正文 is the running text: a question part's paragraphs are drawn by their part.
    if (kind === "body" && REGIONS.has(node.type.name)) return false;
    if (chalkLeeStyleKeyFor(node) === kind) count += 1;
    return !node.isTextblock;
  });
  return count;
}
