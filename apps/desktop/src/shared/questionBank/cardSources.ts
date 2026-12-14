import { sameChalkLeeValue, type ChalkLeeDocument, type ChalkLeeSourceAnchor } from "@chalklee/format";
import type { QuestionContentNode } from "./contentEdit";

export interface CardAnchorChange {
  index: number;
  before: ChalkLeeSourceAnchor;
  after?: ChalkLeeSourceAnchor;
}

/** A figure line can disappear when its picture is positioned independently. */
export function lonePicture(node: QuestionContentNode) {
  if (node.type !== "paragraph") return;
  const parts = node.content?.filter(child => child.type !== "hardBreak" && !(child.type === "text" && !child.text?.trim()));
  if (parts?.length === 1 && parts[0].type === "imageInline") return parts[0];
}

function nodesById(blocks: readonly QuestionContentNode[]) {
  const nodes = new Map<string, QuestionContentNode>();
  const visit = (node: QuestionContentNode) => {
    if (node.attrs?.id) nodes.set(node.attrs.id, node);
    node.content?.forEach(visit);
  };
  blocks.forEach(visit);
  return nodes;
}

/** Only reconcile nodes removed by this card. Each document has its own source locations. */
export function editCardAnchors(document: ChalkLeeDocument, before: readonly QuestionContentNode[], after: readonly QuestionContentNode[]) {
  const anchors = document.provenance?.anchors;
  if (!anchors?.length) return;
  const old = nodesById(before), current = nodesById(after);
  const changes: CardAnchorChange[] = [];
  const kept = anchors.flatMap((anchor, index) => {
    const node = old.get(anchor.nodeId);
    if (!node || current.has(anchor.nodeId)) return [anchor];
    const change: CardAnchorChange = { index, before: anchor };
    changes.push(change);
    const id = lonePicture(node)?.attrs?.id;
    if (!id || !current.has(id)) return [];
    // Imports can locate both the line and its picture on the same page.
    const moved = { ...anchor, nodeId: id };
    if (anchors.some(other => other.nodeId === id && sameChalkLeeValue(other, moved))) return [];
    change.after = moved;
    return [moved];
  });
  if (!changes.length) return;
  document.provenance = { ...document.provenance!, anchors: kept };
  return changes;
}

/** Put just this edit's locations back, leaving later changes elsewhere in the paper alone. */
export function restoreCardAnchors(document: ChalkLeeDocument, changes?: CardAnchorChange[]) {
  if (!document.provenance || !changes?.length) return;
  const anchors = [...document.provenance.anchors ?? []];
  for (const { index, before, after } of changes) {
    if (after) {
      const moved = anchors.findIndex(anchor => anchor.nodeId === after.nodeId && sameChalkLeeValue(anchor, after));
      if (moved >= 0) anchors.splice(moved, 1);
    }
    anchors.splice(index, 0, before);
  }
  document.provenance = { ...document.provenance, anchors };
}
