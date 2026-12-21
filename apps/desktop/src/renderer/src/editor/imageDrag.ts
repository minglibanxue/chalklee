import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useEffect, useRef, type PointerEvent } from "react";
import { chalkLeeAutomaticRowOf, chalkLeeCanPairImages, chalkLeeDropImageTransaction, chalkLeeImageRole, chalkLeePictureParagraph, findChalkLeeImage, type ChalkLeeImageDrop } from "./imageLayout";
import { createImageDropPreview } from "./imageDropPreview";
import { IMAGE_EDGE_SNAP, placeImageAt, type DragPicture } from "./imagePlacement";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { chalkLeeFreeRegion, chalkLeeQuestionBefore } from "./imageFlow";
import { chalkLeeElementScale } from "./viewport";
import { isFinger } from "./press";
import { chalkLeeImageRowRange } from "./imagePairs";

type Box = { left: number; top: number; width: number; height: number };
export type ChalkLeeImageDropPreview = { drop: ChalkLeeImageDrop; hint: { kind: "line" | "caret" | "box"; box: Box; label?: string } };

/** The innermost question (or subquestion) a position belongs to, or -1 outside questions. */
function questionOf(doc: PMNode, pos: number) {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) if ($pos.node(depth).type.name === "question") return $pos.before(depth);
  return -1;
}

/** Whether two pictures sit in the same stem, material, cell or other region; a picture line counts as its paragraph. */
function sameRegion(doc: PMNode, a: number, b: number) {
  const start = (pos: number) => { const $pos = doc.resolve(pos); return doc.nodeAt(pos)?.isInline ? $pos.start($pos.depth - 1) : $pos.start(); };
  return start(a) === start(b);
}

/** The innermost question, subquestion or group a drop lands in, as shown on the paper. */
function questionElement(view: EditorView, doc: PMNode, pos: number) {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  for (let depth = $pos.depth; depth > 0; depth--) {
    if (!["question", "questionGroup"].includes($pos.node(depth).type.name)) continue;
    const dom = view.nodeDOM($pos.before(depth)) as HTMLElement | null;
    return dom?.matches?.(".chalklee-question-object") ? dom : dom?.querySelector?.<HTMLElement>(".chalklee-question-object") ?? null;
  }
  return null;
}

function shownRect(view: EditorView, pos: number) {
  const dom = view.nodeDOM(pos) as HTMLElement | null;
  const rect = dom && typeof dom.getBoundingClientRect === "function" ? dom.getBoundingClientRect() : null;
  return rect && (rect.width > 0 || rect.height > 0) ? rect : null;
}

/** The first and last piece of a block that columns split. The browser lists the pieces in no fixed order,
 * so they are told apart by where the block's first and last positions are shown. */
function fragments(view: EditorView, line: { pos: number; node: PMNode }, whole: DOMRect) {
  const dom = view.nodeDOM(line.pos) as HTMLElement | null;
  const rects = dom && typeof dom.getClientRects === "function" ? Array.from(dom.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0) : [];
  if (rects.length < 2 || line.node.isAtom) return { first: whole, last: whole, split: false };
  const at = (pos: number) => {
    const caret = view.coordsAtPos(pos);
    return rects.find(rect => caret.left >= rect.left - 1 && caret.left <= rect.right + 1 && caret.top >= rect.top - 1 && caret.top <= rect.bottom + 1);
  };
  return { first: at(line.pos + 1) ?? rects[0], last: at(line.pos + line.node.nodeSize - 1) ?? rects[rects.length - 1], split: true };
}

/** The picture as shown, which a row of pictures may hold apart from its place in the text. */
function shownImage(view: EditorView, id: string) {
  const element = view.dom.querySelector<HTMLElement>(`[data-chalklee-image][data-node-id="${CSS.escape(id)}"]`);
  const rect = element?.getBoundingClientRect();
  return rect && rect.width > 0 ? rect : null;
}

/** The innermost line under the pointer: a text block, a picture, formula or other block atom. */
function lineAt(view: EditorView, doc: PMNode, x: number, y: number) {
  const found = view.posAtCoords({ left: x, top: y });
  if (!found) return null;
  if (found.inside >= 0) {
    const inner = doc.nodeAt(found.inside);
    if (inner?.isBlock && (inner.isTextblock || inner.isAtom)) return { pos: found.inside, node: inner };
    if (inner?.isInline) { const $inner = doc.resolve(found.inside); return { pos: $inner.before(), node: $inner.parent }; }
  }
  const $found = doc.resolve(found.pos);
  if ($found.depth > 0 && $found.parent.isTextblock) return { pos: $found.before(), node: $found.parent };
  // Between blocks: the neighbour nearer the pointer.
  const near: { pos: number; node: PMNode; distance: number }[] = [];
  const neighbours: [PMNode | null, number][] = [[$found.nodeAfter, $found.pos], [$found.nodeBefore, $found.pos - ($found.nodeBefore?.nodeSize ?? 0)]];
  for (const [node, pos] of neighbours) {
    const rect = node && shownRect(view, pos);
    if (node && rect) near.push({ pos, node, distance: y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0 });
  }
  return near.sort((a, b) => a.distance - b.distance)[0] ?? null;
}

/** Where a paragraph's or picture's own text column runs, inside the number column or indent it leaves:
 * a line there reads as inside the question, a full-width one as between questions. */
function textColumn(view: EditorView, line: { pos: number; node: PMNode }, rect: DOMRect) {
  const dom = view.nodeDOM(line.pos) as HTMLElement | null;
  if (!dom || !(line.node.isTextblock || line.node.isAtom) || typeof getComputedStyle !== "function") return { left: rect.left, right: rect.right };
  const style = getComputedStyle(dom), scale = chalkLeeElementScale(dom);
  const left = rect.left + (parseFloat(style.paddingLeft) || 0) * scale, right = rect.right - (parseFloat(style.paddingRight) || 0) * scale;
  return right > left ? { left, right } : { left: rect.left, right: rect.right };
}

