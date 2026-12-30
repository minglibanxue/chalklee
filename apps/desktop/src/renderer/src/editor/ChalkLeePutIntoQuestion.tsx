import { hideManualPopover, showManualPopover } from "../ui/manualPopover";
import type { Editor } from "@tiptap/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChalkLeeContentPreview } from "./ChalkLeeContentPreview";
import { topQuestions } from "./answerPlacing";
import {
  CHALKLEE_PUT_PARTS, chalkLeeFindPlaces, chalkLeePutPlaces, chalkLeePutStart, chalkLeePutTransaction, chalkLeePutWords,
  type ChalkLeePutPart, type ChalkLeePutPlace, type ChalkLeePutStart, type ChalkLeePutWords
} from "./intoQuestion";
import { onPress } from "./press";
import { CHALKLEE_PUT_EVENT, type ChalkLeePutRequest } from "./putIntoQuestion";
import { chalkLeeMarkPutWords, chalkLeePlace } from "./waitingAnswerActions";

const EDGE = 8, GAP = 6;
const PART_NAMES: Record<ChalkLeePutPart, string> = { stem: "题干", questionAnswer: "答案", questionAnalysis: "解析" };

type Open = { request: ChalkLeePutRequest; words: ChalkLeePutWords; start: ChalkLeePutStart; places: readonly ChalkLeePutPlace[] };

/**
 * 放进题目: which part of a question the words are, over the paper's questions, the one they seem to belong to first. A
 * press on a question puts them in, one step to undo. What is typed narrows the list by number or by the question's words.
 * The words are tinted on the paper while it is open.
 */
