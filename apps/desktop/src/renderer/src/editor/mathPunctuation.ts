import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { blockDecorationSet } from "./blockDecorations";

/** Marks that never start a line: closing brackets and quotes, and the stops, commas and colons after them. */
const CLOSING = new Set(Array.from("，。、；：？！）」』】〉》〕］｝”’．,.;:?!)]}％%…"));
/** Brackets and quotes that never end a line. */
const OPENING = new Set(Array.from("（「『【〈《〔［｛“‘([{"));

export const CHALKLEE_MATH_BEFORE_CLOSING = "chalklee-math-before-closing";
export const CHALKLEE_MATH_AFTER_OPENING = "chalklee-math-after-opening";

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
      const next = index + 1 < node.childCount ? node.child(index + 1) : null;
      const previous = index > 0 ? node.child(index - 1) : null;
      const classes: string[] = [];
      if (next?.isText && CLOSING.has(Array.from(next.text ?? "")[0] ?? "")) classes.push(CHALKLEE_MATH_BEFORE_CLOSING);
      if (previous?.isText && OPENING.has(Array.from(previous.text ?? "").at(-1) ?? "")) classes.push(CHALKLEE_MATH_AFTER_OPENING);
      if (!classes.length) return;
      const start = position + 1 + offset;
      decorations.push(Decoration.node(start, start + child.nodeSize, { class: classes.join(" ") }));
    });
    return false;
  });
  return decorations;
}

/** The whole text block around a position, or the position itself between blocks. */
function blockRange($position: ResolvedPos): [number, number] {
  for (let depth = $position.depth; depth > 0; depth--) {
    if ($position.node(depth).isTextblock) return [$position.before(depth), $position.after(depth)];
  }
  return [$position.pos, $position.pos];
}

const mathPunctuationKey = new PluginKey<DecorationSet>("chalkLeeMathPunctuation");

export const ChalkLeeMathPunctuationExtension = Extension.create({
  name: "chalkLeeMathPunctuation",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: mathPunctuationKey,
      state: {
        init: (_config, state) => blockDecorationSet(state.doc, chalkLeeMathPunctuationDecorations(state.doc)),
        apply: (transaction, current) => {
          if (!transaction.docChanged) return current;
          // Only the text blocks a change touched are looked at again; the rest keep their marks.
          const doc = transaction.doc;
          let set = current.map(transaction.mapping, doc);
          transaction.mapping.maps.forEach((map, index) => map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
            const rest = transaction.mapping.slice(index + 1);
            const clamp = (position: number) => Math.max(0, Math.min(position, doc.content.size));
            const [from] = blockRange(doc.resolve(clamp(rest.map(newStart, -1))));
            const [, to] = blockRange(doc.resolve(clamp(rest.map(newEnd, 1))));
            set = set.remove(set.find(from, to)).add(doc, chalkLeeMathPunctuationDecorations(doc, from, to));
          }));
          return set;
        }
      },
      props: { decorations: state => mathPunctuationKey.getState(state) }
    })];
  }
});
