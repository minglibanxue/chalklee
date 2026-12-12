import { useReactNodeView, type NodeViewProps } from "@tiptap/react";
import { useCallback, type HTMLAttributes } from "react";

type ContentOwner = Pick<NodeViewProps, "editor" | "getPos"> & { nodeSize: number };

/** Newly mounted content lives directly under its ProseMirror node view until
 * React attaches it. Reading the browser selection for every such move forces
 * layout after every preceding DOM insertion. Only a selection inside this
 * content can need Tiptap's selection preservation; use the model to check it.
 * Content moving between elements follows Tiptap's normal attachment path.
 */
export function mountChalkLeeNodeViewContent(
  element: HTMLElement | null,
  owner: ContentOwner,
  attach: ((element: HTMLElement | null) => void) | undefined
) {
  const content = element?.closest(".react-renderer")
    ?.querySelector<HTMLElement>(":scope > [data-node-view-content-react]");
  if (element && content) {
    const position = owner.getPos();
    const { anchor, head } = owner.editor.state.selection;
    const end = typeof position === "number" ? position + owner.nodeSize : null;
    const selectionInside = typeof position !== "number" || end === null
      || (anchor > position && anchor < end && head > position && head < end);
    if (!selectionInside) {
      element.removeAttribute("data-node-view-wrapper");
      element.appendChild(content);
    }
  }
  // A colgroup precedes the tbody. Tiptap checks firstChild and would move
  // the same tbody on every edit, interrupting the browser's IME composition.
  if (!content && element?.localName === "table"
    && element.querySelector(":scope > tbody[data-node-view-content-react]")) return;
  attach?.(element);
}

export function ChalkLeeNodeViewContent({
  as: Tag = "div",
  nodeView,
  ...props
}: { as?: "div" | "table"; nodeView: Pick<NodeViewProps, "editor" | "getPos" | "node"> } & HTMLAttributes<HTMLElement>) {
  const { nodeViewContentRef, nodeViewContentChildren } = useReactNodeView();
  const { editor, getPos, node: { nodeSize } } = nodeView;
  const contentRef = useCallback((element: HTMLElement | null) => {
    mountChalkLeeNodeViewContent(element, { editor, getPos, nodeSize }, nodeViewContentRef);
  }, [editor, getPos, nodeSize, nodeViewContentRef]);
  return <Tag {...props} ref={contentRef} data-node-view-content=""
    style={{ whiteSpace: "pre-wrap", ...props.style }}>{nodeViewContentChildren}</Tag>;
}
