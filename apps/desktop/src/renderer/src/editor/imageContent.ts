import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

// ProseMirror shares unchanged blocks between revisions. A book with only
// inline pictures needs neither pair repair nor automatic row decoration.
// Check stale pair IDs on inline images too, so a paste can still be repaired.
const imageRows = new WeakMap<ProseMirrorNode, number>();
export const PAIRED = 1, AUTOMATIC = 2, PICTURE = 4;
export function imageRowKinds(node: ProseMirrorNode): number {
  if (node.isLeaf) {
    if (node.type.name !== "image" && node.type.name !== "imageInline") return 0;
    if (node.attrs.imagePairId) return PICTURE | PAIRED;
    return node.type.name === "image" && node.attrs.layout == null ? PICTURE | AUTOMATIC : PICTURE;
  }
  const cached = imageRows.get(node);
  if (cached !== undefined) return cached;
  let kinds = 0;
  node.forEach(child => { kinds |= imageRowKinds(child); });
  imageRows.set(node, kinds);
  return kinds;
}
