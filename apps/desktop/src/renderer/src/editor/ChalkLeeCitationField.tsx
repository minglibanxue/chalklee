import { BookMarked } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CHALKLEE_CITATION_MAX_LENGTH } from "@chalklee/format";
import { questionCitation } from "../../../shared/document/citation";

/**
 * “出处”, a row of the question's or the document's properties: typed freely, kept when the teacher leaves the field
 * or presses Enter, each time one undoable step; Escape puts back what was kept.
 *
 * A document's row may know where the paper says it comes from: that shows, in the placeholder's grey, until the
 * teacher writes one, as the year and grade beside it show （自动）. Going into the field gives it to be edited; left
 * as it was, or emptied, the row stays automatic.
 */
export function ChalkLeeCitationField({ value, auto = null, inherited, empty, label, title, onChange }: {
  value: string | null;
  /** What it is until the teacher writes one, read from the paper. */
  auto?: string | null;
  /** A question inherits its paper's citation as a hint only. Typing even the same text sets a printed citation. */
  inherited?: string | null;
  /** What shows when there is none, as 未设置. */
  empty: string;
  /** How the field is announced, as 题目出处. */
  label: string;
  title?: string;
  onChange?(citation: string | null): void;
}) {
  const [draft, setDraft] = useState(value ?? "");
  const typingRef = useRef(false);
  const draftRef = useRef(draft);
  const keptRef = useRef(value);
  const autoRef = useRef(auto);
  autoRef.current = auto;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const edit = (next: string) => { draftRef.current = next; setDraft(next); };
  const keep = () => {
    let next = questionCitation(draftRef.current);
    // The automatic one gone into and left alone is still automatic, and follows the file's name.
    if (keptRef.current === null && next === autoRef.current) next = null;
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
  const placeholder = inherited ? `${inherited}（继承）` : auto ? `${auto}（自动）` : empty;
  const hint = inherited ? "继承文档出处，插入其他文档时印在题号后面" : title;
  return <div className="chalklee-property-row">
    <BookMarked size={16} strokeWidth={1.75} aria-hidden="true" /><span>出处</span>
    <span className="chalklee-paper-number-input chalklee-property-input chalklee-citation-input">
      <input aria-label={label} title={(auto || inherited) && !draft ? `${placeholder}\n${hint ?? ""}`.trim() : title} value={draft}
        placeholder={placeholder} maxLength={CHALKLEE_CITATION_MAX_LENGTH + 2} disabled={!onChange} spellCheck={false}
        onFocus={event => {
          typingRef.current = true;
          if (draftRef.current || !autoRef.current) return;
          edit(autoRef.current);
          const input = event.currentTarget;
          requestAnimationFrame(() => { if (document.activeElement === input) input.select(); });
        }}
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
