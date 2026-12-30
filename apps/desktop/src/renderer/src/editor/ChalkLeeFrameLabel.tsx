import type { Editor } from "@tiptap/core";
import { closeHistory, redo, undo } from "@tiptap/pm/history";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { CHALKLEE_BOX_LABEL_MAX_LENGTH, CHALKLEE_QUESTION_TITLE_MAX_LENGTH, chalkLeeTitleText, type ChalkLeeBoxFrame } from "@chalklee/format";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { measureFrameCaption, measureFrameLabel } from "./frameLabelWidths";
import { titleWithMath } from "../ui/titleMath";

/** Outside the editor the surrounding template can supply its own rules. */
export const FrameLabelWidthContext = createContext(true);

export function normalizeChalkLeeFrameLabel(value: string, limit = CHALKLEE_BOX_LABEL_MAX_LENGTH) {
  return chalkLeeTitleText(value.replace(/[\r\n\t\u2028\u2029]+/g, " "), limit);
}

/** Keep the browser's caret when a title is normalized or restored by document undo/redo. */
function syncLabelText(element: HTMLElement, value: string) {
  if (element.textContent === value) return;
  const selection = element.ownerDocument.getSelection();
  const offset = (node: globalThis.Node | null, position: number) => {
    if (!node || !element.contains(node)) return null;
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(element);
    range.setEnd(node, position);
    return range.toString().length;
  };
  const anchor = selection ? offset(selection.anchorNode, selection.anchorOffset) : null;
  const focus = selection ? offset(selection.focusNode, selection.focusOffset) : null;
  element.textContent = value;
  if (selection && anchor !== null && focus !== null) {
    const text = element.firstChild ?? element;
    selection.setBaseAndExtent(text, Math.min(anchor, value.length), text, Math.min(focus, value.length));
  }
}

/** Only the raw source is editable. Keep the initial string stable while the browser owns the caret. */
function useFrameTitle(value: string) {
  const textRef = useRef<HTMLSpanElement>(null);
  const composing = useRef(false);
  const [source, setSource] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (source !== null && textRef.current && !composing.current) syncLabelText(textRef.current, value);
  }, [source, value]);
  return { textRef, composing, source, setSource };
}

