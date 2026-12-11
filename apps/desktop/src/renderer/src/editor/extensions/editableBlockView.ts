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
        const id = next.attrs.id;
        if (id === previous.attrs.id || !next.hasMarkup(previous.type, { ...previous.attrs, id }, previous.marks)) return false;
        for (const name of paragraph ? paragraphIds : regionIds) {
          if (id == null) dom.removeAttribute(name);
          else dom.setAttribute(name, String(id));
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
