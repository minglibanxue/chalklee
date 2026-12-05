import type { Editor } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  chalkLeeIndentRulerTransaction, chalkLeeRulerAttributes, chalkLeeRulerDrag, chalkLeeRulerLabel, chalkLeeRulerReset,
  type ChalkLeeRulerDefaults, type ChalkLeeRulerGeometry, type ChalkLeeRulerMarker, type ChalkLeeRulerPositions
} from "./indentRuler";

/** The paragraph at the caret on the ruler, with the paper it is on, in client pixels. */
type Shown = { geometry: ChalkLeeRulerGeometry; defaults: ChalkLeeRulerDefaults; paperLeft: number; paperRight: number; shellLeft: number };
type Drag = { marker: ChalkLeeRulerMarker; pointer: number; shown: Shown; next: ChalkLeeRulerPositions };

const MARKERS: Array<{ marker: ChalkLeeRulerMarker; label: string }> = [
  { marker: "first", label: "首行缩进" },
  { marker: "hanging", label: "悬挂缩进" },
  { marker: "indent", label: "左缩进" },
  { marker: "right", label: "右缩进" }
];

/** A question's number printed beside this paragraph's first line, which its text must stay clear of. */
function numberBeside(element: HTMLElement): number | null {
  const question = element.closest<HTMLElement>(".chalklee-question-object");
  if (!question || element.previousElementSibling?.matches("p, h1, h2, h3, h4, h5, h6")) return null;
  const number = [...question.querySelectorAll<HTMLElement>("[data-chalklee-question-number]")]
    .find(candidate => candidate.closest(".chalklee-question-object") === question)?.getBoundingClientRect();
  if (!number?.width) return null;
  const line = element.getBoundingClientRect();
  return number.bottom > line.top && number.top < line.top + (parseFloat(getComputedStyle(element).lineHeight) || 20) ? number.right : null;
}

function measure(editor: Editor, shell: HTMLElement, paper: HTMLElement | null): Shown | null {
  if (editor.isDestroyed || !editor.isEditable || !paper || !editor.view.hasFocus()) return null;
  const { selection } = editor.state;
  if (!(selection instanceof TextSelection)) return null;
  const $head = selection.$head;
  if (!["paragraph", "heading"].includes($head.parent.type.name)) return null;
  // Options line up in their own grid under their letters; their indents are not the teacher's to drag.
  for (let depth = $head.depth - 1; depth > 0; depth--) if ($head.node(depth).type.name === "option") return null;
  const element = editor.view.nodeDOM($head.before());
  if (!(element instanceof HTMLElement) || !element.getClientRects().length) return null;
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const scale = element.offsetWidth ? rect.width / element.offsetWidth : 1;
  const px = (value: string) => (parseFloat(value) || 0) * scale;
  const zeroLeft = rect.left + px(style.borderLeftWidth), zeroRight = rect.right - px(style.borderRightWidth);
  const left = zeroLeft + px(style.paddingLeft);
  const first = left + px(style.textIndent);
  const right = zeroRight - px(style.paddingRight);
  const beside = numberBeside(element);
  const attrs = $head.parent.attrs;
  const paperRect = paper.getBoundingClientRect(), shellRect = shell.getBoundingClientRect();
  return {
    geometry: { zeroLeft, zeroRight, left, first, right, minLeft: beside === null ? zeroLeft : Math.min(left, first, beside), charPx: px(style.fontSize) || 14, pxPerPt: 96 / 72 * scale },
    // Where an indent the paragraph leaves to the document sits, so a drag can come back to it.
    defaults: {
      ...(attrs.indentLeftPt == null ? { left } : {}),
      ...(attrs.firstLineIndentPt == null && attrs.indentLeftPt == null ? { first } : {}),
      ...(attrs.indentRightPt == null ? { right } : {})
    },
    paperLeft: paperRect.left, paperRight: paperRect.right, shellLeft: shellRect.left
  };
}

const same = (a: Shown | null, b: Shown | null) => JSON.stringify(a) === JSON.stringify(b);

const scrollMarginKey = new PluginKey("chalkLeeIndentRulerScrollMargin");
/** The caret scrolled into view stops below the ruler rather than under it. */
const scrollMarginPlugin = () => new Plugin({ key: scrollMarginKey, props: { scrollMargin: { top: 36, right: 5, bottom: 5, left: 5 } } });

