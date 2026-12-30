import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { chalkLeeNumberingFrame, chalkLeeQuestionCounter, isChalkLeeCategory, type ChalkLeeBoxFrame, type ChalkLeeBoxStyle, type ChalkLeeDesign } from "@chalklee/format";
import { chalkLeeBoxTitleWord } from "../../../shared/document/blockKinds";
import { chalkLeeQuestionKindEnsured } from "../../../shared/document/classLooks";
import { chalkLeeBoxCssWithSolutionPreset, type ChalkLeeSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeBoxKindReader } from "./boxKinds";
import { chalkLeeBoxLabel, chalkLeeBoxStyle, chalkLeeBoxStyleAppearance, chalkLeeBoxStyleName, type ChalkLeeEditorLayout } from "./layoutAppearance";

export { chalkLeeBoxTitleWord };

const isQuestion = (node: ProseMirrorNode) => node.type.name === "question" || node.type.name === "questionGroup";
const counted = (node: ProseMirrorNode, attrs: Record<string, unknown> = node.attrs) => ({ type: node.type.name, attrs });
const contentOf = (node: ProseMirrorNode) => { const content: Array<ReturnType<typeof counted>> = []; node.forEach(child => { content.push(counted(child)); }); return content; };
/** Ids of the questions a box numbered by its title holds alone (例1): they take no place among the paper's numbers. */
export function chalkLeeBoxNamedQuestionIds(doc: ProseMirrorNode): Set<string> {
  const ids = new Set<string>();
  doc.forEach(node => {
    if (node.type.name !== "box" || !chalkLeeNumberingFrame(counted(node))) return;
    const questions: ProseMirrorNode[] = [];
    node.forEach(child => { if (isQuestion(child)) questions.push(child); });
    if (questions.length === 1) ids.add(String(questions[0].attrs.id));
  });
  return ids;
}

/**
 * Whether the box's style numbers it by its title (例1, 例2), and whether that can be offered: it holds questions or is
 * numbered. `category` is the 题类 of the single question it holds, which then numbers it.
 */
export function chalkLeeBoxNumbering(state: EditorState, boxId: string): { on: boolean; questions: number; category: number | null } | null {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  let found: ProseMirrorNode | null = null;
  state.doc.forEach(node => { if (node.type.name === "box" && node.attrs.id === boxId) found = node; });
  const box = found as ProseMirrorNode | null;
  if (!box) return null;
  const on = Boolean(chalkLeeBoxStyle(layout, box.attrs.styleRef).frame?.numbered);
  const held: ProseMirrorNode[] = [];
  box.forEach(child => { if (isQuestion(child)) held.push(child); });
  const category = held.length === 1 && isChalkLeeCategory(held[0].attrs.category) ? held[0].attrs.category : null;
  return on || held.length ? { on, questions: held.length, category } : null;
}

type PlacedBox = { node: ProseMirrorNode; position: number };
/** The names these changes give the copies they make of a style: box.example.numbered, box.example.solutions.2. */
const DERIVED = /(\.(un)?numbered|\.numbers|\.solutions|\.look)(\.\d+)*$/;
const lookOf = ({ basedOn: _basedOn, ...style }: ChalkLeeBoxStyle) => JSON.stringify(style);

/**
 * The blocks a change to one block's look is for, and where the changed look goes: all of its kind (例题 and 例3 both
 * being 例) but those with a look of their own, or with `alone` just the one, which then has a look of its own. A
 * style of the template's is never changed: the blocks take a copy with the change, which says what it was changed
 * from, and only a copy no other block uses is changed in place. Blocks of the kind in different styles each keep
 * the rest of theirs.
 */
