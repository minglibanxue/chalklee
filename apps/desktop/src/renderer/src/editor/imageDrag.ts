import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useEffect, useRef, type PointerEvent } from "react";
import { chalkLeeAutomaticRowOf, chalkLeeDropImageTransaction, chalkLeeImageRole, chalkLeePairCandidates, chalkLeePictureParagraph, findChalkLeeImage, type ChalkLeeImageDrop } from "./imageLayout";
import type { ChalkLeeImageResizeHandle } from "./imageResize";
import { chalkLeeElementScale } from "./viewport";

type ImageGestureClass = "chalklee-image-dragging" | `chalklee-image-resizing-${ChalkLeeImageResizeHandle}`;
type Box = { left: number; top: number; width: number; height: number };
export type ChalkLeeImageDropPreview = { drop: ChalkLeeImageDrop; hint: { kind: "line" | "caret" | "box"; box: Box; label?: string } };

/** Keep the cursor across controls under the pointer while a gesture is active. */
export function showChalkLeeImageGestureCursor(ownerDocument: Document, gesture: ImageGestureClass, cursor: "grabbing" | "nwse-resize" | "nesw-resize") {
  const selector = `body.${gesture}`;
  const style = ownerDocument.createElement("style");
  style.textContent = `${selector}, ${selector} * { cursor: ${cursor} !important; user-select: none !important; }`;
  // Install the all-elements rule only for the active gesture.
  ownerDocument.head.append(style);
  ownerDocument.body.classList.add(gesture);
  return () => {
    ownerDocument.body.classList.remove(gesture);
    style.remove();
  };
}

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

/** Where a picture lands if released at (x, y), with the hint that shows exactly that place.
 * A picture line goes between blocks, beside a wide text block's right third (wrapping), or
 * beside another picture (a row or a cross-question pair). A picture in running text moves
 * between characters. */