export function ChalkLeePutIntoQuestion({ editor, active, onNotice }: { editor: Editor; active: boolean; onNotice(message: string): void }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [part, setPart] = useState<ChalkLeePutPart | null>(null);
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  // What was put in last, and the paper right after: the next words of a key are likely the same part.
  const last = useRef<{ doc: unknown; part: ChalkLeePutPart } | null>(null);

  useEffect(() => {
    if (!active) { setOpen(null); return; }
    const { dom } = editor.view;
    const request = (event: Event) => {
      const { detail } = event as CustomEvent<ChalkLeePutRequest>, { state } = editor;
      const words = editor.isEditable ? chalkLeePutWords(state, detail.waiting) : null;
      if (!words) {
        if (detail.waiting && !topQuestions(state.doc).length) onNotice("请先把题干设为题目");
        return;
      }
      const start = chalkLeePutStart(state.doc, words, last.current?.doc === state.doc ? last.current.part : null);
      setPart(start.part);
      setTyped("");
      setPicked(start.place);
      setOpen({ request: detail, words, start, places: chalkLeePutPlaces(state.doc) });
    };
    dom.addEventListener(CHALKLEE_PUT_EVENT, request);
    return () => dom.removeEventListener(CHALKLEE_PUT_EVENT, request);
  }, [active, editor, onNotice]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const changed = ({ transaction }: { transaction: { docChanged: boolean } }) => { if (transaction.docChanged) close(); };
    chalkLeeMarkPutWords(editor.view, open.words.taken);
    editor.on("transaction", changed);
    const stopPresses = onPress(window, event => { if (!card.current?.contains(event.target as Node)) close(); });
    window.addEventListener("resize", close);
    return () => {
      editor.off("transaction", changed);
      stopPresses();
      window.removeEventListener("resize", close);
      if (!editor.isDestroyed) chalkLeeMarkPutWords(editor.view, null);
    };
  }, [editor, open]);

  useLayoutEffect(() => {
    const element = card.current;
    if (!open || !element) return;
    showManualPopover(element);
    const { left, top, bottom: line } = open.request.anchor, { width, height } = element.getBoundingClientRect(), floor = window.innerHeight - EDGE - GAP;
    // Under the words selected, to leave them in sight, where the list has room there; else under the line, or over it.
    const words = open.request.waiting === undefined ? editor.view.coordsAtPos(open.words.taken.at(-1)!.to, -1).bottom : line;
    const bottom = words > line && height <= floor - words ? words : line;
    const below = floor - bottom, above = top - GAP - EDGE, under = height <= below || below >= above;
    // It keeps to the line as what is typed makes the list shorter.
    Object.assign(element.style, {
      left: `${Math.max(EDGE, Math.min(window.innerWidth - EDGE - width, left))}px`, maxHeight: `${Math.min(height, under ? below : above)}px`,
      top: under ? `${bottom + GAP}px` : "auto", bottom: under ? "auto" : `${window.innerHeight - top + GAP}px`
    });
    input.current?.focus({ preventScroll: true });
    return () => hideManualPopover(element);
  }, [editor, open]);

  const { found, best } = useMemo(() => open ? chalkLeeFindPlaces(open.places, typed, open.start.place) : { found: [], best: null }, [open, typed]);
  // Words already in that part of a question have nowhere to go there.
  const stays = ({ id }: ChalkLeePutPlace) => Boolean(open?.words.inside) && open!.words.inside!.id === id && open!.words.inside!.part === part;
  const chooseManually = !best && found.length > 0;
  const chosen = found.find(place => place.id === picked && !stays(place))
    ?? (chooseManually ? null : found.find(place => place.id === best && !stays(place)) ?? found.find(place => !stays(place)) ?? null);
  const chosenId = chosen?.id;
  useLayoutEffect(() => {
    if (open) card.current?.querySelector(`[data-place="${CSS.escape(chosenId ?? "")}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, chosenId]);
  if (!open || editor.isDestroyed) return null;

  const focusPaper = () => {
    const dom = editor.view.dom;
    if (dom.closest('[data-typesetting="true"]')) dom.closest<HTMLElement>(".chalklee-editor-scroll")?.focus({ preventScroll: true });
    else editor.view.focus();
  };
  const close = () => { setOpen(null); focusPaper(); };
  const put = (place: ChalkLeePutPlace) => {
    const made = chalkLeePutTransaction(editor.state, open.words, place.id, part, open.start.likely);
    if (!made) return;
    setOpen(null);
    chalkLeePlace(editor.view, made);
    last.current = part ? { doc: editor.state.doc, part } : null;
    focusPaper();
  };
  const move = (by: number) => {
    const free = found.filter(place => !stays(place)), at = free.findIndex(place => place === chosen);
    if (free.length) setPicked(free[at < 0 ? (by > 0 ? 0 : free.length - 1) : (at + by + free.length) % free.length].id);
  };
  const lit = (name: ChalkLeePutPart) => part === null ? open.start.written.has(name) : part === name;
  const sections: Array<{ title: string; places: ChalkLeePutPlace[] }> = [];
  for (const place of found) {
    const previous = sections[sections.length - 1];
    if (previous?.title === place.section) previous.places.push(place); else sections.push({ title: place.section, places: [place] });
  }
  return createPortal(<div ref={card} className="app-select-menu chalklee-put" role="dialog" aria-label="放进题目"
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.stopPropagation();
      if (event.key === "Escape") { event.preventDefault(); close(); }
    }}>
    <div className="chalklee-put-head">
      <span>放进</span>
      <div className="chalklee-segmented" role="group" aria-label="放进哪一部分">
        {CHALKLEE_PUT_PARTS.map(name => <button key={name} type="button" aria-pressed={lit(name)}
          title={part === null && lit(name) ? "按写着的“答案”“解析”分别放好；点一下只放这一部分" : undefined}
          onMouseDown={event => event.preventDefault()}
          onClick={() => setPart(part === name && open.start.written.size ? null : name)}>{PART_NAMES[name]}</button>)}
      </div>
    </div>
    <input ref={input} type="text" role="combobox" aria-expanded="true" aria-controls="chalklee-put-list" aria-label="找题目" placeholder="题号或题干里的字" spellCheck={false} autoComplete="off"
      aria-activedescendant={chosen ? `chalklee-put-${chosen.id}` : undefined} value={typed}
      onChange={event => { setTyped(event.target.value); setPicked(null); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); move(event.key === "ArrowUp" ? -1 : 1); }
        else if (event.key === "Enter") { event.preventDefault(); if (chosen) put(chosen); }
      }} />
    <div id="chalklee-put-list" className="chalklee-put-list" role="listbox" aria-label="题目">
      {chooseManually ? <p role="status">{typed.trim() ? "没有这个题号，以下是题干匹配的题目" : "没有找到对应题号，请选择题目"}</p> : null}
      {sections.map(({ title, places }) => <div key={places[0].id} className="app-select-group" role="group" aria-label={title || undefined}>
        {title ? <span className="app-select-group-label" aria-hidden="true">{title}</span> : null}
        {places.map(place => {
          const answer = lit("questionAnswer") && place.has.has("questionAnswer"), analysis = lit("questionAnalysis") && place.has.has("questionAnalysis");
          return <button key={place.id} type="button" role="option" id={`chalklee-put-${place.id}`} className="app-select-option" tabIndex={-1} data-place={place.id} data-part={place.part || undefined}
            aria-selected={place === chosen} disabled={stays(place)} data-highlighted={place === chosen}
            onMouseDown={event => event.preventDefault()} onPointerMove={() => { if (!chooseManually && !stays(place)) setPicked(place.id); }} onClick={() => put(place)}>
            {place.label ? <b>{place.label}</b> : null}
            <ChalkLeeContentPreview parts={place.words} empty="" />
            {answer || analysis ? <small className="app-select-meta">{answer ? "已有答案" : "已有解析"}</small> : null}
          </button>;
        })}
      </div>)}
      {found.length ? null : <p>没有找到这道题</p>}
    </div>
  </div>, document.body);
}
