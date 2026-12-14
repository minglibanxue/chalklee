import type { Node as PaperNode } from "@tiptap/pm/model";

type TextBlock = { node: PaperNode; start: number };
const textBlocksByDoc = new WeakMap<PaperNode, Map<string, TextBlock | null>>();

function textBlocks(doc: PaperNode) {
  const cached = textBlocksByDoc.get(doc);
  if (cached) return cached;
  const blocks = new Map<string, TextBlock | null>();
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const id = node.attrs.id;
    if (typeof id === "string" && id && (node.type.name === "paragraph" || node.type.name === "heading")) {
      blocks.set(id, blocks.has(id) ? null : { node, start: pos + 1 });
    }
    return false;
  });
  textBlocksByDoc.set(doc, blocks);
  return blocks;
}

/** During a synchronous pagination measurement the DOM stays put. When the inline
 * children match a uniquely identified paragraph, their positions are just its
 * start plus their model sizes. Unrecognized widgets, composition and split
 * text still use the editor view's position lookup. */
export function chalkLeeFlowTextPositions(doc: PaperNode) {
  if (doc.childCount < 128) return;
  const byId = textBlocks(doc);
  const visited = new WeakSet<Element>();
  const positions = new WeakMap<Node, number>();

  const index = (host: Element, block: TextBlock) => {
    let childIndex = 0, pos = block.start;
    const entries: [Node, number][] = [];
    for (const child of host.childNodes) {
      if (child instanceof Element && child.matches(".chalklee-page-gap, br.ProseMirror-trailingBreak, img.ProseMirror-separator")) continue;
      const model = block.node.maybeChild(childIndex++);
      if (!model) return;
      if (child instanceof Text) {
        if (!model.isText || child.data !== model.text) return;
        entries.push([child, pos]);
      } else if (child instanceof Element && model.type.name === "mathInline" && child.matches(".node-mathInline")) {
        const formula = child.firstElementChild;
        if (!formula?.hasAttribute("data-chalklee-inline-math")) return;
        entries.push([formula, pos]);
      } else if (child instanceof Element && model.type.name === "imageInline" && child.matches(".node-imageInline")) {
        if (child.firstElementChild?.getAttribute("data-node-id") !== model.attrs.id) return;
      } else return;
      pos += model.nodeSize;
    }
    if (childIndex === block.node.childCount) {
      for (const [dom, position] of entries) positions.set(dom, position);
    }
  };
  return (dom: Node) => {
    const parent = dom instanceof Text ? dom.parentElement : dom.parentElement?.parentElement;
    if (!parent) return;
    if (!visited.has(parent)) {
      visited.add(parent);
      const id = parent.getAttribute("data-node-id");
      const block = id && byId.get(id);
      if (block && (block.node.type.name === "paragraph" ? parent.localName === "p" : /^h[1-6]$/.test(parent.localName))) index(parent, block);
    }
    return positions.get(dom);
  };
}
