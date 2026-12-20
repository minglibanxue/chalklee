import type { NodeViewRendererProps } from "@tiptap/core";
import { DOMSerializer, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";

const paragraphIds = ["id", "data-node-id"];
const regionIds = ["data-node-id"];

/**
 * A paragraph's own 首行缩进 as CSS. One in characters counts those its line opens with, made larger or smaller from the
 * toolbar or not: two characters stay two.
 */
export function chalkLeeFirstLineIndentCss(node: ProseMirrorNode): string | null {
  const { firstLineIndentChars: characters, firstLineIndentPt: points } = node.attrs;
  if (characters == null) return points == null ? null : `${points}pt`;
  const size = node.type.name !== "paragraph" ? 0 : Number(node.firstChild?.marks.find(mark => mark.type.name === "textStyle")?.attrs.fontSizePt);
  return size > 0 ? `${Math.round(characters * size * 100) / 100}pt` : `${characters}em`;
}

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
        const { id, separateFromQuestion, textAlign } = next.attrs;
        const attrs = paragraph ? { ...previous.attrs, id, separateFromQuestion, textAlign } : { ...previous.attrs, id };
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
        // Drawn again, a picture in the line would lose what its toolbar has just offered.
        if (paragraph && textAlign !== previous.attrs.textAlign) (dom as HTMLElement).style.textAlign = textAlign ?? "";
      }
      // The paragraph is kept while its words change, and an indent in characters goes by their size.
      if (paragraph && next.attrs.firstLineIndentChars != null) {
        const indent = chalkLeeFirstLineIndentCss(next)!;
        if (indent !== chalkLeeFirstLineIndentCss(previous)) (dom as HTMLElement).style.textIndent = indent;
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
