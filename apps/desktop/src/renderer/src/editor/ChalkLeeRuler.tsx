import type { Editor } from "@tiptap/core";
import type { ChalkLeeTabStop } from "@chalklee/format";
import { CellSelection } from "@tiptap/pm/tables";
import { NodeSelection } from "@tiptap/pm/state";
import { AlignCenter, AlignLeft, AlignRight, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { lineTabStops, usesTabStops } from "../../../shared/document/tabStops";
import { AppContextMenu } from "../ui/AppContextMenu";
import { chalkLeeTakesFirstLineIndent } from "./firstLineIndent";
import {
  CHALKLEE_TAB_STOP_ALIGNMENTS, chalkLeeRulerAttributes, chalkLeeRulerDrag, chalkLeeRulerLabel, chalkLeeRulerReset, chalkLeeRulerTabLabel, chalkLeeRulerTabStop, chalkLeeRulerTransaction,
  dispatchChalkLeeRulerChange, type ChalkLeeRulerDefaults, type ChalkLeeRulerGeometry, type ChalkLeeRulerMarker, type ChalkLeeRulerPositions
} from "./ruler";
import { CHALKLEE_MAX_TAB_STOPS, chalkLeeParagraphPart, chalkLeeTabStops, chalkLeeTabStopsTransaction, type ChalkLeeTabStopChange } from "./tabStops";
import { chalkLeeElementScale } from "./viewport";

/** The paragraph at the caret, as the ruler shows it. Everything is in client pixels. */
type Line = {
  geometry: ChalkLeeRulerGeometry;
  defaults: ChalkLeeRulerDefaults;
  /** Whether it can have a first line of its own: not a list item, a centred line or one after a question's number. */
  opening: boolean;
  canAddStop: boolean;
  stops: ChalkLeeTabStop[];
};
/** The ruler over the paper: its edges, the words' edges and, with the caret in a paragraph, that paragraph's. */
type Shown = { left: number; paperLeft: number; paperRight: number; textLeft: number; textRight: number; charPx: number; line: Line | null };

type Held = { pointer: number; line: Line; moved: boolean; startX: number };
type Drag = Held & ({ marker: ChalkLeeRulerMarker; next: ChalkLeeRulerPositions }
  /** `at` is the stop taken hold of, absent for one being put in; `stop` is null while it is dragged off the ruler. */
  | { marker: "tab"; at?: number; align?: ChalkLeeTabStop["align"]; stop: ChalkLeeTabStop | null });

const MARKERS: readonly ChalkLeeRulerMarker[] = ["first", "hanging", "indent", "right"];
const ALIGN_ICONS = { left: AlignLeft, center: AlignCenter, right: AlignRight };
/** This far above or below the ruler, a tab stop is let go of. */
const OFF_RULER_PX = 14;
const TAB_HINT = "按 Tab 对齐到这里";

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

function measureLine(editor: Editor, scale: number, $head = editor.state.selection.$head): Line | null {
  const { state, view } = editor, { selection } = state;
  if (!editor.isEditable || selection instanceof CellSelection || selection instanceof NodeSelection && (selection.node.isBlock || selection.node.type.name === "imageInline")) return null;
  const node = $head.parent;
  if (!["paragraph", "heading"].includes(node.type.name)) return null;
  // Options line up in their own grid under their letters; their indents are not the teacher's to drag.
  for (let depth = $head.depth - 1; depth > 0; depth--) if ($head.node(depth).type.name === "option") return null;
  const element = view.nodeDOM($head.before());
  if (!(element instanceof HTMLElement)) return null;
  // Continued in the next column or not, the part the caret is in is the one it lies over.
  const parts = element.getClientRects();
  if (!parts.length) return null;
  const caret = parts.length > 1 ? view.coordsAtPos($head.pos) : null;
  const part = caret ? chalkLeeParagraphPart(element, caret.left, (caret.top + caret.bottom) / 2) ?? parts[0] : parts[0];
  const style = getComputedStyle(element);
  const px = (value: string) => (parseFloat(value) || 0) * scale;
  const zeroLeft = part.left + px(style.borderLeftWidth), zeroRight = part.right - px(style.borderRightWidth);
  const left = zeroLeft + px(style.paddingLeft), first = left + px(style.textIndent), right = zeroRight - px(style.paddingRight);
  // A number hanging before the first line moves with it, and stays inside the edge.
  const before = getComputedStyle(element, "::before"), hang = before.content === "none" ? 0 : Math.max(0, -px(before.marginLeft));
  const beside = hang ? zeroLeft + hang : numberBeside(element);
  const attrs = node.attrs, pxPerPt = 96 / 72 * scale;
  // Characters are those the line opens with, as its first-line indent counts them.
  const written = Number(node.firstChild?.marks.find(mark => mark.type.name === "textStyle")?.attrs.fontSizePt);
  const stops = chalkLeeTabStops(attrs.tabStops);
  return {
    geometry: { zeroLeft, zeroRight, left, first, right, minLeft: beside ?? zeroLeft, charPx: written > 0 ? written * pxPerPt : px(style.fontSize) || 14 * scale, pxPerPt },
    // Where an indent the paragraph leaves to the document sits, so a drag can come back to it.
    defaults: {
      ...(attrs.indentLeftPt == null ? { left } : {}),
      ...(attrs.firstLineIndentPt == null && attrs.indentLeftPt == null ? { first } : {}),
      ...(attrs.indentRightPt == null ? { right } : {})
    },
    opening: usesTabStops(style.textAlign) && chalkLeeTakesFirstLineIndent(state, { node, position: $head.before() }),
    canAddStop: usesTabStops(style.textAlign) && stops.length < CHALKLEE_MAX_TAB_STOPS,
    stops: lineTabStops(stops, style.textAlign, (right - zeroLeft) / pxPerPt)
  };
}

function measure(editor: Editor, ruler: HTMLElement, paper: HTMLElement | null): Shown | null {
  if (editor.isDestroyed || !paper) return null;
  const sheet = paper.getBoundingClientRect(), scale = chalkLeeElementScale(paper), content = editor.view.dom.getBoundingClientRect();
  const line = measureLine(editor, scale);
  return {
    left: ruler.getBoundingClientRect().left, paperLeft: sheet.left, paperRight: sheet.right, textLeft: content.left, textRight: content.right,
    charPx: line?.geometry.charPx ?? (parseFloat(getComputedStyle(editor.view.dom).fontSize) || 14) * scale, line
  };
}

const same = (a: Shown | null, b: Shown | null) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The ruler above the paper, with the indents and tab stops of the paragraph the caret is in. It has a strip of its
 * own that is there for as long as 标尺 is on, so it neither covers the paper nor comes and goes with the caret. A
 * marker is dragged by half characters, with a line down the page where the text will start, and a double click puts
 * its indent back to the document's own. A click on the ruler puts a tab stop in; one there is dragged along, dragged
 * off to take it away, or clicked to choose how the text lines up with it. Each is one undo step and changes the
 * selected paragraphs together, as the indent buttons do.
 */
export function ChalkLeeRuler({ editor, active, paperRef }: { editor: Editor; active: boolean; paperRef: RefObject<HTMLElement | null> }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setDrag = (next: Drag | null) => { dragRef.current = next; setDragState(next); };
  const [hovered, setHovered] = useState<ChalkLeeRulerMarker | number | null>(null);
  /** The stop just put in, told how it is used for a moment. */
  const [added, setAdded] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; stop: ChalkLeeTabStop } | null>(null);

  useEffect(() => {
    const ruler = rootRef.current, shell = ruler?.nextElementSibling, paper = paperRef.current;
    if (!ruler || !active) return;
    let frame = 0, scrolled = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (dragRef.current) return;
        const next = measure(editor, ruler, paperRef.current);
        setShown(current => same(current, next) ? current : next);
      });
    };
    // Up and down the paper nothing on the ruler moves.
    const scroll = (event: Event) => {
      const at = (event.target as Element).scrollLeft ?? 0;
      if (at !== scrolled) { scrolled = at; update(); }
    };
    const resize = new ResizeObserver(update);
    resize.observe(ruler);
    if (paper) resize.observe(paper);
    for (const event of ["transaction", "focus"] as const) editor.on(event, update);
    paper?.addEventListener("chalklee:viewport-change", update);
    paper?.addEventListener("chalklee:pagination-change", update);
    shell?.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      for (const event of ["transaction", "focus"] as const) editor.off(event, update);
      paper?.removeEventListener("chalklee:viewport-change", update);
      paper?.removeEventListener("chalklee:pagination-change", update);
      shell?.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", update);
    };
  }, [editor, active, paperRef]);

  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setDrag(null);
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [dragging]);
  useEffect(() => {
    if (added === null) return;
    const timer = window.setTimeout(() => setAdded(null), 3000);
    return () => window.clearTimeout(timer);
  }, [added]);

  const dispatch = (transaction: ReturnType<typeof chalkLeeRulerTransaction>) => {
    if (editor.isDestroyed) return;
    dispatchChalkLeeRulerChange(editor.view, transaction);
    editor.view.focus();
  };
  const setIndent = (attributes: ReturnType<typeof chalkLeeRulerReset>) => {
    const { state } = editor, scale = chalkLeeElementScale(editor.view.dom);
    dispatch(chalkLeeRulerTransaction(state, attributes, position => measureLine(editor, scale, state.doc.resolve(position + 1))?.geometry));
  };
  const setTab = (change: ChalkLeeTabStopChange) => dispatch(chalkLeeTabStopsTransaction(editor.state, change));

  const move = (event: React.PointerEvent) => {
    const current = dragRef.current;
    if (!current || current.pointer !== event.pointerId) return;
    const dx = event.clientX - current.startX;
    const moved = current.moved || Math.abs(dx) > Math.min(2, current.line.geometry.charPx / 4);
    if (current.marker !== "tab") {
      const { geometry, defaults } = current.line;
      const start = geometry[current.marker === "first" || current.marker === "right" ? current.marker : "left"];
      if (moved) setDrag({ ...current, moved, next: chalkLeeRulerDrag(geometry, current.marker, start + dx, defaults) });
      return;
    }
    const ruler = rootRef.current!.getBoundingClientRect();
    const off = event.clientY < ruler.top - OFF_RULER_PX || event.clientY > ruler.bottom + OFF_RULER_PX;
    if (moved || off) setDrag({ ...current, moved: true, stop: off ? null : chalkLeeRulerTabStop(current.line.geometry, event.clientX, current.align) });
  };
  const release = (event: React.PointerEvent) => {
    const current = dragRef.current;
    if (!current || current.pointer !== event.pointerId) return;
    setDrag(null);
    setHovered(null);
    if (current.marker !== "tab") {
      // A click that did not move the marker changes nothing, as a double click's first clicks.
      if (current.moved) setIndent(chalkLeeRulerAttributes(current.line.geometry, current.marker, current.next, current.line.defaults));
    } else if (current.at !== undefined && !current.moved) {
      const stop = current.line.stops.find(item => item.positionPt === current.at);
      if (stop) setMenu({ x: current.line.geometry.zeroLeft + stop.positionPt * current.line.geometry.pxPerPt, y: rootRef.current!.getBoundingClientRect().bottom, stop });
    } else if (current.stop) {
      setTab({ at: current.at, to: current.stop });
      if (current.at === undefined) setAdded(current.stop.positionPt);
    } else if (current.at !== undefined) setTab({ at: current.at });
  };
  /** Takes the pointer on the marker itself; the mousedown that follows is what would move the caret, and is stopped. */
  const hold = (event: React.PointerEvent<HTMLElement>, line: Line): Held | null => {
    if (event.button !== 0) return null;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setAdded(null);
    return { pointer: event.pointerId, line, moved: false, startX: event.clientX };
  };
  const handlers = { onPointerMove: move, onPointerUp: release, onLostPointerCapture: () => { if (dragRef.current) setDrag(null); } };

  const line = drag?.line ?? shown?.line ?? null;
  const origin = shown?.left ?? 0;
  const positions = drag && drag.marker !== "tab" ? drag.next : line?.geometry;
  const at = (marker: ChalkLeeRulerMarker) => (marker === "first" ? positions!.first : marker === "right" ? positions!.right : positions!.left) - origin;
  const tabAt = (stop: ChalkLeeTabStop) => line!.geometry.zeroLeft + stop.positionPt * line!.geometry.pxPerPt - origin;
  // The stop being dragged stays the same element, in the same place among the others, or it would lose the pointer.
  const held = drag?.marker === "tab" ? drag : null;
  const stops = (line?.stops ?? []).map(stop => ({ key: stop.positionPt, stop: held?.at === stop.positionPt ? held.stop ?? stop : stop, held: held?.at === stop.positionPt }));
  if (held?.stop && held.at === undefined) stops.push({ key: -1, stop: held.stop, held: true });

  // What is held, pointed at or just put in says what it is and how far in, under the ruler.
  const told = (): { x: number; text: string } | null => {
    if (!line || !positions) return null;
    if (drag?.marker === "tab") return drag.stop ? { x: tabAt(drag.stop), text: chalkLeeRulerTabLabel(line.geometry, drag.stop) }
      : { x: tabAt({ positionPt: drag.at ?? 0 }), text: drag.at === undefined ? "松开不加制表位" : "松开去掉制表位" };
    if (drag) return { x: at(drag.marker), text: chalkLeeRulerLabel(line.geometry, drag.marker, drag.next) };
    if (menu) return null;
    const stop = line.stops.find(item => item.positionPt === (typeof hovered === "number" ? hovered : added));
    if (stop && (hovered === null || typeof hovered === "number")) return { x: tabAt(stop), text: `${chalkLeeRulerTabLabel(line.geometry, stop)}，${TAB_HINT}` };
    return typeof hovered === "string" && (line.opening || hovered === "indent" || hovered === "right") ? { x: at(hovered), text: chalkLeeRulerLabel(line.geometry, hovered, line.geometry) } : null;
  };
  const label = told();
  const guide = drag?.marker === "tab" ? drag.stop && tabAt(drag.stop) : drag ? at(drag.marker) : null;
  const range = line?.geometry ?? (shown ? { zeroLeft: shown.textLeft, zeroRight: shown.textRight } : null);

  return <>
    <div ref={rootRef} className="chalklee-ruler" data-idle={line ? undefined : "true"} onMouseDown={event => event.preventDefault()}>
      <div className="chalklee-ruler-track">
        {shown && range ? <>
          <span className="chalklee-ruler-paper" style={{ left: shown.paperLeft - origin, width: shown.paperRight - shown.paperLeft }} />
          <span className="chalklee-ruler-range" style={{ left: range.zeroLeft - origin, width: range.zeroRight - range.zeroLeft, ["--chalklee-ruler-char" as string]: `${line?.geometry.charPx ?? shown.charPx}px` }}
            title={line?.canAddStop && !drag ? `点一下加制表位，${TAB_HINT}` : undefined} data-tabs={line?.canAddStop || undefined}
            onPointerDown={event => {
              if (!line?.canAddStop) return;
              const stop = chalkLeeRulerTabStop(line.geometry, event.clientX), taken = stop && hold(event, line);
              if (taken) setDrag({ ...taken, marker: "tab", stop });
            }} {...handlers} />
        </> : null}
        {line && positions ? <>
          {stops.map(({ key, stop, held: dragged }) => <span key={key} className="chalklee-ruler-tab" data-align={stop.align ?? "left"}
            data-dragging={dragged || undefined} data-off={dragged && !held?.stop || undefined} style={{ left: tabAt(stop) }}
            onPointerEnter={() => setHovered(stop.positionPt)} onPointerLeave={() => setHovered(null)}
            onContextMenu={event => { event.preventDefault(); setMenu({ x: tabAt(stop) + origin, y: rootRef.current!.getBoundingClientRect().bottom, stop }); }}
            onPointerDown={event => {
              const taken = hold(event, line);
              if (taken) setDrag({ ...taken, marker: "tab", at: stop.positionPt, align: stop.align, stop });
            }} {...handlers} />)}
          {MARKERS.filter(marker => line.opening || marker === "indent" || marker === "right").map(marker => <span key={marker} className="chalklee-ruler-marker" data-marker={marker}
            data-dragging={drag?.marker === marker || undefined} style={{ left: at(marker) }}
            onPointerEnter={() => setHovered(marker)} onPointerLeave={() => setHovered(null)}
            onPointerDown={event => {
              const taken = hold(event, line), { left, first, right } = line.geometry;
              if (taken) setDrag({ ...taken, marker, next: { left, first, right } });
            }} {...handlers}
            onDoubleClick={event => { event.preventDefault(); setIndent(chalkLeeRulerReset(marker)); }} />)}
        </> : null}
      </div>
      {guide !== null ? <div className="chalklee-ruler-guide" aria-hidden="true" style={{ left: guide, height: rootRef.current?.nextElementSibling?.clientHeight }} /> : null}
      {label ? <div className="chalklee-ruler-value" role="status" style={{ left: Math.min(label.x, (rootRef.current?.clientWidth ?? Infinity) - 200) }}>{label.text}</div> : null}
    </div>
    {menu ? <AppContextMenu x={menu.x} y={menu.y} label="制表位" onClose={() => { setMenu(null); editor.view.focus(); }} items={[
      ...CHALKLEE_TAB_STOP_ALIGNMENTS.map(({ align, label }) => {
        const Icon = ALIGN_ICONS[align ?? "left"];
        return { value: align ?? "left", label, icon: <Icon size={14} />, checked: menu.stop.align === align,
          onSelect: () => setTab({ at: menu.stop.positionPt, to: { positionPt: menu.stop.positionPt, ...align ? { align } : {} } }) };
      }),
      { value: "remove", label: "去掉制表位", icon: <Trash2 size={14} />, separatorBefore: true, onSelect: () => setTab({ at: menu.stop.positionPt }) }
    ]} /> : null}
  </>;
}
