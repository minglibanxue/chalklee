import type { ChalkLeeSourceAnchor } from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export type SourceBox = [number, number, number, number];
/**
 * A place in a PDF original: which of the document's originals (the paper, or the answer file converted with it), its
 * page, and where on it in thousandths of the page when the conversion knew; `region`, the area of the question it is in.
 */
export interface SourcePlace { nodeId: string; sourceId: string; page: number; box?: SourceBox; region?: SourceQuestionRegion }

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

/** A question's area on one page of a PDF original, over one of its columns, in thousandths of the page. */
export interface SourceRegionPart { page: number; box: SourceBox }

/**
 * The blocks printed mostly inside an area the teacher framed on a PDF original, over one page or more: those with at
 * least half of their place in it. `unplaced` when a framed page has blocks but the conversion knew the places of few of
 * them, as on a scan read without OCR where only the pictures cut have one, so that what a frame holds is not known.
 */
export function sourceNodesWithin(anchors: readonly ChalkLeeSourceAnchor[], parts: readonly SourceRegionPart[], sourceId?: string): { ids: string[]; unplaced: boolean } {
  const ids = new Set<string>();
  const places = pdfPlaces(anchors).filter(place => !sourceId || place.sourceId === sourceId);
  const unplaced = parts.some(({ page }) => {
    const own = places.filter(place => place.page === page);
    return own.length > 0 && own.filter(place => place.box).length * 3 < own.length;
  });
  for (const place of places) {
    for (const { page, box: [left, top, width, height] } of parts) {
      if (page !== place.page || !place.box) continue;
      const [x, y, w, h] = place.box;
      const overlap = Math.max(0, Math.min(x + w, left + width) - Math.max(x, left)) * Math.max(0, Math.min(y + h, top + height) - Math.max(y, top));
      const inside = w * h > 0 ? overlap >= w * h / 2 : x >= left && x <= left + width && y >= top && y <= top + height;
      if (inside) ids.add(place.nodeId);
    }
  }
  return { ids: [...ids], unplaced };
}
/**
 * Where a question, or its answer, is printed on a PDF original: its area on each page and column it runs over. `several`
 * when more than one of its blocks says where, so the block the teacher is at is marked within it.
 */
/**
 * Where something printed in a framed area but missing from the document goes: after the last of `blocks` (the
 * document's blocks in order, each with the ids of all it holds) that was printed before the area, as a page is read,
 * column by column: on an earlier page, in a column to its left, or above it in its column. -1 when none was, to go
 * first. Undefined where the framed page's blocks have no places of their own, so that their order there is unknown.
 */
export function sourceInsertionAfter(blocks: readonly (readonly string[])[], anchors: readonly ChalkLeeSourceAnchor[], parts: readonly SourceRegionPart[], sourceId?: string): number | undefined {
  const frame = parts[0];
  if (!frame) return undefined;
  const places = new Map<string, ReturnType<typeof pdfPlaces>>();
  for (const place of pdfPlaces(anchors)) if (!sourceId || place.sourceId === sourceId) places.set(place.nodeId, [...places.get(place.nodeId) ?? [], place]);
  const onPage = [...places.values()].flat().filter(place => place.page === frame.page);
  if (onPage.length && !onPage.some(place => place.box)) return undefined;
  const [x, y] = frame.box;
  // A few thousandths of slack: a line's box can reach a little past the column it is printed in.
  const before = (place: ReturnType<typeof pdfPlaces>[number]) => place.page < frame.page || place.page === frame.page && !!place.box
    && (place.box[0] + place.box[2] <= x + 10 || place.box[1] + place.box[3] / 2 < y && place.box[0] < x + frame.box[2] && x < place.box[0] + place.box[2]);
  let after = -1;
  blocks.forEach((ids, index) => { if (ids.some(id => places.get(id)?.some(before))) after = index; });
  return after;
}

export interface SourceQuestionRegion { parts: SourceRegionPart[]; several: boolean }

