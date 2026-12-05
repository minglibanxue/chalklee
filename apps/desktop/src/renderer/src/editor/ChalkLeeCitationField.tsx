import { BookMarked } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CHALKLEE_CITATION_MAX_LENGTH } from "@chalklee/format";
import { questionCitation } from "../../../shared/document/citation";

/**
 * “出处”, a row of the question's or the document's properties: typed freely, kept when the teacher leaves the field
 * or presses Enter, each time one undoable step; Escape puts back what was kept.
 */
export function ChalkLeeCitationField({ value, label, title, onChange }: {
  value: string | null;
  /** How the field is announced, as 题目出处. */
  label: string;
  title?: string;
  onChange?(citation: string | null): void;
}) {
  const [draft, setDraft] = useState(value ?? "");
  const typingRef = useRef(false);
  const draftRef = useRef(draft);
  const keptRef = useRef(value);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const edit = (next: string) => { draftRef.current = next; setDraft(next); };
  const keep = () => {
    const next = questionCitation(draftRef.current);
    if (next !== keptRef.current) {
      keptRef.current = next;
      changeRef.current?.(next);
    }
    edit(next ?? "");
  };
  // Undo, another question selected or ChalkLee AI changing it shows here unless the teacher is typing in it.
  useEffect(() => {
    keptRef.current = value;
    if (!typingRef.current) edit(value ?? "");
  }, [value]);
  useEffect(() => () => {
    if (!typingRef.current) return;
    try { keep(); } catch { /* the document is already closed */ }
  }, []);
  return <div className="chalklee-property-row">
    <BookMarked size={16} strokeWidth={1.75} aria-hidden="true" /><span>出处</span>
    <span className="chalklee-paper-number-input chalklee-property-input chalklee-citation-input">
      <input aria-label={label} title={title} value={draft} placeholder="—" maxLength={CHALKLEE_CITATION_MAX_LENGTH + 2} disabled={!onChange} spellCheck={false}
        onFocus={() => { typingRef.current = true; }}
        onBlur={() => { typingRef.current = false; keep(); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") { event.preventDefault(); keep(); }
          else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); edit(keptRef.current ?? ""); event.currentTarget.blur(); }
        }}
        onChange={event => edit(event.target.value)} />
    </span>
  </div>;
}
