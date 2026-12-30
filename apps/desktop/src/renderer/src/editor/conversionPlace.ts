import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { ChalkLeeSourceAnchor } from "@chalklee/format";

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

/** When a reviewed passage has been removed, the first surviving block on
 * that source page gives context, without marking it as the missing passage. */
export function conversionPageStart(doc: ProseMirrorNode, anchors: readonly ChalkLeeSourceAnchor[], page: number, sourceId: string): number | null {
  const ids = new Set(anchors.filter(anchor => anchor.sourceId === sourceId && anchor.locator?.kind === "pdf"
    && anchor.locator.page === page).map(anchor => anchor.nodeId));
  if (!ids.size) return null;
  let start: number | null = null;
  doc.descendants((node, pos) => {
    if (start === null && ids.has(node.attrs.id)) start = pos;
    return start === null;
  });
  return start;
}