export function locateChalkLeeImageDrop(view: EditorView, state: EditorState, id: string, x: number, y: number, size: { width: number; height: number }): ChalkLeeImageDropPreview | null {
  const source = findChalkLeeImage(state.doc, id);
  const bounds = view.dom.getBoundingClientRect();
  if (!source || x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
  const role = chalkLeeImageRole(state.doc, source.pos);
  const valid = (drop: ChalkLeeImageDrop) => chalkLeeDropImageTransaction(state, id, drop) ? drop : null;
  // Columns are measured one at a time; pairs across questions are not shown in columns.
  const columns = Math.max(1, Number(view.dom.closest<HTMLElement>(".chalklee-paper")?.dataset.columnCount) || 1);
  // A picture that lands next to unformatted pictures is shown in their row: point at its place there.
  const atLine = (drop: ChalkLeeImageDrop, box: Box): ChalkLeeImageDropPreview => {
    const tr = chalkLeeDropImageTransaction(state, id, drop);
    const row = tr && chalkLeeAutomaticRowOf(tr.doc, id);
    const index = row ? row.images.findIndex(item => item.node.attrs.id === id) : -1;
    const beside = row ? row.images[index - 1] ?? row.images[index + 1] : null;
    const r = beside && shownImage(view, String(beside.node.attrs.id));
    if (!r) return { drop, hint: { kind: "line", box } };
    return { drop, hint: { kind: "caret", box: { left: index > 0 ? r.right + 4 : r.left - 6, top: r.top, width: 2, height: r.height } } };
  };
  const target = view.dom.ownerDocument.elementFromPoint(x, y);
  const over = target?.closest<HTMLElement>("[data-chalklee-image]");
  if (over?.dataset.nodeId === id) return null;
  const otherId = over?.dataset.nodeId;
  const other = otherId ? findChalkLeeImage(state.doc, otherId) : null;
  if (over && other && role !== "text") {
    const r = over.getBoundingClientRect();
    // The sides of another picture join it; its centre remains an ordinary line target.
    if (Math.abs(x - (r.left + r.width / 2)) > r.width * .2) {
      const candidates = columns > 1 ? [] : chalkLeePairCandidates(state.doc);
      const a = candidates.find(i => i.node.attrs.id === id), b = candidates.find(i => i.node.attrs.id === otherId);
      if (a && b && Math.abs(a.index - b.index) === 1) return { drop: { kind: "pair", with: otherId! }, hint: { kind: "box", box: r, label: "并排放置" } };
      if (target?.closest("[data-automatic-image-row]")) {
        const drop = valid({ kind: "line", pos: x > r.left + r.width / 2 ? other.pos + other.node.nodeSize : other.pos });
        const preview = drop && atLine(drop, r);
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
    const r = automatic.getBoundingClientRect(), before = y < r.top + r.height / 2;
    const inset = (parseFloat(getComputedStyle(automatic).paddingLeft) || 0) * chalkLeeElementScale(automatic);
    const drop = valid({ kind: "line", pos: Number(before ? automatic.dataset.rowFrom : automatic.dataset.rowTo) });
    return drop ? atLine(drop, { left: r.left + inset, top: (before ? r.top - 4 : r.bottom + 4) - 1, width: r.width - inset, height: 2 }) : null;
  }
  const $source = state.doc.resolve(source.pos);
  const own = role === "figure" ? [$source.before(), $source.after()] : role === "block" ? [source.pos, source.pos + source.node.nodeSize] : [];
  let line = lineAt(view, state.doc, x, y);
  while (line) {
    const rect = shownRect(view, line.pos);
    if (rect) {
      if (line.node.isTextblock && line.node.textContent.trim() && !chalkLeePictureParagraph(line.node) && rect.width >= bounds.width / columns * .5) {
        const side = x >= rect.left + rect.width * .62 ? "right" : x <= rect.left + rect.width * .38 && source.node.attrs.layout === "wrap-left" ? "left" : null;
        const drop = side && valid({ kind: "wrap", pos: line.pos, side });
        if (drop) {
          const column = textColumn(view, line, rect);
          const width = Math.min(size.width, (column.right - column.left) * .55), height = size.width > 0 ? size.height * width / size.width : size.height;
          return { drop, hint: { kind: "box", box: { left: side === "right" ? column.right - width : column.left, top: rect.top, width, height } } };
        }
        // Already wrapped beside this text on that side.
        if (side && source.node.attrs.layout === `wrap-${side}` && own[1] === line.pos) return null;
      }
      const { first, split } = fragments(view, line, rect);
      // A block split across columns: its first piece's upper half is before it, the rest after it.
      const before = (!split || (x >= first.left && x <= first.right && y >= first.top && y <= first.bottom)) && y < first.top + first.height / 2;
      const pos = before ? line.pos : line.pos + line.node.nodeSize;
      const drop = valid({ kind: "line", pos });
      if (drop) return atLine(drop, boundaryBox(view, state.doc, line, before, rect));
      // Right next to where it already is: nothing to move.
      if (own.includes(pos)) return null;
    }
    const $line = state.doc.resolve(line.pos);
    if ($line.depth === 0) break;
    line = { pos: $line.before(), node: $line.parent };
  }
  return null;
}

/** Pointer dragging keeps the editor selection and asset identity intact. */
export function useChalkLeeImageDrag(editor: Editor, id: string) {
  const cleanupRef = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => () => cleanupRef.current?.(), []);
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !editor.isEditable || cleanupRef.current) return;
    if (!findChalkLeeImage(editor.state.doc, id)) return;
    event.preventDefault(); event.stopPropagation();
    const handle = event.currentTarget;
    const ownerDocument = handle.ownerDocument;
    const startX = event.clientX, startY = event.clientY, pointerId = event.pointerId;
    const controller = new AbortController();
    let started = false, scrollFrame = 0;
    let restoreCursor: (() => void) | undefined;
    let last = { x: startX, y: startY };
    const figure = typeof handle.closest === "function" ? handle.closest<HTMLElement>("[data-chalklee-image]") : null;
    const picture = figure?.querySelector<HTMLImageElement>("img") ?? null;
    const shown = picture?.getBoundingClientRect();
    const size = shown && shown.width > 0 && shown.height > 0 ? { width: shown.width, height: shown.height } : { width: 120, height: 90 };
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
    const locate = () => editor.isDestroyed ? null : locateChalkLeeImageDrop(editor.view, editor.state, id, last.x, last.y, size);
    // The question a picture will land in shows its frame, so a line on the border between two questions is never ambiguous.
    let framed: HTMLElement | null = null;
    const frame = (preview: ChalkLeeImageDropPreview | null) => {
      const drop = preview?.drop;
      const pos = !drop || drop.kind === "pair" ? null : drop.kind === "beside" ? findChalkLeeImage(editor.state.doc, drop.with)?.pos ?? null : drop.pos;
      const next = pos == null ? null : questionElement(editor.view, editor.state.doc, pos);
      if (next !== framed) framed?.classList.remove("is-image-drop-target");
      framed = next;
      framed?.classList.add("is-image-drop-target");
    };
    const update = () => {
      moveGhost();
      const preview = locate();
      frame(preview);
      if (!preview) { hint.style.display = "none"; return; }
      const { kind, box, label } = preview.hint;
      hint.dataset.kind = kind;
      hint.textContent = label ?? "";
      Object.assign(hint.style, { display: "block", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    };
    const scroll = () => {
      if (scroller && started) {
        const r = scroller.getBoundingClientRect();
        const dy = last.y < r.top + 45 ? -10 : last.y > r.bottom - 45 ? 10 : 0;
        if (dy) { scroller.scrollTop += dy; update(); }
      }
      scrollFrame = requestAnimationFrame(scroll);
    };
    const finish = (save: boolean) => {
      // Decide before the toolbar comes back under the pointer.
      const preview = save && started ? locate() : null;
      controller.abort(); cancelAnimationFrame(scrollFrame); hint.remove(); ghost.remove(); frame(null);
      figure?.classList.remove("is-drag-source");
      cleanupRef.current = null;
      restoreCursor?.();
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      if (save && started && !editor.isDestroyed) {
        const tr = preview ? chalkLeeDropImageTransaction(editor.state, id, preview.drop) : null;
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
        restoreCursor = showChalkLeeImageGestureCursor(ownerDocument, "chalklee-image-dragging", "grabbing");
        scrollFrame = requestAnimationFrame(scroll);
      }
      next.preventDefault(); last = { x: next.clientX, y: next.clientY }; update();
    }, { signal: controller.signal, passive: false, capture: true });
    window.addEventListener("pointerup", next => { if (next.pointerId === pointerId) finish(true); }, { signal: controller.signal, capture: true });
    window.addEventListener("pointercancel", () => finish(false), { signal: controller.signal });
    handle.addEventListener("lostpointercapture", () => finish(false), { signal: controller.signal });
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
