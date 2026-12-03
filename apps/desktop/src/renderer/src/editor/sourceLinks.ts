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

/**
 * A block running from `top` to `bottom` is in sight in a pane from `start` to `end`: its top is above the pane's last
 * fifth, or the block comes well down into the pane from above. A tall question in sight counts though it runs on below.
 */
export function inSourceSight(top: number, bottom: number, start: number, end: number): boolean {
  const height = end - start;
  return top >= start + 8 ? top <= end - height / 5 : bottom >= start + height * .3;
}

/**
 * The place of each block printed on one original: the one that says where on the page, else its first page, so a
 * question over two pages counts from where it starts.
 */
export function sourcePlacesByNode(anchors: readonly ChalkLeeSourceAnchor[], sourceId: string): Map<string, SourcePlace> {
  const places = new Map<string, SourcePlace>();
  for (const place of pdfPlaces(anchors)) {
    if (place.sourceId !== sourceId) continue;
    const known = places.get(place.nodeId);
    if (!known || (!known.box && (place.box || place.page < known.page))) places.set(place.nodeId, place);
  }
  return places;
}

/**
 * A block's top down both panes' scrolling content, in pixels: `doc` the document, `source` the original. `boxed` when
 * the original says where on its page, `answer` for a block in a question's answer or analysis.
 */
export interface SourceScrollPoint { doc: number; source: number; page: number; boxed: boolean; answer: boolean }
export interface SourceScrollPair { doc: number; source: number }

/**
 * The blocks the two panes keep level by while scrolling: the most that run in the same order down both. Answers printed
 * at the back of the original and moved into each question break that order; where the original prints the questions too,
 * answers do not lead at all, so an answer file beside its paper is still followed by its answers. Where only the page is
 * known, the page's top goes with its first block in the document.
 */
export function sourceScrollPairs(points: readonly SourceScrollPoint[]): SourceScrollPair[] {
  const leading = points.some(point => !point.answer) ? points.filter(point => !point.answer) : points;
  const boxedPages = new Set(leading.filter(point => point.boxed).map(point => point.page));
  const pageTops = new Map<number, SourceScrollPoint>();
  for (const point of leading) {
    if (point.boxed || boxedPages.has(point.page)) continue;
    const first = pageTops.get(point.page);
    if (!first || point.doc < first.doc) pageTops.set(point.page, point);
  }
  // Down the document, then the longest run going down the original too; level blocks count once.
  const kept = [...leading.filter(point => point.boxed), ...pageTops.values()].sort((a, b) => a.doc - b.doc || b.source - a.source);
  const tails: number[] = [], before: number[] = [];
  kept.forEach((point, index) => {
    let low = 0, high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (kept[tails[middle]].source < point.source) low = middle + 1; else high = middle;
    }
    before[index] = low ? tails[low - 1] : -1;
    tails[low] = index;
  });
  const run: SourceScrollPair[] = [];
  for (let index = tails.length ? tails[tails.length - 1] : -1; index >= 0; index = before[index]) run.unshift({ doc: kept[index].doc, source: kept[index].source });
  return run;
}

/**
 * Where a height down one pane comes down the other, along the blocks they keep level by: in proportion between two
 * blocks, and before the first and after the last at the pace between those two, within each pane's content. Null with
 * fewer than two blocks to go by.
 */
export function sourceScrollMap(pairs: readonly SourceScrollPair[], docHeight: number, sourceHeight: number): { toSource(y: number): number; toDoc(y: number): number } | null {
  if (pairs.length < 2) return null;
  const first = pairs[0], last = pairs[pairs.length - 1];
  const pace = (last.source - first.source) / (last.doc - first.doc);
  if (!(pace > 0)) return null;
  const within = (y: number) => Math.min(sourceHeight, Math.max(0, y));
  const docEnd = Math.max(docHeight, last.doc);
  const line = [{ doc: 0, source: within(first.source - first.doc * pace) }, ...pairs, { doc: docEnd, source: within(last.source + (docEnd - last.doc) * pace) }];
  const along = (from: "doc" | "source", to: "doc" | "source", y: number) => {
    if (y <= line[0][from]) return line[0][to];
    if (y >= line[line.length - 1][from]) return line[line.length - 1][to];
    let low = 0, high = line.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (line[middle][from] <= y) low = middle; else high = middle;
    }
    const a = line[low], b = line[high];
    return b[from] === a[from] ? a[to] : a[to] + (y - a[from]) / (b[from] - a[from]) * (b[to] - a[to]);
  };
  return { toSource: y => along("doc", "source", y), toDoc: y => along("source", "doc", y) };
}
