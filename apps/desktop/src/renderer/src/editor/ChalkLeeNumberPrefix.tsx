import { chalkLeeCategoryFromText, chalkLeeCategoryNumberText, isChalkLeeNumberedCategory, type ChalkLeeQuestionCategory } from "@chalklee/format";
import type { Editor } from "@tiptap/core";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { chalkLeePressOnQuestionNumber } from "./questionDrag";
import { chalkLeeCategoryCounts, chalkLeeCategoryNameIn, chalkLeePrefixOwner, chalkLeeQuestionPrefixTransaction, chalkLeeQuestionsOfKindTransaction } from "./questionCategories";
import { chalkLeeCategoryNumberIn } from "./paragraphStyleEdits";
import { chalkLeeApplyStyle } from "./styleSteps";

const EDGE = 8, GAP = 6;
type Pressed = { category: ChalkLeeQuestionCategory; left: number; top: number; bottom: number };

/**
 * The words before a kind's numbers, 例 of 例1, changed where they print: a press on the number of one of its
 * questions shows them in a small field under it. The press does what it does besides — takes the question, or picks
 * its kind in 排版 — and the field takes the caret only when it is clicked, so Delete still deletes the question.
 * Words another kind prints are not for two kinds: the questions can be made that kind instead, but not those of a
 * template's `sample`, which show one of each.
 */
export function ChalkLeeNumberPrefix({ editor, paperRef, active, sample }: { editor: Editor; paperRef: RefObject<HTMLElement | null>; active: boolean; sample: boolean }) {
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [owner, setOwner] = useState<ChalkLeeQuestionCategory | null>(null);
  const card = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!active) { setPressed(null); return; }
    // Heard before the paper's own handling, which keeps a press to itself.
    const press = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || card.current?.contains(target)) return;
      const question = target.closest<HTMLElement>(".chalklee-question-object");
      const classed = question?.closest<HTMLElement>(".chalklee-question-object[data-chalklee-category]");
      const category = chalkLeeCategoryFromText(classed?.dataset.chalkleeCategory);
      if (event.button !== 0 || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || !editor.isEditable || !question || question !== classed
        || !isChalkLeeNumberedCategory(category) || !paperRef.current?.contains(question) || !chalkLeePressOnQuestionNumber(question, target, event.clientX, event.clientY)) {
        setPressed(null);
        return;
      }
      setDraft(chalkLeeCategoryNumberIn(editor.state, category)?.label ?? "");
      setError(null);
      setOwner(null);
      setPressed({ category, left: event.clientX, top: event.clientY - 10, bottom: event.clientY + 10 });
    };
    const close = () => setPressed(null);
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("resize", close);
    window.addEventListener("wheel", close, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("wheel", close, true);
    };
  }, [active, editor, paperRef]);
  // Typing, deleting or undoing on the paper is done with the number.
  useEffect(() => {
    if (!pressed) return;
    const close = ({ transaction }: { transaction: { docChanged: boolean } }) => { if (transaction.docChanged) setPressed(null); };
    editor.on("transaction", close);
    return () => { editor.off("transaction", close); };
  }, [editor, pressed]);
  useLayoutEffect(() => {
    const element = card.current;
    if (!pressed || !element) return;
    element.popover = "manual";
    element.showPopover?.();
    const size = element.getBoundingClientRect();
    const below = pressed.bottom + GAP + size.height <= window.innerHeight - EDGE;
    element.style.top = `${Math.max(EDGE, below ? pressed.bottom + GAP : pressed.top - GAP - size.height)}px`;
    element.style.left = `${Math.max(EDGE, Math.min(window.innerWidth - EDGE - size.width, pressed.left - 16))}px`;
    return () => { if (element.matches?.(":popover-open")) element.hidePopover(); };
  }, [pressed]);
  if (!pressed || editor.isDestroyed) return null;
  const { category } = pressed;
  const look = chalkLeeCategoryNumberIn(editor.state, category), name = chalkLeeCategoryNameIn(editor.state.doc, category);
  if (!look) return null;
  const apply = () => {
    const label = draft.replace(/\s+/g, "");
    if (label === look.label) { setPressed(null); return; }
    const other = chalkLeePrefixOwner(editor.state, category, label);
    if (other !== null) { setOwner(other); setError(`${chalkLeeCategoryNameIn(editor.state.doc, other)}已用“${label}”作题号`); return; }
    const transaction = chalkLeeQuestionPrefixTransaction(editor.state, category, label);
    if (!transaction) { setError("不超过 8 个字，不含引号和尖括号"); return; }
    setPressed(null);
    chalkLeeApplyStyle(editor, transaction);
    editor.view.focus();
  };
  const count = owner === null || sample ? 0 : chalkLeeCategoryCounts(editor.state.doc).get(category) ?? 0;
  const join = () => {
    const transaction = owner === null ? null : chalkLeeQuestionsOfKindTransaction(editor.state, category, owner);
    setPressed(null);
    chalkLeeApplyStyle(editor, transaction);
    editor.view.focus();
  };
  return createPortal(<div ref={card} className="chalklee-number-prefix" role="dialog" aria-label={`${name}的题号`}>
    <form onSubmit={event => { event.preventDefault(); apply(); }}>
      <span>全部{name}</span>
      <input ref={input} value={draft} maxLength={8} aria-label="题号前的字" placeholder="不印字" aria-invalid={error ? true : undefined}
        onFocus={event => event.currentTarget.select()}
        onChange={event => { setDraft(event.target.value); setError(null); setOwner(null); }}
        onKeyDown={event => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault(); event.stopPropagation(); setPressed(null); editor.view.focus();
        }} />
      <output>{chalkLeeCategoryNumberText({ ...look, label: draft.replace(/\s+/g, "") }, 1, 1)}</output>
      <button type="submit" disabled={owner !== null || draft.replace(/\s+/g, "") === look.label}>改</button>
    </form>
    {error ? <p role="alert">{error}</p> : null}
    {owner !== null && count ? <button type="button" className="chalklee-number-prefix-join" onClick={join}>把 {count} 道{name}改为{chalkLeeCategoryNameIn(editor.state.doc, owner)}</button> : null}
  </div>, document.body);
}
