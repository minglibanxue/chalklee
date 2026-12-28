import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { ChalkLeeTidyItem } from "./tidyFindings";

/** What 整理 shows on the paper: the places still to tidy, and the one being looked at. */
export type ChalkLeeTidyState = { items: readonly ChalkLeeTidyItem[]; current: number; decorations: DecorationSet };

export const chalkLeeTidyKey = new PluginKey<ChalkLeeTidyState>("chalkLeeTidy");

const EMPTY: ChalkLeeTidyState = { items: [], current: -1, decorations: DecorationSet.empty };

/** Where an item is drawn: the words or spaces themselves, or the whole paragraph, or the question's number. */
function decorationsOf(doc: ProseMirrorNode, items: readonly ChalkLeeTidyItem[], current: number) {
  const decorations: Decoration[] = [];
  items.forEach((item, index) => {
    const now = index === current ? " current" : "";
    if (item.group === "space") decorations.push(Decoration.inline(item.from, item.to, { class: `chalklee-tidy-hit is-space${now}` }));
    else if (item.group === "equals") doc.nodesBetween(item.from, item.to, (node, position) => {
      if (position < item.from) return true;
      decorations.push(Decoration.node(position, position + node.nodeSize, { class: `chalklee-tidy-hit is-equals${now}` }));
      return false;
    });
    // Each paragraph of the question or answer, which is no one block yet.
    else if (item.group === "question" || item.group === "answer") doc.nodesBetween(item.from, item.to, (node, position) => {
      decorations.push(Decoration.node(position, position + node.nodeSize, { class: `chalklee-tidy-hit is-question${position === item.from ? " is-first" : ""}${now}` }));
      return false;
    });
    else if (item.group === "blank" || item.group === "heading") {
      decorations.push(Decoration.node(item.from, item.to, { class: `chalklee-tidy-hit is-${item.group}${now}` }));
    } else if (item.remove && item.remove.to > item.remove.from) {
      decorations.push(Decoration.inline(item.remove.from, item.remove.to, { class: `chalklee-tidy-hit is-kind${now}` }));
    } else decorations.push(Decoration.node(item.from, item.to, { class: `chalklee-tidy-question${now}` }));
  });
  return DecorationSet.create(doc, decorations);
}

/** Moves an item through an edit; one whose place the edit took away is gone. */
function mapItem(item: ChalkLeeTidyItem, transaction: Transaction): ChalkLeeTidyItem | null {
  const { mapping } = transaction;
  const from = mapping.mapResult(item.from, 1), to = mapping.mapResult(item.to, -1);
  if (from.deleted && to.deleted || to.pos <= from.pos) return null;
  if (item.group !== "kind" || !item.remove) return { ...item, from: from.pos, to: to.pos };
  const remove = { from: mapping.map(item.remove.from, 1), to: mapping.map(item.remove.to, -1) };
  return { ...item, from: from.pos, to: to.pos, remove: remove.to > remove.from ? remove : null };
}

/** 整理's say on what the paper shows. Never part of undo. */
export function chalkLeeTidyShow(state: EditorState, items: readonly ChalkLeeTidyItem[], current: number) {
  return state.tr.setMeta(chalkLeeTidyKey, { items, current }).setMeta("addToHistory", false);
}

export const chalkLeeTidyClear = (state: EditorState) => chalkLeeTidyShow(state, [], -1);

/** The innermost mark at a place: spaces inside a question are their own, the question's writing its own. */
export function chalkLeeTidyIndexAt(state: EditorState, position: number): number {
  const tidy = chalkLeeTidyKey.getState(state);
  let index = -1, span = Infinity;
  tidy?.items.forEach((item, at) => {
    const { from, to } = item.group === "kind" && item.remove ? item.remove : item;
    if (position >= from && position <= to && to - from < span) { index = at; span = to - from; }
  });
  return index;
}

/**
 * Marks what 整理 found on the paper, following edits until it reads the paper again; a click on a mark makes it the
 * one being looked at. Print and export draw nothing of it.
 */
export const ChalkLeeTidyExtension = Extension.create({
  name: "chalkLeeTidy",
  addProseMirrorPlugins() {
    return [new Plugin<ChalkLeeTidyState>({
      key: chalkLeeTidyKey,
      state: {
        init: () => EMPTY,
        apply(transaction, previous, _old, state) {
          const asked = transaction.getMeta(chalkLeeTidyKey) as { items: readonly ChalkLeeTidyItem[]; current: number } | undefined;
          if (asked) {
            if (!asked.items.length) return EMPTY;
            const current = Math.min(asked.current, asked.items.length - 1);
            return { items: asked.items, current, decorations: decorationsOf(state.doc, asked.items, current) };
          }
          if (!transaction.docChanged || !previous.items.length) return previous;
          const kept: ChalkLeeTidyItem[] = [];
          let current = -1;
          previous.items.forEach((item, index) => {
            // The one looked at gone, the next takes its turn.
            if (index === previous.current) current = kept.length;
            const moved = mapItem(item, transaction);
            if (moved) kept.push(moved);
          });
          if (!kept.length) return EMPTY;
          return { items: kept, current: Math.min(current, kept.length - 1), decorations: previous.decorations.map(transaction.mapping, transaction.doc) };
        }
      },
      props: {
        decorations: state => chalkLeeTidyKey.getState(state)?.decorations ?? null,
        handleClick(view, position) {
          const tidy = chalkLeeTidyKey.getState(view.state);
          if (!tidy?.items.length) return false;
          const index = chalkLeeTidyIndexAt(view.state, position);
          if (index >= 0 && index !== tidy.current) view.dispatch(chalkLeeTidyShow(view.state, tidy.items, index));
          // The click still puts the caret where it landed.
          return false;
        }
      }
    })];
  }
});
