import type { Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";

/** Plain text and pictures within a text block leave question numbers, types and section headings intact. */
export function chalkLeeInlineProseEdit(transaction: Transaction) {
  return transaction.steps.every((step, index) => {
    if (!(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return false;
    let ordinary = true;
    step.slice.content.forEach(node => { if (!node.isText && node.type.name !== "imageInline") ordinary = false; });
    const doc = transaction.docs[index], { from, to } = step;
    const $from = doc.resolve(from);
    if (!ordinary || !$from.parent.isTextblock || $from.parent.type.name === "heading" || to > $from.end()) return false;
    $from.parent.nodesBetween($from.parentOffset, to - $from.start(), node => { if (!node.isText && node.type.name !== "imageInline") ordinary = false; });
    return ordinary;
  });
}
