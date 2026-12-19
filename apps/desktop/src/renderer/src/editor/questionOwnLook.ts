import {
  CHALKLEE_ORDINARY_CATEGORY, chalkLeeCategoryNumbering, chalkLeeCategorySpacePt, chalkLeeCssDeclarations, chalkLeeParagraphLook, chalkLeeQuestionCategoryOf, chalkLeeQuestionNumberLook, chalkLeeQuestionStyleKey,
  chalkLeeStyleTableForOwnLook, isChalkLeeNumberedCategory, type ChalkLeeBlockText, type ChalkLeeDesign, type ChalkLeeParagraphLook, type ChalkLeeQuestionCategory, type ChalkLeeQuestionOwnLook,
  type ChalkLeeStyleTable, type ChalkLeeTextAppearance
} from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { chalkLeeClassStyleForKind, chalkLeeClassStyles } from "../../../shared/document/blockKinds";
import { chalkLeeClassLook } from "../../../shared/document/classLooks";
import type { ChalkLeeLayout } from "../../../shared/document/layouts";
import { withoutUnusedPresetCopies, withStyle, type ChalkLeeBoxStyleChoice } from "./boxStyles";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

/**
 * 只这一道: one question drawn its own way — in a frame, its number in another look or colour, more room before it, its
 * words larger — while it stays of its kind, counted with it and following it in all it does not say itself.
 */

type Found = { node: ProseMirrorNode; position: number };
function questionById(doc: ProseMirrorNode, id: string): Found | null {
  let found: Found | null = null;
  doc.descendants((node, position) => {
    if (found) return false;
    if (node.type.name === "question" || node.type.name === "questionGroup") { if (String(node.attrs.id) === id) found = { node, position }; return false; }
    return !node.isTextblock;
  });
  return found;
}

/** The question a place on the paper is in, the outermost: the one 排版 changes alone. */
export function chalkLeeQuestionAt(doc: ProseMirrorNode, position: number | null | undefined): Found | null {
  if (typeof position !== "number" || position < 0 || position > doc.content.size) return null;
  const isQuestion = (node: ProseMirrorNode | null | undefined) => node?.type.name === "question" || node?.type.name === "questionGroup";
  const $position = doc.resolve(position);
  for (let depth = 1; depth <= $position.depth; depth += 1) if (isQuestion($position.node(depth))) return { node: $position.node(depth), position: $position.before(depth) };
  const node = doc.nodeAt(position);
  return node && isQuestion(node) ? { node, position } : null;
}

export const chalkLeeOwnLookOf = (node: ProseMirrorNode | null | undefined): ChalkLeeQuestionOwnLook | null => (node?.attrs.ownLook as ChalkLeeQuestionOwnLook | null | undefined) ?? null;

export type ChalkLeeOwnLookEntry = { id: string; category: ChalkLeeQuestionCategory; own: ChalkLeeQuestionOwnLook };
/** The questions with a look of their own, for the rules that draw them. */
export function chalkLeeOwnLooksIn(doc: ProseMirrorNode): ChalkLeeOwnLookEntry[] {
  const found: ChalkLeeOwnLookEntry[] = [];
  const read = (node: ProseMirrorNode) => {
    const own = node.type.name === "question" || node.type.name === "questionGroup" ? chalkLeeOwnLookOf(node) : null;
    if (own) found.push({ id: String(node.attrs.id), category: chalkLeeQuestionCategoryOf(node.attrs.category), own });
  };
  doc.forEach(node => { if (node.type.name === "box") node.forEach(read); else read(node); });
  return found;
}

const layoutOf = (doc: ProseMirrorNode) => doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
const boxRefs = (doc: ProseMirrorNode) => { const used = new Set<string>(); doc.forEach(node => { if (node.type.name === "box") used.add(String(node.attrs.styleRef ?? "")); }); return used; };

/** The document's layout without the copies of frames nothing draws any more, once the question's look has changed. */
function settle(transaction: Transaction, layout: ChalkLeeEditorLayout) {
  const next = withoutUnusedPresetCopies(layout, boxRefs(transaction.doc), transaction.doc);
  if (next !== layoutOf(transaction.doc)) transaction.setDocAttribute("runtimeLayout", next);
  return transaction;
}

export type ChalkLeeQuestionOwnLookPatch = { [K in Exclude<keyof ChalkLeeQuestionOwnLook, "boxStyleRef">]?: ChalkLeeQuestionOwnLook[K] | null };

