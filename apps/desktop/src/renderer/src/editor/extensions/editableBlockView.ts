import type { NodeViewRendererProps } from "@tiptap/core";
import { DOMSerializer } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";

const paragraphIds = ["id", "data-node-id"];
const regionIds = ["data-node-id"];

/** ProseMirror can reuse the question at a position when the questions after a
 * deletion change numbers. Let it reconcile the editable text in that block
 * even when the paragraph or region now belongs to a different question. */
export function editableBlockView({ node, view }: Pick<NodeViewRendererProps, "node" | "view">): NodeView {
  const { dom, contentDOM } = DOMSerializer.renderSpec(view.dom.ownerDocument, node.type.spec.toDOM!(node));
  const paragraph = node.type.name === "paragraph";
  let previous = node;
  return {
    dom, contentDOM,
    update(next) {
      if (next.type !== previous.type) return false;
      if (!next.sameMarkup(previous)) {
        const { id, separateFromQuestion } = next.attrs;
        const attrs = paragraph ? { ...previous.attrs, id, separateFromQuestion } : { ...previous.attrs, id };
        if (!next.hasMarkup(previous.type, attrs, previous.marks)) return false;
        if (id !== previous.attrs.id) {
          for (const name of paragraph ? paragraphIds : regionIds) {
            if (id == null) dom.removeAttribute(name);
            else dom.setAttribute(name, String(id));
          }
        }
        // Replacing the paragraph on the first keystroke would interrupt an IME composition.
        if (paragraph && separateFromQuestion !== previous.attrs.separateFromQuestion) {
          if (separateFromQuestion) dom.setAttribute("data-separate-from-question", "true");
          else dom.removeAttribute("data-separate-from-question");
        }
      }
      if (!paragraph && (previous.childCount === 0) !== (next.childCount === 0)) {
        if (next.childCount === 0) dom.setAttribute("data-empty", "true");
        else dom.removeAttribute("data-empty");
      }
      previous = next;
      return true;
    }
  };
}