/** Select all inside a title takes the title alone: the browser's own would take the whole document with it. */
function selectTitle(element: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** The style a frame takes from how wide its title is printed. */
export function chalkLeeFrameLabelWidthStyle(width: number | null): Record<string, string> | undefined {
  return width ? { "--chalklee-frame-label-width": `${width}px` } : undefined;
}

/** A box's printed title, edited where it is printed; the box keeps it in its own node. */
export function ChalkLeeFrameLabel({ editor, frame, count, brackets = false, readOnly = false, caption, labelTransaction, bodyTransaction, focusTransaction = bodyTransaction, onWidth }: {
  editor: Editor;
  frame: ChalkLeeBoxFrame;
  /**
   * A heading of the question's own after its number (例1 整体代入求值), typed where it is printed: the number stays its
   * class's, the words after it are the question's.
   */
  caption?: { value: string; transaction(state: EditorState, value: string): Transaction | null };
  /** The count a numbered box prints after its title, as the 1 of 例1. */
  count?: string;
  /** Whether a numbered box prints its title and count in 【】. */
  brackets?: boolean;
  /** The title is shown, not typed into: on a template's sample paper, or when it is its question's number. */
  readOnly?: boolean;
  /** `done` once the teacher leaves the title, rather than at each character. */
  labelTransaction(state: EditorState, value: string, done: boolean): Transaction | null;
  bodyTransaction(state: EditorState): Transaction | null;
  /** What the editor's selection becomes while the title is edited; the body by default. */
  focusTransaction?(state: EditorState): Transaction | null;
  /** Hears how wide the title is printed, in pixels, whenever that changes. */
  onWidth?(width: number): void;
}) {
  const { textRef, composing, source, setSource } = useFrameTitle(frame.label);
  const labelRef = useRef<HTMLSpanElement>(null);
  // The frame is told how wide its title is, so a style that sets the title beside the text (a badge) starts the text
  // after it, however long the title: 【变式1-1】 as well as 例1.
  const widthListener = useRef(onWidth);
  widthListener.current = onWidth;
  const needsWidth = useContext(FrameLabelWidthContext);
  useLayoutEffect(() => {
    const label = labelRef.current;
    if (!label || !needsWidth) return;
    const tell = (width: number) => widthListener.current?.(width);
    const forget = measureFrameLabel(label, tell);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => tell(label.offsetWidth));
    observer?.observe(label);
    return () => { forget(); observer?.disconnect(); };
  }, [readOnly, needsWidth]);

  const label = source ?? titleWithMath(frame.label);
  const labelSource = typeof label === "string" ? undefined : frame.label;
  if (readOnly) {
    return <span
      ref={labelRef}
      className="chalklee-question-frame-label"
      data-chalklee-frame-label=""
      data-label-style={frame.labelStyle ?? "plain"}
      // Empty when it prints nothing: no prefix, number or title of the question's (普通题's frame, a 四类 of no prefix has its number).
      data-label-empty={!frame.label.trim() && !count && !caption?.value.trim() ? "true" : undefined}
      contentEditable={false}
      // A title that is not typed into (its question's number) still takes the box when clicked, as a typed one does.
      onMouseDown={editor.isEditable ? event => {
        const transaction = focusTransaction(editor.state);
        if (!transaction) return;
        event.preventDefault();
        editor.view.dispatch(transaction);
        editor.view.focus();
      } : undefined}
    >
      {brackets ? <span className="chalklee-question-frame-bracket" data-chalklee-frame-bracket="open">【</span> : null}
      {/* 普通题 prints nothing before its own title, which then starts the line. */}
      {frame.label || count || !caption ? <span className="chalklee-question-frame-label-text" data-title-source={labelSource}>{label}</span> : null}
      {count ? <span className="chalklee-question-frame-number" data-chalklee-frame-number="">{count}</span> : null}
      {brackets ? <span className="chalklee-question-frame-bracket" data-chalklee-frame-bracket="close">】</span> : null}
      {caption ? <FrameCaption editor={editor} caption={caption} focusTransaction={focusTransaction} /> : null}
    </span>;
  }

  const persist = (done = false) => {
    const element = textRef.current;
    if (!element || source === null || editor.isDestroyed) return;
    const value = normalizeChalkLeeFrameLabel(element.textContent ?? "");
    // Do not replace a composing text node: that would interrupt a Chinese IME candidate.
    if (!composing.current) syncLabelText(element, value);
    const transaction = labelTransaction(editor.state, value, done);
    if (transaction) editor.view.dispatch(transaction);
  };
  const finish = () => {
    persist(true);
    const transaction = bodyTransaction(editor.state);
    if (transaction) editor.view.dispatch(closeHistory(transaction));
    editor.view.focus();
  };

  return <span
    ref={labelRef}
    className="chalklee-question-frame-label"
    data-chalklee-frame-label=""
    data-label-style={frame.labelStyle ?? "plain"}
    data-label-empty={!frame.label.trim() ? "true" : undefined}
    contentEditable={false}
    title="直接编辑标题；Enter 完成"
    onPointerDown={event => event.stopPropagation()}
    onMouseDown={event => {
      event.stopPropagation();
      if (event.target === event.currentTarget) {
        event.preventDefault();
        textRef.current?.focus();
      }
    }}
    onClick={event => event.stopPropagation()}
    onPaste={event => event.stopPropagation()}
    onCopy={event => event.stopPropagation()}
    onCut={event => event.stopPropagation()}
    onDropCapture={event => { event.preventDefault(); event.stopPropagation(); }}
    onBeforeInput={event => {
      event.stopPropagation();
      if (["insertParagraph", "insertLineBreak"].includes((event.nativeEvent as InputEvent).inputType) && !composing.current) {
        event.preventDefault();
        finish();
      }
    }}
    onKeyDown={event => {
      // Keep the document's Save and Print shortcuts available inside the title.
      const key = event.key.toLowerCase();
      const modifier = event.metaKey || event.ctrlKey;
      if (modifier && (key === "s" || key === "p")) return;
      event.stopPropagation();
      if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        finish();
      } else if (modifier && (key === "z" || key === "y")) {
        event.preventDefault();
        const command = key === "y" || event.shiftKey ? redo : undo;
        command(editor.state, transaction => editor.view.dispatch(transaction));
      } else if (modifier && key === "a" && textRef.current) {
        event.preventDefault();
        selectTitle(textRef.current);
      }
    }}
  >
    {brackets ? <span className="chalklee-question-frame-bracket" data-chalklee-frame-bracket="open">【</span> : null}
    <span
      ref={textRef}
      className="chalklee-question-frame-label-text"
      data-title-source={labelSource}
      contentEditable={editor.isEditable ? "plaintext-only" : false}
      suppressContentEditableWarning
      role="textbox"
      aria-label="边框标题"
      aria-multiline={false}
      aria-readonly={!editor.isEditable}
      aria-placeholder="添加标题"
      tabIndex={editor.isEditable ? 0 : -1}
      spellCheck={false}
      onFocus={() => {
        setSource(frame.label);
        const transaction = focusTransaction(editor.state);
        editor.view.dispatch(closeHistory(transaction ?? editor.state.tr));
      }}
      onBlur={() => {
        composing.current = false;
        persist(true);
        setSource(null);
        if (!editor.isDestroyed) editor.view.dispatch(closeHistory(editor.state.tr));
      }}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; persist(); }}
      onInput={event => { event.stopPropagation(); persist(); }}
    >{label}</span>
    {count ? <span className="chalklee-question-frame-number" data-chalklee-frame-number="">{count}</span> : null}
    {brackets ? <span className="chalklee-question-frame-bracket" data-chalklee-frame-bracket="close">】</span> : null}
  </span>;
}

