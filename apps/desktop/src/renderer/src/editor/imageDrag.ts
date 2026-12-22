import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useEffect, useRef, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import { chalkLeeAutomaticRowOf, chalkLeeCanPairImages, chalkLeeDropImageTransaction, chalkLeeImageRole, chalkLeePictureParagraph, findChalkLeeImage, type ChalkLeeImageDrop } from "./imageLayout";
import { createImageDropPreview } from "./imageDropPreview";
import { IMAGE_EDGE_SNAP, placeImageAt, type DragPicture } from "./imagePlacement";
import { paperPictureDrop, rememberPictureDrop, settleMeasuredPictures } from "./imageAnchors";
import { mountPaperPortals } from "./nodeViewPortals";
import { ownerOf } from "./imageTargets";
import { paperViewport } from "./paperViewport";
import { chalkLeeElementScale } from "./viewport";
import { isFinger } from "./press";
import { attachDroppedPicture, chalkLeeImageRowRange } from "./imagePairs";

type Box = { left: number; top: number; width: number; height: number };
export type ChalkLeeImageDropPreview = {
  drop: ChalkLeeImageDrop;
  hint: { kind: "line" | "caret" | "box"; box: Box; label?: string };
  moveWithinRegion?: NonNullable<ReturnType<typeof paperPictureDrop>>["moveWithinRegion"];
};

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

/** Hit the paper as it looked at pickup. Character, row and pair targets take priority
 * over a free position in the column. */
