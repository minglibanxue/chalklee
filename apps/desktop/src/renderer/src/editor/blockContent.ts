import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

// ProseMirror shares immutable blocks across revisions and measurement views.
// One traversal lets the plugins skip branches with no relevant descendants.
const blockKinds = new WeakMap<ProseMirrorNode, number>();
export const PAIRED = 1, AUTOMATIC = 2, PICTURE = 4;
export const BLANK = 8, LINKED_QUESTION = 16, SOLUTION = 32, AI_SOLUTION = 64;
export const QUESTION_NOTE = 128, ANSWER_SPACE = 256, QUESTION = 512;
/** A wrapped picture free to reach past its region: see `freeFloat`. */
export const FREE = 1024;
export function blockContentKinds(node: ProseMirrorNode): number {
  if (node.isLeaf) {
    if (node.type.name === "blank") return BLANK;
    if (node.type.name === "answerLines") return ANSWER_SPACE;
    if (node.type.name !== "image" && node.type.name !== "imageInline") return 0;
    if (node.attrs.imagePairId) return PICTURE | PAIRED;
    if (node.type.name === "image" && node.attrs.freeFloat && String(node.attrs.layout ?? "").startsWith("wrap-")) return PICTURE | FREE;
    return node.type.name === "image" && node.attrs.layout == null ? PICTURE | AUTOMATIC : PICTURE;
  }
  const cached = blockKinds.get(node);
  if (cached !== undefined) return cached;
  let kinds = node.type.name === "answerLines" ? ANSWER_SPACE : 0;
  if (node.type.name === "question" || node.type.name === "questionGroup") {
    kinds |= QUESTION;
    if (typeof node.attrs.note === "string" && node.attrs.note.trim()) kinds |= QUESTION_NOTE;
  }
  if (node.type.name === "question" && node.attrs.sourceBlankId) kinds |= LINKED_QUESTION;
  if (node.type.name === "questionSolution") kinds |= SOLUTION;
  if ((node.type.name === "questionAnswer" || node.type.name === "questionAnalysis") && node.attrs.origin === "ai") kinds |= AI_SOLUTION;
  node.forEach(child => { kinds |= blockContentKinds(child); });
  blockKinds.set(node, kinds);
  return kinds;
}