/** The line at a block boundary, as wide as the text of the block beside it: halfway into a narrow gap,
 * and close to the block across a wide one such as the end of a page. */
function boundaryBox(view: EditorView, doc: PMNode, line: { pos: number; node: PMNode }, before: boolean, whole: DOMRect): Box {
  const pieces = fragments(view, line, whole), rect = before ? pieces.first : pieces.last;
  const $edge = doc.resolve(before ? line.pos : line.pos + line.node.nodeSize);
  const neighbour = before ? $edge.nodeBefore : $edge.nodeAfter;
  const other = neighbour ? shownRect(view, before ? $edge.pos - neighbour.nodeSize : $edge.pos) : null;
  const gap = other ? Math.max(0, before ? rect.top - other.bottom : other.top - rect.bottom) : 0;
  const offset = Math.min(gap / 2, 6);
  const y = before ? rect.top - offset : rect.bottom + offset;
  const column = textColumn(view, line, rect);
  return { left: column.left, top: y - 1, width: column.right - column.left, height: 2 };
}

/** Compare with pictures in the same region, without scanning the whole paper. */
function nearbyPictures(anchor: HTMLElement, id: string) {
  const region = anchor.closest("[data-chalklee-region], td, [data-chalklee-option]");
  const roots = region ? [region] : [anchor.previousElementSibling, anchor.nextElementSibling];
  const nearby: DOMRect[] = [];
  for (const root of roots) {
    if (!root) continue;
    for (const image of root.querySelectorAll<HTMLElement>("[data-chalklee-image]")) {
      if (image.dataset.nodeId === id || image.closest(".chalklee-image-preview")) continue;
      const rect = image.getBoundingClientRect();
      if (rect.width && rect.height) nearby.push(rect);
    }
  }
  return nearby;
}

/** Follow adjacent paragraphs within the same region and column. The pointer
 * can still be over the original picture when its top edge crosses several lines. */
function paragraphBeside(view: EditorView, doc: PMNode, pos: number, before: boolean, x: number) {
  const edge = doc.resolve(pos);
  const node = before ? edge.nodeBefore : edge.nodeAfter;
  if (node?.type.name !== "paragraph" || chalkLeePictureParagraph(node)) return null;
  const start = before ? pos - node.nodeSize : pos;
  const element = view.nodeDOM(start) as HTMLElement | null;
  if (!element || element.getClientRects().length !== 1 || element.querySelector(".chalklee-page-gap")) return null;
  const rect = element.getBoundingClientRect();
  if (!rect.height || x < rect.left || x > rect.right) return null;
  return { start, end: start + node.nodeSize, rect, node };
}

/** Where a picture belongs: the start of the region, option, cell or body holding its line. Dragging only moves it
 * within there, so it never leaves its question, nor goes from a stem into an option or a hidden answer. */
function homeOf(doc: PMNode, pos: number, role: ReturnType<typeof chalkLeeImageRole>) {
  const $pos = doc.resolve(pos);
  return role === "block" ? $pos.start() : $pos.start($pos.depth - 1);
}
function dropHome(doc: PMNode, drop: ChalkLeeImageDrop) {
  if (drop.kind === "pair" || drop.kind === "beside") return null;
  const $pos = doc.resolve(drop.pos);
  return drop.kind === "inline" ? $pos.start($pos.depth - 1) : $pos.start();
}

/** The region a picture may be placed past: a top-level question's stem or a group's material, whose parts and the
 * questions after it are in the paper's flow when it does (see imageFlow.ts). Null for the body and any other region. */
function freeStem(doc: PMNode, pos: number, role: ReturnType<typeof chalkLeeImageRole>) {
  if (role !== "block" && role !== "figure") return null;
  const $pos = doc.resolve(pos), depth = role === "block" ? $pos.depth : $pos.depth - 1;
  if (depth !== 2 || chalkLeeFreeRegion($pos.node(1)) !== $pos.node(depth)) return null;
  return { stemPos: $pos.before(depth), end: $pos.end(depth) };
}

/** The bottom of the page's text area at screen height `y`, so a picture placed there stays on that page. */
function pageBottomAt(paper: HTMLElement, y: number) {
  const style = getComputedStyle(paper), scale = chalkLeeElementScale(paper);
  const height = parseFloat(style.getPropertyValue("--chalklee-page-height")), content = parseFloat(style.getPropertyValue("--chalklee-page-content-height"));
  const margin = parseFloat(style.getPropertyValue("--chalklee-page-top-margin")) || 0;
  if (!(height > 0) || !(content > 0)) return Infinity;
  const top = paper.getBoundingClientRect().top, pitch = (height + DOCUMENT_PAGE_GAP_PX) * scale;
  const index = Math.max(0, Math.floor((y - top) / pitch));
  return top + index * pitch + (margin + content) * scale;
}

/** Hit the paper as it looked at pickup. Character, row and pair targets take priority
 * over a free position in the column. */
