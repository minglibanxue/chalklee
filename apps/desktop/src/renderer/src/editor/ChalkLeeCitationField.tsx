import { BookMarked } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CHALKLEE_CITATION_MAX_LENGTH } from "@chalklee/format";
import { questionCitation } from "../../../shared/document/citation";

/**
 * “出处”, a row of the question's or the document's properties: typed freely, kept when the teacher leaves the field
 * or presses Enter, each time one undoable step; Escape puts back what was kept.
 *
 * Focusing selects the detected or inherited text. Only actual input, including deletion, replaces it.
 */
export function ChalkLeeCitationField({ value, auto = null, inherited, empty, label, title, onChange }: {
  value: string | null;
  /** What it is until the teacher writes one, read from the paper. */
  auto?: string | null;
  /** An untouched question follows its paper. Typing even the same text sets a printed citation. */
  inherited?: string | null;
  /** What shows when there is none, as 未设置. */
  empty: string;
  /** How the field is announced, as 题目出处. */
  label: string;
  title?: string;
  onChange?(citation: string): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // Only user input is pending. The selected suggestion on focus must never commit by itself.
  const pending = useRef<(() => void) | null>(null);
  const commit = () => {
    const save = pending.current;
    pending.current = null;
    save?.();
  };
  useEffect(() => () => {
    try { commit(); } catch { /* the document is already closed */ }
  }, []);
  const suggestion = value == null ? inherited || auto : null;
  const placeholder = suggestion ? `${suggestion}（${inherited ? "继承" : "自动"}）` : empty;
  const hint = inherited ? "继承文档出处，清空后这道题不再继承" : title;
  return <div className="chalklee-property-row">
    <BookMarked size={16} strokeWidth={1.75} aria-hidden="true" /><span>出处</span>
    <span className="chalklee-paper-number-input chalklee-property-input chalklee-citation-input">
      <input aria-label={label} title={suggestion && draft === null ? `${placeholder}\n${hint ?? ""}`.trim() : title}
        value={draft ?? value ?? ""} placeholder={draft !== null ? "" : placeholder}
        maxLength={CHALKLEE_CITATION_MAX_LENGTH + 2} disabled={!onChange} spellCheck={false}
        onFocus={event => {
          if (!suggestion) return;
          setDraft(suggestion);
          const input = event.currentTarget;
          requestAnimationFrame(() => { if (document.activeElement === input) input.select(); });
        }}
        onBlur={() => { commit(); setDraft(null); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") { event.preventDefault(); if (pending.current) { commit(); setDraft(null); } }
          else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); pending.current = null; event.currentTarget.blur(); }
        }}
        onChange={event => {
          const text = event.target.value;
          setDraft(text);
          pending.current = () => {
            const next = questionCitation(text) ?? "";
            if (next !== value) onChange?.(next);
          };
        }} />
    </span>
  </div>;
}
