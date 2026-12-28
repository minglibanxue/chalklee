import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  CHALKLEE_ORDINARY_CATEGORY, chalkLeeCategoryFromText, chalkLeeCategoryName, chalkLeeClassStyleKey, chalkLeeStyleSelector, isChalkLeeNumberedCategory, isChalkLeeOrdinaryApart, type ChalkLeeStyleTable
} from "@chalklee/format";
import { chalkLeeBoxKindMembers, chalkLeeIsBoxKind } from "./boxKinds";
import { chalkLeeBoxTitleWord } from "./boxNumbering";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeStyleKeyLabel } from "./paragraphStyleEdits";
import { chalkLeeClassKind, chalkLeeClassOfKind } from "./questionCategories";
import { subquestionStyleTarget } from "./questionDrag";

/**
 * 排版: what a click on the paper picks is never the one paragraph under the pointer but every paragraph of its kind —
 * all 标题 2, all 题干, all 答案 — as a paper is laid out by kinds. A part of a question is picked within its class:
 * 例题的题干 (`q.2.stem`), or for 普通题 the questions' own 题干 (`q.stem`). `numbers` is the numbers of 普通题; a
 * number of 例题 (例1) is picked with its class (`class.2`), whose page says how it numbers. A box is picked by its
 * frame, title or words, as every box of its kind (see boxKinds), whose page sets the words too; a table or question
 * in it is picked as anywhere else.
 */
export type ChalkLeeTypesetKind = string;
export const CHALKLEE_TYPESET_NUMBERS = "numbers";
/** A box under the pointer: its kind is read from the document once the box is found. */
export const CHALKLEE_TYPESET_BOX = "box";
/**
 * A table with lines, picked by itself (`table:` and its id) as each can be drawn its own way; a table drawn without
 * lines is laid out as words are.
 */
const TABLE_KIND = "table:";
const DRAWN_TABLES = '[data-chalklee-table]:not([data-borderless="true"])';
/** The id of the table a kind picks; null for any other kind. */
export const chalkLeeTypesetTableId = (kind: ChalkLeeTypesetKind | null | undefined) => kind?.startsWith(TABLE_KIND) ? kind.slice(TABLE_KIND.length) : null;

export type ChalkLeeTypesetTarget = { kind: ChalkLeeTypesetKind; label: string; element: HTMLElement };

const within = (root: HTMLElement, element: HTMLElement | null) => element && root.contains(element) ? element : null;

/** The class a picked kind belongs to: the class itself, a part of it, or 普通题's numbers. */
function classOfPick(kind: ChalkLeeTypesetKind | null | undefined) {
  if (!kind) return null;
  if (kind === CHALKLEE_TYPESET_NUMBERS) return CHALKLEE_ORDINARY_CATEGORY;
  return chalkLeeClassOfKind(kind)?.category ?? null;
}

/**
 * The kind under the pointer on the paper; null off the words. A question is picked whole first, as the class it is
 * in (普通题, 例题); with its class picked, or a part of it, what is under the pointer within it is picked: its
 * stem, options, answer, number. Elsewhere the innermost kind that has a look of its own. `styles` names the
 * document's 题类; `picked` is the kind picked now.
 */