const ANSWER_PARTS = new Set(["questionAnswer", "questionAnalysis", "questionSolution"]);
const QUESTIONS = new Set(["question", "questionGroup"]);

/** A part of a question: the ids of its nodes in document order, and whether it is an answer, analysis or solution. */
export interface QuestionPart { ids: string[]; answer: boolean }

/**
 * The parts of questions a place is in, innermost first: the answer, analysis or solution it is in alone, then the
 * question or sub-question without them, then the group it is in. An original that does not print the innermost, as an
 * answer written by AI, can still show the question. `selected`: the node selected at `position`, as a question picked
 * whole.
 */
export function questionParts(doc: ProseMirrorNode, position: number, selected?: ProseMirrorNode | null): QuestionPart[] {
  const $position = doc.resolve(position), nodes = selected ? [selected] : [];
  for (let depth = $position.depth; depth >= 1; depth--) nodes.push($position.node(depth));
  return nodes.filter(node => ANSWER_PARTS.has(node.type.name) || QUESTIONS.has(node.type.name)).map(questionPartOf);
}

/** A question, sub-question or group without its answers, analyses and solutions; or one of those alone. */
export function questionPartOf(part: ProseMirrorNode): QuestionPart {
  const ids: string[] = [], answer = ANSWER_PARTS.has(part.type.name);
  const take = (node: ProseMirrorNode) => {
    if (typeof node.attrs?.id === "string" && node.attrs.id) ids.push(node.attrs.id);
    node.forEach(child => { if (answer || !ANSWER_PARTS.has(child.type.name)) take(child); });
  };
  take(part);
  return { ids, answer };
}

/** The ids of what the answers, analyses and solutions of a document hold, which an original often prints at its back. */
export function answerNodeIds(doc: ProseMirrorNode): Set<string> {
  const ids = new Set<string>();
  doc.descendants(node => {
    if (!ANSWER_PARTS.has(node.type.name)) return true;
    for (const id of questionPartOf(node).ids) ids.add(id);
    return false;
  });
  return ids;
}

/** The pictures of a paragraph that holds nothing else but space between them: a picture, or a row of them. */
export function figuresOf(paragraph: ProseMirrorNode): ProseMirrorNode[] | null {
  if (paragraph.type.name !== "paragraph" || !paragraph.childCount) return null;
  const figures: ProseMirrorNode[] = [];
  let other = false;
  paragraph.forEach(child => {
    if (child.type.name === "imageInline") figures.push(child);
    else if (!child.isText || child.text!.trim()) other = true;
  });
  return !other && figures.length ? figures : null;
}

/**
 * The places to find questions by on a PDF original, where pictures are printed side by side and read into one paragraph:
 * each picture where it is printed, once that is known, and the paragraph then by its page alone, so a picture taken to
 * another question takes its place with it. A paragraph of one picture lends it its place. Without what was deleted.
 */
export function withFigurePlaces(doc: ProseMirrorNode, anchors: readonly ChalkLeeSourceAnchor[]): readonly ChalkLeeSourceAnchor[] {
  const boxed = new Set(anchors.flatMap(anchor => anchor.locator?.kind === "pdf" && anchor.locator.box ? [anchor.nodeId] : []));
  const unboxed = new Set<string>(), lent = new Map<string, string>(), present = new Set<string>();
  doc.descendants(node => {
    if (typeof node.attrs.id === "string") present.add(node.attrs.id);
    if (node.type.name !== "paragraph") return true;
    const figures = figuresOf(node), id = node.attrs.id;
    node.forEach(child => { if (typeof child.attrs.id === "string") present.add(child.attrs.id); });
    if (!figures || typeof id !== "string" || !boxed.has(id)) return false;
    const ids = figures.map(figure => figure.attrs.id).filter((value): value is string => typeof value === "string" && !!value);
    if (ids.length === figures.length && ids.every(figure => boxed.has(figure))) unboxed.add(id);
    else if (ids.length === 1) lent.set(id, ids[0]);
    return false;
  });
  // What was deleted keeps its place until the document is saved; it frames nothing.
  if (!unboxed.size && !lent.size && anchors.every(anchor => present.has(anchor.nodeId))) return anchors;
  return anchors.flatMap(anchor => {
    if (!present.has(anchor.nodeId)) return [];
    if (anchor.locator?.kind !== "pdf" || !anchor.locator.box) return [anchor];
    if (unboxed.has(anchor.nodeId)) {
      const { box: _box, ...locator } = anchor.locator;
      return [{ ...anchor, locator }];
    }
    const figure = lent.get(anchor.nodeId);
    return figure ? [anchor, { ...anchor, nodeId: figure }] : [anchor];
  });
}

