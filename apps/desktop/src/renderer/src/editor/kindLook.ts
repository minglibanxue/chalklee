import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import {
  CHALKLEE_INDENTS, chalkLeeCategoryNumberingWith, chalkLeeCategoryStyleKey, chalkLeeLookOver, chalkLeeParagraphLook, chalkLeeResolvedFontFaces, chalkLeeStyleKeyFor, isChalkLeeNumberedCategory, isChalkLeeOrdinaryApart, CHALKLEE_ORDINARY_CATEGORY,
  isChineseFontFamily, isLatinFontFamily, type ChalkLeeParagraphLook, type ChalkLeeTextAppearance
} from "@chalklee/format";
import { chalkLeeChosenSpanFontFamily, documentFontParts, quoteCssFontFamily } from "../../../shared/document/bodyFonts";
import { applyChalkLeeTextStyleAttributeToRange, type ChalkLeeTextStyleAttribute, type ChalkLeeTextStyleValue } from "./editing";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeStyleKeyLabel, chalkLeeStylePatchProblem, chalkLeeStyleTableWith, chalkLeeStyleTransaction, type ChalkLeeStylePatch } from "./paragraphStyleEdits";

/**
 * 改好一段，全文同类都改成这样: a paragraph formatted by hand gives its look to every paragraph of its kind — every
 * 标题 2, every 正文, every 题干 of 例题 — by writing it into the document's style for that kind, so paragraphs added
 * later have it too; the same formatting comes off each paragraph of the kind, so they all follow the style. Or the
 * one paragraph goes back to its kind's look.
 *
 * What a heading looks like includes where it sits: its alignment and indents. A 正文 line or a question part is set
 * apart in place — centred under a figure, indented as a sub-point — and keeps that: only its letters and spacing are
 * its kind's look.
 */
const HEADING_BLOCK_LOOK = ["textAlign", "indentLeftPt", "indentRightPt", "firstLineIndentPt", "firstLineIndentChars", "lineHeight", "spaceBeforePt", "spaceAfterPt"] as const;
const BLOCK_LOOK = ["firstLineIndentPt", "firstLineIndentChars", "lineHeight", "spaceBeforePt", "spaceAfterPt"] as const;
type BlockField = typeof HEADING_BLOCK_LOOK[number];

/**
 * Whether a group's material is the stem of a question in parts (18. …… (1) (2)), drawn as 题干: the group has a number
 * of its own. The passage shared by questions numbered one by one is text to read, drawn as 正文.
 */
export const chalkLeeMaterialIsStem = (group: ProseMirrorNode | null | undefined) =>
  group?.type.name === "questionGroup" && !["continue", "none"].includes(String((group.attrs.number as { mode?: string } | null)?.mode ?? "auto"));

/** The question part a paragraph is drawn by. */
const REGIONS: Readonly<Record<string, string>> = { questionStem: "stem", option: "option", questionAnswer: "answer", questionAnalysis: "analysis" };
const QUESTIONS = new Set(["question", "questionGroup"]);

/**
 * The style key the paragraph or heading at `position` is drawn by: its question part's, its class's part where the
 * question is of 二类 or after, else its own (正文, 标题 N, 副标题…). Null for anything else.
 */