/**
 * The words after a question's number on its frame, typed in place: Enter or leaving them keeps them, Esc too; an empty
 * one prints nothing and offers 添加标题 only while the question is being written.
 */
/** Sent to a question's title on its frame to show it and put the caret at its end. */
export const CHALKLEE_FRAME_CAPTION_OPEN_EVENT = "chalklee-frame-caption-open";

function FrameCaption({ editor, caption, focusTransaction }: {
  editor: Editor;
  caption: { value: string; transaction(state: EditorState, value: string): Transaction | null };
  focusTransaction(state: EditorState): Transaction | null;
}) {
  const { textRef, composing, source, setSource } = useFrameTitle(caption.value);
  const latest = useRef(caption);
  latest.current = caption;
  // Asked for from the question's 添加 menu: an empty title shows only while it is being typed.
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const element = textRef.current;
    if (!element) return;
    // The caret goes after what is there, to add to it.
    const show = () => {
      setOpen(true);
      requestAnimationFrame(() => {
        element.focus();
        const range = document.createRange();
        range.selectNodeContents(element);
        range.collapse(false);
        document.getSelection()?.removeAllRanges();
        document.getSelection()?.addRange(range);
      });
    };
    element.addEventListener(CHALKLEE_FRAME_CAPTION_OPEN_EVENT, show);
    return () => element.removeEventListener(CHALKLEE_FRAME_CAPTION_OPEN_EVENT, show);
  }, []);
  // A badge hangs left of the first line (例1 beside the words): its title cannot follow it on that line, so the
  // title takes a line of its own after the badge and the question's words start below it. A frame with a head
  // carries the title in the head, after the number.
  const shown = Boolean(caption.value.trim()) || open;
  useLayoutEffect(() => {
    const element = textRef.current;
    const label = element?.parentElement;
    const question = label?.closest<HTMLElement>(".chalklee-question-object");
    if (!element || !label || !question) return;
    const place = (hangs: boolean) => {
      if (element.dataset.hangs !== String(hangs)) element.dataset.hangs = String(hangs);
      if (hangs && shown) question.dataset.frameTitleLine = "true";
      else delete question.dataset.frameTitleLine;
    };
    const forget = measureFrameCaption(label, question, place);
    const observer = new ResizeObserver(() => measureFrameCaption(label, question, place));
    observer.observe(label);
    return () => { forget(); observer.disconnect(); delete question.dataset.frameTitleLine; };
  });
  const persist = () => {
    const element = textRef.current;
    if (!element || source === null || editor.isDestroyed) return;
    const value = normalizeChalkLeeFrameLabel(element.textContent ?? "", CHALKLEE_QUESTION_TITLE_MAX_LENGTH);
    if (!composing.current) syncLabelText(element, value);
    const transaction = latest.current.transaction(editor.state, value);
    if (transaction) editor.view.dispatch(transaction);
  };
  const finish = () => {
    persist();
    editor.view.dispatch(closeHistory(editor.state.tr));
    textRef.current?.blur();
  };
  const editable = editor.isEditable;
  return <span
    ref={textRef}
    className="chalklee-question-frame-caption"
    data-chalklee-frame-caption=""
    data-empty={caption.value.trim() ? undefined : "true"}
    data-open={open ? "true" : undefined}
    contentEditable={editable ? "plaintext-only" : false}
    suppressContentEditableWarning
    role="textbox"
    aria-label="小标题"
    aria-multiline={false}
    aria-placeholder="添加标题"
    tabIndex={editable ? 0 : -1}
    spellCheck={false}
    onPointerDown={event => event.stopPropagation()}
    onMouseDown={event => event.stopPropagation()}
    onClick={event => event.stopPropagation()}
    onPaste={event => event.stopPropagation()}
    onCopy={event => event.stopPropagation()}
    onCut={event => event.stopPropagation()}
    onDropCapture={event => { event.preventDefault(); event.stopPropagation(); }}
    onFocus={() => {
      // Clicked into as it is offered, an empty title stays while it is being typed, the pointer gone or not.
      setSource(caption.value);
      setOpen(true);
      const transaction = focusTransaction(editor.state);
      editor.view.dispatch(closeHistory(transaction ?? editor.state.tr));
    }}
    onBlur={() => { composing.current = false; persist(); setSource(null); setOpen(false); if (!editor.isDestroyed) editor.view.dispatch(closeHistory(editor.state.tr)); }}
    onBeforeInput={event => {
      event.stopPropagation();
      if (["insertParagraph", "insertLineBreak"].includes((event.nativeEvent as InputEvent).inputType) && !composing.current) {
        event.preventDefault();
        finish();
      }
    }}
    onKeyDown={event => {
      const key = event.key.toLowerCase();
      const modifier = event.metaKey || event.ctrlKey;
      if (modifier && (key === "s" || key === "p")) return;
      event.stopPropagation();
      if ((event.key === "Enter" || event.key === "Escape") && !composing.current && !event.nativeEvent.isComposing) {
        event.preventDefault();
        finish();
      } else if (modifier && (key === "z" || key === "y")) {
        event.preventDefault();
        const command = key === "y" || event.shiftKey ? redo : undo;
        command(editor.state, transaction => editor.view.dispatch(transaction));
      } else if (modifier && key === "a" && textRef.current) {
        event.preventDefault();
        selectTitle(textRef.current);
      }
    }}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={() => { composing.current = false; persist(); }}
    onInput={event => { event.stopPropagation(); persist(); }}
  >{source ?? titleWithMath(caption.value)}</span>;
}
