import { useEffect, useRef, useState } from "react";
import type { Place } from "./geometry";

const LONGEST = 60;

/** Words typed on the drawing, where they will be. They stay when they cannot be drawn. */
export function FigureWordsField({ at, size, initial, placeholder, onDone, onSubmit }: {
  at: Place; /** How large letters are there, in px. */ size: number; initial: string; placeholder?: string; onDone: () => void; onSubmit: (words: string) => boolean;
}) {
  const [words, setWords] = useState(initial), field = useRef<HTMLTextAreaElement>(null), settled = useRef(false);
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  const submit = () => {
    const text = words.trim();
    if (settled.current) return;
    settled.current = true;
    if (!text || text === initial || onSubmit(text)) onDone();
    else { settled.current = false; field.current?.focus(); }
  };
  return <textarea ref={field} className="figure-editor-words" rows={1} value={words} maxLength={LONGEST} placeholder={placeholder} aria-label="图上的文字" style={{ left: at.x, top: at.y, fontSize: Math.max(14, Math.min(40, size)) }}
    onChange={event => setWords(event.target.value)} onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onBlur={submit}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); settled.current = true; onDone(); }
      else if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submit(); }
    }} />;
}