/**
 * A ruler over the paper while the caret is in a paragraph or heading, with Word's indent markers for it: drag
 * the first-line, hanging, left or right marker by half characters, a guide line down the page showing where
 * the text will start; a double click puts that indent back to the document's own. One drag is one undo step,
 * and selected paragraphs change together, as with the indent buttons.
 */
export function ChalkLeeIndentRuler({ editor, active, paperRef }: { editor: Editor; active: boolean; paperRef: RefObject<HTMLElement | null> }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  useEffect(() => {
    editor.registerPlugin(scrollMarginPlugin());
    return () => { if (!editor.isDestroyed) editor.unregisterPlugin(scrollMarginKey); };
  }, [editor]);

  useEffect(() => {
    const shell = rootRef.current?.parentElement;
    if (!shell || !active) { setShown(null); return; }
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (dragRef.current) return;
        const next = measure(editor, shell, paperRef.current);
        setShown(current => same(current, next) ? current : next);
      });
    };
    const resize = new ResizeObserver(update);
    resize.observe(shell);
    if (paperRef.current) resize.observe(paperRef.current);
    editor.on("transaction", update);
    editor.on("focus", update);
    editor.on("blur", update);
    shell.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      editor.off("transaction", update);
      editor.off("focus", update);
      editor.off("blur", update);
      shell.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [editor, active, paperRef]);

  useEffect(() => {
    if (!drag) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setDrag(null);
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [drag]);

  const apply = (attributes: ReturnType<typeof chalkLeeRulerReset>) => {
    if (editor.isDestroyed) return;
    const transaction = chalkLeeIndentRulerTransaction(editor.state, attributes);
    if (transaction.docChanged) editor.view.dispatch(transaction);
  };

  const view = drag?.shown ?? shown;
  const positions = drag?.next ?? view?.geometry;
  const at = (marker: ChalkLeeRulerMarker) => marker === "first" ? positions!.first : marker === "right" ? positions!.right : positions!.left;

  return <>
    <div ref={rootRef} className="chalklee-indent-ruler" aria-hidden="true"
      style={view ? { left: view.paperLeft - view.shellLeft, width: view.paperRight - view.paperLeft } : { display: "none" }}
      // The caret and the selection stay in the paper.
      onMouseDown={event => event.preventDefault()}>
      {view && positions ? <>
        <span className="chalklee-indent-ruler-range" style={{
          left: view.geometry.zeroLeft - view.paperLeft,
          width: view.geometry.zeroRight - view.geometry.zeroLeft,
          ["--chalklee-ruler-char" as string]: `${view.geometry.charPx}px`
        }} />
        {MARKERS.map(({ marker, label }) => (
          <span key={marker} className="chalklee-indent-ruler-marker" data-marker={marker} title={label}
            data-dragging={drag?.marker === marker ? "true" : undefined}
            style={{ left: at(marker) - view.paperLeft }}
            onPointerDown={event => {
              // Not prevented here: the ruler's mousedown that follows is, which keeps the caret in the paper.
              if (event.button !== 0 || !shown) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              const { left, first, right } = shown.geometry;
              setDrag({ marker, pointer: event.pointerId, shown, next: { left, first, right } });
            }}
            onPointerMove={event => {
              const current = dragRef.current;
              if (!current || current.pointer !== event.pointerId) return;
              const next = chalkLeeRulerDrag(current.shown.geometry, current.marker, event.clientX, current.shown.defaults);
              if (next.left !== current.next.left || next.first !== current.next.first || next.right !== current.next.right) setDrag({ ...current, next });
            }}
            onPointerUp={event => {
              const current = dragRef.current;
              if (!current || current.pointer !== event.pointerId) return;
              setDrag(null);
              // A click that did not move the marker changes nothing, as a double click's first clicks.
              const { left, first, right } = current.shown.geometry;
              if (current.next.left === left && current.next.first === first && current.next.right === right) return;
              apply(chalkLeeRulerAttributes(current.shown.geometry, current.marker, current.next, current.shown.defaults));
            }}
            onLostPointerCapture={() => setDrag(null)}
            onDoubleClick={event => { event.preventDefault(); apply(chalkLeeRulerReset(marker)); }} />
        ))}
      </> : null}
    </div>
    {drag ? <>
      <div className="chalklee-indent-ruler-guide" aria-hidden="true" style={{ left: at(drag.marker) - drag.shown.shellLeft }} />
      <div className="chalklee-indent-ruler-value" role="status" style={{ left: at(drag.marker) - drag.shown.shellLeft }}>
        {chalkLeeRulerLabel(drag.shown.geometry, drag.marker, drag.next)}
      </div>
    </> : null}
  </>;
}
