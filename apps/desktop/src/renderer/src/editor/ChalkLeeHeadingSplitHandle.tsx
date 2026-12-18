import type { Editor } from "@tiptap/core";
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  chalkLeeHeadingLevelDrawsNumberApart, chalkLeeHeadingNumberPart, chalkLeeHeadingTextOffset, chalkLeeShowHeadingSplit
} from "./headingNumberSplit";

type Place = { left: number; top: number; height: number };

/**
 * In 排版, on the heading picked where its level's look draws its number apart: the edge between its two parts, or the
 * start of its words while it is one. Dragged along the words, it moves the split, the paper showing it as it goes.
 */
export function ChalkLeeHeadingSplitHandle({ editor, at }: { editor: Editor; at: number }) {
  const [place, setPlace] = useState<Place | null>(null);
  const dragRef = useRef<{ length: number; middle: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const heading = editor.isDestroyed ? null : editor.state.doc.nodeAt(at);
      const dom = heading ? editor.view.nodeDOM(at) : null;
      const css = (editor.state.doc.attrs.runtimeDesign as { css?: string } | null)?.css;
      if (heading?.type.name !== "heading" || !(dom instanceof HTMLElement) || !heading.textContent.trim()
        || !chalkLeeHeadingLevelDrawsNumberApart(css, Number(heading.attrs.level))) { setPlace(null); return; }
      const line = editor.view.coordsAtPos(at + 1);
      const parts = dom.querySelectorAll<HTMLElement>("[data-chalklee-heading-number]");
      if (!parts.length) { setPlace({ left: line.left, top: line.top, height: line.bottom - line.top }); return; }
      const first = parts[0].getBoundingClientRect(), last = parts[parts.length - 1].getBoundingClientRect();
      const top = Math.min(first.top, line.top);
      setPlace({ left: last.right, top, height: Math.max(last.bottom, line.bottom) - top });
    };
    measure();
    editor.on("transaction", measure);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      editor.off("transaction", measure);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      if (dragRef.current && !editor.isDestroyed) chalkLeeShowHeadingSplit(editor.view, null);
    };
  }, [editor, at]);

  const down = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const heading = editor.state.doc.nodeAt(at);
    if (event.button !== 0 || !place || heading?.type.name !== "heading") return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { length: chalkLeeHeadingNumberPart(heading)?.to ?? 0, middle: place.top + place.height / 2 };
  };
  const move = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current, heading = editor.state.doc.nodeAt(at);
    if (!drag || heading?.type.name !== "heading") return;
    // The words under the pointer on the heading's first line, the start or the end where it is past them.
    const found = editor.view.posAtCoords({ left: event.clientX, top: drag.middle });
    const within = found ? Math.min(Math.max(found.pos, at + 1), at + heading.nodeSize - 1) : at + 1;
    const length = chalkLeeHeadingTextOffset(heading, within - at - 1);
    if (length === drag.length) return;
    drag.length = length;
    chalkLeeShowHeadingSplit(editor.view, { at, length });
  };
  const up = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || editor.isDestroyed) return;
    chalkLeeShowHeadingSplit(editor.view, null);
    const heading = editor.state.doc.nodeAt(at);
    if (heading?.type.name !== "heading") return;
    const before = chalkLeeHeadingNumberPart(heading), after = chalkLeeHeadingNumberPart(heading, drag.length);
    if (before?.from === after?.from && before?.to === after?.to) return;
    editor.view.dispatch(editor.state.tr.setNodeAttribute(at, "numberLength", after ? drag.length : 0));
  };

  return place ? createPortal(<span className="chalklee-split-handle" title="拖动调整分块" aria-hidden="true"
    style={{ left: place.left, top: place.top, height: place.height }}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onLostPointerCapture={up} />, document.body) : null;
}