export function chalkLeeParagraphKindAt(doc: ProseMirrorNode, position: number): string | null {
  const node = doc.nodeAt(position);
  if (!node || (node.type.name !== "paragraph" && node.type.name !== "heading")) return null;
  const $at = doc.resolve(position);
  let region: string | null = null, category: number | null = null;
  for (let depth = $at.depth; depth >= 1; depth -= 1) {
    const holder = $at.node(depth);
    if (region === null) {
      if (holder.type.name === "questionMaterial") {
        // A passage is 正文 wherever it is, the class of the questions about it being theirs.
        if (!chalkLeeMaterialIsStem($at.node(depth - ($at.node(depth - 1).type.name === "subQuestionList" ? 2 : 1)))) return chalkLeeStyleKeyFor(node);
        region = "stem";
      } else region = REGIONS[holder.type.name] ?? null;
    }
    // A class is drawn by its own looks (q.2.stem), 普通题 by every question's (q.stem) unless it has its own.
    if (category === null && QUESTIONS.has(holder.type.name) && isChalkLeeNumberedCategory(holder.attrs.category)) category = holder.attrs.category;
  }
  if (region) return category !== null ? `q.${category}.${region}`
    : isChalkLeeOrdinaryApart((doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles) ? `q.${CHALKLEE_ORDINARY_CATEGORY}.${region}` : `q.${region}`;
  return chalkLeeStyleKeyFor(node);
}

const isHeadingKey = (key: string) => /^h[1-6]$/.test(key);
const blockFieldsOf = (key: string): readonly BlockField[] => isHeadingKey(key) ? HEADING_BLOCK_LOOK : BLOCK_LOOK;

/** The styles a key's paragraphs show, in the order they are drawn: a question part over 正文, a 题类's part over that. */
function chainOf(key: string): string[] {
  const category = chalkLeeCategoryStyleKey(key);
  if (category?.region) return ["body", `q.${category.region}`, key];
  if (/^q\.(stem|option|answer|analysis)$/.test(key)) return ["body", key];
  return [key];
}

type Look = ChalkLeeParagraphLook;

/**
 * What a key's paragraphs look like now: the paper's own defaults — a heading is bold, the running text in the
 * document's body size and faces — under what the document's styles set.
 */
function shownLook(state: EditorState, key: string): Look {
  const table = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;
  const body = state.doc.attrs.runtimeBody as ChalkLeeTextAppearance | null;
  const defaults: Look = isHeadingKey(key) ? { fontWeight: "bold" } : body?.fontSizePt ? { fontSizePt: body.fontSizePt } : {};
  if (body?.fontFamilies?.length) defaults.fontFamilies = [...body.fontFamilies];
  return Object.assign(defaults, ...chainOf(key).map(item => chalkLeeParagraphLook(table, item))) as Look;
}

/** The faces a font written on the words names, made a whole list beside the faces the kind shows for the other script. */
function familiesOf(written: string, around: readonly string[]): string[] | null {
  const faces = chalkLeeResolvedFontFaces(written).map(face => face.trim().replace(/^(['"])(.*)\1$/s, "$2").trim())
    .filter(face => isChineseFontFamily(face) || isLatinFontFamily(face));
  if (!faces.length) return null;
  const parts = documentFontParts(around);
  if (faces.every(isChineseFontFamily)) return [...parts.latin, ...faces];
  if (faces.every(face => isLatinFontFamily(face))) return [...faces, ...parts.chinese];
  return faces;
}

type HandLook = { patch: ChalkLeeStylePatch; runs: { styleFields: string[]; bold: boolean; italic: boolean; underline: boolean }; block: BlockField[] };

/** The formatting given to a whole paragraph by hand, as its kind's style would say it; a word set apart keeps its own. */
function handLookOf(node: ProseMirrorNode, key: string, fontsAround: readonly string[]): HandLook {
  const patch: ChalkLeeStylePatch = {};
  const block: BlockField[] = [];
  for (const field of blockFieldsOf(key)) {
    const value = node.attrs[field];
    if (value == null || value === "") continue;
    (patch as Record<string, unknown>)[field] = value;
    block.push(field);
  }
  const texts: ProseMirrorNode[] = [];
  node.descendants(child => { if (child.isText && child.text?.trim()) texts.push(child); });
  const runs = { styleFields: [] as string[], bold: false, italic: false, underline: false };
  if (texts.length) {
    const style = (text: ProseMirrorNode): Record<string, unknown> => text.marks.find(mark => mark.type.name === "textStyle")?.attrs ?? {};
    const shared = (field: string) => {
      const value = style(texts[0])[field];
      return value != null && value !== "" && texts.every(text => style(text)[field] === value) ? value : null;
    };
    const marked = (name: string) => texts.every(text => text.marks.some(mark => mark.type.name === name && !mark.attrs.style));
    const family = shared("fontFamily");
    const families = typeof family === "string" ? familiesOf(family, fontsAround) : null;
    if (families) { patch.fontFamilies = families; runs.styleFields.push("fontFamily"); }
    const size = Number(shared("fontSizePt"));
    if (Number.isFinite(size) && size > 0) { patch.fontSizePt = size; runs.styleFields.push("fontSizePt"); }
    const color = shared("color");
    if (typeof color === "string") { patch.color = color; runs.styleFields.push("color"); }
    if (shared("fontWeight") === "normal") { patch.fontWeight = "normal"; runs.styleFields.push("fontWeight"); }
    else if (marked("bold")) { patch.fontWeight = "bold"; runs.bold = true; }
    if (marked("italic")) { patch.italic = true; runs.italic = true; }
    if (marked("underline")) { patch.underline = true; runs.underline = true; }
  }
  return { patch, runs, block };
}

/** The fields of a hand look the kind does not show already: what giving it to the kind would change. */
function changedFrom(patch: ChalkLeeStylePatch, shown: Look, fonts: readonly string[]): ChalkLeeStylePatch {
  const changed: ChalkLeeStylePatch = {};
  for (const [field, value] of Object.entries(patch) as Array<[keyof Look, unknown]>) {
    const current = field === "fontFamilies" ? shown.fontFamilies ?? fonts : shown[field];
    if (JSON.stringify(current) !== JSON.stringify(value)) (changed as Record<string, unknown>)[field] = value;
  }
  return changed;
}

/** The body text's faces, which a kind without faces of its own shows. */
const bodyFonts = (state: EditorState): readonly string[] => (state.doc.attrs.runtimeBody as ChalkLeeTextAppearance | null)?.fontFamilies ?? [];

/** Takes a paragraph's whole-paragraph hand formatting off, as its kind counts it; a word set apart keeps its own. */
function withoutHandLook(transaction: Transaction, node: ProseMirrorNode, position: number, hand: HandLook) {
  const { marks } = transaction.doc.type.schema;
  node.descendants((child, offset) => {
    if (!child.isText) return;
    const from = position + 1 + offset, to = from + child.nodeSize;
    if (hand.runs.bold && marks.bold) transaction.removeMark(from, to, marks.bold);
    if (hand.runs.italic && marks.italic) transaction.removeMark(from, to, marks.italic);
    if (hand.runs.underline && marks.underline) transaction.removeMark(from, to, marks.underline);
    const textStyle = child.marks.find(mark => mark.type.name === "textStyle");
    if (!textStyle || !hand.runs.styleFields.length) return;
    const kept = Object.fromEntries(Object.entries(textStyle.attrs).filter(([field, value]) => !hand.runs.styleFields.includes(field) && value != null && value !== ""));
    transaction.removeMark(from, to, textStyle.type);
    if (Object.keys(kept).length) transaction.addMark(from, to, textStyle.type.create(kept));
  });
  if (hand.block.length) transaction.setNodeMarkup(position, undefined, { ...node.attrs, ...Object.fromEntries(hand.block.map(field => [field, null])) }, node.marks);
}

const WORD_FIELDS: Readonly<Record<string, string>> = { fontFamilies: "fontFamily", fontSizePt: "fontSizePt", color: "color", fontWeight: "fontWeight" };

/** Only the part of a hand look that says the given fields; an indent is one thing in points or in characters. */
function handLookOn(hand: HandLook, fields: ReadonlySet<string>): HandLook {
  const said = (field: string) => fields.has(field) || CHALKLEE_INDENTS.some(({ points, characters }) => (field === points || field === characters) && (fields.has(points) || fields.has(characters)));
  return {
    patch: Object.fromEntries(Object.entries(hand.patch).filter(([field]) => said(field))),
    block: hand.block.filter(said),
    runs: {
      styleFields: hand.runs.styleFields.filter(field => Object.entries(WORD_FIELDS).some(([name, written]) => written === field && fields.has(name))),
      bold: hand.runs.bold && fields.has("fontWeight"), italic: hand.runs.italic && fields.has("italic"), underline: hand.runs.underline && fields.has("underline")
    }
  };
}

/**
 * A heading level's style set on its page. Formatting every heading of the level carries alike — the title's own
 * centring, a size a converted paper wrote on each — is how the level looks, not an exception to it, so what the page
 * sets takes its place; a heading formatted apart from the others keeps its own.
 */
export function chalkLeeLevelStyleTransaction(state: EditorState, key: string, patch: ChalkLeeStylePatch): Transaction | null {
  const written = chalkLeeStyleTransaction(state, key, patch);
  if (!isHeadingKey(key) || !written && chalkLeeStylePatchProblem(patch)) return written;
  const fonts = shownLook(state, key).fontFamilies ?? bodyFonts(state);
  const headings: { node: ProseMirrorNode; position: number; hand: HandLook }[] = [];
  state.doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    if (node.textContent.trim() && chalkLeeStyleKeyFor(node) === key) headings.push({ node, position, hand: handLookOf(node, key, fonts) });
    return false;
  });
  const alike = new Set(Object.keys(headings[0]?.hand.patch ?? {}).filter(field => {
    const [first, ...rest] = headings.map(({ hand }) => JSON.stringify((hand.patch as Record<string, unknown>)[field]));
    return rest.every(value => value === first);
  }));
  const set = new Set(Object.entries(patch).filter(([, value]) => value != null).map(([field]) => field));
  const transaction = written ?? state.tr;
  for (const { node, position, hand } of headings) {
    const own = handLookOn({ ...hand, patch: Object.fromEntries(Object.entries(hand.patch).filter(([field]) => alike.has(field))) }, set);
    const shared = handLookOn(own, new Set(Object.keys(own.patch)));
    if (Object.keys(shared.patch).length) withoutHandLook(transaction, node, position, shared);
  }
  return transaction.docChanged ? transaction : null;
}

/** The paragraph the caret is in, alone: a selection over several paragraphs gives no one look. */
function caretParagraph(state: EditorState): number | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return null;
  const { $from, $to } = selection;
  if (!$from.sameParent($to) || !$from.parent.isTextblock || $from.depth < 1) return null;
  return $from.before($from.depth);
}

/** How many paragraphs of the kind the paper has, counting no further than `enough`. */
function kindCount(doc: ProseMirrorNode, key: string, enough = Infinity): number {
  let count = 0;
  doc.descendants((node, position) => {
    if (count >= enough) return false;
    if (!node.isTextblock) return true;
    if (chalkLeeParagraphKindAt(doc, position) === key) count += 1;
    return false;
  });
  return count;
}

/** The name a kind is offered by in the menu, with room before what follows a number: 标题 2 的样子. */
export function chalkLeeKindLookLabel(state: EditorState, key: string): string {
  const table = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;
  return chalkLeeStyleKeyLabel(key, table);
}

const spaced = (label: string) => /\d$/.test(label) ? `${label} ` : label;

/** The menu's words for giving a paragraph's look to its kind and for taking it back to its kind's, and what is said once given. */
export function chalkLeeKindLookWords(label: string) {
  return { spread: `所有${spaced(label)}都改成这样`, restore: `恢复成${spaced(label.replace("的", ""))}的样子`, done: `已把所有${spaced(label)}都改成这样，可撤销` };
}

/**
 * What the paragraph the caret is in offers: its kind and that kind's name when it was formatted by hand away from its
 * kind's look, and whether others of the kind are there to take it. Null when it looks as its kind does.
 */
export function chalkLeeKindLookOffer(state: EditorState): { at: number; key: string; label: string; spread: boolean } | null {
  const at = caretParagraph(state);
  const node = at === null ? null : state.doc.nodeAt(at);
  const key = at === null ? null : chalkLeeParagraphKindAt(state.doc, at);
  if (at === null || !node || !key) return null;
  const shown = shownLook(state, key);
  const fonts = shown.fontFamilies ?? bodyFonts(state);
  if (!Object.keys(changedFrom(handLookOf(node, key, fonts).patch, shown, fonts)).length) return null;
  return { at, key, label: chalkLeeKindLookLabel(state, key), spread: kindCount(state.doc, key, 2) > 1 };
}

/**
 * One step that gives the paragraph at `at` its look to every paragraph of its kind: the look goes into the kind's
 * style, and the same hand formatting comes off them all. Null when the paragraph looks as its kind does.
 */
export function chalkLeeKindLookTransaction(state: EditorState, at: number): { transaction: Transaction; key: string; label: string; count: number } | null {
  const node = state.doc.nodeAt(at);
  const key = node ? chalkLeeParagraphKindAt(state.doc, at) : null;
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!node || !key || !layout) return null;
  const shown = shownLook(state, key);
  const fonts = shown.fontFamilies ?? bodyFonts(state);
  const patch = changedFrom(handLookOf(node, key, fonts).patch, shown, fonts);
  if (!Object.keys(patch).length) return null;
  let styles = chalkLeeStyleTableWith(layout.styles, key, patch);
  // A 题类's part is written beside the 题类 itself, which the sheet then lists.
  const category = chalkLeeCategoryStyleKey(key)?.category;
  if (category !== undefined && !styles?.categories?.[String(category)]) styles = chalkLeeCategoryNumberingWith(styles, category, {}) ?? styles;
  const transaction = state.tr.setDocAttribute("runtimeLayout", { ...layout, styles });
  let count = 0;
  state.doc.descendants((child, position) => {
    if (!child.isTextblock) return true;
    if (chalkLeeParagraphKindAt(state.doc, position) !== key) return false;
    count += 1;
    withoutHandLook(transaction, child, position, handLookOf(child, key, fonts));
    return false;
  });
  return { transaction, key, label: chalkLeeKindLookLabel(state, key), count };
}

/** One step that takes the paragraph at `at` back to its kind's look. Null when it has nothing of its own. */
export function chalkLeeKindLookRestoreTransaction(state: EditorState, at: number): Transaction | null {
  const node = state.doc.nodeAt(at);
  const key = node ? chalkLeeParagraphKindAt(state.doc, at) : null;
  if (!node || !key) return null;
  const hand = handLookOf(node, key, shownLook(state, key).fontFamilies ?? bodyFonts(state));
  if (!Object.keys(hand.patch).length) return null;
  const transaction = state.tr;
  withoutHandLook(transaction, node, at, hand);
  return transaction.docChanged ? transaction : null;
}

/**
 * 只这一处 of a heading in 排版: what it looks like by its kind and the formatting given to all of it, and whether that
 * formatting sets it apart. It is the formatting the toolbar gives, so either can change what the other did.
 */
export function chalkLeeOneHeadingLook(state: EditorState, at: number | null | undefined): { look: ChalkLeeParagraphLook; changed: boolean } | null {
  const node = typeof at === "number" && at >= 0 && at < state.doc.content.size ? state.doc.nodeAt(at) : null;
  if (node?.type.name !== "heading") return null;
  const key = chalkLeeStyleKeyFor(node)!;
  const shown = shownLook(state, key), fonts = shown.fontFamilies ?? bodyFonts(state);
  const { patch } = handLookOf(node, key, fonts);
  const table = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;
  return {
    look: chalkLeeLookOver<ChalkLeeParagraphLook>(chalkLeeParagraphLook(table, key), patch as ChalkLeeParagraphLook),
    changed: Object.keys(changedFrom(patch, shown, fonts)).length > 0
  };
}

/** One heading formatted by itself, all of its words at once; `null` in the patch follows its kind again. */
export function chalkLeeOneHeadingLookTransaction(state: EditorState, at: number, patch: ChalkLeeStylePatch): Transaction | null {
  const node = state.doc.nodeAt(at);
  if (node?.type.name !== "heading") return null;
  const { bold, italic, underline, textStyle } = state.schema.marks;
  const transaction = state.tr, from = at + 1, to = at + node.nodeSize - 1;
  const words = (attribute: ChalkLeeTextStyleAttribute, value: ChalkLeeTextStyleValue) => applyChalkLeeTextStyleAttributeToRange(transaction, from, to, textStyle, attribute, value);
  for (const field of HEADING_BLOCK_LOOK) if (patch[field] !== undefined) transaction.setNodeAttribute(at, field, patch[field]);
  if (patch.firstLineIndentPt !== undefined && patch.firstLineIndentChars === undefined) transaction.setNodeAttribute(at, "firstLineIndentChars", null);
  if (patch.fontFamilies) {
    const before = chalkLeeOneHeadingLook(state, at)!.look.fontFamilies ?? bodyFonts(state);
    const was = documentFontParts(before), next = documentFontParts(patch.fontFamilies);
    // Each script's face by itself, as the toolbar sets it: the other keeps what it had.
    for (const script of ["chinese", "latin"] as const) {
      if (JSON.stringify(was[script]) === JSON.stringify(next[script])) continue;
      const follows = JSON.stringify(next[script]) === JSON.stringify(documentFontParts(shownLook(state, chalkLeeStyleKeyFor(node)!).fontFamilies ?? bodyFonts(state))[script]);
      const face = follows ? null : next[script].map(quoteCssFontFamily).join(", ");
      words("fontFamily", current => chalkLeeChosenSpanFontFamily(typeof current?.fontFamily === "string" ? current.fontFamily : null, face, script));
    }
  }
  if (patch.fontSizePt !== undefined) words("fontSizePt", patch.fontSizePt);
  if (patch.color !== undefined) words("color", patch.color);
  if (patch.fontWeight !== undefined) {
    const plain = shownLook(state, chalkLeeStyleKeyFor(node)!).fontWeight === "normal";
    transaction.removeMark(from, to, bold);
    words("fontWeight", patch.fontWeight === "normal" && !plain ? "normal" : null);
    if (patch.fontWeight === "bold" && plain) transaction.addMark(from, to, bold.create());
  }
  for (const [mark, on] of [[italic, patch.italic], [underline, patch.underline]] as const) {
    if (on) transaction.addMark(from, to, mark.create());
    else if (on !== undefined) transaction.removeMark(from, to, mark);
  }
  return transaction.docChanged ? transaction : null;
}

/** The look given to the kind of the paragraph the caret is in, for F3; null when it looks as its kind does. */
export function chalkLeeCaretKindLookTransaction(state: EditorState) {
  const at = caretParagraph(state);
  return at === null ? null : chalkLeeKindLookTransaction(state, at);
}

/** The caret for what was picked at a place: in its first words, or none where it already is, or where nothing is typed. */
export function chalkLeeCaretIn(state: EditorState, at: number): Selection | null {
  const node = at >= 0 && at < state.doc.content.size ? state.doc.nodeAt(at) : null, end = at + (node?.nodeSize ?? 0);
  if (!node || node.isText || state.selection.from > at && state.selection.to < end) return null;
  const caret = Selection.near(state.doc.resolve(Math.min(at + 1, end)), 1);
  return caret.from > at && caret.to < end ? caret : null;
}
