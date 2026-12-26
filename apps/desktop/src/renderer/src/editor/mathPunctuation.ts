import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, type DecorationSet } from "@tiptap/pm/view";

import { textBlockDecorations } from "./blockDecorations";

/** Marks that never start a line: closing brackets and quotes, and the stops, commas and colons after them. */
const CLOSING = new Set(Array.from("，。、；：？！）」』】〉》〕］｝”’．,.;:?!)]}％%…"));
/** Brackets and quotes that never end a line. */
const OPENING = new Set(Array.from("（「『【〈《〔［｛“‘([{"));

export const CHALKLEE_MATH_BEFORE_CLOSING = "chalklee-math-before-closing";
export const CHALKLEE_MATH_AFTER_OPENING = "chalklee-math-after-opening";

/** The marks a formula between `previous` and `next` is held to, as classes; the field it is written in takes them too. */
export function chalkLeeMathHeldClasses(previous: ProseMirrorNode | null | undefined, next: ProseMirrorNode | null | undefined): string[] {
  const classes: string[] = [];
  if (next?.isText && CLOSING.has(Array.from(next.text ?? "")[0] ?? "")) classes.push(CHALKLEE_MATH_BEFORE_CLOSING);
  if (previous?.isText && OPENING.has(Array.from(previous.text ?? "").at(-1) ?? "")) classes.push(CHALKLEE_MATH_AFTER_OPENING);
  return classes;
}

/**
 * A formula is laid out as one box, and the browser may break a line on either side of a box even where a
 * mark would then start or end the line, as in “交于点 P” with its “．” alone at the next line's start.
 * Each formula followed by a closing mark, or preceded by an opening one, is held to that mark; a break
 * after the closing mark and before the opening one stays allowed, so a run like “a、b、c” still wraps.
 */
export function chalkLeeMathPunctuationDecorations(doc: ProseMirrorNode, from = 0, to = doc.content.size): Decoration[] {
  const decorations: Decoration[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    if (!node.isTextblock) return true;
    node.forEach((child, offset, index) => {
      if (child.type.name !== "mathInline") return;
      const classes = chalkLeeMathHeldClasses(node.maybeChild(index - 1), node.maybeChild(index + 1));
      if (!classes.length) return;
      const start = position + 1 + offset;
      decorations.push(Decoration.node(start, start + child.nodeSize, { class: classes.join(" ") }));
    });
    return false;
  });
  return decorations;
}

const mathPunctuationKey = new PluginKey<DecorationSet>("chalkLeeMathPunctuation");

export const ChalkLeeMathPunctuationExtension = Extension.create({
  name: "chalkLeeMathPunctuation",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: mathPunctuationKey,
      state: textBlockDecorations(chalkLeeMathPunctuationDecorations),
      props: { decorations: state => mathPunctuationKey.getState(state) }
    })];
  }
});
