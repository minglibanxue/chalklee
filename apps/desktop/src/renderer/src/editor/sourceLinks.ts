import type { ChalkLeeSourceAnchor } from "@chalklee/format";

export type SourceBox = [number, number, number, number];
/**
 * A place in a PDF original: which of the document's originals (the paper, or the answer file converted with it), its
 * page, and where on it in thousandths of the page when the conversion knew.
 */
export interface SourcePlace { nodeId: string; sourceId: string; page: number; box?: SourceBox }

const pdfPlaces = (anchors: readonly ChalkLeeSourceAnchor[]) => anchors.flatMap(anchor => anchor.locator?.kind === "pdf" && typeof anchor.locator.page === "number"
  ? [{ nodeId: anchor.nodeId, sourceId: anchor.sourceId, page: anchor.locator.page, ...(anchor.locator.box ? { box: anchor.locator.box as SourceBox } : {}) }] : []);

/**
 * Where the innermost of these nodes that the original locates is printed: a paragraph before its question, which is over
 * several pages. Of a node's places, the one that says where on the page comes first.
 */
export function sourcePlaceOf(anchors: readonly ChalkLeeSourceAnchor[], ids: readonly string[]): SourcePlace | undefined {
  const places = pdfPlaces(anchors);
  for (const id of ids) {
    const own = places.filter(place => place.nodeId === id);
    if (own.length) return own.find(place => place.box) ?? own[0];
  }
  return undefined;
}

/**
 * The block printed at a point of the original: the smallest place there that holds it, or the nearest one on the page.
 * Where the conversion only knew the page, its first block in the document, so the teacher is brought to that page at least.
 * `sourceId`: the original shown, of the paper and the answer file converted with it.
 */
export function sourceNodeAt(anchors: readonly ChalkLeeSourceAnchor[], point: { page: number; x: number; y: number }, documentOrder: readonly string[], sourceId?: string): SourcePlace | undefined {
  const order = new Map(documentOrder.map((id, index) => [id, index]));
  const onPage = pdfPlaces(anchors).filter(place => place.page === point.page && order.has(place.nodeId) && (!sourceId || place.sourceId === sourceId));
  const boxed = onPage.filter((place): place is SourcePlace & { box: SourceBox } => !!place.box);
  const holding = boxed.filter(({ box }) => point.x >= box[0] && point.x <= box[0] + box[2] && point.y >= box[1] && point.y <= box[1] + box[3]);
  if (holding.length) return holding.sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
  // Between blocks: the one on the nearest line, then the nearest along it.
  const away = ({ box }: { box: SourceBox }) => Math.max(0, box[1] - point.y, point.y - box[1] - box[3]) * 4 + Math.max(0, box[0] - point.x, point.x - box[0] - box[2]);
  if (boxed.length) return boxed.sort((a, b) => away(a) - away(b))[0];
  return onPage.sort((a, b) => order.get(a.nodeId)! - order.get(b.nodeId)!)[0];
}