export function locateChalkLeeImageDrop(view: EditorView, state: EditorState, id: string, x: number, y: number, size: DragPicture, within = false): ChalkLeeImageDropPreview | null {
  const source = findChalkLeeImage(state.doc, id);
  const bounds = view.dom.getBoundingClientRect();
  if (!source || x < bounds.left || x > bounds.right || y < bounds.top) return null;
  const role = chalkLeeImageRole(state.doc, source.pos);
  const home = homeOf(state.doc, source.pos, role);
  const atHome = (drop: ChalkLeeImageDrop) => { const at = dropHome(state.doc, drop); return at === null || at === home; };
  const valid = (drop: ChalkLeeImageDrop) => atHome(drop) && chalkLeeDropImageTransaction(state, id, drop) ? drop : null;
  // Columns are measured one at a time; pairs across questions are not shown in columns.
  const paper = view.dom.closest<HTMLElement>(".chalklee-paper");
  const columns = Math.max(1, Number(paper?.dataset.columnCount) || 1);
  const scale = chalkLeeElementScale(view.dom);
  // The editable content can end well before the last sheet's bottom margin.
  const tail = y > bounds.bottom;
  if (tail && (!paper || columns > 1 || role === "text" || y > paper.getBoundingClientRect().bottom)) return null;
  // A picture that lands next to unformatted pictures is shown in their row: point at its place there.
  const atLine = (pos: number, lineBox: () => Box): ChalkLeeImageDropPreview | null => {
    const drop: ChalkLeeImageDrop = { kind: "line", pos };
    const tr = atHome(drop) ? chalkLeeDropImageTransaction(state, id, drop) : null;
    if (!tr) return null;
    const row = chalkLeeAutomaticRowOf(tr.doc, id);
    const index = row ? row.images.findIndex(item => item.node.attrs.id === id) : -1;
    const beside = row ? row.images[index - 1] ?? row.images[index + 1] : null;
    const r = beside && shownImage(view, String(beside.node.attrs.id));
    if (!r) return { drop, hint: { kind: "line", box: lineBox() } };
    return { drop, hint: { kind: "caret", box: { left: index > 0 ? r.right + 4 : r.left - 6, top: r.top, width: 2, height: r.height } } };
  };
  const target = view.dom.ownerDocument.elementFromPoint(x, y);
  const over = target?.closest<HTMLElement>("[data-chalklee-image]");
  const onSource = over?.dataset.nodeId === id;
  if (onSource && (role === "text" || role === "row" || over.closest("[data-image-pair], [data-automatic-image-row]"))) return null;
  const otherId = over?.dataset.nodeId;
  const other = otherId ? findChalkLeeImage(state.doc, otherId) : null;
  if (!onSource && over && other && role !== "text") {
    const r = over.getBoundingClientRect();
    // The sides of another picture join it; its centre remains an ordinary line target.
    if (Math.abs(x - (r.left + r.width / 2)) > r.width * .2) {
      if (columns === 1 && chalkLeeCanPairImages(state.doc, id, otherId!)) return { drop: { kind: "pair", with: otherId! }, hint: { kind: "box", box: r, label: "并排放置" } };
      if (target?.closest("[data-automatic-image-row]")) {
        const preview = atLine(x > r.left + r.width / 2 ? other.pos + other.node.nodeSize : other.pos, () => r);
        if (preview?.hint.kind === "caret") return preview;
      }
      // A row stays within one question; side by side across questions is a pair, which keeps each picture in its own question.
      const otherRole = chalkLeeImageRole(state.doc, other.pos);
      const after = x > r.left + r.width / 2;
      const sameQuestion = questionOf(state.doc, other.pos) === questionOf(state.doc, source.pos);
      const drop = !sameQuestion ? null
        : otherRole === "figure" || otherRole === "row" ? valid({ kind: "inline", pos: after ? other.pos + other.node.nodeSize : other.pos })
        // A picture on its own line, as inserted or set to stand alone, starts a row with the dropped one.
        : otherRole === "block" && sameRegion(state.doc, source.pos, other.pos) && !target?.closest("[data-automatic-image-row]") ? valid({ kind: "beside", with: otherId!, after }) : null;
      if (drop) return { drop, hint: { kind: "caret", box: { left: after ? r.right + 1 : r.left - 3, top: r.top, width: 2, height: r.height } } };
    }
  }
  // Past the end of its stem a picture still belongs to it: beside the options, the solutions and the questions after it,
  // its top within its own question and the whole of it on that page. A pointer outside the stem, with the top of the
  // picture still beside the stem's text, is read as the nearest place in the stem: the picture stops at its edge.
  const stem = columns === 1 && !source.node.attrs.imagePairId ? freeStem(state.doc, source.pos, role) : null;
  const stemElement = stem ? view.nodeDOM(stem.stemPos) as HTMLElement | null : null;
  const question = stemElement?.closest?.<HTMLElement>(".chalklee-question-object");
  if (stem && stemElement && question && paper) {
    const region = stemElement.getBoundingClientRect();
    const ownStart = role === "figure" ? state.doc.resolve(source.pos).before() : source.pos;
    // While a picture is carried the paper shows it out of its place, and the pointer refers to that paper: measure the
    // stem and the question with the picture taken out.
    let textBottom = region.top, whole = region, seen = 0, column: { left: number; right: number } | null = null;
    measureWithout(view, ownStart, () => {
      whole = question.getBoundingClientRect();
      seen = seenBottom(question, whole.bottom);
      textBottom = stemElement.getBoundingClientRect().top;
      state.doc.nodeAt(stem.stemPos)!.forEach((child, offset) => {
        const pos = stem.stemPos + 1 + offset;
        if (pos === ownStart) return;
        const rect = shownRect(view, pos);
        if (rect) textBottom = Math.max(textBottom, rect.bottom);
        if (!column && rect && child.type.name === "paragraph" && !chalkLeePictureParagraph(child)) column = textColumn(view, { pos, node: child }, rect);
      });
    });
    const grabY = size.grabY ?? .5, grabX = size.grabX ?? .5;
    const desiredTop = y - grabY * size.height;
    // Above its question, a picture may stand beside the question before, from that one's top down into its own, on
    // the page both start on.
    const before = desiredTop < whole.top - 4 ? chalkLeeQuestionBefore(state.doc, stem.stemPos) : null;
    const beforeElement = before ? (view.nodeDOM(before.pos) as HTMLElement | null)?.querySelector?.<HTMLElement>(".chalklee-question-object") : null;
    if (before && beforeElement) {
      const above = beforeElement.getBoundingClientRect().top;
      const lift = column ?? { left: region.left, right: region.right };
      const pageHeight = parseFloat(getComputedStyle(paper).getPropertyValue("--chalklee-page-content-height")) || Infinity;
      const wrap = lift.right > lift.left && size.width <= (lift.right - lift.left) * .55
        && placeImageAt(x, y, size, lift, above, false, scale, pageHeight, []).placement.textAlign !== "center";
      if (wrap && pageBottomAt(paper, above) === pageBottomAt(paper, whole.top)) {
        const top = Math.min(whole.top, Math.max(desiredTop, above, whole.top - size.height + Math.min(size.height, 16 * scale)));
        const { placement, box } = placeImageAt(x, top + grabY * size.height, size, lift, above, true, scale, pageHeight, []);
        const drop: ChalkLeeImageDrop = { kind: "place", pos: stem.end, placement: { ...placement, free: true, besideQuestionId: String(before.node.attrs.id) } };
        if (valid(drop)) return { drop, hint: { kind: "box", box } };
      }
    }
    if (desiredTop > textBottom - 4) {
      column ??= { left: region.left, right: region.right };
      if (column.right <= column.left || size.width <= 0) return null;
      const pageHeight = parseFloat(getComputedStyle(paper).getPropertyValue("--chalklee-page-content-height")) || Infinity;
      const nearby = nearbyPictures(stemElement, id);
      // Centred, or too wide to have text beside it, it stands on lines of its own below the stem.
      const centred = placeImageAt(x, y, size, column, textBottom, false, scale, pageHeight, nearby).placement.textAlign === "center";
      const wrap = !centred && size.width <= (column.right - column.left) * .55;
      const lowest = Math.max(textBottom, Math.min(seen - 12 * scale, pageBottomAt(paper, textBottom) - size.height - 2));
      const top = Math.min(Math.max(desiredTop, textBottom), lowest);
      const { placement, box } = placeImageAt(x, top + grabY * size.height, size, column, textBottom, wrap, scale, pageHeight, nearby);
      const drop: ChalkLeeImageDrop = { kind: "place", pos: stem.end, placement: wrap ? { ...placement, free: true } : placement };
      return valid(drop) ? { drop, hint: { kind: "box", box } } : null;
    }
    if (!within && (y < region.top || y > region.bottom || x < region.left || x > region.right)) {
      const cx = Math.min(Math.max(x, region.left + 1), region.right - 1), cy = Math.min(Math.max(y, region.top + 1), region.bottom - 1);
      const left = x - grabX * size.width;
      return locateChalkLeeImageDrop(view, state, id, cx, cy, { ...size, grabX: (cx - left) / size.width, grabY: (cy - desiredTop) / size.height }, true);
    }
  }
  if (role === "text") {
    const found = view.posAtCoords({ left: x, top: y });
    const drop = found && valid({ kind: "inline", pos: found.pos });
    if (!found || !drop) return null;
    const caret = view.coordsAtPos(found.pos);
    return { drop, hint: { kind: "caret", box: { left: caret.left - 1, top: caret.top, width: 2, height: Math.max(16, caret.bottom - caret.top) } } };
  }
  // A row of pictures shown apart from the text: before or after the whole row. Rows across questions take no drops.
  if (target?.closest("[data-image-pair]")) return null;
  const automatic = target?.closest<HTMLElement>("[data-automatic-image-row]");
  if (automatic) {
    const range = chalkLeeImageRowRange(automatic);
    if (!range) return null;
    const r = automatic.getBoundingClientRect(), before = y < r.top + r.height / 2;
    const inset = (parseFloat(getComputedStyle(automatic).paddingLeft) || 0) * chalkLeeElementScale(automatic);
    return atLine(before ? range.from : range.to,
      () => ({ left: r.left + inset, top: (before ? r.top - 4 : r.bottom + 4) - 1, width: r.width - inset, height: 2 }));
  }
  const $source = state.doc.resolve(source.pos);
  const own = role === "figure" ? [$source.before(), $source.after()] : role === "block" ? [source.pos, source.pos + source.node.nodeSize] : [];
  // Wrapped where it is dragged to, a picture in a top-level stem or the body is free to reach past its region.
  const freeHome = columns === 1 && (stem !== null || home === 0);
  const pageHeight = paper && parseFloat(getComputedStyle(paper).getPropertyValue("--chalklee-page-content-height")) || Infinity;
  const place = (pos: number, anchor: HTMLElement, column: { left: number; right: number }, top: number, wrap: boolean): ChalkLeeImageDropPreview | null => {
    if (column.right <= column.left || size.width <= 0) return null;
    let pointerY = y;
    if (tail && paper) {
      const bottom = paper.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(paper).paddingBottom) || 0) * scale;
      const after = (wrap ? 6 : source.node.attrs.spaceAfterPt || 0) * scale / .75;
      // Don't create a new page just because part of the picture below the cursor crossed the margin.
      pointerY = Math.min(y, bottom - after - size.height * (1 - (size.grabY ?? .5)) - 1);
    }
    const { placement, box } = placeImageAt(x, pointerY, size, column, top, wrap, scale, pageHeight, nearbyPictures(anchor, id));
    // A snapped position can equal the original. Keep showing the full-size
    // preview there, even though releasing it needs no document transaction.
    const drop = { kind: "place", pos, placement: wrap && freeHome ? { ...placement, free: true } : placement } as const;
    if (!(role === "block" && pos === source.pos) && !valid(drop)) return null;
    return { drop, hint: { kind: "box", box } };
  };
  const last = state.doc.lastChild;
  const lastPos = state.doc.content.size - (last?.type.name === "paragraph" && !last.content.size ? last.nodeSize : 0);
  // Only closing tokens between this picture and the final blank line means
  // it ends its question too. Extending that space keeps the same owner.
  const wrapped = String(source.node.attrs.layout).startsWith("wrap-");
  const next = wrapped ? state.doc.resolve(source.pos + source.node.nodeSize).nodeAfter : null;
  const endOfFigure = own[1] + (next?.type.name === "paragraph" ? next.nodeSize : 0);
  const atEnd = own.length && lastPos - endOfFigure === $source.depth - (role === "figure" ? 1 : 0);
  const blank = columns === 1 && lastPos < state.doc.content.size && view.nodeDOM(lastPos)?.nodeName === "P"
    ? shownRect(view, lastPos) : null;
  const lineEnd = tail || (blank && y >= blank.top);
  if (lineEnd && !atEnd) return place(lastPos, view.dom, bounds, blank?.top ?? bounds.bottom, false);
  let line = lineAt(view, state.doc, x, y);
  // Within a picture's own column, follow its top edge rather than the cursor.
  if (own.length && !source.node.attrs.imagePairId) {
    const anchor = view.nodeDOM(own[0]) as HTMLElement | null;
    const picture = anchor?.querySelector<HTMLElement>("[data-chalklee-image] img")?.getBoundingClientRect();
    if (anchor && picture?.width) {
      const rect = anchor.getBoundingClientRect();
      const block = { pos: own[0], node: state.doc.nodeAt(own[0])! };
      const column = textColumn(view, block, rect);
      const top = picture.top - (source.node.attrs.offsetYPt || 0) * scale / .75;
      const desiredTop = y - (size.grabY ?? .5) * size.height;
      const inColumn = x >= rect.left && x <= rect.right;
      const overOwn = lineEnd || onSource || line?.pos === own[0] || (y >= picture.top && y <= picture.bottom);
      const text = line?.node.type.name === "paragraph" && sameRegion(state.doc, source.pos, line.pos) ? line : null;
      if (inColumn && (overOwn || text) && !anchor.closest("td, th") && rect.width >= bounds.width / columns * .5) {
        if (desiredTop < top - 5 && size.width <= (column.right - column.left) * .55) {
          let pos = own[0], edge = top;
          while (desiredTop < edge - 5) {
            const previous = paragraphBeside(view, state.doc, pos, true, x);
            if (!previous || !previous.node.textContent.trim() || previous.rect.bottom < edge - 32 * scale) break;
            pos = previous.start;
            edge = previous.rect.top;
          }
          if (pos !== own[0] && (overOwn || text && pos <= text.pos)) return place(pos, anchor, column, edge, true);
        }
        if (!wrapped && desiredTop > picture.top + 5) {
          // A standalone picture pushes the following paragraphs down. Compare
          // with their positions once its own line and offset have been removed.
          let pos = own[1], edge = top, previousBottom = rect.bottom;
          while (edge < desiredTop) {
            const following = paragraphBeside(view, state.doc, pos, false, x);
            if (!following || following.rect.top - previousBottom > 32 * scale) break;
            const gap = pos === own[1] ? 0 : following.rect.top - previousBottom;
            const bottom = edge + gap + following.rect.height;
            if (desiredTop < bottom - Math.min(IMAGE_EDGE_SNAP, following.rect.height / 2)) break;
            pos = following.end;
            edge = bottom;
            previousBottom = following.rect.bottom;
          }
          if (pos !== own[1] && (overOwn || text && pos > text.pos)) return place(pos, anchor, column, edge, false);
        }
      }
      if (inColumn && overOwn) return place(own[0], anchor, column, top, wrapped);
    }
  }
  while (line) {
    const rect = shownRect(view, line.pos);
    if (rect) {
      const anchor = view.nodeDOM(line.pos) as HTMLElement | null;
      if (anchor && line.node.type.name === "paragraph" && !chalkLeePictureParagraph(line.node)
        && rect.width >= bounds.width / columns * .5 && !anchor.closest("td, th")
        && anchor.getClientRects().length === 1) {
        const column = textColumn(view, line, rect);
        const beside = x < column.left + (column.right - column.left) / 3 || x > column.right - (column.right - column.left) / 3;
        const inText = y > rect.top + 5 && y < rect.bottom - 5;
        if (line.node.textContent.trim() && (inText || beside && y >= rect.top && y <= rect.bottom)) {
          const result = place(line.pos, anchor, column, rect.top, true);
          if (result) return result;
        } else if (y >= rect.top - 8 && y <= rect.bottom + 8) {
          const before = y < rect.top + rect.height / 2;
          const pos = before ? line.pos : line.pos + line.node.nodeSize;
          const result = place(pos, anchor, column, before ? rect.top : rect.bottom, false);
          if (result) return result;
        }
      }
      const { first, split } = fragments(view, line, rect);
      // A block split across columns: its first piece's upper half is before it, the rest after it.
      const before = (!split || (x >= first.left && x <= first.right && y >= first.top && y <= first.bottom)) && y < first.top + first.height / 2;
      const pos = before ? line.pos : line.pos + line.node.nodeSize;
      const block = line;
      const preview = atLine(pos, () => boundaryBox(view, state.doc, block, before, rect));
      if (preview) return preview;
      // Right next to where it already is: nothing to move.
      if (own.includes(pos)) return null;
    }
    const $line = state.doc.resolve(line.pos);
    if ($line.depth === 0) break;
    line = { pos: $line.before(), node: $line.parent };
  }
  return null;
}