export function chalkLeeTypesetTarget(target: EventTarget | null, root: HTMLElement | null, styles?: ChalkLeeStyleTable, picked?: ChalkLeeTypesetKind | null, point?: { clientX: number; clientY: number }): ChalkLeeTypesetTarget | null {
  if (!(target instanceof Element) || !root || !root.contains(target)) return null;
  const subquestion = subquestionStyleTarget(target, point);
  if (subquestion) return { kind: "subNumbers", label: "小题", element: subquestion };
  const box = within(root, target.closest<HTMLElement>(".chalklee-box[data-node-id]"));
  const pickBox = () => ({ kind: CHALKLEE_TYPESET_BOX, label: chalkLeeBoxTitleWord(box!.querySelector(".chalklee-question-frame-label-text")?.textContent ?? "") || "知识", element: box! });
  if (box && !target.closest(".chalklee-box-content > *")) return pickBox();
  // The class of the question under the pointer: the innermost that has one, a group's subquestions going with it.
  const question = within(root, target.closest<HTMLElement>(".chalklee-question-object"));
  const classed = question?.closest<HTMLElement>(".chalklee-question-object[data-chalklee-category]");
  const found = chalkLeeCategoryFromText(classed && root.contains(classed) ? classed.dataset.chalkleeCategory : undefined);
  const category = isChalkLeeNumberedCategory(found) ? found : CHALKLEE_ORDINARY_CATEGORY;
  // The question as its class shows it: 普通题 the outermost question, a group with its subquestions.
  let whole = category === CHALKLEE_ORDINARY_CATEGORY ? question : classed && root.contains(classed) ? classed : question;
  if (category === CHALKLEE_ORDINARY_CATEGORY) {
    for (let outer = whole?.parentElement?.closest<HTMLElement>(".chalklee-question-object"); outer && root.contains(outer); outer = outer.parentElement?.closest<HTMLElement>(".chalklee-question-object")) whole = outer;
  }
  if (question && whole && classOfPick(picked) !== category) return { kind: chalkLeeClassKind(category), label: chalkLeeCategoryName(styles, category), element: whole };
  const table = within(root, target.closest<HTMLElement>(DRAWN_TABLES));
  if (table?.dataset.tableId) return { kind: `${TABLE_KIND}${table.dataset.tableId}`, label: "表格", element: table };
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
  const region = within(root, target.closest<HTMLElement>("[data-chalklee-region]"));
  // The words of a question in parts before its parts are its stem; a passage shared by questions is 正文, below.
  const material = region?.dataset.chalkleeRegion === "material";
  const part = material ? region!.closest('.group:is([data-question-number-mode="auto"], [data-question-number-mode="fixed"])') ? "stem" : null : region?.dataset.chalkleeRegion;
  if (region && (part === "stem" || part === "answer" || part === "analysis")) {
    const kind = chalkLeeClassKind(category, part);
    return { kind, label: chalkLeeStyleKeyLabel(kind, styles), element: region };
  }
  // Elsewhere on a question (its frame, the space between its parts): the class whole.
  if (!material && whole && target.closest(".chalklee-question-object") === whole) {
    return { kind: chalkLeeClassKind(category), label: chalkLeeCategoryName(styles, category), element: whole };
  }
  const paragraph = within(root, target.closest<HTMLElement>("[data-pstyle]"));
  const kind = paragraph?.dataset.pstyle;
  if (!paragraph || !kind) return null;
  if (box && !question && kind === "body") return pickBox();
  // An empty line has no look to show.
  if (!paragraph.textContent?.trim() && !paragraph.querySelector("math-field, img, svg")) return null;
  return { kind, label: chalkLeeStyleKeyLabel(kind, styles), element: paragraph };
}

/**
 * Where every paragraph of a kind is drawn, to show them all at once; null for a kind the paper has no place for. A
 * kind of box is its boxes, read from the document.
 */
export function chalkLeeTypesetSelector(kind: ChalkLeeTypesetKind, doc?: ProseMirrorNode): string | null {
  if (kind === "subNumbers") return '.chalklee-question-object.group:not([data-question-number-mode="continue"], [data-question-role="matching"]) [data-chalklee-subquestions] .chalklee-question-object:not([data-source-blank="true"])';
  // 普通题's numbers: the numbers of questions no class numbers apart.
  if (kind === CHALKLEE_TYPESET_NUMBERS) return ".chalklee-question-number:not([data-chalklee-category]:not([data-chalklee-category=\"1\"]) *)";
  const tableId = chalkLeeTypesetTableId(kind);
  if (tableId !== null) return `[data-chalklee-table][data-table-id="${tableId.replace(/["\\]/g, "\\$&")}"]`;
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
  // 普通题's 题干 is every question's, as their looks are, until 普通题 has looks of its own.
  const styles = (doc?.attrs.runtimeLayout as ChalkLeeEditorLayout | null | undefined)?.styles;
  return chalkLeeStyleSelector(whole?.category === CHALKLEE_ORDINARY_CATEGORY && isChalkLeeOrdinaryApart(styles) ? chalkLeeClassStyleKey(whole.category, whole.part) : kind);
}

/**
 * How the selected kind is marked on the paper. Paragraphs that follow one another are tinted as selected words are:
 * a frame round each would double every line between them. A heading, a box, a number stands alone and is framed.
 */
export function chalkLeeTypesetSelectionCss(kind: ChalkLeeTypesetKind): string {
  const alone = /^h[1-6]$/.test(kind) || kind === "subNumbers" || kind === CHALKLEE_TYPESET_NUMBERS || chalkLeeTypesetTableId(kind) !== null || chalkLeeIsBoxKind(kind) || chalkLeeClassOfKind(kind)?.part === "";
  return alone ? "outline: .5px solid rgb(var(--cm-theme-accent-rgb) / .7); outline-offset: 2px;" : "box-shadow: inset 0 0 0 100vmax rgb(var(--cm-theme-accent-rgb) / .08) !important;";
}
