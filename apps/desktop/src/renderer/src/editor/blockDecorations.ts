import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import type { StateField } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * Build the top level in document order. DecorationSet.create otherwise checks
 * the entire list of marks for every block, even for paragraphs with no marks.
 * For whole-node marks and point widgets only. ProseMirror still builds and
 * validates each nested set, including table rows and inline page breaks.
 */
export function blockDecorationSet(doc: ProseMirrorNode, marks: Decoration[]) {
  if (doc.childCount * marks.length < 100_000 || !canAssembleSets)
    return DecorationSet.create(doc, marks);

  marks.sort((a, b) => a.from - b.from || a.to - b.to);
  const local: Decoration[] = [], children: (number | DecorationSet)[] = [];
  let index = 0;
  for (let i = 0, start = 0; index < marks.length && i < doc.childCount; i++) {
    const node = doc.child(i), end = start + node.nodeSize;
    let nested: Decoration[] | undefined;
    while (index < marks.length && marks[index].from < end) {
      const mark = marks[index++] as CopyableDecoration;
      if (mark.from === start && (mark.to === start || mark.to === end && !node.isText)) local.push(mark);
      else if (mark.from > start && mark.to < end)
        (nested ??= []).push(mark.copy(mark.from - start - 1, mark.to - start - 1));
      else return DecorationSet.create(doc, marks);
    }
    if (nested) {
      const set = DecorationSet.create(node, nested);
      if (set !== DecorationSet.empty) children.push(start, end, set);
    }
    start = end;
  }
  // An explicit break at the end of the paper belongs to the root.
  while (index < marks.length) {
    const mark = marks[index++];
    if (mark.from !== doc.content.size || mark.to !== mark.from) return DecorationSet.create(doc, marks);
    local.push(mark);
  }
  return local.length || children.length ? new DecorationTree(local, children) : DecorationSet.empty;
}

/** The whole text block around a position, or the position itself between blocks. */
function blockRange($position: ResolvedPos): [number, number] {
  for (let depth = $position.depth; depth > 0; depth--) {
    if ($position.node(depth).isTextblock) return [$position.before(depth), $position.after(depth)];
  }
  return [$position.pos, $position.pos];
}

/** Plugin state for marks that depend on one text block each: on the block itself or inside it. Only the text blocks a
 * change touched are looked at again; the rest keep their marks. */
export function textBlockDecorations(collect: (doc: ProseMirrorNode, from?: number, to?: number) => Decoration[]): StateField<DecorationSet> {
  return {
    init: (_config, state) => blockDecorationSet(state.doc, collect(state.doc)),
    apply: (transaction, current) => {
      if (!transaction.docChanged) return current;
      const doc = transaction.doc;
      let set = current.map(transaction.mapping, doc);
      transaction.mapping.maps.forEach((map, index) => map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        const rest = transaction.mapping.slice(index + 1);
        const clamp = (position: number) => Math.max(0, Math.min(position, doc.content.size));
        const [from] = blockRange(doc.resolve(clamp(rest.map(newStart, -1))));
        const [, to] = blockRange(doc.resolve(clamp(rest.map(newEnd, 1))));
        // `find` also returns the marks on the blocks just before and after.
        set = set.remove(set.find(from, to).filter(mark => mark.from >= from && mark.to <= to)).add(doc, collect(doc, from, to));
      }));
      return set;
    }
  };
}

// These two operations are internal to prosemirror-view. Check the installed
// representation with a round trip before enabling the shortcut.
type CopyableDecoration = Decoration & { copy(from: number, to: number): Decoration };
const DecorationTree = DecorationSet as unknown as new (local: Decoration[], children: (number | DecorationSet)[]) => DecorationSet;
const canAssembleSets = (() => {
  try {
    const outer = Decoration.node(1, 6, {}) as CopyableDecoration;
    const inner = outer.copy(0, 3);
    const child = new DecorationTree([inner], []);
    const point = Decoration.widget(6, () => document.createElement("span"));
    const set = new DecorationTree([outer, point], [1, 6, child]);
    const found = set.find();
    return found.length === 3 && found[0].from === 1 && found[0].to === 6 &&
      found[1].from === 6 && found[1].to === 6 && found[2].from === 2 && found[2].to === 5;
  } catch {
    return false;
  }
})();

const views = new WeakMap<ProseMirrorNode, WeakMap<DecorationSet, DecorationSet>>();

/** The root paints widgets on its boundaries and marks covering whole blocks.
 * Only marks strictly inside a block can contribute to that child's view. */
export function blockDecorationView(doc: ProseMirrorNode, source: DecorationSet) {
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
