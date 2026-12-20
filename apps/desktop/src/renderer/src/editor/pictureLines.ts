import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, type DecorationSet } from "@tiptap/pm/view";
import { PICTURE, blockContentKinds } from "./blockContent";
import { textBlockDecorations } from "./blockDecorations";
import { chalkLeeOwnPictureAlign, chalkLeePictureParagraph } from "./imageLayout";

/**
 * A picture in a line of text has a little room on both sides, which would set a line of pictures alone in from the
 * text above and from pictures that are blocks of their own. Such lines are marked with the side they line up on, for
 * the room to go elsewhere; "one" is a single picture, which needs none. In an option it sets the picture off from the
 * letter, so it stays. A line aligned by hand, or by ChalkLee AI, is marked so that the document's CSS cannot move it.
 */
export function chalkLeePictureLineDecorations(doc: ProseMirrorNode, from = 0, to = doc.content.size): Decoration[] {
  const decorations: Decoration[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    if (node.type.name === "option" || !(blockContentKinds(node) & PICTURE)) return false;
    if (!node.isTextblock) return true;
    if (!chalkLeePictureParagraph(node)) return false;
    let pictures = 0;
    node.forEach(child => { if (child.type.name === "imageInline") pictures++; });
    const own = chalkLeeOwnPictureAlign(node);
    decorations.push(Decoration.node(position, position + node.nodeSize, {
      "data-picture-line": pictures === 1 ? "one" : own ?? "left", ...(own ? { "data-picture-align": own } : {})
    }));
    return false;
  });
  return decorations;
}

const key = new PluginKey<DecorationSet>("chalkLeePictureLines");
export const pictureLinePlugin = () => new Plugin<DecorationSet>({
  key,
  state: textBlockDecorations(chalkLeePictureLineDecorations),
  props: { decorations: state => key.getState(state) }
});
