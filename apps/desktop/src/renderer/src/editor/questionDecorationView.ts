import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { DecorationSet } from "@tiptap/pm/view";

const views = new WeakMap<ProseMirrorNode, WeakMap<DecorationSet, DecorationSet>>();

/** Question numbers and types are node decorations. A mark covering a whole
 * root block is painted by its parent. Only marks strictly inside a root block
 * can contribute decorations to its children. */
export function questionDecorationView(doc: ProseMirrorNode, source: DecorationSet) {
  if (doc.childCount < 128 || source === DecorationSet.empty) return source;
  let bySource = views.get(doc);
  if (!bySource) views.set(doc, bySource = new WeakMap());
  const known = bySource.get(source);
  if (known) return known;

  const marks = source.find().sort((left, right) => left.from - right.from);
  const withInnerMarks = new Set<number>();
  let index = 0;
  doc.forEach((child, start) => {
    const end = start + child.nodeSize;
    while (index < marks.length && marks[index].from < end) {
      const mark = marks[index++];
      if (mark.from > start && mark.to < end) withInnerMarks.add(start);
    }
  });
  // Keep the persistent set and its ordinary mapping, comparison and drawing
  // operations intact. The view can skip scanning every root mark per child.
  const view: DecorationSet = Object.create(source);
  view.forChild = (offset, node) => withInnerMarks.has(offset) ? source.forChild(offset, node) : DecorationSet.empty;
  bySource.set(source, view);
  return view;
}
