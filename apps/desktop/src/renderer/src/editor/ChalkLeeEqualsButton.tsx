import { useEffect, useState } from "react";
import { Equal } from "lucide-react";
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { ToolbarButton } from "./toolbarControls";
import { equalsAction, toggleEqualsTransaction } from "./equalsAlignment";

export function ChalkLeeEqualsButton({ editor, onClose }: { editor: Editor | null; onClose?(): void }) {
  const [active, setActive] = useState<boolean | null>(null);
  useEffect(() => {
    if (!editor) return;
    const read = () => setActive(equalsAction(editor.state)?.active ?? null);
    read();
    editor.on("selectionUpdate", read);
    editor.on("update", read);
    return () => { editor.off("selectionUpdate", read); editor.off("update", read); };
  }, [editor]);
  const toggle = () => {
    if (!editor) return;
    const transaction = toggleEqualsTransaction(editor.state);
    if (!transaction) return;
    editor.view.dispatch(transaction);
    editor.view.dispatch(closeHistory(editor.state.tr));
    onClose?.();
    editor.view.focus();
  };
  const label = active ? "取消等号对齐" : "按等号对齐";
  if (!onClose) return <ToolbarButton label={label} active={Boolean(active)} disabled={active === null} onClick={toggle}><Equal size={15} /></ToolbarButton>;
  return <button type="button" className={active ? "active" : ""} disabled={active === null}
    onMouseDown={event => event.preventDefault()} onClick={toggle}>
    <Equal size={15} /><span>{label}</span>
  </button>;
}