/** Blocks printed this near above or below a question, in thousandths of the page, tell how wide its column is. */
const NEAR = 120;
/** Figures printed side by side in a row are at most this far apart, in thousandths of the page. */
const ROW_GAP = 80;
/** A question's area stops this short of the block printed below it. */
const BELOW_GAP = 6;
const across = (a: SourceBox, b: SourceBox) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2];
const meets = (a: SourceBox, b: SourceBox) => across(a, b) && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
const union = (a: SourceBox, b: SourceBox): SourceBox => {
  const left = Math.min(a[0], b[0]), top = Math.min(a[1], b[1]);
  return [left, top, Math.max(a[0] + a[2], b[0] + b[2]) - left, Math.max(a[1] + a[3], b[1] + b[3]) - top];
};
/** At least half of `box` in `area`. */
const mostlyIn = (box: SourceBox, area: SourceBox) => {
  const overlap = Math.max(0, Math.min(box[0] + box[2], area[0] + area[2]) - Math.max(box[0], area[0])) * Math.max(0, Math.min(box[1] + box[3], area[1] + area[3]) - Math.max(box[1], area[1]));
  return box[2] * box[3] > 0 && overlap >= box[2] * box[3] / 2;
};
/** Joined while any two meet, until none do. */
const joined = (boxes: readonly SourceBox[], meet: (a: SourceBox, b: SourceBox) => boolean) => {
  const result = [...boxes];
  for (let merged = true; merged;) {
    merged = false;
    for (let a = 0; a < result.length && !merged; a++) for (let b = a + 1; b < result.length && !merged; b++) {
      if (!meet(result[a], result[b])) continue;
      result[a] = union(result[a], result[b]);
      result.splice(b, 1);
      merged = true;
    }
  }
  return result;
};

/** A question of a document by the number it prints, with the ids of its nodes in document order, without its answers. */
export interface NumberedQuestion { number: string; ids: readonly string[] }

/**
 * Where a question the document does not have is printed on one PDF original, as one that was not converted, from the
 * questions numbered just before and after it: on the page where the one before ends and the one after starts, else
 * below the end of the one before where its page has room, else above the start of the one after. Down from where the
 * one before ends and up to where the one after starts, where the original says so on that page, as wide as what is
 * printed in that column; else from the top of the page or down to where its text ends, across the page, as on a scan
 * whose paragraphs say only their page. Undefined where neither says where it is printed.
 */
