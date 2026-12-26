import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { Selection, type EditorState, type Transaction } from "@tiptap/pm/state";
import {
  CHALKLEE_OFFERED_CATEGORIES, CHALKLEE_ORDINARY_CATEGORY, chalkLeeCategoryFromText, chalkLeeCategoryName, chalkLeeCategoryStyleKey, chalkLeeQuestionStyleKey, chalkLeeCategoryNumberText, chalkLeeCategoryNumbering, chalkLeeCategoryNumberingWith, chalkLeeCategoryRelabeled,
  isChalkLeeCategoryName, chalkLeeQuestionCategoryOf, chalkLeeQuestionNumberLook, chalkLeeQuestionNumberText, chalkLeeStyleTableCategories,
  chalkLeeStyleTableWithoutCategory, isChalkLeeCategory, isChalkLeeNumberedCategory, sameChalkLeeValue, type ChalkLeeQuestionCategory, type ChalkLeeStyleTable
} from "@chalklee/format";
import type { ChalkLeeDesign } from "@chalklee/format";
import { CHALKLEE_COMMON_QUESTION_KINDS, chalkLeeClassStyles, chalkLeeClassWords, chalkLeeKindName, normalizeChalkLeeBoxKeywords } from "../../../shared/document/blockKinds";
import { chalkLeeClassStyleName, chalkLeeClassStyleOf, chalkLeeQuestionKindEnsured, chalkLeeWithFramedClassLook } from "../../../shared/document/classLooks";
import type { ChalkLeeLayout } from "../../../shared/document/layouts";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeSetBlockStyleTransaction } from "./numberedBlocks";

export { chalkLeeClassStyleName };

/** The value the paragraph type menu gives a class of question, beside 正文 and the headings. */
export const CHALKLEE_CATEGORY_VALUE = "category:";

/** The menu value for a class of question. */
export const chalkLeeCategoryChoice = (category: ChalkLeeQuestionCategory) => `${CHALKLEE_CATEGORY_VALUE}${category}`;

/** The class a menu value chooses, or null for any other choice. */
export function chalkLeeCategoryOfChoice(choice: string): ChalkLeeQuestionCategory | null {
  if (!choice.startsWith(CHALKLEE_CATEGORY_VALUE)) return null;
  const kind = Number(choice.slice(CHALKLEE_CATEGORY_VALUE.length));
  return isChalkLeeCategory(kind) ? kind : null;
}

/** The value of a kind of question by its name, for one the document does not have yet: 变式, 跟踪训练. */
export const CHALKLEE_QUESTION_KIND_VALUE = "kind:question:";
const KIND_NAME_LIMIT = 8;

/** A name for a kind of question, tidied as it would be kept: it is also what the kind prints before its numbers. */
export function chalkLeeQuestionKindName(raw: string): string | null {
  const name = chalkLeeKindName(raw, KIND_NAME_LIMIT)?.replace(/\s+/g, "") ?? null;
  return isChalkLeeCategoryName(name) ? name : null;
}

