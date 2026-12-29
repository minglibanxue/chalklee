import { Extension } from "@tiptap/core";
import { chalkLeeSvgLabelValue, type ChalkLeeSvgLabel } from "@chalklee/format";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { findPattern, findReplacementParts } from "../../../shared/document/findPattern";
import type { ImageTextFind } from "./imageText";
import { chalkLeeIsBlockStyle, chalkLeeMarkBlockStyle } from "./numberedBlocks";

/** `groups` are where the groups of a regular expression matched, the first at 0; null for one that took no part. */
interface MatchRange { from: number; to: number; groups?: Array<{ from: number; to: number } | null> }
export interface ChalkLeeFindMatch extends MatchRange {
  /** An image is one node. Within it, each label has its own text offsets. */
  label?: MatchRange & { index: number };
}
export interface ChalkLeeFindState { query: string; regexp: boolean; matches: ChalkLeeFindMatch[]; current: number }

export const chalkLeeFindKey = new PluginKey<ChalkLeeFindState>("chalkLeeFind");
const EMPTY: ChalkLeeFindState = { query: "", regexp: false, matches: [], current: -1 };

/** Full-width letters and digits match their half-width forms, and case is ignored; lengths are unchanged. */
const fold = (text: string) => text
  .replace(/[！-～]/g, character => String.fromCharCode(character.charCodeAt(0) - 0xfee0))
  .toLowerCase();

/** A formula, picture or blank in a paragraph's text: one character that no text typed into the bar is. */
const OBJECT = "\ufffc";

/** A paragraph's text, with where each of its characters starts and ends in the document. */
function textOf(paragraph: ProseMirrorNode, position: number) {
  let text = "";
  const starts: number[] = [], ends: number[] = [];
  paragraph.forEach((child, offset) => {
    const start = position + 1 + offset;
    if (child.isText) {
      for (let index = 0; index < child.text!.length; index++) { starts.push(start + index); ends.push(start + index + 1); }
      text += child.text;
    } else {
      starts.push(start);
      ends.push(start + child.nodeSize);
      text += child.type.name === "hardBreak" ? "\n" : OBJECT;
    }
  });
  return { text, starts, ends };
}

/**
 * Every occurrence of the text within one paragraph; formulas and images break a match. A regular expression is matched
 * against each paragraph from its start (^) to its end ($), and there a formula or image is one character, which . takes.
 */
export function chalkLeeFindMatches(doc: ProseMirrorNode, query: string, regexp = false): ChalkLeeFindMatch[] {
  const needle = fold(query), pattern = regexp ? findPattern(query) : null;
  if (!needle || regexp && !pattern) return [];
  const matches: ChalkLeeFindMatch[] = [];
  const scan = (text: string, visit: (hit: MatchRange) => void) => {
    if (pattern) {
      for (const found of text.matchAll(pattern)) {
        // Nothing between two characters is nothing to show or replace.
        if (!found[0]) continue;
        const groups = found.indices!.slice(1).map(group => group && group[1] > group[0] ? { from: group[0], to: group[1] } : null);
        visit({ from: found.index, to: found.index + found[0].length, ...groups.length ? { groups } : {} });
      }
      return;
    }
    const folded = fold(text);
    for (let index = folded.indexOf(needle); index >= 0; index = folded.indexOf(needle, index + needle.length)) {
      visit({ from: index, to: index + needle.length });
    }
  };
  const picture = (node: ProseMirrorNode, position: number) => {
    if (node.attrs.redraw || !node.attrs.svgText) return;
    (node.attrs.svgText as ChalkLeeSvgLabel[]).forEach((label, index) => scan(chalkLeeSvgLabelValue(label), hit => {
      matches.push({ from: position, to: position + node.nodeSize, label: { index, ...hit } });
    }));
  };
  doc.descendants((node, position) => {
    if (node.type.name === "image") { picture(node, position); return false; }
    if (!node.isTextblock) return true;
    const { text, starts, ends } = textOf(node, position);
    const place = ({ from, to }: MatchRange) => ({ from: starts[from], to: ends[to - 1] });
    const first = matches.length;
    scan(text, hit => matches.push({ ...place(hit), ...hit.groups ? { groups: hit.groups.map(g => g && place(g)) } : {} }));
    if (text.includes(OBJECT)) {
      const last = matches.length;
      let next = first;
      node.forEach((child, offset) => {
        if (!child.attrs.svgText) return;
        const pos = position + 1 + offset;
        // A regular expression can already include the whole image. Never replace it twice.
        while (next < last && matches[next].to <= pos) next++;
        if (next === last || matches[next].from > pos) picture(child, pos);
      });
      if (matches.length > last && last > first) {
        for (const hit of matches.splice(first).sort((a, b) => a.from - b.from)) matches.push(hit);
      }
    }
    return false;
  });
  return matches;
}

