import type { Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";

/** Inline edits preserve the order of the paper. Type marks also depend on what
 * a section heading names, so their caller compares the old and new headings. */
export function chalkLeeInlineProseEdit(transaction: Transaction, sameHeading?: (before: string, after: string) => boolean) {
  return transaction.steps.every((step, index) => {
    if (!(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return false;
    let ordinary = true;
    step.slice.content.forEach(node => { if (!node.isText && node.type.name !== "imageInline") ordinary = false; });
    const doc = transaction.docs[index], { from, to } = step;
    const $from = doc.resolve(from);
    if (!ordinary || !$from.parent.isTextblock || to > $from.end()) return false;
    $from.parent.nodesBetween($from.parentOffset, to - $from.start(), node => { if (!node.isText && node.type.name !== "imageInline") ordinary = false; });
    if (!ordinary || !sameHeading || $from.parent.type.name !== "heading") return ordinary;
    const after = (transaction.docs[index + 1] ?? transaction.doc).resolve(from).parent;
    return sameHeading($from.parent.textContent, after.textContent);
  });
}
