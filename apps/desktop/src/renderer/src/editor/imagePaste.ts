import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode, Slice } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { pictureBeforeAnswer } from "./answerBrackets";
import { chalkLeeImageMode, embeddedPicture, isChalkLeeImage, wrappedPictureAt } from "./imageLayout";

/** Paste a single picture or a run of inline pictures. A complete paragraph,
 * question, table or mixed selection follows the usual rich-text paste path. */
export function pastePictures(state: EditorState, slice: Slice, copiedIds: ReadonlyMap<string, string>) {
  const first = slice.content.firstChild;
  if (!first) return null;
  const row = slice.openStart && slice.openEnd && slice.content.childCount === 1 && first.isTextblock
    ? first.children : slice.content.content;
  if (!row.length || !row.every(isChalkLeeImage) || row.length > 1 && !row.every(node => node.isInline)) return null;
  const { selection, schema } = state;
  const selected = selection instanceof NodeSelection && isChalkLeeImage(selection.node) ? selection.node : null;
  const one = row.length === 1 ? row[0] : null;
  const { $from, from, to } = selection;
  const tr = closeHistory(state.tr).setMeta("paste", true).setMeta("uiEvent", "paste");
  // Copy followed immediately by paste duplicates the picture. A different
  // picture pasted over a selection replaces only the artwork in that slot.
  if (one && selected && (copiedIds.get(selected.attrs.id) !== one.attrs.id ||
      one.attrs.assetId !== selected.attrs.assetId || one.attrs.src !== selected.attrs.src)) {
    return pasteOverPicture(tr, from, selected, one.attrs);
  }
  if (selected && !selected.isInline) {
    if (chalkLeeImageMode(selected) === "wrap") {
      if (one) {
        tr.insert(to, one);
        return tr.setSelection(Selection.near(tr.doc.resolve(to + one.nodeSize)));
      }
      const line = schema.nodes.paragraph.create({ id: `node_${crypto.randomUUID()}`, textAlign: "center" }, row);
      tr.insert(to, line);
      return tr.setSelection(TextSelection.create(tr.doc, to + 1 + line.content.size));
    }
    // There is no text cursor inside an old standalone block. Make one
    // paragraph for the original and its copies, preserving the line style.
    const { textAlign, spaceBeforePt, spaceAfterPt } = selected.attrs;
    const line = schema.nodes.paragraph.create({ id: `node_${crypto.randomUUID()}`, textAlign, spaceBeforePt, spaceAfterPt },
      [embeddedPicture(selected), ...row.map(embeddedPicture)]);
    if (!$from.parent.canReplaceWith($from.index(), $from.index() + 1, line.type)) return null;
    tr.replaceWith(from, to, line);
    return tr.setSelection(TextSelection.create(tr.doc, from + 1 + line.content.size));
  }
  if (!(selected || selection instanceof TextSelection) || !$from.parent.isTextblock || !$from.sameParent(selection.$to)) return null;
  if (one && chalkLeeImageMode(one) === "wrap") {
    if (!selection.empty) tr.deleteSelection();
    const at = tr.doc.resolve(from);
    const wrapped = wrappedPictureAt(at, one.attrs);
    if (!wrapped) return null;
    tr.insert(at.before(), wrapped);
    return tr.setSelection(TextSelection.create(tr.doc, from + wrapped.nodeSize));
  }
  const beforeAnswer = selection.empty ? pictureBeforeAnswer(state, from) : null;
  const start = beforeAnswer ?? (selected ? to : from);
  const images = row.map(node => node.isInline ? node : embeddedPicture(node));
  if (!$from.parent.canReplaceWith($from.index(), $from.index(), schema.nodes.imageInline)) return null;
  if (!$from.parent.content.size && $from.parent.type.name === "paragraph" && !$from.parent.attrs.textAlign)
    tr.setNodeAttribute($from.before(), "textAlign", "center");
  tr.replaceWith(start, beforeAnswer ?? to, images);
  return tr.setSelection(TextSelection.create(tr.doc, start + images.length));
}

export function pasteOverPicture(tr: Transaction, pos: number, node: PMNode, picture: PMNode["attrs"]) {
  tr.setNodeMarkup(pos, undefined, {
    ...node.attrs, assetId: picture.assetId, src: picture.src ?? null, redraw: picture.redraw ?? null, svgText: picture.svgText ?? null, heightPt: null
  }, node.marks);
  return tr.setSelection(Selection.near(tr.doc.resolve(pos + node.nodeSize)));
}
