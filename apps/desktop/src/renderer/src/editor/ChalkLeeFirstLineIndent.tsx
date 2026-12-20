import type { Editor } from "@tiptap/core";
import { useEffect, useState } from "react";
import { FirstLineIndent } from "../ui/lucideBackports";
import { chalkLeeFirstLineIndented } from "./firstLineIndent";
import { ToolbarButton } from "./toolbarControls";

/** Whether the selected lines are set in as the paper draws them, and null where none can be: read a frame after each change. */
function useFirstLineIndented(editor: Editor | null): boolean | null {
  const [indented, setIndented] = useState<boolean | null>(null);
  useEffect(() => {
    if (!editor) return;
    let frame = 0;
    const read = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if (!editor.isDestroyed) setIndented(chalkLeeFirstLineIndented(editor)); });
    };
    read();
    editor.on("transaction", read);
    return () => { cancelAnimationFrame(frame); editor.off("transaction", read); };
  }, [editor]);
  return indented;
}

/**
 * 首行缩进 on the toolbar, or in its indent menu once that folds: pressed where the first line is set in, by the
 * paragraph itself or by 正文 set so throughout in 排版.
 */
export function ChalkLeeFirstLineIndentButton({ editor, menu = false, onClick }: { editor: Editor | null; menu?: boolean; onClick(): void }) {
  const indented = useFirstLineIndented(editor);
  if (!menu) return <ToolbarButton label="首行缩进" active={indented === true} disabled={indented === null} onClick={onClick}><FirstLineIndent size={15} /></ToolbarButton>;
  return <button type="button" className={indented ? "active" : ""} disabled={indented === null} onMouseDown={event => event.preventDefault()} onClick={onClick}>
    <FirstLineIndent size={15} /><span>首行缩进</span>
  </button>;
}