function selectionAt(doc: ProseMirrorNode, match: ChalkLeeFindMatch) {
  return match.label ? NodeSelection.create(doc, match.from) : TextSelection.create(doc, match.from, match.to);
}

function withFind(transaction: Transaction, find: ChalkLeeFindState) {
  return transaction.setMeta(chalkLeeFindKey, find).setMeta("addToHistory", false);
}

/** Searches the paper; `current` picks the match at or after the caret unless given. */
export function chalkLeeFindTransaction(state: EditorState, query: string, regexp = false, current?: number): Transaction {
  const matches = chalkLeeFindMatches(state.doc, query, regexp);
  const index = !matches.length ? -1
    : current != null ? (current + matches.length) % matches.length
    : Math.max(0, matches.findIndex(match => match.from >= state.selection.from));
  const transaction = withFind(state.tr, { query, regexp, matches, current: index });
  const match = matches[index];
  // The match becomes the selection, so closing the bar leaves the caret there.
  return match ? transaction.setSelection(selectionAt(state.doc, match)) : transaction;
}

export function chalkLeeFindStepTransaction(state: EditorState, direction: 1 | -1): Transaction | null {
  const find = chalkLeeFindKey.getState(state);
  if (!find?.matches.length) return null;
  return chalkLeeFindTransaction(state, find.query, find.regexp, find.current + direction);
}

/** What a match becomes: the words in its formatting, and what a group ($1) matched as it is, formulas included. */
function replacementOf(state: EditorState, match: ChalkLeeFindMatch, replacement: string) {
  const { doc, schema } = state;
  const $from = doc.resolve(match.from), start = $from.start();
  const marks = $from.marksAcross(doc.resolve(match.to)) ?? [];
  let content = Fragment.empty;
  for (const part of findReplacementParts(replacement, match.groups?.length ?? 0)) {
    const place = part === 0 ? match : typeof part === "number" ? match.groups![part - 1] : null;
    if (typeof part === "string") content = content.append(Fragment.from(schema.text(part, marks)));
    else if (place) content = content.append($from.parent.content.cut(place.from - start, place.to - start));
  }
  return content;
}

/**
 * Replaces the current match (then moves to the next one) or every match.
 * Text keeps the formatting of what it replaces; replacing all is one undo step.
 */
export function chalkLeeReplaceTransaction(state: EditorState, replacement: string, all: boolean): Transaction | null {
  const find = chalkLeeFindKey.getState(state);
  if (!find?.matches.length) return null;
  const targets = all ? find.matches : [find.matches[find.current]].filter(Boolean);
  const transaction = state.tr;
  let nextOffset = 0;
  for (let i = targets.length - 1; i >= 0; i--) {
    const match = targets[i];
    if (match.label) {
      const original: ChalkLeeSvgLabel[] = state.doc.nodeAt(match.from)!.attrs.svgText;
      const labels = original.slice();
      // One undoable attribute change per picture, with captures read from the unchanged labels.
      do {
        const label = targets[i].label!;
        const text = chalkLeeSvgLabelValue(labels[label.index]);
        const insert = find.regexp ? findReplacementParts(replacement, label.groups?.length ?? 0).map(part => {
          if (typeof part === "string") return part;
          const place = part === 0 ? label : label.groups![part - 1];
          return place ? chalkLeeSvgLabelValue(original[label.index]).slice(place.from, place.to) : "";
        }).join("") : replacement;
        const value = text.slice(0, label.from) + insert + text.slice(label.to);
        labels[label.index] = typeof original[label.index] === "string" ? value : { latex: value };
        nextOffset = label.from + insert.length;
        if (!targets[i - 1]?.label || targets[i - 1].from !== match.from) break;
        i--;
      } while (i >= 0);
      transaction.setNodeAttribute(match.from, "svgText", labels);
    } else if (find.regexp) transaction.replaceWith(match.from, match.to, replacementOf(state, match, replacement));
    else if (replacement) transaction.insertText(replacement, match.from, match.to);
    else transaction.delete(match.from, match.to);
  }
  const matches = chalkLeeFindMatches(transaction.doc, find.query, find.regexp);
  const after = all ? -1 : transaction.mapping.map(targets[0].from);
  const changed = targets[0].label;
  const current = !matches.length ? -1 : all ? 0 : Math.max(0, matches.findIndex(match => match.from > after ||
    match.from === after && (!changed || !match.label || match.label.index > changed.index ||
      match.label.index === changed.index && match.label.from >= nextOffset)));
  transaction.setMeta(chalkLeeFindKey, { ...find, matches, current });
  const match = matches[current];
  if (match && !all) transaction.setSelection(selectionAt(transaction.doc, match));
  return transaction.scrollIntoView();
}