const isQuestion = (node: ProseMirrorNode) => node.type.name === "question" || node.type.name === "questionGroup";
/** The class a question numbers itself by, or null for 一类 (a question of no class), which takes the paper's numbers. */
const categoryOf = (node: ProseMirrorNode): ChalkLeeQuestionCategory | null => isChalkLeeNumberedCategory(node.attrs.category) ? node.attrs.category : null;
const stylesOf = (doc: ProseMirrorNode) => (doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;

/** The question a class is set on: the outermost question or group around a position, so a group's subquestions go with it. */
function outermostQuestion($position: ResolvedPos): ChalkLeeTopQuestion | null {
  for (let depth = 1; depth <= $position.depth; depth += 1) {
    const node = $position.node(depth);
    if (isQuestion(node)) return { node, position: $position.before(depth) };
  }
  return null;
}

/** A question or group standing on its own, on the paper or in a box, and where it is. */
export type ChalkLeeTopQuestion = { node: ProseMirrorNode; position: number };

/** The questions the caret is in or a selection covers any of, in order; a subquestion stands for its whole question. */
export function chalkLeeSelectedTopQuestions({ doc, selection }: EditorState): ChalkLeeTopQuestion[] {
  const around = outermostQuestion(selection.$from);
  if (selection.empty) return around ? [around] : [];
  const found: ChalkLeeTopQuestion[] = [];
  doc.nodesBetween(selection.from, selection.to, (node, position) => {
    if (isQuestion(node)) found.push({ node, position });
    return !isQuestion(node);
  });
  return found;
}

/** Every question that is not part of another, in order. */
export function forEachTopQuestion(doc: ProseMirrorNode, visit: (node: ProseMirrorNode, position: number) => void) {
  doc.descendants((node, position) => {
    if (isQuestion(node)) { visit(node, position); return false; }
    return true;
  });
}

/**
 * The document's classes of question, first to last: 普通题, 例题 and 练习, which every document has, then those its
 * style sheet lists and any a question carries that the sheet does not.
 */
export function chalkLeeDocumentCategories(doc: ProseMirrorNode): ChalkLeeQuestionCategory[] {
  let kinds = listedByDoc.get(doc);
  if (!kinds) {
    const found = new Set([...CHALKLEE_OFFERED_CATEGORIES, ...chalkLeeStyleTableCategories(stylesOf(doc))]);
    forEachTopQuestion(doc, node => { const category = categoryOf(node); if (category) found.add(category); });
    listedByDoc.set(doc, kinds = [...found].sort((a, b) => a - b));
  }
  return kinds;
}

/** What a class is called: 普通题, 例题, 练习, 跟踪训练. */
export function chalkLeeCategoryNameIn(doc: ProseMirrorNode, category: ChalkLeeQuestionCategory): string {
  return chalkLeeCategoryName(stylesOf(doc), category);
}

/** The toolbar asks on every step; a document unchanged lists the same. */
const listedByDoc = new WeakMap<ProseMirrorNode, ChalkLeeQuestionCategory[]>();

/** How a class numbers its first question, as the menu shows it beside the name: 1. for 一类, 例1, 练习1, 【变式1-1】. */
export function chalkLeeCategoryFirstNumber(doc: ProseMirrorNode, category: ChalkLeeQuestionCategory): string {
  if (!isChalkLeeNumberedCategory(category)) {
    const layout = doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
    return chalkLeeQuestionNumberText(chalkLeeQuestionNumberLook(layout?.questionNumbering).style, 1);
  }
  const look = chalkLeeCategoryNumbering(stylesOf(doc), category);
  return look ? chalkLeeCategoryNumberText(look, 1, 1) : "";
}

/** The class of the question the caret is in, 一类 for a question of none; `undefined` outside every question. */
export function chalkLeeCategoryAtSelection(state: EditorState): ChalkLeeQuestionCategory | undefined {
  const found = outermostQuestion(state.selection.$from);
  return found ? chalkLeeQuestionCategoryOf(found.node.attrs.category) : undefined;
}

/** Whether the caret can be given a class: it is in a question, or on a line that can become one. */
export function chalkLeeCanSetCategory(state: EditorState): boolean {
  return Boolean(outermostQuestion(state.selection.$from) || chalkLeeSetBlockStyleTransaction(state, "question"));
}

/** The sheet with a class written in, so the document lists it even before its numbering is changed. */
const withCategory = (styles: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory) =>
  !isChalkLeeNumberedCategory(category) || styles?.categories?.[String(category)] ? styles : chalkLeeCategoryNumberingWith(styles, category, {});

function setStyles(transaction: Transaction, styles: ChalkLeeStyleTable | undefined) {
  const current = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!current || JSON.stringify(styles ?? null) === JSON.stringify(current.styles ?? null)) return transaction;
  const { styles: _styles, ...rest } = current;
  return transaction.setDocAttribute("runtimeLayout", styles ? { ...rest, styles } : rest);
}

