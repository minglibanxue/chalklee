import type { Editor } from "@tiptap/core";
import { closeHistory, redo, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { CHALKLEE_NOTE_MAX_LENGTH } from "@chalklee/format";
import { X } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { questionNote } from "../../../shared/document/note";
import { chalkLeeQuestionRegionTransaction } from "./editorContext";

/** Sent on the editor's element when a note is opened on a question, so hidden notes show again. */
export const CHALKLEE_QUESTION_NOTE_OPEN_EVENT = "chalklee-question-note-open";

/**
 * Where a note goes when the paper around it cannot change, as on a question bank card: straight to the question's
 * document, the note kept when the teacher leaves it.
 */
export interface ChalkLeeQuestionNoteKeeper {
  /** Resolves once the document has the note; null removes it. */
  save(questionId: string, note: string | null): Promise<void>;
  /** The teacher went into the note. */
  focus?(): void;
}
export const ChalkLeeQuestionNoteKeeperContext = createContext<ChalkLeeQuestionNoteKeeper | null>(null);

function questionPosition(doc: ProseMirrorNode, id: string) {
  let position: number | null = null;
  doc.descendants((node, offset) => {
    if (position !== null) return false;
    if ((node.type.name === "question" || node.type.name === "questionGroup") && node.attrs.id === id) {
      position = offset;
      return false;
    }
    return !node.isTextblock;
  });
  return position;
}

/** Whether any question of the paper has a note, for showing the note switch. */
export function chalkLeeDocumentHasQuestionNotes(doc: ProseMirrorNode) {
  let found = false;
  doc.descendants(node => {
    if (found) return false;
    if ((node.type.name === "question" || node.type.name === "questionGroup") && typeof node.attrs.note === "string" && node.attrs.note.trim()) found = true;
    return !node.isTextblock;
  });
  return found;
}

/**
 * The question's note as typed, found again by its id since the question may have moved. Nothing, or null,
 * removes the note; blank space typed so far stays until the note is done.
 */
export function chalkLeeQuestionNoteTransaction(state: EditorState, questionId: string, value: string | null) {
  const position = questionPosition(state.doc, questionId);
  const node = position === null ? null : state.doc.nodeAt(position);
  if (position === null || !node) return null;
  const note = value ? value.slice(0, CHALKLEE_NOTE_MAX_LENGTH) : null;
  if ((node.attrs.note ?? null) === note) return null;
  return state.tr.setNodeMarkup(position, undefined, { ...node.attrs, note });
}

/** The caret goes into the question only when it is elsewhere; inside the question it stays where the teacher left it. */
function questionBodyTransaction(state: EditorState, questionId: string) {
  const position = questionPosition(state.doc, questionId);
  const node = position === null ? null : state.doc.nodeAt(position);
  if (position === null || !node) return null;
  if (state.selection.from > position && state.selection.to < position + node.nodeSize) return null;
  return chalkLeeQuestionRegionTransaction(state, questionId, node.type.name === "questionGroup" ? "questionMaterial" : "questionStem");
}

/**
 * The teacher's note under a question, a slip of plain text written where it shows. Every change is a step of the
 * paper's history, so ⌘Z in the note undoes as it does on the paper. On a paper that cannot change, a keeper writes
 * the note to its document when the teacher leaves it; Esc puts back what it said.
 */
export function ChalkLeeQuestionNote({ editor, questionId, note, autoFocus, onClose }: {
  editor: Editor;
  questionId: string;
  note: string | null;
  /** Just added from the margin: the note takes the caret. */
  autoFocus: boolean;
  /** The note was left empty or removed. */
  onClose(): void;
}) {
  const textRef = useRef<HTMLTextAreaElement>(null);
  const keeper = useContext(ChalkLeeQuestionNoteKeeperContext);
  const kept = keeper && !editor.isEditable ? keeper : null;
  const editable = editor.isEditable || Boolean(kept);
  // Esc on a kept note leaves without keeping what was typed.
  const cancelled = useRef(false);
  const composing = useRef(false);
  // Removing moves the caret back to the paper; the note it leaves is not kept again on the way out.
  const removing = useRef(false);
  const [draft, setDraft] = useState(note ?? "");
  // Follow the paper's undo and edits made elsewhere, never a composition under way.
  useEffect(() => {
    if (!composing.current) setDraft(value => value === (note ?? "") ? value : note ?? "");
  }, [note]);
  useLayoutEffect(() => {
    if (autoFocus && editor.isEditable) textRef.current?.focus();
  }, [autoFocus, editor]);
  // Undone back to before it was written, the note goes while it has the caret; the caret goes back to the paper.
  // Only once the note has really left the page: React's development check unmounts and mounts it again in place.
  useLayoutEffect(() => () => {
    const element = textRef.current;
    if (!element || element !== element.ownerDocument.activeElement) return;
    queueMicrotask(() => { if (!element.isConnected && !editor.isDestroyed) editor.view.focus(); });
  }, [editor]);

  const keep = (value: string | null) => {
    if (editor.isDestroyed) return;
    const transaction = chalkLeeQuestionNoteTransaction(editor.state, questionId, value);
    if (transaction) editor.view.dispatch(transaction);
  };
  const backToQuestion = () => {
    if (editor.isDestroyed) return;
    const transaction = questionBodyTransaction(editor.state, questionId);
    editor.view.dispatch(closeHistory(transaction ?? editor.state.tr));
    editor.view.focus();
  };
  const keepNow = (value: string) => {
    if (!kept) return;
    const next = questionNote(value);
    if (next === questionNote(note)) return;
    void kept.save(questionId, next).catch(() => setDraft(note ?? ""));
  };
  const remove = () => {
    if (kept) { removing.current = true; setDraft(""); keepNow(""); return; }
    removing.current = true;
    keep(null);
    if (!editor.isDestroyed) editor.view.dispatch(closeHistory(editor.state.tr));
    onClose();
    backToQuestion();
  };

  return <div
    className="chalklee-question-note"
    data-chalklee-question-note=""
    contentEditable={false}
    onPointerDown={event => event.stopPropagation()}
    onMouseDown={event => {
      event.stopPropagation();
      if (event.target === event.currentTarget || (event.target as HTMLElement).classList.contains("chalklee-question-note-label")) {
        event.preventDefault();
        textRef.current?.focus();
      }
    }}
    onClick={event => event.stopPropagation()}
    onDropCapture={event => { event.preventDefault(); event.stopPropagation(); }}
  >
    <span className="chalklee-question-note-label" aria-hidden="true">备注</span>
    <textarea
      ref={textRef}
      className="chalklee-question-note-text"
      data-chalklee-question-note-text=""
      value={draft}
      rows={1}
      maxLength={CHALKLEE_NOTE_MAX_LENGTH}
      readOnly={!editable}
      tabIndex={editable ? 0 : -1}
      spellCheck={false}
      placeholder="添加备注"
      aria-label="题目备注"
      onFocus={() => {
        removing.current = false;
        cancelled.current = false;
        if (kept) { kept.focus?.(); return; }
        // The paper's selection moves into this question, so its properties and margin stay with it.
        const transaction = questionBodyTransaction(editor.state, questionId);
        editor.view.dispatch(closeHistory(transaction ?? editor.state.tr));
      }}
      onBlur={event => {
        composing.current = false;
        if (removing.current) return;
        if (kept) {
          if (cancelled.current) setDraft(note ?? "");
          else keepNow(event.currentTarget.value);
          return;
        }
        const left = questionNote(event.currentTarget.value);
        keep(left);
        if (!editor.isDestroyed) editor.view.dispatch(closeHistory(editor.state.tr));
        if (!left) onClose();
      }}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={event => { composing.current = false; if (!kept) keep(event.currentTarget.value); }}
      onChange={event => {
        setDraft(event.currentTarget.value);
        if (!composing.current && !kept) keep(event.currentTarget.value);
      }}
      onPaste={event => event.stopPropagation()}
      onCopy={event => event.stopPropagation()}
      onCut={event => event.stopPropagation()}
      onKeyDown={event => {
        // The paper's Save and Print shortcuts still work in the note.
        const key = event.key.toLowerCase();
        const modifier = event.metaKey || event.ctrlKey;
        if (modifier && (key === "s" || key === "p")) return;
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return;
        if (event.key === "Escape") {
          event.preventDefault();
          if (kept) { cancelled.current = true; event.currentTarget.blur(); return; }
          event.currentTarget.blur();
          backToQuestion();
        } else if (kept) {
          // The text box undoes its own typing; the paper has no history here.
        } else if (modifier && (key === "z" || key === "y")) {
          event.preventDefault();
          const command = key === "y" || event.shiftKey ? redo : undo;
          command(editor.state, transaction => editor.view.dispatch(transaction));
        }
      }}
    />
    {editable ? <button type="button" className="chalklee-question-note-remove" title="删除备注" aria-label="删除备注"
      onMouseDown={event => { event.preventDefault(); event.stopPropagation(); }}
      onClick={event => { event.preventDefault(); event.stopPropagation(); remove(); }}><X size={12} strokeWidth={2.2} /></button> : null}
  </div>;
}