export type ChalkLeeFoundParagraphs = {
  /** The paragraphs to change. */
  change: Array<{ node: ProseMirrorNode; position: number }>;
  /** How many are of the type already, and how many are in a question, frame or table, where a paragraph has no type. */
  same: number; fixed: number;
};

/** The paragraphs the matches are in, or the current one's, as setting them to a paragraph type would take them. */
export function chalkLeeFoundParagraphs(state: EditorState, value: string, all: boolean): ChalkLeeFoundParagraphs {
  const find = chalkLeeFindKey.getState(state), found: ChalkLeeFoundParagraphs = { change: [], same: 0, fixed: 0 };
  let last = -1;
  for (const match of all ? find?.matches ?? [] : [find?.matches[find.current]]) {
    if (!match) continue;
    if (match.label) { if (last !== match.from) found.fixed++; last = match.from; continue; }
    const $from = state.doc.resolve(match.from), position = $from.before(), node = $from.parent;
    if (position === last) continue;
    last = position;
    if ($from.depth !== 1 || node.type.name !== "paragraph" && node.type.name !== "heading") found.fixed += 1;
    else if (chalkLeeIsBlockStyle(node, value)) found.same += 1;
    else found.change.push({ node, position });
  }
  return found;
}

/**
 * Sets the whole paragraph of the current match to a paragraph type (标题 2, 正文), then moves to the next match after
 * it, or sets the paragraphs of every match. One undo step of its own either way.
 */
export function chalkLeeFoundParagraphsTransaction(state: EditorState, value: string, all: boolean): Transaction | null {
  const find = chalkLeeFindKey.getState(state), { change } = chalkLeeFoundParagraphs(state, value, all);
  if (!find || !change.length) return null;
  const transaction = closeHistory(state.tr);
  for (const { node, position } of change) chalkLeeMarkBlockStyle(transaction, node, position, value);
  // The words and where they are stay as they were, so the matches do too.
  const end = change[0].position + change[0].node.nodeSize;
  const current = all ? find.current : Math.max(0, find.matches.findIndex(match => match.from >= end));
  const match = find.matches[current];
  transaction.setMeta(chalkLeeFindKey, { ...find, current }).setSelection(selectionAt(transaction.doc, match));
  return transaction;
}

export function chalkLeeFindClearTransaction(state: EditorState) {
  return withFind(state.tr, EMPTY);
}

/** Highlights find results; they follow edits made while the bar is open. */
export const ChalkLeeFindReplaceExtension = Extension.create({
  name: "chalkLeeFindReplace",
  addProseMirrorPlugins() {
    return [new Plugin<ChalkLeeFindState>({
      key: chalkLeeFindKey,
      state: {
        init: () => EMPTY,
        apply(transaction, previous, _old, state) {
          const requested = transaction.getMeta(chalkLeeFindKey) as ChalkLeeFindState | undefined;
          if (requested) return requested;
          if (!transaction.docChanged || !previous.query) return previous;
          const matches = chalkLeeFindMatches(state.doc, previous.query, previous.regexp);
          return { ...previous, matches, current: matches.length ? Math.min(Math.max(previous.current, 0), matches.length - 1) : -1 };
        }
      },
      props: {
        decorations(state) {
          const find = chalkLeeFindKey.getState(state);
          if (!find?.matches.length) return null;
          const pictures = new Map<number, ImageTextFind>(), marks: Decoration[] = [];
          find.matches.forEach((match, index) => {
            if (!match.label) {
              marks.push(Decoration.inline(match.from, match.to, { class: index === find.current ? "chalklee-find-hit current" : "chalklee-find-hit" }));
              return;
            }
            let mark = pictures.get(match.from);
            if (!mark) pictures.set(match.from, mark = { hits: [] });
            if (index === find.current) mark.current = mark.hits.length;
            mark.hits.push(match.label);
          });
          for (const [pos, imageFind] of pictures) marks.push(Decoration.node(pos, pos + 1, {}, { imageFind }));
          return DecorationSet.create(state.doc, marks);
        }
      }
    })];
  }
});