export function missingQuestionArea(anchors: readonly ChalkLeeSourceAnchor[], questions: readonly NumberedQuestion[], number: string, sourceId: string): { page: number; box: SourceBox } | undefined {
  const target = Number(number);
  if (!Number.isFinite(target)) return undefined;
  const places = pdfPlaces(anchors).filter(place => place.sourceId === sourceId);
  const byNode = new Map<string, SourcePlace>();
  for (const place of places) {
    const known = byNode.get(place.nodeId);
    if (!known || !known.box && place.box) byNode.set(place.nodeId, place);
  }
  const numbered = questions.map(question => ({ value: Number(question.number), places: question.ids.flatMap(id => byNode.get(id) ?? []) }))
    .filter(question => Number.isFinite(question.value));
  // Just before and after it, said where or not: a question further off says nothing of where this one is.
  const before = numbered.filter(question => question.value < target).sort((a, b) => b.value - a.value)[0];
  const after = numbered.filter(question => question.value > target).sort((a, b) => a.value - b.value)[0];
  const end = before?.places.at(-1), start = after?.places[0];
  const endBottom = end?.box ? end.box[1] + end.box[3] : undefined;
  const page = end && start && end.page === start.page ? end.page
    : end && endBottom !== undefined && endBottom < 880 && (!start || end.page < start.page) ? end.page
    : start?.page ?? end?.page;
  if (!page) return undefined;
  const onPage = places.flatMap(place => place.page === page && place.box ? [place.box] : []);
  const foot = Math.max(930, ...onPage.map(box => box[1] + box[3]));
  /** As wide as what the page prints across `column`'s, or across the page where nothing says where. */
  const area = (column: SourceBox | undefined, top: number, bottom: number) => {
    const beside = column ? onPage.filter(box => across(box, column)) : [];
    const left = column ? Math.min(column[0], ...beside.map(box => box[0])) : 30, right = column ? Math.max(column[0] + column[2], ...beside.map(box => box[0] + box[2])) : 970;
    return bottom - top > 8 ? { page, box: [left, top, right - left, bottom - top] as SourceBox } : undefined;
  };
  const above = end?.page === page && end.box ? end.box : undefined, below = start?.page === page && start.box ? start.box : undefined;
  if (above && below && below[1] < above[1] + above[3] - 4) {
    // The one after starts up another column: below the end of the one before where its column has room, else above it.
    return endBottom! < 880 ? area(above, endBottom!, foot) : area(below, Math.max(40, ...onPage.filter(box => across(box, below) && box[1] + box[3] <= below[1] + 4).map(box => box[1] + box[3])), below[1]);
  }
  return area(above && below ? union(above, below) : above ?? below, above ? endBottom! : 40, below ? below[1] : foot);
}

/**
 * Where a part of a question is printed on one PDF original: on each page, the area of each column it runs down, as wide
 * as the blocks printed just above and below it in that column, as a stem cut short by a formula the text layer does not
 * hold. A question runs down to the next block printed below, so options, figures and lines whose place is not known are
 * in it too; an answer only where blocks of it below say no more than their page, as a key labels each answer between
 * them. Where nothing below says where and the part goes on over the page or column, it runs down to where the text of
 * the pages ends. Undefined when none of its blocks says where on its page.
 */
