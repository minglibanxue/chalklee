import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { BookOpenText, BookX, ListPlus, MoreHorizontal, ShoppingBasket, SlidersHorizontal, Trash2 } from "lucide-react";
import type { ChalkLeeQuestionBasketBinding } from "./questionBasket";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { ChalkLeeObjectActions } from "./ChalkLeeObjectActions";
import { useChalkLeePropertiesToggle } from "./inspectorContext";
import { chalkLeeKnowledgeAt, chalkLeeKnowledgeBounds, chalkLeeKnowledgeSelection, chalkLeeSelectKnowledgeTransaction, type ChalkLeeKnowledgePiece } from "./knowledgePieces";
import { useChalkLeeSelectionMarginPlace } from "./selectionMarginPlace";

type Box = { top: number; left: number; width: number; height: number };
type Drawn = { id: string; frames: Box[]; whole: boolean } | null;
type Mark = { id: string; top: number; left: number } | null;

/** Room between the paper's text and the frame, as a question's editing frame has it. */
const FRAME_X = 10, FRAME_Y = 4;
/** How far into the left margin the pointer still counts as over a piece, as a question's handle strip does. */
const MARGIN = 48;

/**
 * The fragments a piece of knowledge shows as on the paper, in the paper's own unscaled pixels: one per page and column
 * it runs over, split where a page ends.
 */
function framesOf(editor: Editor, span: ChalkLeeKnowledgePiece, paper: HTMLElement, scale: number): Box[] {
  const { view, state } = editor;
  const bounds = chalkLeeKnowledgeBounds(state.doc, span);
  if (!bounds) return [];
  const parts: Array<{ top: number; bottom: number; left: number; right: number }> = [];
  let position = bounds.from;
  for (let at = span.from; at <= span.to; at++) {
    const dom = view.nodeDOM(position);
    position += state.doc.child(at).nodeSize;
    if (!(dom instanceof HTMLElement)) continue;
    for (const rect of Array.from(dom.getClientRects())) if (rect.height > 0 && rect.width > 0) parts.push({ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right });
  }
  if (!parts.length) return [];
  const first = parts[0].top, last = Math.max(...parts.map(part => part.bottom));
  const gaps = Array.from(view.dom.querySelectorAll<HTMLElement>(".chalklee-page-gap")).map(gap => gap.getBoundingClientRect())
    .filter(gap => gap.height > 0 && gap.bottom > first && gap.top < last);
  const across = (a: { left: number; right: number }, b: { left: number; right: number }) => a.left < b.right && b.left < a.right;
  // A block running on to the next page is cut where the page ends.
  const pieces = parts.flatMap(part => {
    let cut = [part];
    for (const gap of gaps) {
      cut = cut.flatMap(piece => !across(piece, gap) || gap.top >= piece.bottom || gap.bottom <= piece.top ? [piece]
        : [{ ...piece, bottom: gap.top }, { ...piece, top: gap.bottom }].filter(half => half.bottom - half.top > 2));
    }
    return cut;
  });
  const merged: typeof pieces = [];
  for (const piece of pieces) {
    const previous = merged[merged.length - 1];
    const pageBetween = previous && gaps.some(gap => across(gap, piece) && gap.top >= previous.bottom - 1 && gap.bottom <= piece.top + 1);
    if (previous && across(previous, piece) && piece.top >= previous.top && !pageBetween) {
      Object.assign(previous, { bottom: Math.max(previous.bottom, piece.bottom), left: Math.min(previous.left, piece.left), right: Math.max(previous.right, piece.right) });
    } else merged.push({ ...piece });
  }
  const origin = paper.getBoundingClientRect();
  return merged.map(piece => ({
    top: (piece.top - origin.top) / scale - FRAME_Y,
    left: (piece.left - origin.left) / scale - FRAME_X,
    width: (piece.right - piece.left) / scale + FRAME_X * 2,
    height: (piece.bottom - piece.top) / scale + FRAME_Y * 2
  }));
}

/**
 * Knowledge on the paper, as questions show: the piece the caret is in framed, and beside the one under the pointer or
 * the caret, a tag in the right margin naming it 知识 that opens what can be done with it. The frames are drawn over
 * the paper and never move its text; they and the tag are not printed.
 */
