import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useEffect, useRef, type PointerEvent } from "react";
import { chalkLeeDropImageTransaction, chalkLeeImageRole, chalkLeePairCandidates, chalkLeePictureParagraph, findChalkLeeImage, type ChalkLeeImageDrop } from "./imageLayout";
import type { ChalkLeeImageResizeHandle } from "./imageResize";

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

function shownRect(view: EditorView, pos: number) {
  const dom = view.nodeDOM(pos) as HTMLElement | null;
  const rect = dom && typeof dom.getBoundingClientRect === "function" ? dom.getBoundingClientRect() : null;
  return rect && (rect.width > 0 || rect.height > 0) ? rect : null;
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

/** The line at a block boundary, as wide as the block beside it: halfway into a narrow gap,
 * and close to the block across a wide one such as the end of a page. */
function boundaryBox(view: EditorView, doc: PMNode, line: { pos: number; node: PMNode }, before: boolean, rect: DOMRect): Box {
  const $edge = doc.resolve(before ? line.pos : line.pos + line.node.nodeSize);
  const neighbour = before ? $edge.nodeBefore : $edge.nodeAfter;
  const other = neighbour ? shownRect(view, before ? $edge.pos - neighbour.nodeSize : $edge.pos) : null;
  const gap = other ? Math.max(0, before ? rect.top - other.bottom : other.top - rect.bottom) : 0;
  const offset = Math.min(gap / 2, 6);
  const y = before ? rect.top - offset : rect.bottom + offset;
  return { left: rect.left, top: y - 1, width: rect.width, height: 2 };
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
  const over = view.dom.ownerDocument.elementFromPoint(x, y)?.closest<HTMLElement>("[data-chalklee-image]");
  if (over?.dataset.nodeId === id) return null;
  const otherId = over?.dataset.nodeId;
  const other = otherId ? findChalkLeeImage(state.doc, otherId) : null;
  if (over && other && role !== "text") {
    const r = over.getBoundingClientRect();
    // The sides of another picture join it; its centre remains an ordinary line target.
    if (Math.abs(x - (r.left + r.width / 2)) > r.width * .2) {
      const candidates = chalkLeePairCandidates(state.doc);
      const a = candidates.find(i => i.node.attrs.id === id), b = candidates.find(i => i.node.attrs.id === otherId);
      if (a && b && Math.abs(a.index - b.index) === 1) return { drop: { kind: "pair", with: otherId! }, hint: { kind: "box", box: r, label: "并排放置" } };
      // A row stays within one question; side by side across questions is a pair, which keeps each picture in its own question.
      const otherRole = chalkLeeImageRole(state.doc, other.pos);
      const after = x > r.left + r.width / 2;
      const drop = (otherRole === "figure" || otherRole === "row") && questionOf(state.doc, other.pos) === questionOf(state.doc, source.pos)
        ? valid({ kind: "inline", pos: after ? other.pos + other.node.nodeSize : other.pos }) : null;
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
  const $source = state.doc.resolve(source.pos);
  const own = role === "figure" ? [$source.before(), $source.after()] : role === "block" ? [source.pos, source.pos + source.node.nodeSize] : [];
  let line = lineAt(view, state.doc, x, y);
  while (line) {
    const rect = shownRect(view, line.pos);
    if (rect) {
      if (line.node.isTextblock && line.node.textContent.trim() && !chalkLeePictureParagraph(line.node) && rect.width >= bounds.width * .5) {
        const side = x >= rect.left + rect.width * .62 ? "right" : x <= rect.left + rect.width * .38 && source.node.attrs.layout === "wrap-left" ? "left" : null;
        const drop = side && valid({ kind: "wrap", pos: line.pos, side });
        if (drop) {
          const width = Math.min(size.width, rect.width * .55), height = size.width > 0 ? size.height * width / size.width : size.height;
          return { drop, hint: { kind: "box", box: { left: side === "right" ? rect.right - width : rect.left, top: rect.top, width, height } } };
        }
        // Already wrapped beside this text on that side.
        if (side && source.node.attrs.layout === `wrap-${side}` && own[1] === line.pos) return null;
      }
      const before = y < rect.top + rect.height / 2;
      const pos = before ? line.pos : line.pos + line.node.nodeSize;
      const drop = valid({ kind: "line", pos });
      if (drop) return { drop, hint: { kind: "line", box: boundaryBox(view, state.doc, line, before, rect) } };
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
    let started = false, frame = 0;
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
    const update = () => {
      moveGhost();
      const preview = locate();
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
      frame = requestAnimationFrame(scroll);
    };
    const finish = (save: boolean) => {
      // Decide before the toolbar comes back under the pointer.
      const preview = save && started ? locate() : null;
      controller.abort(); cancelAnimationFrame(frame); hint.remove(); ghost.remove();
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
        frame = requestAnimationFrame(scroll);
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