/**
 * Arrow keys on a selected picture move it a point at a time, ten with Shift, as dragging would place it: one on a line of
 * its own, or with text around it. It stays in its region, its top within its question. A picture free to reach past its
 * region goes up past the lines of its stem and on beside the question before, and back down the same way. Pictures in
 * text, picture lines, rows and pairs leave the keys to the caret. Quick presses make one undo step, as the history joins them.
 */
let nudgeRun: { id: string; doc: PMNode; time: number; group: number } | null = null, nudgeRuns = 0;

export function chalkLeeNudgeSelectedImage(editor: Editor, dx: number, dy: number) {
  const { state, view } = editor;
  const selection = state.selection;
  if (!editor.isEditable || !(selection instanceof NodeSelection) || selection.node.type.name !== "image") return false;
  const node = selection.node, pos = selection.from;
  if (node.attrs.imagePairId || chalkLeeAutomaticRowOf(state.doc, String(node.attrs.id))) return false;
  const home = view.nodeDOM(pos) as HTMLElement | null;
  // Beside the question before its own, the picture is drawn in that question, its column the slot's.
  const lifted = node.attrs.besideQuestionId ? view.dom.querySelector<HTMLElement>(`.chalklee-image-lift[data-chalklee-image-slot="${CSS.escape(String(node.attrs.id))}"]`) : null;
  const holder = lifted ?? home;
  const figure = holder?.matches?.("[data-chalklee-image]") ? holder : holder?.querySelector?.<HTMLElement>("[data-chalklee-image]");
  const picture = figure?.querySelector("img")?.getBoundingClientRect();
  if (!holder || !figure || !picture?.width || typeof getComputedStyle !== "function") return true;
  const scale = chalkLeeElementScale(figure), points = (px: number) => px / scale * .75;
  const style = getComputedStyle(holder), box = holder.getBoundingClientRect();
  const columnLeft = box.left + (parseFloat(style.paddingLeft) || 0) * scale, columnRight = box.right - (parseFloat(style.paddingRight) || 0) * scale;
  const available = points(columnRight - columnLeft), width = points(picture.width);
  const wrap = String(node.attrs.layout ?? "").startsWith("wrap-");
  const attrs: Record<string, unknown> = { ...node.attrs };
  if (wrap && dx) {
    // Measured from its own side, as the paper does, which leaves the words beside it at least their part of the line.
    const room = Math.max(0, available * .78 - width), toward = node.attrs.layout === "wrap-left" ? dx : -dx;
    const inset = Math.min(room, Math.max(0, Math.min(room, Number(node.attrs.insetPt) || 0) + toward));
    attrs.insetPt = Math.round(inset * 100) / 100 || null;
  } else if (!wrap && dx) {
    const room = Math.max(0, available - width), left = Math.min(room, Math.max(0, points(picture.left - columnLeft) + dx));
    const middle = room / 2, align = Math.abs(left - middle) < .5 ? "center" : left < middle ? "left" : "right";
    attrs.textAlign = align;
    attrs.insetPt = align === "center" ? null : Math.round((align === "left" ? left : available - width - left) * 100) / 100 || null;
  }
  const paper = view.dom.closest<HTMLElement>(".chalklee-paper");
  const columns = Math.max(1, Number(paper?.dataset.columnCount) || 1);
  const stem = wrap && columns === 1 ? freeStem(state.doc, pos, "block") : null;
  const now = Number(node.attrs.offsetYPt) || 0, round = (pt: number) => Math.round(Math.max(0, pt) * 100) / 100 || null;
  // Where the picture goes in its region: it is drawn from the block it comes before.
  let target = pos;
  const own = lifted ? home?.closest<HTMLElement>(".chalklee-question-object")?.getBoundingClientRect() : null;
  if (dy && own) {
    // From the top of the question before down to its own question's top, some of it beside its own question.
    const lowest = now + points(own.top - picture.top);
    const highest = now + points(own.top - picture.height + Math.min(picture.height, 16 * scale) - picture.top);
    const first = stem && firstBeside(view, state.doc, stem.stemPos, pos);
    if (dy > 0 && now + dy > lowest + .01 && stem && first) {
      // Past its own question's top it goes back into its own question, beside the first lines.
      attrs.besideQuestionId = null;
      attrs.offsetYPt = round(points(picture.top - first.top) + dy);
      target = first.pos;
    } else attrs.offsetYPt = round(Math.max(highest, Math.min(lowest, now + dy)));
  } else if (dy < 0 && now + dy < 0 && stem) {
    // Above the block it is placed before: on past the lines before, then beside the question before.
    const want = picture.top + dy * scale / .75, x = picture.left + picture.width / 2;
    let at = pos, top: number | null = null;
    for (let previous = paragraphBeside(view, state.doc, at, true, x); previous?.node.textContent.trim(); previous = paragraphBeside(view, state.doc, at, true, x)) {
      at = previous.start; top = previous.rect.top;
      if (want >= top) break;
    }
    const whole = figure.closest<HTMLElement>(".chalklee-question-object")?.getBoundingClientRect();
    const before = at === state.doc.resolve(pos).start() && (top === null || want < top) ? chalkLeeQuestionBefore(state.doc, stem.stemPos) : null;
    const above = before ? (view.nodeDOM(before.pos) as HTMLElement | null)?.querySelector?.<HTMLElement>(".chalklee-question-object")?.getBoundingClientRect().top : undefined;
    if (before && whole && paper && above !== undefined && width <= available * .55 && pageBottomAt(paper, above) === pageBottomAt(paper, whole.top)) {
      // As high as the question before starts, some of it still beside its own question.
      const highest = whole.top - picture.height + Math.min(picture.height, 16 * scale);
      attrs.offsetYPt = round(points(Math.min(whole.top, Math.max(want, above, highest)) - above));
      attrs.besideQuestionId = String(before.node.attrs.id);
      attrs.freeFloat = true;
      target = stem.end;
    } else if (top !== null) {
      attrs.offsetYPt = round(points(want - top));
      target = at;
    } else attrs.offsetYPt = null;
  } else if (dy) {
    let offset = Math.max(0, now + dy);
    const question = figure.closest<HTMLElement>(".chalklee-question-object");
    if (dy > 0 && question) {
      // The top of the picture stays within its question, beside what students see of it, as it is without the picture:
      // the options it pushes down or narrows don't take it further.
      const $pos = state.doc.resolve(pos);
      let bottom = 0;
      measureWithout(view, $pos.parent.isTextblock ? $pos.before() : pos, () => { bottom = seenBottom(question, question.getBoundingClientRect().bottom); });
      const lowest = now + points(bottom - 12 * scale - picture.top);
      offset = Math.min(offset, Math.max(now, lowest));
    }
    attrs.offsetYPt = round(offset);
  }
  if (wrap && columns === 1 && (attrs.insetPt || attrs.offsetYPt) && (stem || state.doc.resolve(pos).depth === 0)) attrs.freeFloat = true;
  if (target === pos + node.nodeSize) target = pos;
  if (target === pos && Object.keys(attrs).every(key => attrs[key] === node.attrs[key])) return true;
  const tr = state.tr;
  if (target === pos) tr.setNodeMarkup(pos, undefined, attrs, node.marks);
  else {
    // Put in its new place first, so a region it leaves never stands empty.
    tr.insert(target, node.type.create(attrs, null, node.marks));
    const from = tr.mapping.map(pos);
    tr.delete(from, from + node.nodeSize);
    tr.setSelection(NodeSelection.create(tr.doc, target < pos ? target : target - node.nodeSize));
  }
  // Quick presses on one picture with nothing else between make one undo step, also when the picture changes place,
  // which the history would otherwise begin a new step for. The history tells such runs apart by this meta.
  const time = Date.now(), id = String(node.attrs.id);
  const group = nudgeRun && nudgeRun.id === id && nudgeRun.doc === state.doc && time - nudgeRun.time < 500 ? nudgeRun.group : -++nudgeRuns;
  view.dispatch(tr.setMeta("composition", group).scrollIntoView());
  nudgeRun = { id, doc: view.state.doc, time, group };
  return true;
}