export function ChalkLeeKnowledgeLayer({ editor, spans, scale, active, paperRef, onSelect, onDismiss, onPair, basket, onNotice }: {
  editor: Editor;
  spans: readonly ChalkLeeKnowledgePiece[];
  scale: number;
  active: boolean;
  paperRef: RefObject<HTMLElement | null>;
  /** The piece chosen from its tag, for the properties. */
  onSelect(span: ChalkLeeKnowledgePiece): void;
  onDismiss(span: ChalkLeeKnowledgePiece): void;
  /** Questions for it, chosen beside the paper; absent where the library cannot open beside it. */
  onPair?(span: ChalkLeeKnowledgePiece): void;
  /** The question basket as this paper offers it; absent outside a workspace. */
  basket?: ChalkLeeQuestionBasketBinding | null;
  onNotice(message: string): void;
}) {
  const properties = useChalkLeePropertiesToggle();
  const tagRef = useRef<HTMLDivElement>(null);
  const spansRef = useRef(spans);
  spansRef.current = spans;
  const [hovered, setHovered] = useState<string | null>(null);
  const [caret, setCaret] = useState<{ id: string; whole: boolean } | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [deletePreview, setDeletePreview] = useState(false);
  const [drawn, setDrawn] = useState<Drawn>(null);
  const [mark, setMark] = useState<Mark>(null);
  const shown = active && spans.length > 0;

  // The piece the caret is in, and whether all of it is selected.
  useEffect(() => {
    if (!shown) { setCaret(null); return; }
    const sync = () => {
      const { selection } = editor.state;
      const span = chalkLeeKnowledgeAt(spansRef.current, selection.$from.index(0));
      if (!span) { setCaret(current => current && null); return; }
      const whole = !selection.empty && (chalkLeeSelectKnowledgeTransaction(editor.state, span)?.selection.eq(selection) ?? false);
      setCaret(current => current?.id === span.id && current.whole === whole ? current : { id: span.id, whole });
    };
    sync();
    editor.on("selectionUpdate", sync);
    editor.on("update", sync);
    return () => { editor.off("selectionUpdate", sync); editor.off("update", sync); };
  }, [editor, shown, spans]);

  // The piece under the pointer, also with the pointer in the margin beside it.
  useEffect(() => {
    const paper = paperRef.current;
    if (!shown || !paper) { setHovered(null); return; }
    let frame = 0, last: PointerEvent | null = null;
    const find = () => {
      frame = 0;
      const event = last;
      if (!event || editor.isDestroyed) return;
      if (tagRef.current?.contains(event.target as Node)) return;
      const box = editor.view.dom.getBoundingClientRect();
      if (event.clientX < box.left - MARGIN * scale || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) { setHovered(null); return; }
      const at = editor.view.posAtCoords({ left: Math.min(Math.max(event.clientX, box.left + 2), box.right - 2), top: event.clientY });
      const span = at ? chalkLeeKnowledgeAt(spansRef.current, editor.state.doc.resolve(at.inside >= 0 ? at.inside : at.pos).index(0)) : null;
      setHovered(span?.id ?? null);
    };
    const move = (event: PointerEvent) => { last = event; if (!frame) frame = window.requestAnimationFrame(find); };
    const leave = (event: PointerEvent) => { if (!tagRef.current?.contains(event.relatedTarget as Node)) setHovered(null); };
    paper.addEventListener("pointermove", move, { passive: true });
    paper.addEventListener("pointerleave", leave);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      paper.removeEventListener("pointermove", move);
      paper.removeEventListener("pointerleave", leave);
    };
  }, [editor, shown, paperRef, scale]);

  const framedId = caret?.id ?? null;
  const taggedId = menu ?? hovered ?? framedId;
  // Drawn after the paper is laid out, and again as it changes under them.
  useLayoutEffect(() => {
    const paper = paperRef.current;
    if (!shown || !paper || (!framedId && !taggedId)) { setDrawn(null); setMark(null); return; }
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (editor.isDestroyed) return;
      const framed = framedId ? spansRef.current.find(span => span.id === framedId) : undefined;
      const tagged = taggedId ? spansRef.current.find(span => span.id === taggedId) : undefined;
      const frames = framed ? framesOf(editor, framed, paper, scale) : [];
      setDrawn(framed && frames.length ? { id: framed.id, frames, whole: Boolean(caret?.whole) } : null);
      const tagFrames = tagged ? tagged === framed ? frames : framesOf(editor, tagged, paper, scale) : [];
      const top = tagFrames[0];
      // Ride the top-left border of the knowledge frame, matching the question toolbar's placement and height.
      const room = Math.max(4, paper.offsetWidth - (tagRef.current?.offsetWidth ?? 160) - 4);
      setMark(tagged && top ? { id: tagged.id, top: Math.max(4, top.top - 26), left: Math.min(Math.max(4, top.left + 8), room) } : null);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    measure();
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    resize?.observe(editor.view.dom);
    editor.on("transaction", schedule);
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      resize?.disconnect();
      editor.off("transaction", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [editor, shown, paperRef, scale, framedId, taggedId, caret?.whole, spans]);

  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent) => { if (!tagRef.current?.contains(event.target as Node)) setMenu(null); };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [menu]);
  useEffect(() => { if (menu && !spans.some(span => span.id === menu)) setMenu(null); }, [menu, spans]);
  useEffect(() => { if (!mark) setDeletePreview(false); }, [mark]);

  const span = mark ? spans.find(candidate => candidate.id === mark.id) ?? null : null;
  const select = (piece: ChalkLeeKnowledgePiece) => {
    const transaction = chalkLeeSelectKnowledgeTransaction(editor.state, piece);
    if (transaction) editor.view.dispatch(transaction);
    onSelect(piece);
  };
  const run = (action: (piece: ChalkLeeKnowledgePiece) => void) => (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const piece = span ?? (menu ? spansRef.current.find(candidate => candidate.id === menu) : undefined);
    setMenu(null);
    setDeletePreview(false);
    if (piece) action(piece);
    window.requestAnimationFrame(() => { if (!editor.isDestroyed) editor.view.focus(); });
  };
  const remove = (piece: ChalkLeeKnowledgePiece) => {
    const bounds = chalkLeeKnowledgeBounds(editor.state.doc, piece);
    if (!bounds) return;
    const { state } = editor;
    // The paper keeps one empty line when all of it goes.
    const transaction = bounds.from === 0 && bounds.to === state.doc.content.size
      ? state.tr.replaceWith(0, bounds.to, state.schema.nodes.paragraph.create())
      : state.tr.delete(bounds.from, bounds.to);
    editor.view.dispatch(closeHistory(transaction.scrollIntoView()));
    editor.view.dispatch(closeHistory(editor.state.tr));
    onNotice("已删除这段知识，可撤销");
  };

  const held = Boolean(span && basket?.hasKnowledge(span.id));
  if (!shown) return null;
  return <div className="chalklee-knowledge-layer" aria-hidden={drawn || mark ? undefined : true}>
    {drawn?.frames.map((box, index) => <div key={index} className={`chalklee-knowledge-frame${drawn.whole ? " whole" : ""}${deletePreview ? " is-delete-preview" : ""}`} style={box} />)}
    {mark && span ? <div ref={tagRef} className={`chalklee-knowledge-head${menu ? " menu-open" : ""}`} style={{ top: mark.top, left: mark.left }}
      onKeyDown={(event) => { if (event.key === "Escape" && menu) { event.preventDefault(); setMenu(null); editor.view.focus(); } }}>
      <div className="chalklee-knowledge-bar" role="toolbar" aria-label="知识操作">
        <button type="button" className="chalklee-knowledge-tag" aria-label={`选中知识：${span.title}`}
          title={`知识：${span.title}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => { event.preventDefault(); event.stopPropagation(); select(span); editor.view.focus(); }}>
          <BookOpenText size={14} strokeWidth={1.9} aria-hidden="true" /><span>知识</span>
        </button>
        <i className="chalklee-question-bar-divider" aria-hidden="true" />
        {onPair ? <button type="button" title="配题：在文档旁找题，插到它的例题后面" aria-label="为这段知识配题"
          onMouseDown={(event) => event.preventDefault()}
          onClick={run(onPair)}><ListPlus size={14} strokeWidth={1.9} /></button> : null}
        {basket ? <button type="button" className={held ? "selected" : undefined}
          title={held ? "已在选题篮，点击移出" : "加入选题篮，之后可插入其他文档"}
          aria-label={held ? "移出选题篮" : "加入选题篮"} aria-pressed={held}
          onMouseDown={(event) => event.preventDefault()}
          onClick={run(piece => {
            void basket.toggleKnowledge(piece.id).then(() => onNotice(held ? "已移出选题篮" : `已把“${piece.title}”加入选题篮`), error => onNotice(`未能加入选题篮：${error instanceof Error ? error.message : String(error)}`));
          })}><ShoppingBasket size={14} strokeWidth={1.9} /></button> : null}
        {editor.isEditable ? <button type="button" className="chalklee-knowledge-bar-delete"
          title="删除这段知识的内容（可撤销）" aria-label="删除知识"
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => setDeletePreview(true)}
          onMouseLeave={() => setDeletePreview(false)}
          onFocus={() => setDeletePreview(true)}
          onBlur={() => setDeletePreview(false)}
          onClick={run(remove)}><Trash2 size={14} strokeWidth={1.9} /></button> : null}
        <button type="button" className="chalklee-knowledge-bar-more" aria-label="更多知识操作" aria-expanded={menu === span.id} title="更多操作"
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            select(span);
            setMenu(current => current === span.id ? null : span.id);
          }}><MoreHorizontal size={15} strokeWidth={1.9} /></button>
      </div>
      {menu === span.id ? <ChalkLeeObjectActions label="知识操作" anchorSelector=".chalklee-knowledge-bar-more" onClose={() => setMenu(null)}>
        {properties.propertiesAvailable !== false && properties.shownTab !== "knowledge" ? <button type="button" title="知识属性" aria-label="知识属性"
          onClick={run(piece => { select(piece); properties.showProperties("knowledge"); })}><SlidersHorizontal size={14} /><span>属性</span></button> : null}
        <button type="button" title="不再算作知识，内容留在原处" aria-label="不是知识" onClick={run(onDismiss)}><BookX size={14} /><span>不是知识</span></button>
      </ChalkLeeObjectActions> : null}
    </div> : null}
  </div>;
}

/**
 * 设为知识: with explanation blocks selected on the paper and no question among them, a button in the right margin
 * beside them makes them one piece of knowledge, taking in the pieces inside, as 合成一道题 does for questions.
 */
export function ChalkLeeKnowledgeMarkButton({ editor, active, spans, onMark }: {
  editor: Editor;
  active: boolean;
  spans: readonly ChalkLeeKnowledgePiece[];
  onMark(range: { firstId: string; lastId: string }): void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const spansRef = useRef(spans);
  spansRef.current = spans;
  const place = useChalkLeeSelectionMarginPlace<{ left: number; top: number; firstId: string; lastId: string }>(editor, active, rootRef, state => {
    const selected = chalkLeeKnowledgeSelection(state);
    // Already a piece; or a box selected whole inside one, as after knowledge ending in a box is put in, which is part
    // of it rather than a piece to make.
    if (!selected || spansRef.current.some(span => span.from === selected.from && span.to === selected.to
      || (selected.from === selected.to && span.from <= selected.from && selected.to <= span.to))) return null;
    const bounds = chalkLeeKnowledgeBounds(state.doc, selected);
    return bounds ? { from: bounds.from, lastFrom: bounds.to - state.doc.child(selected.to).nodeSize, extra: { firstId: selected.firstId, lastId: selected.lastId } } : null;
  }, spans);
  return <div ref={rootRef} className="chalklee-question-add chalklee-question-merge" role="group" aria-label="知识范围"
    style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden", pointerEvents: "none" }} aria-hidden={place ? undefined : true}>
    <button type="button" title="把选中的内容设为一段知识，可在题库中搜到，可撤销"
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => { event.preventDefault(); if (place) onMark({ firstId: place.firstId, lastId: place.lastId }); }}>
      <BookOpenText size={14} strokeWidth={1.9} /><span>设为知识</span>
    </button>
  </div>;
}
