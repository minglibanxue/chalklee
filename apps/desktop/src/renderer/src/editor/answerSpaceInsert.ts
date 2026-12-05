import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

/** Rows a new answer area starts with: Enter adds one and Backspace takes one back. */
const NEW_ANSWER_SPACE_ROWS = 4;

/**
 * A new answer area looks like the nearest one on the paper, the last before `position` or else the first after it:
 * ruled or blank, at its spacing, so it matches the questions around it. A paper without any gets ruled lines.
 */
export function chalkLeeNewAnswerSpace(doc: ProseMirrorNode, position: number): JSONContent {
  let before: ProseMirrorNode | null = null;
  let after: ProseMirrorNode | null = null;
  doc.descendants((node, from) => {
    if (after) return false;
    if (node.type.name !== "answerLines") return true;
    if (from < position) before = node;
    else after = node;
    return false;
  });
  const like = (before ?? after) as ProseMirrorNode | null;
  return {
    type: "answerLines",
    attrs: {
      id: `node_${crypto.randomUUID()}`,
      ...(like?.attrs.style === "blank" ? { style: "blank" } : {}),
      ...(like?.attrs.spacingPt != null ? { spacingPt: like.attrs.spacingPt } : {})
    },
    content: Array.from({ length: NEW_ANSWER_SPACE_ROWS }, () => ({ type: "answerLine" }))
  };
}