/** Measure the paper with the block at `pos` taken out. The editor must not take that moment for an edit: it would draw
 * the block again, and with it a selected picture, which ends a drag. */
function measureWithout(view: EditorView, pos: number, measure: () => void) {
  const block = view.nodeDOM(pos) as HTMLElement | null;
  const display = block?.style?.display ?? "";
  const { domObserver } = view as unknown as { domObserver?: { stop(): void; start(): void } };
  domObserver?.stop();
  if (block?.style) block.style.display = "none";
  try {
    measure();
  } finally {
    if (block?.style) block.style.display = display;
    domObserver?.start();
  }
}

/** How far down the top of a picture may go: to the last of its question that students see as well. Beside an answer or an
 * analysis it would be gone from there in the student version, and stand beside the questions after. */
function seenBottom(question: Element, fallback: number) {
  let bottom = -Infinity;
  for (const part of question.querySelectorAll<HTMLElement>('[data-chalklee-region="stem"], [data-chalklee-region="material"], [data-chalklee-options], [data-chalklee-answer-lines]')) {
    if (part.closest('[data-chalklee-region="answer"], [data-chalklee-region="analysis"], .chalklee-group-solution')) continue;
    const rect = part.getBoundingClientRect();
    if (rect.height > 0) bottom = Math.max(bottom, rect.bottom);
  }
  return Number.isFinite(bottom) ? bottom : fallback;
}