/**
 * A question given a class numbered apart is numbered by it: a number the question printed as it was gives way to 例1.
 * It looks as its new class does, whatever look it alone had in the other.
 */
function categoryAttrs(node: ProseMirrorNode, category: ChalkLeeQuestionCategory | null) {
  const number = category && node.attrs.number?.mode === "fixed" ? { mode: "auto" } : node.attrs.number;
  return { ...node.attrs, category, ownLook: null, ...(number ? { number } : {}) };
}

/**
 * Sets the class of the question the caret is in: its number and look change with it at once, one undoable step. On a
 * line that is not a question yet, the line becomes one of that class. 一类 makes it an ordinary question again,
 * numbered with the paper.
 */
export function chalkLeeSetCategoryTransaction(state: EditorState, chosen: ChalkLeeQuestionCategory | null): Transaction | null {
  if (chosen !== null && !isChalkLeeCategory(chosen)) return null;
  const category = isChalkLeeNumberedCategory(chosen) ? chosen : null;
  const around = outermostQuestion(state.selection.$from);
  const transaction = around ? closeHistory(state.tr) : chalkLeeSetBlockStyleTransaction(state, "question");
  if (!transaction) return null;
  const found = around ?? outermostQuestion(transaction.selection.$from);
  if (!found || categoryOf(found.node) === category) return around ? null : transaction;
  transaction.setNodeMarkup(found.position, undefined, categoryAttrs(found.node, category));
  return category ? setStyles(transaction, withCategory(stylesOf(transaction.doc), category)) : transaction;
}

/** Sets ticked questions to a class at once, one undoable step, and says how many changed; 一类 makes them ordinary. */
export function chalkLeeSetQuestionsCategoryTransaction(state: EditorState, ids: ReadonlySet<string>, chosen: ChalkLeeQuestionCategory | null): { transaction: Transaction; changed: number } | null {
  if (chosen !== null && !isChalkLeeCategory(chosen)) return null;
  const category = isChalkLeeNumberedCategory(chosen) ? chosen : null;
  const transaction = closeHistory(state.tr);
  let changed = 0;
  forEachTopQuestion(state.doc, (node, position) => {
    if (!ids.has(String(node.attrs.id)) || categoryOf(node) === category) return;
    transaction.setNodeMarkup(position, undefined, categoryAttrs(node, category));
    changed += 1;
  });
  if (!changed) return null;
  return { transaction: category ? setStyles(transaction, withCategory(stylesOf(transaction.doc), category)) : transaction, changed };
}

/**
 * ＋ 新种类: the document has a kind of question of this name, printing it before its numbers (跟踪训练1; 变式1-1, which
 * counts on from the question before it) in the look the document has for such a name — 练习's for 跟踪训练, the ordinary
 * question's where none is for it. The kind it has of that name is the one given back. Null when it cannot be added.
 */
export function chalkLeeAddQuestionKindTransaction(state: EditorState, raw: string): { transaction: Transaction; category: ChalkLeeQuestionCategory; added: boolean } | null {
  const name = chalkLeeQuestionKindName(raw);
  if (!name) return null;
  const listed = chalkLeeDocumentCategories(state.doc), styles = stylesOf(state.doc);
  const known = listed.find(category => chalkLeeCategoryName(styles, category) === name);
  if (known !== undefined) return { transaction: closeHistory(state.tr), category: known, added: false };
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const next = chalkLeeQuestionKindEnsured({ table: styles, css: design?.css ?? "" }, name, listed, true);
  if (!next) return null;
  const transaction = setStyles(closeHistory(state.tr), next.table);
  if (design && next.css !== (design.css ?? "")) transaction.setDocAttribute("runtimeDesign", { ...design, css: next.css });
  return { transaction, category: next.category, added: next.category > 3 || !listed.includes(next.category) };
}

