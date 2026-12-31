import type { NodeViewRendererProps } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { DOMSerializer, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection } from "@tiptap/pm/state";
import type { EditorView, NodeView } from "@tiptap/pm/view";
import { paperToolIcon } from "./paperToolIcon";

function manualBreak(node: ProseMirrorNode) {
  return node.type.name === "pageBreak" && node.attrs.column == null && !node.attrs.runtimeAuto;
}

function removeBreak(view: EditorView, pos: number, keepCaret = false) {
  const { state } = view, node = state.doc.nodeAt(pos);
  if (!node || !manualBreak(node) || !view.editable || view.composing) return false;
  const tr = closeHistory(state.tr).delete(pos, pos + node.nodeSize);
  if (!keepCaret) tr.setSelection(Selection.near(tr.doc.resolve(pos)));
  view.dispatch(tr.scrollIntoView());
  view.dispatch(closeHistory(view.state.tr));
  return true;
}

/** Even an empty paragraph next to the break belongs to the author. Keep it and its formatting. */
export function deleteChalkLeePageBreakAtSelection(view: EditorView, side: -1 | 1) {
  const { selection } = view.state;
  if (selection instanceof NodeSelection) return removeBreak(view, selection.from);
  if (!(selection instanceof TextSelection) || !selection.empty) return false;
  const { $from } = selection;
  if ($from.depth !== 1 || $from.parentOffset !== (side < 0 ? 0 : $from.parent.content.size)) return false;
  const pos = side < 0 ? $from.before() - 1 : $from.after();
  return pos >= 0 && removeBreak(view, pos, true);
}

/** Only the live editor gets a button. The serialized marker stays plain on the clipboard. */
export function chalkLeePageBreakNodeView({ view, node, getPos }: NodeViewRendererProps): NodeView {
  const document = view.dom.ownerDocument;
  const { dom } = DOMSerializer.renderSpec(document, node.type.spec.toDOM!(node));
  if (!manualBreak(node)) return { dom };
  const button = document.createElement("button");
  button.type = "button";
  button.title = "删除分页符（可撤销）";
  button.setAttribute("aria-label", "删除分页符");
  button.append(paperToolIcon(document, "trash-2"));
  const label = dom.querySelector("span")!;
  label.prepend(paperToolIcon(document, "separator-horizontal"));
  label.append(button);
  const editable = () => view.editable && !dom.closest("[data-typesetting], [data-layout-sample]");
  dom.addEventListener("mousedown", event => {
    if (event.button === 0 && editable()) event.preventDefault();
  });
  dom.addEventListener("click", event => {
    if (!editable() || event.button !== 0 || event.ctrlKey) return;
    const pos = getPos();
    if (pos == null || view.nodeDOM(pos) !== dom) return;
    event.preventDefault();
    event.stopPropagation();
    if (button.contains(event.target as Node)) removeBreak(view, pos);
    else view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
    view.focus();
  });
  return { dom };
}