/** One question's own look changed; `null` in the patch follows its kind again. One undoable step. */
export function chalkLeeQuestionOwnLookTransaction(state: EditorState, id: string, patch: ChalkLeeQuestionOwnLookPatch, frame?: ChalkLeeBoxStyleChoice | null): Transaction | null {
  const found = questionById(state.doc, id), layout = layoutOf(state.doc);
  if (!found || !layout) return null;
  const before = chalkLeeOwnLookOf(found.node);
  const styled = frame ? withStyle(layout, frame) : null;
  const next = Object.fromEntries(Object.entries({ ...before, ...patch, ...frame === undefined ? {} : { boxStyleRef: styled?.name ?? "" } })
    .filter(([, value]) => value !== null && value !== undefined)) as ChalkLeeQuestionOwnLook;
  const ownLook = Object.keys(next).length ? next : null;
  if (JSON.stringify(ownLook) === JSON.stringify(before) && (!styled || styled.layout === layout)) return null;
  return settle(state.tr.setNodeAttribute(found.position, "ownLook", ownLook), styled?.layout ?? layout);
}

/** 恢复成同种的样子. */
export function chalkLeeRestoreQuestionLookTransaction(state: EditorState, id: string): Transaction | null {
  const found = questionById(state.doc, id), layout = layoutOf(state.doc);
  if (!found || !layout || !chalkLeeOwnLookOf(found.node)) return null;
  return settle(state.tr.setNodeAttribute(found.position, "ownLook", null), layout);
}

