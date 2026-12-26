import type { MathfieldElement } from "mathlive";
import { useEffect, useLayoutEffect, useRef } from "react";
import "../../editor/mathFieldSetup";
import { readChalkLeeMathFieldValue, setChalkLeeMathFieldValue } from "../../editor/mathEditing";
import { attachChalkLeeMathTyping, attachLetterKeyboard, configureChalkLeeMathTyping, showCaretInEmptyBox } from "../../editor/mathFieldTyping";
import { CHALKLEE_MATH_INLINE_SHORTCUTS } from "../../editor/mathTyping";

/** Puts the caret at the end of a field. A field asked for the focus takes it a moment later; its input takes it at once, so quick typing stays together. */
export function takeCaret(field: MathfieldElement) {
  (field.shadowRoot?.querySelector<HTMLElement>("[part=keyboard-sink]") ?? field).focus({ preventScroll: true });
  field.position = field.lastOffset;
}

export interface RowFieldHandlers {
  onChange(latex: string): void;
  onFocus(field: MathfieldElement): void;
  onBlur(): void;
  /** Enter, or Space outside every box: this line is done. */
  onDone(): void;
  /** An arrow key past the first or last line of the formula. */
  onMove(by: -1 | 1): void;
  /** Backspace in an empty line. */
  onEmptyBackspace(): void;
}

/** One line for a formula, typed by the same rules as formulas in a document. */
export function RowField({ latex, label, placeholder, touch, focused, ...handlers }: { latex: string; label: string; placeholder: string; /** The panel has the keys, so the system's own keyboard stays away. */ touch: boolean; /** Changes to a new number to put the caret here. */ focused: number } & RowFieldHandlers) {
  const host = useRef<HTMLDivElement>(null), fieldRef = useRef<MathfieldElement | null>(null), current = useRef(handlers), written = useRef<string | null>(null);
  current.current = handlers;

  useLayoutEffect(() => {
    const holder = host.current!, field = document.createElement("math-field") as MathfieldElement;
    holder.append(field);
    fieldRef.current = field;
    field.mathVirtualKeyboardPolicy = "manual";
    field.menuItems = [];
    field.popoverPolicy = "off";
    field.setAttribute("aria-label", label);
    field.setAttribute("placeholder", `\\text{${placeholder}}`);
    configureChalkLeeMathTyping(field);
    field.inlineShortcuts = { ...CHALKLEE_MATH_INLINE_SHORTCUTS, pi: "\\pi" };
    setChalkLeeMathFieldValue(field, latex);
    written.current = latex;
    const showEmpty = () => field.classList.toggle("is-empty", !readChalkLeeMathFieldValue(field).trim());
    showEmpty();
    const changed = () => { showEmpty(); const value = readChalkLeeMathFieldValue(field); if (value === written.current) return; written.current = value; current.current.onChange(value); };
    // Before the typing rules, which keep Enter for the lines of a function in pieces.
    const keys = (event: KeyboardEvent) => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Backspace" && !readChalkLeeMathFieldValue(field).trim()) { event.preventDefault(); event.stopPropagation(); current.current.onEmptyBackspace(); }
    };
    const enter = (event: KeyboardEvent) => { if (event.key === "Enter" && !event.defaultPrevented && !event.isComposing) { event.preventDefault(); current.current.onDone(); } };
    const moved = (event: Event) => {
      const { direction } = (event as CustomEvent<{ direction: string }>).detail;
      if (direction !== "upward" && direction !== "downward") return;
      event.preventDefault();
      current.current.onMove(direction === "upward" ? -1 : 1);
    };
    const focus = () => current.current.onFocus(field), blur = () => current.current.onBlur();
    holder.addEventListener("keydown", keys, true);
    const detachTyping = attachChalkLeeMathTyping(field, holder, () => current.current.onDone()), detachKeyboard = attachLetterKeyboard(field, holder), detachEmptyBox = showCaretInEmptyBox(field);
    holder.addEventListener("keydown", enter, true);
    field.addEventListener("input", changed);
    field.addEventListener("move-out", moved);
    field.addEventListener("focusin", focus);
    field.addEventListener("focusout", blur);
    return () => {
      detachTyping(); detachKeyboard(); detachEmptyBox();
      holder.removeEventListener("keydown", keys, true);
      holder.removeEventListener("keydown", enter, true);
      field.removeEventListener("focusin", focus);
      field.removeEventListener("focusout", blur);
      // A field taken away with the caret in it would be asked for its formula when the next one gets the caret, and fail.
      if (field.hasFocus()) field.blur();
      field.remove();
      fieldRef.current = null;
    };
    // The field is made once; what is written in it from elsewhere comes in below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const field = fieldRef.current;
    if (!field || latex === written.current) return;
    written.current = latex;
    setChalkLeeMathFieldValue(field, latex);
    field.classList.toggle("is-empty", !latex.trim());
    field.position = field.lastOffset;
  }, [latex]);

  useEffect(() => { const sink = fieldRef.current?.shadowRoot?.querySelector<HTMLElement>("[part=keyboard-sink]"); if (sink) sink.inputMode = touch ? "none" : ""; }, [touch]);

  useEffect(() => { if (focused && fieldRef.current) takeCaret(fieldRef.current); }, [focused]);

  return <div ref={host} className="wb-row-field" />;
}