function styleChange(state: EditorState, boxId: string, change: (style: ChalkLeeBoxStyle, word: string) => ChalkLeeBoxStyle | null, copyName: string, alone = false) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const boxes: PlacedBox[] = [];
  state.doc.forEach((node, position) => { if (node.type.name === "box") boxes.push({ node, position }); });
  const target = boxes.find(({ node }) => node.attrs.id === boxId);
  if (!target) return null;
  const word = chalkLeeBoxTitleWord(chalkLeeBoxLabel(layout, target.node.attrs));
  const read = chalkLeeBoxKindReader(state.doc), { key } = read(target.node.attrs);
  const shared = boxes.filter(({ node }) => node.attrs.ownStyle !== true && read(node.attrs).key === key);
  const members = alone || !shared.length ? [target] : shared;
  const groups = new Map<string | null, PlacedBox[]>();
  for (const member of members) {
    const ref = chalkLeeBoxStyleName(layout, member.node.attrs.styleRef);
    groups.set(ref, [...groups.get(ref) ?? [], member]);
  }
  let styles = layout.boxStyles;
  const refs = new Map<ProseMirrorNode, string>(), looks = new Map<ProseMirrorNode, ChalkLeeBoxStyle>();
  for (const [ref, group] of groups) {
    const style = chalkLeeBoxStyle(layout, group[0].node.attrs.styleRef);
    const changed = change(style, word);
    if (!changed) continue;
    const copied = ref !== null && (Boolean(layout.boxStyles[ref]?.basedOn) || /^box\.(preset|mine)-/.test(ref) || DERIVED.test(ref));
    const inGroup = new Set(group.map(member => member.node));
    const own = copied && ref !== layout.boxStyleRef
      && boxes.every(({ node }) => inGroup.has(node) || chalkLeeBoxStyleName(layout, node.attrs.styleRef) !== ref);
    const { basedOn: from = ref, ...look } = changed;
    // A copy made by these changes that comes back to a style the document has (例1 again) gives way to it.
    const same = Object.keys(styles).find(name => name !== ref && lookOf(styles[name]) === lookOf(look));
    const next: ChalkLeeBoxStyle = { ...look, ...from ? { basedOn: from } : {} };
    const name = same ?? (own ? ref! : freeName(styles, `${(ref ?? "box.default").replace(DERIVED, "")}.${copyName}`));
    if (own && same) styles = Object.fromEntries(Object.entries(styles).filter(([key]) => key !== ref));
    else if (!same) styles = { ...styles, [name]: next };
    for (const { node } of group) { refs.set(node, name); looks.set(node, changed); }
  }
  if (!refs.size) return null;
  const taken = members.filter(({ node }) => refs.has(node));
  return { layout, boxes, target, word, members: taken, memberSet: new Set(taken.map(member => member.node)), refs, looks, styles, alone };
}

function freeName(styles: Record<string, ChalkLeeBoxStyle>, base: string) {
  let name = base;
  for (let suffix = 2; styles[name]; suffix++) name = `${base}.${suffix}`;
  return name;
}

/** Writes a style change: the boxes it is for take the changed style, and the box stays selected. */
function restyled(state: EditorState, change: NonNullable<ReturnType<typeof styleChange>>, labels = new Map<ProseMirrorNode, string | null>(), transaction = state.tr) {
  const { layout, members, refs, styles, target, alone } = change;
  for (const { node, position } of members) {
    const label = labels.has(node) ? labels.get(node) : node.attrs.label;
    transaction.setNodeMarkup(position, undefined, { ...transaction.doc.nodeAt(position)!.attrs, styleRef: refs.get(node), label: label ?? null, ...alone ? { ownStyle: true } : {} });
  }
  if (styles !== layout.boxStyles) transaction.setDocAttribute("runtimeLayout", { ...layout, boxStyles: styles });
  return transaction.setSelection(NodeSelection.create(transaction.doc, target.position));
}

/**
 * Changes part of how a framed block looks — its words' font, its colour — for all of its kind, or with `alone` for it
 * alone. Null when nothing changes. One undoable step.
 */
export function chalkLeeBoxLookTransaction(state: EditorState, boxId: string, change: (style: ChalkLeeBoxStyle) => ChalkLeeBoxStyle, alone = false) {
  const found = styleChange(state, boxId, style => {
    const next = change(structuredClone(style));
    return lookOf(next) === lookOf(style) ? null : next;
  }, "look", alone);
  return found ? restyled(state, found) : null;
}

