import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import { useEffect, useState } from "react";

/** Re-reads the document's styles after every change, its own or an undo. */
export function useChalkLeeStyleRevision(editor: Editor) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh(count => count + 1);
    editor.on("transaction", update);
    return () => { editor.off("transaction", update); };
  }, [editor]);
}

/** One edit to the style sheet, its own undo step. */
export function chalkLeeApplyStyle(editor: Editor, transaction: Transaction | null) {
  if (!transaction) return;
  editor.view.dispatch(closeHistory(transaction));
  editor.view.dispatch(closeHistory(editor.state.tr));
}
