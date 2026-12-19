import type { Editor } from "@tiptap/core";
import { ChevronLeft, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CHALKLEE_KIND_NAME_LIMIT, chalkLeeKindName } from "../../../shared/document/blockKinds";
import { chalkLeeBoxKindChoices } from "./boxKinds";
import { chalkLeeRememberKind, chalkLeeRememberedKinds } from "./kindMemory";

/** 插入知识: the kinds of knowledge the document can have, a click inserting one, and a new kind written in its place. */
export function ChalkLeeKnowledgeKindPicker({ editor, byKeyboard = false, onPick, onBack }: {
  editor: Editor;
  /** Opened from the keyboard: focus goes to the first kind. */
  byKeyboard?: boolean;
  onPick(word: string): void;
  onBack(): void;
}) {
  const kinds = useMemo(() => chalkLeeBoxKindChoices(editor.state.doc, chalkLeeRememberedKinds().knowledge)
    .filter(kind => kind.group === "knowledge" && kind.word), [editor]);
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState("");
  const list = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (byKeyboard) list.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }); }, [byKeyboard]);
  useEffect(() => { if (writing) input.current?.focus({ preventScroll: true }); }, [writing]);
  const add = () => {
    const name = chalkLeeKindName(draft);
    if (!name) return;
    chalkLeeRememberKind("knowledge", name);
    onPick(name);
  };
  return <div className="chalklee-table-size-picker chalklee-kind-picker" onKeyDown={event => {
    if (event.key !== "Escape") return;
    event.preventDefault(); event.stopPropagation();
    if (writing) { setWriting(false); setDraft(""); } else onBack();
  }}>
    <header>
      <button type="button" aria-label="返回插入列表" title="返回（Esc）" onMouseDown={event => event.preventDefault()} onClick={onBack}><ChevronLeft size={14} /></button>
      <strong>插入知识</strong>
    </header>
    <div ref={list} className="chalklee-insert-grid" data-columns={2}>
      {kinds.map(kind => <button key={kind.key} type="button" role="menuitem" className="chalklee-insert-item" title={kind.word}
        onMouseDown={event => event.preventDefault()} onClick={() => onPick(kind.word)}><span>{kind.word}</span></button>)}
      {writing ? <input ref={input} className="chalklee-kind-picker-input" value={draft} maxLength={CHALKLEE_KIND_NAME_LIMIT} placeholder="种类名称" aria-label="新种类的名称"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); add(); }
          // Arrows and Home move in what is written, not among the kinds.
          else if (event.key !== "Escape") event.stopPropagation();
        }} />
        : <button type="button" role="menuitem" className="chalklee-insert-item" onMouseDown={event => event.preventDefault()} onClick={() => setWriting(true)}>
          <Plus className="chalklee-insert-icon" size={14} aria-hidden="true" /><span>新种类</span></button>}
    </div>
  </div>;
}