/** How a numbered box writes its number: 例1, 【例1】, 例一 or 变式1-1. */
export type ChalkLeeBoxNumberFormat = Pick<ChalkLeeBoxFrame, "numberStyle" | "numberBrackets">;

/**
 * How the selected box's style writes its number, for boxes of its kind (see `styleChange`); the
 * style's numbering stays on. One undoable step.
 */
export function chalkLeeBoxNumberFormatTransaction(state: EditorState, boxId: string, format: ChalkLeeBoxNumberFormat, alone = false) {
  const change = styleChange(state, boxId, style => {
    if (!style.frame?.numbered) return null;
    const { numberStyle: _style, numberBrackets: _brackets, ...frame } = style.frame;
    const next: ChalkLeeBoxStyle = { ...structuredClone(style), frame: {
      ...frame,
      ...(format.numberStyle && format.numberStyle !== "arabic" ? { numberStyle: format.numberStyle } : {}),
      ...(format.numberBrackets ? { numberBrackets: true } : {})
    } };
    return JSON.stringify(next) === JSON.stringify(style) ? null : next;
  }, "numbers", alone);
  return change ? restyled(state, change) : null;
}

/**
 * The look of answers and analyses in the selected box's style, for boxes of its kind (see
 * `styleChange`): a preset, or null to follow the document. One undoable step.
 */
export function chalkLeeBoxSolutionsTransaction(state: EditorState, boxId: string, preset: ChalkLeeSolutionPreset | null, alone = false) {
  const change = styleChange(state, boxId, style => {
    const css = chalkLeeBoxCssWithSolutionPreset(style.css, preset);
    if (css === (style.css ?? "")) return null;
    const { css: _css, ...rest } = structuredClone(style);
    return css ? { ...rest, css } : rest;
  }, "solutions", alone);
  return change ? restyled(state, change) : null;
}

/**
 * “单独编号” for a box: boxes of its kind (例题 and 例3 both being 例) are numbered by that title
 * from 1 (例1, 例2), the single question each holds taking no place among the paper's numbers; or no longer are. Only
 * they change (see `styleChange`). Turned on, titles
 * written with their number (例1, 例2) become the style's title 例; turned off, each box keeps the title it showed and
 * numbers the paper would move stay as printed, so nothing on the paper changes but the order no longer renumbers
 * them. One undoable step; the box stays selected.
 *
 * A box around a single question prints that question's number, which its 题类 gives: turned on, a question of none
 * takes the 题类 of the title (例 is 例题; another title starts one of that name); turned off, the box shows no title
 * and the question prints its number itself.
 */
export function chalkLeeBoxNumberingTransaction(state: EditorState, boxId: string, numbered: boolean) {
  // Off is kept as `false`, so the titles it leaves (例1, 例2) are not taken for numbering again when the document opens.
  const change = styleChange(state, boxId, (style, word) => Boolean(style.frame?.numbered) === numbered ? null
    : { ...structuredClone(style), frame: { ...(style.frame ?? { label: "" }), label: numbered ? word : style.frame?.label ?? "", numbered } },
  numbered ? "numbered" : "unnumbered");
  if (!change) return null;
  const { boxes, members, memberSet, looks, target, word } = change;
  const titles = new Map<ProseMirrorNode, string | null>();
  if (numbered) {
    // A title that is the style's own word, or that word with its number, now comes from the style.
    for (const { node } of members) {
      const own = typeof node.attrs.label === "string" ? node.attrs.label.trim() : null;
      if (own !== null && chalkLeeBoxTitleWord(own) === word) titles.set(node, null);
    }
  } else {
    const counter = chalkLeeQuestionCounter();
    for (const { node } of boxes) {
      const shown = counter.box(counted(node), contentOf(node));
      if (!shown?.title || !memberSet.has(node)) continue;
      // The number is its question's: the question prints it once the box no longer does.
      titles.set(node, shown.label !== undefined ? "" : shown.title);
    }
  }
  const transaction = state.tr;
  // Turned off, the questions take places among the paper's numbers again: automatic numbers they would move keep
  // the number they print, as a run the paper renumbers from then on.
  if (!numbered) {
    const freed = { ...chalkLeeBoxStyleAppearance(looks.get(target.node) ?? [...looks.values()][0]).runtimeFrame };
    for (const { node, position, label } of shiftedNumbers(state.doc, memberSet, freed)) {
      transaction.setNodeMarkup(position, undefined, { ...node.attrs, number: { mode: "fixed", label } });
    }
  }
  restyled(state, change, titles, transaction);
  return numbered ? withCategories(transaction, members, word) : transaction;
}