export function locateChalkLeeImageDrop(view: EditorView, state: EditorState, id: string, x: number, y: number, size: DragPicture, within = false): ChalkLeeImageDropPreview | null {
  const source = findChalkLeeImage(state.doc, id);
  const bounds = view.dom.getBoundingClientRect();
  if (!source) return null;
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
  if (paper && columns === 1 && !source.node.attrs.imagePairId && (role === "block" || role === "figure")) {
    const from = role === "figure" ? state.doc.resolve(source.pos).before() : source.pos;
    const placed = paperPictureDrop(view, paper, source, from, x, y, size, true);
    if (placed) return placed;
  }
  if (x < bounds.left || x > bounds.right || y < bounds.top || tail) return null;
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
  const freeHome = columns === 1 && home === 0;
  const pageHeight = paper && parseFloat(getComputedStyle(paper).getPropertyValue("--chalklee-page-content-height")) || Infinity;
  const place = (pos: number, anchor: HTMLElement, column: { left: number; right: number }, top: number, wrap: boolean): ChalkLeeImageDropPreview | null => {
    if (column.right <= column.left || size.width <= 0) return null;
    const { placement, box } = placeImageAt(x, y, size, column, top, wrap, scale, pageHeight, nearbyPictures(anchor, id));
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
  const lineEnd = blank && y >= blank.top;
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

/** Repeated steps on the selected picture make a single undo step. */
let nudgeRun: { id: string; doc: PMNode; time: number; group: number } | null = null, nudgeRuns = 0;

export function chalkLeeNudgeSelectedImage(editor: Editor, dx: number, dy: number) {
  const { state, view } = editor;
  const selection = state.selection;
  if (!editor.isEditable || !(selection instanceof NodeSelection)) return false;
  const singleLine = selection.node.type.name === "imageInline" && chalkLeeImageRole(state.doc, selection.from) === "figure";
  if (selection.node.type.name !== "image" && !singleLine) return false;
  const node = selection.node, pos = selection.from;
  if (node.attrs.imagePairId || chalkLeeAutomaticRowOf(state.doc, String(node.attrs.id))) return false;
  const from = singleLine ? state.doc.resolve(pos).before() : pos;
  const home = view.nodeDOM(from) as HTMLElement | null;
  // A placed picture can be displayed away from the node that owns it.
  const lifted = node.attrs.freeFloat ? view.dom.querySelector<HTMLElement>(`.chalklee-image-lift[data-chalklee-image-slot="${CSS.escape(String(node.attrs.id))}"]`) : null;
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
  const paper = view.dom.closest<HTMLElement>(".chalklee-paper");
  const placed = paper && !(Number(paper.dataset.columnCount) > 1)
    ? paperPictureDrop(view, paper, { node, pos }, from, picture.left + dx * scale / .75, picture.top + dy * scale / .75,
      { width: picture.width, height: picture.height, grabX: 0, grabY: 0 }, false) : null;
  if (placed) {
    // A step against the margin must not replace the anchor or add an undo event.
    if (Math.abs(placed.hint.box.top - picture.top) < .1 && Math.abs(placed.hint.box.left - picture.left) < .1) return true;
    const tr = chalkLeeDropImageTransaction(state, String(node.attrs.id), placed.drop, true);
    if (tr) dispatchNudge(tr);
    return true;
  }
  if (singleLine) return false;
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
  if (dy) {
    const region = holder.closest("[data-chalklee-region], [data-chalklee-option], td, th");
    const end = region?.getBoundingClientRect().bottom ?? picture.bottom;
    const step = dy < 0 ? dy : Math.min(dy, Math.max(0, points(end - picture.bottom)));
    attrs.offsetYPt = Math.max(0, Number(node.attrs.offsetYPt || 0) + step) || null;
  }
  if (node.type.create(attrs, null, node.marks).eq(node)) return true;
  const tr = state.tr.setNodeMarkup(pos, undefined, attrs, node.marks);
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  dispatchNudge(tr.scrollIntoView());
  return true;
  function dispatchNudge(tr: Transaction) {
    const time = Date.now(), id = String(node.attrs.id);
    const group = nudgeRun && nudgeRun.id === id && nudgeRun.doc === state.doc && time - nudgeRun.time < 500 ? nudgeRun.group : -++nudgeRuns;
    if (paperViewport(view)) view.dom.dispatchEvent(new Event("chalklee:image-nudge"));
    view.dispatch(tr.setMeta("composition", group));
    nudgeRun = { id, doc: view.state.doc, time, group };
  }
}

/** Pointer dragging keeps the editor selection and asset identity intact. */
export function useChalkLeeImageDrag(editor: Editor, id: string) {
  const cleanupRef = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => () => cleanupRef.current?.(), []);
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !editor.isEditable || cleanupRef.current) return;
    const doc = editor.state.doc;
    const source = findChalkLeeImage(doc, id);
    if (!source) return;
    // A finger on a picture scrolls the paper, and a tap picks the picture; once picked, it can be dragged.
    if (isFinger(event) && !event.currentTarget.closest(".chalklee-image-node.selected")) return;
    event.preventDefault(); event.stopPropagation();
    const handle = event.currentTarget;
    const ownerDocument = handle.ownerDocument;
    const startX = event.clientX, startY = event.clientY, pointerId = event.pointerId;
    const controller = new AbortController();
    let started = false, scrollFrame = 0;
    let previewPending = false, moved = false;
    let last = { x: startX, y: startY };
    let figure = typeof handle.closest === "function" ? handle.closest<HTMLElement>("[data-chalklee-image]") : null;
    let picture = figure?.querySelector<HTMLImageElement>("img") ?? null;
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
    const viewport = paperViewport(editor);
    const role = chalkLeeImageRole(editor.state.doc, source.pos);
    const from = role === "figure" ? editor.state.doc.resolve(source.pos).before() : source.pos;
    // On a long paper the original React node can unmount mid-gesture. Capture on
    // the persistent editor surface and keep just the original picture for the preview.
    const scrolling = viewport && Number(page?.dataset.columnCount || 1) === 1 && !source.node.attrs.imagePairId
      && (role === "block" || role === "figure") && ownerOf(editor.state.doc, from) ? viewport : undefined;
    const capture = scrolling ? editor.view.dom : handle;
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
    const origin = scroller && { top: scroller.scrollTop, left: scroller.scrollLeft };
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
    let moveWithinRegion: ChalkLeeImageDropPreview["moveWithinRegion"];
    let movedWithinRegion = false;
    let neighbours: HTMLElement[] = [];
    const mount = (image: HTMLImageElement) => {
      const next = image.closest<HTMLElement>("[data-chalklee-image]");
      if (!next) return;
      picture = image;
      figure = next;
      figure.classList.add("is-drag-source");
      flow?.mount(next);
    };
    const update = (release = false): ChalkLeeImageDrop | null => {
      if (!release && moveWithinRegion && previewed?.doc === editor.state.doc && flow?.visible) {
        const point = moveWithinRegion(last.x, last.y);
        // Only a picture under the pointer can offer a shared row. Avoid a
        // full hit test (which forces pre-paint) on every small move over text.
        if (point && !neighbours.some(other => {
          const r = other.getBoundingClientRect();
          return last.x >= r.left && last.x < r.right && last.y >= r.top && last.y < r.bottom;
        })) {
          flow.move(point, point.top);
          movedWithinRegion = true;
          return null;
        }
      }
      moveWithinRegion = undefined;
      movedWithinRegion = false;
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
        }, preview.hint.box.top, scrolling ? source.pos : undefined);
        if (placed) {
          moveWithinRegion = preview.moveWithinRegion;
          if (moveWithinRegion) neighbours = Array.from(editor.view.dom.querySelectorAll<HTMLElement>("[data-chalklee-image][data-node-id]"))
            .filter(other => other.dataset.nodeId !== id);
          ghost.style.display = hint.style.display = "none";
          return placed;
        }
      }
      flow?.clear();
      if (!ghost.isConnected) ownerDocument.body.append(hint, ghost);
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
    const invalidate = () => { moveWithinRegion = undefined; previewPending = true; };
    scroller?.addEventListener("scroll", invalidate, { signal: controller.signal, passive: true });
    window.addEventListener("resize", invalidate, { signal: controller.signal });
    page?.addEventListener("chalklee:pagination-change", invalidate, { signal: controller.signal });
    page?.addEventListener("chalklee:viewport-change", invalidate, { signal: controller.signal });
    if (scrolling) editor.view.dom.addEventListener("chalklee:image-layout-ready", invalidate, { signal: controller.signal });
    let lastTime = 0, lastMove = 0, remainder = 0;
    const scroll = (time: number) => {
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        // Slow down near the inner edge for fine adjustments. Travel at the
        // same speed on different refresh rates, without jumping after a pause.
        const edge = Math.min(52, r.height / 3);
        const distance = Math.min(last.y - r.top, r.bottom - last.y);
        if (distance < edge && edge > 0) {
          const direction = last.y - r.top < r.bottom - last.y ? -1 : 1;
          const speed = .08 + 1.35 * (1 - Math.max(0, distance) / edge) ** 2;
          const dy = direction * speed * Math.min(32, time - (lastTime || time)) + remainder;
          const start = scroller.scrollTop;
          remainder = dy - Math.trunc(dy);
          scroller.scrollTop = start + Math.trunc(dy);
          if (scroller.scrollTop !== start) invalidate();
        } else remainder = 0;
        lastTime = time;
      }
      if (previewPending && !editor.isDestroyed) {
        previewPending = false;
        lastMove = time;
        previewed = { ...last, doc: editor.state.doc, drop: update() };
        moved = true;
      } else if (moved) {
        moved = false;
        if (flow?.visible) scrolling?.alignPreview?.();
      } else if (movedWithinRegion && time - lastMove >= 32 && !editor.isDestroyed && flow?.visible) {
        // Once the pointer rests, resolve the exact line off the release path.
        // Further moves or scrolling invalidate this result as usual.
        previewed = { ...last, doc: editor.state.doc, drop: update(true) };
      }
      if (!editor.isDestroyed) flow?.settle();
      scrollFrame = requestAnimationFrame(scroll);
    };
    const finish = (save: boolean, restoreView = false) => {
      // Decide before the toolbar comes back under the pointer.
      let drop: ChalkLeeImageDrop | null = null;
      if (save && started && !editor.isDestroyed && editor.isEditable) {
        drop = previewed && !previewPending && !movedWithinRegion && previewed.x === last.x && previewed.y === last.y && previewed.doc === editor.state.doc
          ? previewed.drop : update(true);
      }
      controller.abort(); cancelAnimationFrame(scrollFrame); hint.remove(); ghost.remove(); frame(null);
      cleanupRef.current = null;
      // Restore the question bar before removing the preview. Its transaction
      // also recomputes the clickable area of a header under that bar.
      for (const question of editingQuestions) question.classList.remove("is-image-drag-origin");
      const select = drop?.kind === "place" && drop.placement.anchor ? findChalkLeeImage(editor.state.doc, id)?.pos : undefined;
      const distance = flow?.finish(select);
      if (scrolling) {
        scrolling.draggedPicture = undefined;
        editor.off("destroy", cancel);
      }
      figure?.classList.remove("is-drag-source");
      if (restoreView && started && scroller && origin && !editor.isDestroyed) {
        scroller.scrollTop = origin.top;
        scroller.scrollLeft = origin.left;
      }
      if (flow && !editor.isDestroyed) editor.view.dom.dispatchEvent(new Event("chalklee:image-layout"));
      if (viewport && started && !editor.isDestroyed) editor.view.dom.dispatchEvent(new Event("chalklee:image-drag-end"));
      if (capture.hasPointerCapture(pointerId)) capture.releasePointerCapture(pointerId);
      if (save && started && !editor.isDestroyed) {
        const tr = drop ? chalkLeeDropImageTransaction(editor.state, id, drop) : null;
        if (tr) {
          if (drop?.kind === "place") rememberPictureDrop(editor.view, tr, id, drop.placement, distance);
          editor.view.dispatch(tr);
          editor.view.dispatch(closeHistory(editor.state.tr));
          if (drop?.kind === "place" && drop.placement.anchor) {
            // After a long drag the source may no longer be mounted. Render the destination before
            // the frame that removes the preview, while the nearby answers still have the same width.
            settleMeasuredPictures(editor.view);
            if (figure?.isConnected) {
              // An in-place conversion can keep its original image view.
              // Bind it now instead of painting once at its former location.
              attachDroppedPicture(editor.view.dom, id);
            } else {
              mountPaperPortals(editor);
              flushSync(() => attachDroppedPicture(editor.view.dom, id));
              settleMeasuredPictures(editor.view);
            }
          }
        } else flow?.clear();
        if (!editor.view.hasFocus()) editor.view.focus();
      }
      setTimeout(() => { suppressClick.current = false; }, 0);
    };
    const cancel = () => finish(false);
    if (scrolling) editor.on("destroy", cancel);
    cleanupRef.current = () => { if (!scrolling || !started) cancel(); };
    window.addEventListener("pointermove", next => {
      if (next.pointerId !== pointerId) return;
      // A release outside the window or on a replaced image can miss pointerup.
      // Hovering after that release must never turn the next click into a drop.
      if (!(next.buttons & 1)) { finish(false); return; }
      if (!started && Math.hypot(next.clientX - startX, next.clientY - startY) < 5) return;
      if (!started) {
        started = true; suppressClick.current = true;
        capture.setPointerCapture(pointerId);
        if (scrolling) scrolling.draggedPicture = {
          id, doc, from, mount, student: figure?.parentElement?.dataset.studentPlacement === "true",
          offscreenAt: scroller && shown ? scroller.scrollTop + shown.bottom - scroller.getBoundingClientRect().top : Infinity
        };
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
    capture.addEventListener("lostpointercapture", () => queueMicrotask(() => {
      if (controller.signal.aborted) return;
      try { if (capture.isConnected) { capture.setPointerCapture(pointerId); return; } } catch { /* the pointer is gone */ }
      finish(false);
    }), { signal: controller.signal });
    window.addEventListener("blur", () => finish(false), { signal: controller.signal });
    window.addEventListener("keydown", next => {
      if (next.key === "Escape" || next.metaKey || next.ctrlKey) {
        if (next.key === "Escape") { next.preventDefault(); next.stopPropagation(); }
        finish(false, next.key === "Escape");
      }
    }, { signal: controller.signal, capture: true });
  };
  return { onPointerDown, suppressClick };
}
