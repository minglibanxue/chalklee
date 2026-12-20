import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { ChalkLeeAnswerBracketPlace } from "@chalklee/format";
import {
  ANSWER_BRACKET_INLINE, ANSWER_BRACKET_PICTURE, answerBracketWritten, chalkLeeAnswerBracketOf, chalkLeeAnswerBracketText, chalkLeeAnsweredInBracket, isChalkLeeAnswerBracketPlace
} from "../../../shared/document/answerBracket";
import { blockDecorationSet } from "./blockDecorations";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeInlineProseEdit } from "./paragraphEdits";
import { onlyQuestionNumbersChanged } from "./questionNumberStep";
import { chalkLeeQuestionTypeMark, chalkLeeQuestionTypeMarks } from "./questionTypeMarks";

/** Where the paper prints the bracket its choice and 判断 questions are answered in; null, where each stem has it. */
export function chalkLeeAnswerBracketPlace(doc: ProseMirrorNode): ChalkLeeAnswerBracketPlace | null {
  const place = (doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.answerBracket;
  return isChalkLeeAnswerBracketPlace(place) ? place : null;
}

/** A question's bracket, placed from the question's start. */
interface Drawn {
  text: string;
  /** The bracket in the stem's words with the spaces before it; null for one that is only drawn. */
  words: { gap: number; from: number; to: number; lineEnd: number; paragraph: [number, number]; split: boolean } | null;
  /** The stem opens with a line of text, which the bracket before the number is drawn from; else it stands by the number itself. */
  onLine: boolean;
}

const inlineWords = (line: ProseMirrorNode) => line.textBetween(0, line.content.size, undefined, leaf =>
  leaf.type.name === "hardBreak" ? "\n" : leaf.type.name === "imageInline" ? ANSWER_BRACKET_PICTURE : ANSWER_BRACKET_INLINE);

function read(question: ProseMirrorNode, place: ChalkLeeAnswerBracketPlace, adds: boolean): Drawn | null {
  const stem = question.firstChild;
  if (stem?.type.name !== "questionStem") return null;
  const lines: Array<{ start: number; text: string; node: ProseMirrorNode }> = [];
  stem.forEach((node, offset) => { if (node.type.name === "paragraph") lines.push({ start: offset + 3, text: inlineWords(node), node }); });
  let blank = false, fixed = false;
  stem.descendants((node, _position, parent) => {
    if (node.type.name === "blank") blank = true;
    if (node.type.name === "mathInline" || node.type.name === "blockMath") fixed ||= answerBracketWritten(String(node.attrs.latex ?? ""));
    else if (node.type.name === "tableCell" || parent?.type.name === "tableCell") fixed ||= answerBracketWritten(node.textContent);
  });
  const found = chalkLeeAnswerBracketOf({ lines: lines.map(line => line.text), blank, fixed }, place);
  if (!found || !found.spot && !adds) return null;
  const { spot } = found;
  const first = stem.firstChild;
  const onLine = first?.type.name === "paragraph" && (stem.childCount > 1 || first.childCount > 0);
  if (!spot) return { text: chalkLeeAnswerBracketText(""), words: null, onLine };
  const { start, text, node } = lines[spot.line], lineBreak = text.indexOf("\n", spot.to);
  let parts = 0;
  node.nodesBetween(spot.from, spot.to, () => { parts++; });
  return { text: chalkLeeAnswerBracketText(spot.answer), onLine,
    words: { gap: start + spot.gap, from: start + spot.from, to: start + spot.to, lineEnd: start + (lineBreak < 0 ? text.length : lineBreak), paragraph: [start - 1, start - 1 + node.nodeSize], split: parts > 1 } };
}

// A question is read once for each way it can print: typing in one leaves the rest of a book as they were.
const readings = new WeakMap<ProseMirrorNode, Map<string, Drawn | null>>();
function readingOf(question: ProseMirrorNode, place: ChalkLeeAnswerBracketPlace, adds: boolean) {
  let known = readings.get(question);
  if (!known) readings.set(question, known = new Map());
  const key = `${place}${adds}`;
  if (!known.has(key)) known.set(key, read(question, place, adds));
  return known.get(key) ?? null;
}

const em = (value: number) => `${Math.round(value * 1000) / 1000}em`;

/** The letter spacing that leaves every bracket the same room inside, whatever spaces or letters were typed in it. */
function evenSpacing(text: string) {
  const inner = [...text.slice(1, -1)];
  return Math.max(0, 2 - inner.reduce((sum, letter) => sum + (letter === "\u3000" ? 1 : letter === "\u2002" ? .5 : /\s/.test(letter) ? .25 : .7), 0)) / (inner.length + 1);
}

/** How a bracket at the right end is drawn: the blank half a full-width ） has after its curve goes past the end, as does the spacing after it. */
const rightStyle = (text: string) => `letter-spacing:${em(evenSpacing(text))};margin-right:${em(-evenSpacing(text) - (text.endsWith("）") ? .5 : 0))}`;

const span = (className: string, text?: string, style?: string) => {
  const element = document.createElement("span");
  element.className = className;
  if (style) element.setAttribute("style", style);
  element.contentEditable = "false";
  // Drawn by the style sheet: text of the page itself would be measured, found and copied as the question's words.
  if (text !== undefined) element.dataset.bracket = text;
  return element;
};

/** Keeps a bracket's room at the end of its line and marks the line's right end; `drawn` shows it there too. */
const roomWidget = (text: string, style: string, drawn: boolean) => () => {
  const holder = span("chalklee-answer-bracket-end");
  holder.append(span("chalklee-answer-bracket-edge"), ...["room", ...(drawn ? ["right"] : [])].map(name => span(`chalklee-answer-bracket-${name}`, text, style)));
  return holder;
};

function bracketDecorations(doc: ProseMirrorNode, state: EditorState | null, place: ChalkLeeAnswerBracketPlace, from = 0, to = doc.content.size): Decoration[] {
  const decorations: Decoration[] = [];
  const visit = (question: ProseMirrorNode, position: number, group: { type: string | null; options: boolean } | null) => {
    const own = question.childCount > 1 && question.content.content.some(part => part.type.name === "optionGroup" && part.childCount > 0);
    const type = (state && chalkLeeQuestionTypeMark(state, String(question.attrs.id))?.type) ?? question.attrs.typeName ?? group?.type ?? null;
    if (question.type.name === "questionGroup") {
      question.forEach((part, offset) => {
        if (part.type.name === "subQuestionList") part.forEach((sub, at) => visit(sub, position + offset + at + 2, { type, options: own }));
      });
      return;
    }
    const adds = chalkLeeAnsweredInBracket(own, type);
    // A question answered by a letter of the choices its group shares has its bracket moved, and none added.
    if (!adds && !group?.options) return;
    const drawn = readingOf(question, place, adds);
    if (!drawn) return;
    const { words, text } = drawn, id = String(question.attrs.id);
    if (words && (place === "beforeNumber" || words.split)) {
      decorations.push(Decoration.inline(position + words.gap, position + words.to, { class: "chalklee-answer-bracket-away" }, { answerBracket: "away" }));
    }
    if (place === "beforeNumber") {
      decorations.push(Decoration.node(position, position + question.nodeSize, { "data-answer-bracket": drawn.onLine ? "line" : "number", style: `--chalklee-answer-bracket:"${text}"` }, { answerBracket: "question" }));
      if (drawn.onLine) decorations.push(Decoration.widget(position + 3, () => span("chalklee-answer-bracket-front", text, `--chalklee-answer-bracket-spacing:${em(evenSpacing(text))}`), { side: -3, ignoreSelection: true, marks: [], key: `bracket:${id}:${text}` }));
      return;
    }
    if (!words) return;
    const written = words.split ? text : doc.textBetween(position + words.from, position + words.to), style = rightStyle(written);
    if (!words.split) {
      // Spaces typed to push the bracket to the right have nothing left to push; one between words and bracket stays.
      if (words.from > words.gap + 1) decorations.push(Decoration.inline(position + words.gap, position + words.from, { class: "chalklee-answer-bracket-away" }, { answerBracket: "spaces" }));
      decorations.push(Decoration.inline(position + words.from, position + words.to, { class: "chalklee-answer-bracket-right", style }, { answerBracket: "right" }));
    }
    decorations.push(Decoration.node(position + words.paragraph[0], position + words.paragraph[1], { class: "chalklee-answer-bracket-line" }, { answerBracket: "line" }));
    decorations.push(Decoration.widget(position + words.lineEnd, roomWidget(written, style, words.split), { side: 1, ignoreSelection: true, marks: [], key: `bracket-end:${id}:${written}:${words.split}` }));
  };
  const top = (node: ProseMirrorNode, position: number) => {
    if (node.type.name === "box") node.forEach((child, offset) => top(child, position + 1 + offset));
    else if (node.type.name === "question" || node.type.name === "questionGroup") visit(node, position, null);
  };
  doc.forEach((node, position) => { if (position < to && position + node.nodeSize > from) top(node, position); });
  return decorations;
}

export const chalkLeeAnswerBracketDecorations = (doc: ProseMirrorNode, state: EditorState | null = null) => {
  const place = chalkLeeAnswerBracketPlace(doc);
  return place ? blockDecorationSet(doc, bracketDecorations(doc, state, place)) : DecorationSet.empty;
};

interface BracketState { place: ChalkLeeAnswerBracketPlace | null; decorations: DecorationSet }
const bracketsKey = new PluginKey<BracketState>("chalkLeeAnswerBrackets");
const DRAWN = (spec: { answerBracket?: string; key?: string }) => Boolean(spec.answerBracket) || Boolean(spec.key?.startsWith("bracket"));

/** Reads again the one block typed in. */
function retyped(transaction: Transaction, current: DecorationSet, state: EditorState, place: ChalkLeeAnswerBracketPlace): DecorationSet {
  const { doc } = transaction;
  let decorations = current.map(transaction.mapping, doc);
  const blocks = new Set<number>();
  transaction.steps.forEach((step, index) => step.getMap().forEach((_from, _to, start) => {
    blocks.add(doc.resolve(Math.min(transaction.mapping.slice(index + 1).map(start), doc.content.size)).before(1));
  }));
  for (const from of blocks) {
    const to = from + doc.nodeAt(from)!.nodeSize;
    const old = decorations.find(from, to, DRAWN).filter(mark => mark.from >= from && mark.to <= to), next = bracketDecorations(doc, state, place, from, to);
    const same = old.length === next.length && next.every(mark => old.some(before => before.from === mark.from && before.to === mark.to && sameMark(before, mark)));
    if (!same) decorations = decorations.remove(old).add(doc, next);
  }
  return decorations;
}
const sameMark = (a: Decoration, b: Decoration) => a.spec.key === b.spec.key && a.spec.answerBracket === b.spec.answerBracket && attrsOf(a) === attrsOf(b);
const attrsOf = (mark: Decoration) => JSON.stringify((mark as unknown as { type: { attrs?: unknown } }).type.attrs ?? null);

/**
 * What is out of sight where the caret stands: a bracket printed elsewhere, behind which it would look the same as
 * before it, or the spaces that led to one, behind which the bracket itself starts.
 */
function outOfSight(state: EditorState) {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const at = selection.from;
  const mark = bracketsKey.getState(state)?.decorations.find(at, at, spec => spec.answerBracket === "away" || spec.answerBracket === "spaces").find(found => found.from <= at && at <= found.to);
  return mark ? { from: mark.from, to: mark.to, at, spaces: mark.spec.answerBracket === "spaces" } : null;
}

export const ChalkLeeAnswerBracketExtension = Extension.create({
  name: "chalkLeeAnswerBrackets",
  addProseMirrorPlugins: () => [new Plugin<BracketState>({
    key: bracketsKey,
    state: {
      init: (_config, state) => ({ place: chalkLeeAnswerBracketPlace(state.doc), decorations: chalkLeeAnswerBracketDecorations(state.doc, state) }),
      apply: (transaction, value, before, state) => {
        const place = transaction.docChanged ? chalkLeeAnswerBracketPlace(transaction.doc) : value.place;
        const retypedAs = chalkLeeQuestionTypeMarks(before) !== chalkLeeQuestionTypeMarks(state);
        if (!place) return value.place ? { place, decorations: DecorationSet.empty } : value;
        if (place === value.place && !retypedAs) {
          if (!transaction.docChanged || onlyQuestionNumbersChanged(transaction)) return value;
          if (chalkLeeInlineProseEdit(transaction)) return { place, decorations: retyped(transaction, value.decorations, state, place) };
        }
        return { place, decorations: chalkLeeAnswerBracketDecorations(transaction.doc, state) };
      }
    },
    appendTransaction: (_transactions, _before, state) => {
      const hidden = outOfSight(state);
      if (!hidden || hidden.at === hidden.from || hidden.spaces && hidden.at === hidden.to) return null;
      return state.tr.setSelection(TextSelection.create(state.doc, hidden.from)).setStoredMarks(state.storedMarks);
    },
    props: {
      decorations: state => bracketsKey.getState(state)?.decorations,
      // After a formula there is no text for an input method to write in but the bracket's own: it shows until the words are in.
      handleDOMEvents: {
        compositionstart: view => { if (outOfSight(view.state) && !view.state.selection.$from.nodeBefore?.isText) view.dom.dataset.composingAtBracket = ""; return false; },
        compositionend: view => { delete view.dom.dataset.composingAtBracket; return false; },
        blur: view => { delete view.dom.dataset.composingAtBracket; return false; }
      },
      // The caret stops once at what is out of sight: going on, or deleting the next character, starts behind it.
      handleKeyDown: (view, event) => {
        if (!["ArrowRight", "ArrowLeft", "Delete", "Backspace"].includes(event.key) || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return false;
        const { state } = view, hidden = outOfSight(state);
        if (!hidden) return false;
        const { from, to, at, spaces } = hidden, behind = state.doc.resolve(to), next = behind.nodeAfter;
        const ahead = at === from, past = to + (next?.isText ? 1 : next?.nodeSize ?? 0);
        const move = (selection: Selection | null) => { if (selection) view.dispatch(state.tr.setSelection(selection).scrollIntoView()); return true; };
        if (event.key === "ArrowRight" && ahead) return move(spaces ? TextSelection.create(state.doc, to) : next ? Selection.near(state.doc.resolve(past), 1) : Selection.findFrom(state.doc.resolve(behind.after()), 1));
        if (event.key === "ArrowLeft" && !ahead) return move(TextSelection.create(state.doc, from));
        const cut = event.key === "Backspace" && !ahead ? [from, to] : event.key === "Delete" && ahead && (spaces || next) ? spaces ? [from, to] : [to, past] : null;
        if (!cut) return false;
        view.dispatch(state.tr.delete(cut[0], cut[1]).scrollIntoView());
        return true;
      }
    }
  })]
});