/** The single questions of these boxes that have no 题类 take the one named by the boxes' title, so it numbers them. */
function withCategories(transaction: Transaction, members: readonly PlacedBox[], word: string) {
  const loose: number[] = [];
  for (const { position } of members) {
    const box = transaction.doc.nodeAt(position);
    const held: number[] = [];
    box?.forEach((child, offset) => { if (isQuestion(child)) held.push(position + 1 + offset); });
    if (held.length === 1 && !isChalkLeeCategory(transaction.doc.nodeAt(held[0])!.attrs.category)) loose.push(held[0]);
  }
  if (!loose.length || !word) return transaction;
  const layout = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const used: number[] = [];
  transaction.doc.descendants(node => { if (isChalkLeeCategory(node.attrs.category)) used.push(node.attrs.category); return !node.isTextblock; });
  const design = transaction.doc.attrs.runtimeDesign as ChalkLeeDesign | null, css = design?.css ?? "";
  const ensured = layout ? chalkLeeQuestionKindEnsured({ table: layout.styles, css }, word, used) : null;
  if (!ensured || !layout) return transaction;
  transaction.setDocAttribute("runtimeLayout", { ...layout, styles: ensured.table });
  if (design && ensured.css !== css) transaction.setDocAttribute("runtimeDesign", { ...design, css: ensured.css });
  for (const at of loose) {
    const question = transaction.doc.nodeAt(at)!;
    transaction.setNodeMarkup(at, undefined, { ...question.attrs, category: ensured.category, number: { mode: "auto" } });
  }
  return transaction;
}

/**
 * Automatic numbers of the paper (questions in boxes and subquestions of a group that continues the paper's numbers
 * included) that would change once the boxes in `freed` no longer name their question.
 */
function shiftedNumbers(doc: ProseMirrorNode, freed: ReadonlySet<ProseMirrorNode>, frame: Record<string, unknown>) {
  const before = chalkLeeQuestionCounter(), after = chalkLeeQuestionCounter();
  const shifted: Array<{ node: ProseMirrorNode; position: number; label: string }> = [];
  const take = (node: ProseMirrorNode, position: number, was: number | null, will: number | null) => {
    if (was !== null && will !== null && was !== will && (node.attrs.number?.mode ?? "auto") === "auto") shifted.push({ node, position, label: String(was) });
  };
  const question = (node: ProseMirrorNode, position: number) => {
    take(node, position, before.next(counted(node)), after.next(counted(node)));
    if (node.type.name !== "questionGroup") return;
    const was = before.group(counted(node)), will = after.group(counted(node));
    node.forEach((part, partOffset) => {
      if (part.type.name === "subQuestionList") part.forEach((child, childOffset) => {
        const at = position + 1 + partOffset + 1 + childOffset;
        if (child.type.name !== "question") return;
        const [a, b] = [was(), will()];
        if (node.attrs.number?.mode === "continue") take(child, at, a, b);
      });
    });
  };
  doc.forEach((node, position) => {
    if (node.type.name === "box") {
      before.box(counted(node), contentOf(node));
      after.box(counted(node, freed.has(node) ? { ...node.attrs, runtimeFrame: frame } : node.attrs), contentOf(node));
      node.forEach((child, offset) => { if (isQuestion(child)) question(child, position + 1 + offset); });
    } else if (isQuestion(node)) question(node, position);
  });
  return shifted;
}