/** 所有…都改成这样: the question's own look is its whole kind's, those with a look of their own included. */
export function chalkLeeQuestionLookForKindTransaction(state: EditorState, id: string): Transaction | null {
  const found = questionById(state.doc, id), layout = layoutOf(state.doc);
  const own = chalkLeeOwnLookOf(found?.node);
  if (!found || !layout || !own) return null;
  const category = chalkLeeQuestionCategoryOf(found.node.attrs.category);
  const colouredAnswers = chalkLeeCssDeclarations((state.doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css, [":root"]).has("--design-solution-text");
  const styles = chalkLeeStyleTableForOwnLook(layout.styles, category, own, { colouredAnswers });
  const { styles: _styles, ...rest } = layout;
  // A plain question's number colour is the paper's: its class has none of its own.
  const numbers = category === 1 && own.color ? { questionNumbering: { ...layout.questionNumbering, color: own.color } } : {};
  const transaction = state.tr;
  state.doc.descendants((node, position) => {
    if (node.type.name !== "question" && node.type.name !== "questionGroup") return !node.isTextblock;
    if (node.attrs.ownLook && chalkLeeQuestionCategoryOf(node.attrs.category) === category) transaction.setNodeAttribute(position, "ownLook", null);
    return false;
  });
  return settle(transaction, { ...rest, ...numbers, ...(styles ? { styles } : {}) } as ChalkLeeEditorLayout);
}

type Template = Pick<ChalkLeeLayout, "styles" | "boxStyles">;
const WORDS = ["fontFamilies", "fontSizePt", "fontWeight", "italic", "underline", "color", "lineHeight"] as const satisfies readonly (keyof ChalkLeeBlockText)[];
const wordsOf = (look: ChalkLeeParagraphLook) => Object.fromEntries(WORDS.flatMap(field => look[field] === undefined ? [] : [[field, look[field]]])) as ChalkLeeBlockText;
/** What a class sets for the words of its questions as a whole; 普通题 sets none. */
const classWords = (table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory) =>
  isChalkLeeNumberedCategory(category) ? wordsOf(chalkLeeParagraphLook(table, chalkLeeQuestionStyleKey(category))) : {};

/** The space before a 普通题 where the paper sets none. */
export const CHALKLEE_QUESTION_SPACE_PT = 6;

/**
 * One question of a kind as a template's class draws its questions: its frame, number, space and words. All of it is
 * said, also where the class has nothing and the kind does, or the kind would show through: `null` when the kind looks
 * so already. How the number is written stays the kind's, as it counts with the rest, and so do its 题干、选项、答案、解析.
 */
function ownLookLike(doc: ProseMirrorNode, category: ChalkLeeQuestionCategory, template: Template, from: ChalkLeeQuestionCategory): { look: ChalkLeeQuestionOwnLook; frame: ChalkLeeBoxStyleChoice | null } | null {
  const layout = layoutOf(doc);
  if (!layout || !isChalkLeeNumberedCategory(category)) return null;
  const taken = isChalkLeeNumberedCategory(from) ? chalkLeeClassLook(template.styles?.categories?.[String(from)]) : {};
  const kind = chalkLeeClassLook(layout.styles?.categories?.[String(category)]);
  const root = chalkLeeCssDeclarations((doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css, [":root"]);
  const paper = chalkLeeQuestionNumberLook(layout.questionNumbering).color, primary = root.get("--design-primary") ?? paper;
  const badge = taken.numberLook, number = taken.color ?? (badge === "slash" ? root.get("--design-secondary") ?? primary : badge ? primary : paper);
  const look: ChalkLeeQuestionOwnLook = {
    ...badge || kind.numberLook ? { numberLook: badge ?? "none" } : {},
    ...taken.color || kind.color ? { color: number } : {},
    ...taken.labelColor || kind.labelColor ? { labelColor: taken.labelColor ?? (badge === "slash" ? primary : number) } : {},
    ...taken.brackets || kind.brackets ? { brackets: Boolean(taken.brackets) } : {},
    ...taken.spaceBeforePt !== undefined || kind.spaceBeforePt !== undefined
      ? { spaceBeforePt: taken.spaceBeforePt ?? chalkLeeCategorySpacePt(layout.styles, CHALKLEE_ORDINARY_CATEGORY) ?? CHALKLEE_QUESTION_SPACE_PT } : {}
  };
  const words = classWords(template.styles, from), kindWords = classWords(layout.styles, category);
  const body = doc.attrs.runtimeBody as ChalkLeeTextAppearance | null, plain: ChalkLeeBlockText = { fontWeight: "normal", italic: false, underline: false,
    ...body ? { fontFamilies: body.fontFamilies, fontSizePt: body.fontSizePt, color: body.color, lineHeight: body.lineHeight } : {}, ...wordsOf(chalkLeeParagraphLook(layout.styles, "body")) };
  const text = Object.fromEntries(WORDS.flatMap(field => field in words || field in kindWords ? [[field, words[field] ?? plain[field]]] : []).filter(([, value]) => value !== undefined)) as ChalkLeeBlockText;
  if (Object.keys(text).length) look.text = text;
  const style = taken.boxStyleRef ? template.boxStyles?.[taken.boxStyleRef] : undefined;
  return { look, frame: style ? { name: taken.boxStyleRef!, style } : null };
}

/** What shows of a question drawn so, to tell whether two looks are the same. */
function drawn(layout: ChalkLeeEditorLayout, category: ChalkLeeQuestionCategory, own: ChalkLeeQuestionOwnLook | null, frame?: ChalkLeeBoxStyleChoice | null): string {
  const table = chalkLeeStyleTableForOwnLook(layout.styles, category, own), number = chalkLeeCategoryNumbering(table, category);
  const ref = table?.categories?.[String(category)]?.boxStyleRef;
  const text = { ...classWords(layout.styles, category), ...own?.text };
  return JSON.stringify([number && [number.badge, number.color, number.labelColor ?? number.color, number.brackets], chalkLeeCategorySpacePt(table, category),
    WORDS.map(field => text[field] ?? null), frame !== undefined ? frame?.style ?? null : ref ? layout.boxStyles[ref] ?? ref : null]);
}

/** The template's class a question looks as, its own look or its kind's; null for a look of its own. */
export function chalkLeeOneQuestionLookOf(doc: ProseMirrorNode, category: ChalkLeeQuestionCategory, own: ChalkLeeQuestionOwnLook | null, template: Template, name: string): ChalkLeeQuestionCategory | null {
  const layout = layoutOf(doc);
  if (!layout) return null;
  const shown = drawn(layout, category, own), named = chalkLeeClassStyleForKind(template.styles, name);
  return [...named === null ? [] : [named], CHALKLEE_ORDINARY_CATEGORY, ...chalkLeeClassStyles(template.styles)].find(from => {
    const like = ownLookLike(doc, category, template, from);
    return like && drawn(layout, category, like.look, like.frame) === shown;
  }) ?? null;
}

/** 样式 for one question: it looks as a class of the template does; as its kind again when that is how the kind looks. */
export function chalkLeeOneQuestionLookTransaction(state: EditorState, id: string, template: Template, from: ChalkLeeQuestionCategory): Transaction | null {
  const found = questionById(state.doc, id), layout = layoutOf(state.doc);
  if (!found || !layout) return null;
  const category = chalkLeeQuestionCategoryOf(found.node.attrs.category), like = ownLookLike(state.doc, category, template, from);
  if (!like) return null;
  if (drawn(layout, category, like.look, like.frame) === drawn(layout, category, null)) return chalkLeeRestoreQuestionLookTransaction(state, id);
  const styled = like.frame ? withStyle(layout, like.frame) : null;
  const ownLook: ChalkLeeQuestionOwnLook = { boxStyleRef: styled?.name ?? "", ...like.look };
  if (JSON.stringify(ownLook) === JSON.stringify(chalkLeeOwnLookOf(found.node))) return null;
  return settle(state.tr.setNodeAttribute(found.position, "ownLook", ownLook), styled?.layout ?? layout);
}