/** A kind of question called something else: 典例 for 例题. One that prints its own name before its numbers prints the new one. */
export function chalkLeeRenameQuestionKindTransaction(state: EditorState, category: ChalkLeeQuestionCategory, raw: string): Transaction | null {
  const name = chalkLeeQuestionKindName(raw), styles = stylesOf(state.doc);
  if (!name || !isChalkLeeNumberedCategory(category)) return null;
  const was = chalkLeeCategoryName(styles, category);
  if (name === was || chalkLeeDocumentCategories(state.doc).some(other => other !== category && chalkLeeCategoryName(styles, other) === name)) return null;
  const label = chalkLeeCategoryNumbering(styles, category)?.label === was ? { label: name } : {};
  // Named first: what it prints alone would name it otherwise.
  const next = chalkLeeCategoryNumberingWith(styles, category, { ...label, kind: name });
  const transaction = setStyles(closeHistory(state.tr), next);
  return transaction.docChanged ? transaction : null;
}

/** The kind whose numbers print this prefix already: two would both count a 例1. */
export function chalkLeePrefixOwner(state: EditorState, category: ChalkLeeQuestionCategory, raw: string): ChalkLeeQuestionCategory | null {
  const label = raw.replace(/\s+/g, ""), styles = stylesOf(state.doc);
  return (label ? chalkLeeDocumentCategories(state.doc).find(kind => kind !== category && chalkLeeCategoryNumbering(styles, kind)?.label === label) : undefined) ?? null;
}

/** Every question of one kind made another: the 例题 a teacher wants printed 练习1 are 练习. One undoable step. */
export function chalkLeeQuestionsOfKindTransaction(state: EditorState, from: ChalkLeeQuestionCategory, to: ChalkLeeQuestionCategory): Transaction | null {
  const ids = new Set<string>();
  forEachTopQuestion(state.doc, node => { if (categoryOf(node) === from) ids.add(String(node.attrs.id)); });
  return chalkLeeSetQuestionsCategoryTransaction(state, ids, to)?.transaction ?? null;
}