/** The first block of a free region other than the picture at `pos`, where a picture coming down from beside the question
 * before goes back in. */
function firstBeside(view: EditorView, doc: PMNode, regionPos: number, pos: number) {
  let found: { pos: number; top: number } | null = null;
  doc.nodeAt(regionPos)?.forEach((_child, offset) => {
    const at = regionPos + 1 + offset;
    const rect = found || at === pos ? null : shownRect(view, at);
    if (rect) found = { pos: at, top: rect.top };
  });
  return found as { pos: number; top: number } | null;
}

/** Pointer dragging keeps the editor selection and asset identity intact. */
export function useChalkLeeImageDrag(editor: Editor, id: string) {
  const cleanupRef = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => () => cleanupRef.current?.(), []);
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !editor.isEditable || cleanupRef.current) return;
    if (!findChalkLeeImage(editor.state.doc, id)) return;
    // A finger on a picture scrolls the paper, and a tap picks the picture; once picked, it can be dragged.
    if (isFinger(event) && !event.currentTarget.closest(".chalklee-image-node.selected")) return;
    event.preventDefault(); event.stopPropagation();
    const handle = event.currentTarget;
    const ownerDocument = handle.ownerDocument;
    const startX = event.clientX, startY = event.clientY, pointerId = event.pointerId;
    const controller = new AbortController();
    let started = false, scrollFrame = 0;
    let previewPending = false;
    let last = { x: startX, y: startY };
    const figure = typeof handle.closest === "function" ? handle.closest<HTMLElement>("[data-chalklee-image]") : null;
    const picture = figure?.querySelector<HTMLImageElement>("img") ?? null;
    const shown = picture?.getBoundingClientRect();
    const size: DragPicture = shown && shown.width > 0 && shown.height > 0 ? {
      width: shown.width, height: shown.height, grabX: (startX - shown.left) / shown.width, grabY: (startY - shown.top) / shown.height
    } : { width: 120, height: 90 };
    let flow: ReturnType<typeof createImageDropPreview> | undefined;
    const scale = Math.min(1, 112 / Math.max(size.width, size.height));
    const ghost = ownerDocument.createElement("div");
    ghost.className = "chalklee-image-drag-ghost";
    ghost.setAttribute("aria-hidden", "true");
    Object.assign(ghost.style, { width: `${size.width * scale}px`, height: `${size.height * scale}px` });
    const page = editor.view.dom.closest<HTMLElement>(".chalklee-paper");
    const pageColour = page ? getComputedStyle(page).getPropertyValue("--chalklee-page-background").trim() : "";
    if (pageColour) ghost.style.setProperty("--chalklee-page-background", pageColour);
    if (picture?.currentSrc || picture?.src) {
      const copy = ownerDocument.createElement("img");
      copy.src = picture.currentSrc || picture.src;
      copy.alt = "";
      ghost.append(copy);
    }
    const hint = ownerDocument.createElement("div");
    hint.className = "chalklee-image-drop-hint";
    hint.setAttribute("aria-hidden", "true");
    const scroller = editor.view.dom.closest<HTMLElement>(".chalklee-editor-scroll");
    // The preview trails the pointer so the place it points at stays in view.
    const moveGhost = () => {
      ghost.style.left = `${last.x + 14}px`;
      ghost.style.top = `${last.y + 14}px`;
    };
    const locate = () => {
      flow?.hide();
      return editor.isDestroyed ? null : locateChalkLeeImageDrop(editor.view, editor.state, id, last.x, last.y, size);
    };
    // The picture's own question shows its frame all along: wherever it is put, it stays in that question.
    let framed: HTMLElement | null = null;
    let editingQuestions: HTMLElement[] = [];
    const frame = (preview: ChalkLeeImageDropPreview | null) => {
      const pos = preview ? findChalkLeeImage(editor.state.doc, id)?.pos ?? null : null;
      const next = pos == null ? null : questionElement(editor.view, editor.state.doc, pos);
      if (next !== framed) framed?.classList.remove("is-image-drop-target");
      framed = next;
      framed?.classList.add("is-image-drop-target");
    };
    const update = (): ChalkLeeImageDrop | null => {
      const preview = locate();
      frame(preview);
      if (preview?.drop.kind === "place" && picture && figure) {
        const source = findChalkLeeImage(editor.state.doc, id)!;
        const singleLine = chalkLeeImageRole(editor.state.doc, source.pos) === "figure";
        flow ??= createImageDropPreview(editor, figure, picture, singleLine);
        const line = singleLine ? editor.state.doc.resolve(source.pos).parent.attrs : null;
        const attrs = source.node.attrs;
        const placed = flow.show(preview.drop, {
          ...attrs, spaceBeforePt: line?.spaceBeforePt ?? attrs.spaceBeforePt, spaceAfterPt: line?.spaceAfterPt ?? attrs.spaceAfterPt
        }, preview.hint.box.top);
        if (placed) {
          ghost.style.display = hint.style.display = "none";
          return placed;
        }
      }
      flow?.clear();
      moveGhost();
      ghost.style.display = "";
      if (!preview) { hint.style.display = "none"; return null; }
      const { kind, box, label } = preview.hint;
      hint.dataset.kind = kind;
      hint.textContent = label ?? "";
      Object.assign(hint.style, { display: "block", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
      return preview.drop;
    };
    let previewed: { x: number; y: number; doc: PMNode; drop: ChalkLeeImageDrop | null } | undefined;
    const scroll = () => {
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        const dy = last.y < r.top + 45 ? -10 : last.y > r.bottom - 45 ? 10 : 0;
        if (dy) { scroller.scrollTop += dy; previewPending = true; }
      }
      if (previewPending && !editor.isDestroyed) {
        previewPending = false;
        previewed = { ...last, doc: editor.state.doc, drop: update() };
      }
      scrollFrame = requestAnimationFrame(scroll);
    };
    const finish = (save: boolean) => {
      // Decide before the toolbar comes back under the pointer.
      let drop: ChalkLeeImageDrop | null = null;
      if (save && started && !editor.isDestroyed && editor.isEditable) {
        drop = previewed && !previewPending && previewed.x === last.x && previewed.y === last.y && previewed.doc === editor.state.doc
          ? previewed.drop : update();
      }
      controller.abort(); cancelAnimationFrame(scrollFrame); hint.remove(); ghost.remove(); frame(null);
      cleanupRef.current = null;
      flow?.clear();
      figure?.classList.remove("is-drag-source");
      for (const question of editingQuestions) question.classList.remove("is-image-drag-origin");
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      if (save && started && !editor.isDestroyed) {
        const tr = drop ? chalkLeeDropImageTransaction(editor.state, id, drop) : null;
        if (tr) { editor.view.dispatch(tr); editor.view.dispatch(closeHistory(editor.state.tr)); }
        editor.view.focus();
      }
      setTimeout(() => { suppressClick.current = false; }, 0);
    };
    cleanupRef.current = () => finish(false);
    window.addEventListener("pointermove", next => {
      if (next.pointerId !== pointerId) return;
      // A release outside the window or on a replaced image can miss pointerup.
      // Hovering after that release must never turn the next click into a drop.
      if (!(next.buttons & 1)) { finish(false); return; }
      if (!started && Math.hypot(next.clientX - startX, next.clientY - startY) < 5) return;
      if (!started) {
        started = true; suppressClick.current = true;
        handle.setPointerCapture(pointerId);
        ownerDocument.body.append(hint, ghost);
        figure?.classList.add("is-drag-source");
        editingQuestions = Array.from(editor.view.dom.querySelectorAll<HTMLElement>(".chalklee-question-object.is-editing"));
        for (const question of editingQuestions) question.classList.add("is-image-drag-origin");
        scrollFrame = requestAnimationFrame(scroll);
      }
      next.preventDefault(); last = { x: next.clientX, y: next.clientY }; previewPending = true;
    }, { signal: controller.signal, passive: false, capture: true });
    window.addEventListener("pointerup", next => { if (next.pointerId === pointerId) { last = { x: next.clientX, y: next.clientY }; finish(true); } }, { signal: controller.signal, capture: true });
    window.addEventListener("pointercancel", next => { if (next.pointerId === pointerId) finish(false); }, { signal: controller.signal });
    // The preview can make the editor set the picture's element back among its siblings, which drops the capture: take
    // it again while the button is down. A release has already finished the drag; one outside the window ends it here.
    handle.addEventListener("lostpointercapture", () => queueMicrotask(() => {
      if (controller.signal.aborted) return;
      try { if (handle.isConnected) { handle.setPointerCapture(pointerId); return; } } catch { /* the pointer is gone */ }
      finish(false);
    }), { signal: controller.signal });
    window.addEventListener("blur", () => finish(false), { signal: controller.signal });
    window.addEventListener("keydown", next => {
      if (next.key === "Escape" || next.metaKey || next.ctrlKey) {
        if (next.key === "Escape") { next.preventDefault(); next.stopPropagation(); }
        finish(false);
      }
    }, { signal: controller.signal, capture: true });
  };
  return { onPointerDown, suppressClick };
}
