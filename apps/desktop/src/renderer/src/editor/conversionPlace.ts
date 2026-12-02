import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

/** Where the picture or paragraph a place to check is about stands now; null once the teacher has removed it. */
export function findChalkLeeConversionPlace(doc: ProseMirrorNode, { nodeId, assetId }: { nodeId?: string; assetId?: string }): number | null {
  let picture: number | null = null, paragraph: number | null = null;
  if (nodeId || assetId) doc.descendants((node, position) => {
    if (assetId && picture === null && node.attrs.assetId === assetId) picture = position;
    if (nodeId && paragraph === null && node.attrs.id === nodeId) paragraph = position;
    return picture === null;
  });
  return picture ?? paragraph;
}
