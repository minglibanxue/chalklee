import type { Node } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";

const regions = new Set(["questionStem", "questionMaterial", "questionAnswer", "questionAnalysis", "tableCell"]);
const pictureLine = (node: Node) => node.type.name === "image" ||
  node.type.name === "paragraph" && node.childCount === 1 && node.firstChild?.type.name === "imageInline";

/** A resize or move of an existing picture inside a region. Require the
 * original node for moves, including the paragraph ID of a figure line.
 * Structural paste, new wrappers and duplicates still need ID validation. */
export function chalkLeeExistingPictureEdit(transaction: Transaction) {
  const [first, second] = transaction.steps;
  if (transaction.steps.length > 2 || !(first instanceof ReplaceStep) || first.slice.openStart || first.slice.openEnd) return false;
  const from = transaction.before.resolve(first.from), original = from.nodeAfter;
  if (!original || first.to !== first.from + original.nodeSize) return false;
  if (!second) {
    const image = first.slice.content.firstChild;
    return first.slice.content.childCount === 1 && image?.type === original.type && image.isLeaf &&
      (image.type.name === "imageInline" || image.type.name === "image") && original.attrs.id === image.attrs.id;
  }
  if (first.slice.size || !(second instanceof ReplaceStep) || second.from !== second.to ||
      second.slice.openStart || second.slice.openEnd || second.slice.content.childCount !== 1 ||
      second.slice.content.firstChild !== original) return false;
  const to = transaction.docs[1].resolve(second.from);
  return original.type.name === "imageInline"
    ? from.parent.type.name === "paragraph" && to.parent.type.name === "paragraph"
    : pictureLine(original) && regions.has(from.parent.type.name) && regions.has(to.parent.type.name);
}

/** Moving a picture onto its own line inside a question cannot change its type,
 * order or region styles. It can change where a citation prefix belongs. */
export function chalkLeeQuestionBodyEdit(transaction: Transaction, sameHeading?: (before: string, after: string) => boolean) {
  return proseEdit(transaction, true, sameHeading);
}

/** Inline edits preserve the order of the paper. Type marks also depend on what
 * a section heading names, so their caller compares the old and new headings. */
export function chalkLeeInlineProseEdit(transaction: Transaction, sameHeading?: (before: string, after: string) => boolean) {
  return proseEdit(transaction, false, sameHeading);
}

function proseEdit(transaction: Transaction, allowPictureLines: boolean, sameHeading?: (before: string, after: string) => boolean) {
  return transaction.steps.every((step, index) => {
    if (!(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return false;
    const doc = transaction.docs[index], { from, to } = step;
    const $from = doc.resolve(from);
    if (allowPictureLines && regions.has($from.parent.type.name)) {
      const $to = doc.resolve(to);
      return $from.sameParent($to) && step.slice.content.content.every(pictureLine) &&
        $from.parent.content.content.slice($from.index(), $to.index()).every(pictureLine);
    }
    let ordinary = true;
    step.slice.content.forEach(node => { if (!node.isText && node.type.name !== "imageInline") ordinary = false; });
    if (!ordinary || !$from.parent.isTextblock || to > $from.end()) return false;
    $from.parent.nodesBetween($from.parentOffset, to - $from.start(), node => { if (!node.isText && node.type.name !== "imageInline") ordinary = false; });
    if (!ordinary || !sameHeading || $from.parent.type.name !== "heading") return ordinary;
    const after = (transaction.docs[index + 1] ?? transaction.doc).resolve(from).parent;
    return sameHeading($from.parent.textContent, after.textContent);
  });
}