export function sourceQuestionRegion(anchors: readonly ChalkLeeSourceAnchor[], part: QuestionPart, sourceId: string): SourceQuestionRegion | undefined {
  const ids = new Set(part.ids), order = new Map(part.ids.map((id, index) => [id, index]));
  const places = pdfPlaces(anchors).filter(place => place.sourceId === sourceId);
  const boxed = places.filter((place): place is SourcePlace & { box: SourceBox } => !!place.box);
  const own = boxed.filter(place => ids.has(place.nodeId));
  if (!own.length) return undefined;
  // Its blocks down one column of a page, as a stem and the options under it, cross one another; in reading order. Where
  // that would take in another question's block printed beside one of them, as its figure in a row with the figures of
  // other questions, the blocks are taken one under another, as far as none is taken in.
  const columns = [...new Set(own.map(place => place.page))].sort((a, b) => a - b).flatMap(page => {
    const mine = own.filter(place => place.page === page).map(place => place.box);
    const others = boxed.filter(place => place.page === page && !ids.has(place.nodeId)).map(place => place.box);
    return joined(mine, across).sort((a, b) => a[0] - b[0]).flatMap(column => {
      if (!others.some(box => mostlyIn(box, column))) return [{ page, box: column, row: false }];
      const parts: SourceBox[] = [];
      for (const box of mine.filter(box => across(box, column)).sort((a, b) => a[1] - b[1])) {
        const last = parts.at(-1), both = last && union(last, box);
        if (both && !others.some(other => mostlyIn(other, both))) parts[parts.length - 1] = both;
        else parts.push(box);
      }
      return parts.map(box => ({ page, box, row: true }));
    });
  });
  /** Blocks of it after the last one on the page that says where, that only say the page. */
  const unplacedBelow = (page: number) => {
    const last = Math.max(...own.filter(place => place.page === page).map(place => order.get(place.nodeId)!));
    return places.some(place => place.page === page && !place.box && ids.has(place.nodeId) && order.get(place.nodeId)! > last
      && !own.some(other => other.nodeId === place.nodeId && other.page === page));
  };
  const widened = columns.map(({ page, box: column, row }, index) => {
    const others = boxed.filter(place => place.page === page && !ids.has(place.nodeId)).map(place => place.box);
    const [, top, , height] = column, bottom = top + height;
    let left = column[0], right = column[0] + column[2];
    for (const box of others) if (across(box, column) && box[1] < bottom + NEAR && box[1] + box[3] > top - NEAR) {
      left = Math.min(left, box[0]);
      right = Math.max(right, box[0] + box[2]);
    }
    // Taken apart from a row of figures printed side by side: as wide as such a row near it, as a stem over it whose
    // options the conversion did not place.
    if (row) {
      const onPage = boxed.filter(place => place.page === page).map(place => place.box);
      for (const seed of onPage) {
        if (!across(seed, column) || seed[1] >= bottom + NEAR || seed[1] + seed[3] <= top - NEAR) continue;
        let line = seed;
        for (let grew = true; grew;) {
          grew = false;
          for (const box of onPage) {
            const level = Math.min(box[1] + box[3], seed[1] + seed[3]) - Math.max(box[1], seed[1]) >= Math.min(box[3], seed[3]) / 2;
            const next = box[0] <= line[0] + line[2] + ROW_GAP && box[0] + box[2] >= line[0] - ROW_GAP;
            if (!level || !next || (box[0] >= line[0] && box[0] + box[2] <= line[0] + line[2])) continue;
            line = union(line, box);
            grew = true;
          }
        }
        left = Math.min(left, line[0]);
        right = Math.max(right, line[0] + line[2]);
      }
    }
    // Not over a block printed beside it, as the figure of another question in the same row: halfway to it.
    const beside = (from: number, to: number) => {
      for (const box of others) {
        if (box[1] >= to || box[1] + box[3] <= from || across(box, column)) continue;
        if (box[0] + box[2] <= column[0]) left = Math.max(left, (box[0] + box[2] + column[0]) / 2);
        else right = Math.min(right, (box[0] + column[0] + column[2]) / 2);
      }
    };
    beside(top, bottom);
    const wide: SourceBox = [left, top, right - left, height];
    const below = Math.min(...others.filter(box => box[1] >= bottom - 2 && across(box, wide)).map(box => box[1]));
    const end = Number.isFinite(below) ? (!part.answer || unplacedBelow(page) ? below - BELOW_GAP : bottom)
      : index < columns.length - 1 ? Math.max(...boxed.filter(({ box }) => across(box, wide)).map(({ box }) => box[1] + box[3]))
        : bottom;
    beside(top, Math.max(bottom, end));
    return { page, box: [left, top, right - left, Math.max(height, end - top)] as SourceBox };
  });
  const parts: SourceRegionPart[] = [];
  for (const page of new Set(widened.map(column => column.page))) {
    const boxes = joined(widened.filter(column => column.page === page).map(column => column.box), meets);
    for (const box of boxes.sort((a, b) => a[0] - b[0] || a[1] - b[1])) parts.push({ page, box });
  }
  return { parts, several: own.length > 1 };
}

/** The place an original turns to for a block: where on its page, else its question's area on that page or its first. */
export function sourceFocus(place: { page: number; box?: SourceBox; region?: SourceQuestionRegion }): { page: number; box?: SourceBox } {
  if (place.box) return { page: place.page, box: place.box };
  return place.region?.parts.find(part => part.page === place.page) ?? place.region?.parts[0] ?? { page: place.page };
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