/** What a kind prints before its numbers — 例, 典例, nothing — every question of it with it; it goes by the name it had. */
export function chalkLeeQuestionPrefixTransaction(state: EditorState, category: ChalkLeeQuestionCategory, raw: string): Transaction | null {
  const label = raw.replace(/\s+/g, "");
  if (!isChalkLeeNumberedCategory(category) || [...label].length > KIND_NAME_LIMIT || /["'<>]/u.test(label)) return null;
  const transaction = setStyles(closeHistory(state.tr), chalkLeeCategoryRelabeled(stylesOf(state.doc), category, label));
  return transaction.docChanged ? transaction : null;
}

/** A template's class is for these names; a name is for one class alone, so one it takes leaves the others. */
export function chalkLeeClassWordsTransaction(state: EditorState, category: ChalkLeeQuestionCategory, words: readonly string[]): Transaction | null {
  const styles = stylesOf(state.doc), next = normalizeChalkLeeBoxKeywords(words);
  let table = chalkLeeCategoryNumberingWith(styles, category, { appliesTo: next });
  for (const other of chalkLeeClassStyles(styles)) {
    if (other === category) continue;
    const { words: had } = chalkLeeClassWords(styles, other), left = had.filter(word => !next.includes(word));
    if (left.length !== had.length) table = chalkLeeCategoryNumberingWith(table, other, { appliesTo: left });
  }
  const transaction = setStyles(closeHistory(state.tr), table);
  return transaction.docChanged ? transaction : null;
}

/** The kind a menu's choice names — one of the document's (`category:2`) or one by its name, added with the choice. */
export function chalkLeeQuestionKindOfChoice(state: EditorState, choice: string): { state: EditorState; first: Transaction | null; category: ChalkLeeQuestionCategory } | null {
  if (choice === "question") return { state, first: null, category: CHALKLEE_ORDINARY_CATEGORY };
  const listed = chalkLeeCategoryOfChoice(choice);
  if (listed !== null) return { state, first: null, category: listed };
  if (!choice.startsWith(CHALKLEE_QUESTION_KIND_VALUE)) return null;
  const added = chalkLeeAddQuestionKindTransaction(state, choice.slice(CHALKLEE_QUESTION_KIND_VALUE.length));
  return added && { state: state.apply(added.transaction), first: added.transaction, category: added.category };
}

/**
 * The kinds Alt and a digit set, by the digit, as the menu lists them from the top: the document's, then 变式 where it
 * has none yet, added with the key. Each as the menu's choice. The kinds only remembered from other documents have no
 * key: one added goes before 变式, and the same key would then be another kind.
 */
export function chalkLeeKeyedQuestionKinds(doc: ProseMirrorNode): string[] {
  const listed = chalkLeeDocumentCategories(doc), names = new Set(listed.map(category => chalkLeeCategoryNameIn(doc, category)));
  return [
    ...listed.map(category => isChalkLeeNumberedCategory(category) ? chalkLeeCategoryChoice(category) : "question"),
    ...CHALKLEE_COMMON_QUESTION_KINDS.filter(kind => !names.has(kind.name)).map(kind => `${CHALKLEE_QUESTION_KIND_VALUE}${kind.name}`)
  ].slice(0, 10);
}

/** A choice of the menu carried out by `change`, made where the document has the kind chosen, as one step to undo. */
export function chalkLeeQuestionKindChoiceTransaction(state: EditorState, choice: string, change: (state: EditorState, category: ChalkLeeQuestionCategory) => Transaction | null | undefined): Transaction | null {
  const chosen = chalkLeeQuestionKindOfChoice(state, choice);
  const next = chosen ? change(chosen.state, chosen.category) : null;
  if (!chosen || !next) return null;
  if (!chosen.first) return next;
  const { first } = chosen;
  for (const step of next.steps) first.step(step);
  return first.setSelection(Selection.fromJSON(first.doc, next.selection.toJSON()));
}

/**
 * 样式: a kind of question drawn as one of its template's classes is — number, frame, spacing, parts, answers — while
 * its name, prefix and count stay. `from` 1 is the ordinary question's look; 普通题 in another's leaves the kinds that
 * start from it as they are. One undoable step.
 */
export function chalkLeeQuestionKindLookTransaction(state: EditorState, category: ChalkLeeQuestionCategory, template: Pick<ChalkLeeLayout, "styles" | "design" | "boxStyles">, from: ChalkLeeQuestionCategory): Transaction | null {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null, design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  if (!layout) return null;
  const { table, boxStyles, css } = chalkLeeWithFramedClassLook({ table: layout.styles, css: design?.css ?? "", boxStyles: layout.boxStyles }, category,
    { table: template.styles, css: template.design?.css ?? "", boxStyles: template.boxStyles ?? {} }, from);
  const { styles: _styles, ...rest } = layout;
  const written = { ...rest, boxStyles, ...(table ? { styles: table } : {}) };
  const transaction = closeHistory(state.tr);
  if (!sameChalkLeeValue(written, layout)) transaction.setDocAttribute("runtimeLayout", written);
  if (design && css !== design.css) transaction.setDocAttribute("runtimeDesign", { ...design, css });
  return transaction.docChanged ? transaction : null;
}

/**
 * The template's style a kind of question is in, 二类, and whether the kind was changed since: the style it looks just as,
 * or, changed, the one the fewest settings away; of several, the one for its name, 普通题's being 一类.
 */
export function chalkLeeQuestionKindStyleOf(doc: ProseMirrorNode, category: ChalkLeeQuestionCategory, template: KindTemplate): { from: ChalkLeeQuestionCategory; changed: boolean } {
  const { from, changes } = kindStyleOf(doc, category, template);
  return { from, changed: changes.length > 0 };
}

/** The settings of its page a kind of question has been changed in since it took the template's style, by the titles they have there. */
export function chalkLeeQuestionKindChangedParts(doc: ProseMirrorNode, category: ChalkLeeQuestionCategory, template: KindTemplate): Set<string> {
  return new Set(kindStyleOf(doc, category, template).changes.map(key => PART_OF_SETTING[key] ?? PART_OF_SETTING[key.split(".")[0]!] ?? "文字"));
}

type KindTemplate = Pick<ChalkLeeLayout, "styles" | "design" | "boxStyles">;
const PART_OF_SETTING: Record<string, string> = {
  frame: "外框", numberLook: "题号", color: "题号", numberStyle: "题号", brackets: "题号", labelColor: "题号", words: "题号", solutions: "答案解析", solutionFill: "答案解析", solutionSpacePt: "答案解析", groundScope: "底色",
  stem: "题干", option: "选项", answer: "答案", analysis: "解析", spaceBeforePt: "题间距", ".pageBreakBefore": "每道另起一页"
};

const kindStyleOf = (doc: ProseMirrorNode, category: ChalkLeeQuestionCategory, template: KindTemplate) => {
  const layout = doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null, css = (doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css;
  return chalkLeeClassStyleOf({ table: layout?.styles, css: css ?? "", boxStyles: layout?.boxStyles ?? {} }, category,
    { table: template.styles, css: template.design?.css ?? "", boxStyles: template.boxStyles ?? {} }, chalkLeeCategoryNameIn(doc, category));
};

/** Takes a class off the document: its questions are ordinary again, numbered with the paper, and its looks go. */
export function chalkLeeRemoveCategoryTransaction(state: EditorState, category: ChalkLeeQuestionCategory, prepare?: (transaction: Transaction) => Transaction): Transaction | null {
  if (!isChalkLeeNumberedCategory(category)) return null;
  const transaction = prepare ? prepare(closeHistory(state.tr)) : closeHistory(state.tr);
  forEachTopQuestion(transaction.doc, (node, position) => {
    if (categoryOf(node) === category) transaction.setNodeMarkup(position, undefined, { ...node.attrs, category: null, ownLook: null });
  });
  setStyles(transaction, chalkLeeStyleTableWithoutCategory(stylesOf(state.doc), category));
  return transaction.docChanged ? transaction : null;
}

/** How many questions of each class the document holds, 一类 counting every question of no class. */
export function chalkLeeCategoryCounts(doc: ProseMirrorNode): Map<ChalkLeeQuestionCategory, number> {
  const counts = new Map<ChalkLeeQuestionCategory, number>();
  forEachTopQuestion(doc, node => { const category = chalkLeeQuestionCategoryOf(node.attrs.category); counts.set(category, (counts.get(category) ?? 0) + 1); });
  return counts;
}

/** 排版 and the style panel name a whole class by `class.2`, apart from the style keys of its parts (`q.2.stem`). */
export const chalkLeeClassKey = (category: ChalkLeeQuestionCategory) => `class.${category}`;

const PARTS = new Set(["stem", "option", "answer", "analysis"]);
export type ChalkLeeClassPart = "" | "stem" | "option" | "answer" | "analysis";

/**
 * The class and part a kind picked in 排版 stands for: `class.2` is 例题 whole, `q.2.stem` its stems, `q.stem` the
 * stems of 普通题, whose looks are the questions' own. Null for any other kind.
 */
export function chalkLeeClassOfKind(kind: string): { category: ChalkLeeQuestionCategory; part: ChalkLeeClassPart } | null {
  const whole = /^class\.([0-9]+)$/u.exec(kind);
  if (whole) { const category = chalkLeeCategoryFromText(whole[1]); return category === null ? null : { category, part: "" }; }
  const ordinary = /^q\.([a-z]+)$/u.exec(kind);
  if (ordinary && PARTS.has(ordinary[1])) return { category: CHALKLEE_ORDINARY_CATEGORY, part: ordinary[1] as ChalkLeeClassPart };
  const key = chalkLeeCategoryStyleKey(kind);
  return key ? { category: key.category, part: key.region } : null;
}

/** The kind 排版 picks for a class or one part of it: `class.2`, `q.2.stem`, or `q.stem` for 普通题's stems. */
export function chalkLeeClassKind(category: ChalkLeeQuestionCategory, part: ChalkLeeClassPart = ""): string {
  return part ? chalkLeeQuestionStyleKey(category, part) : chalkLeeClassKey(category);
}
