import type { Editor } from "@tiptap/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RuleConversionPanel, type RulePanelDocument } from "../conversion/RuleConversionPanel";
import { chalkLeeRulesPreview, chalkLeeRulesTransaction, type ChalkLeeRuleLine } from "./documentRules";
import { paperViewport } from "./paperViewport";
import { chalkLeeApplyStyle } from "./styleSteps";
import { chalkLeeTidyClear, chalkLeeTidyKey, chalkLeeTidyShow } from "./tidyMode";

/**
 * 按规则识别题目, in the right pane beside the open document: the markers tried on it as it stands, whether ChalkLee AI,
 * the rules or the teacher made it, and applied in one undoable step. A line picked in the list is outlined on the paper.
 */
export function ChalkLeeRulesPanel({ editor, onNotice, onClose }: { editor: Editor; onNotice(text: string): void; onClose(): void }) {
  const [doc, setDoc] = useState(editor.state.doc);
  const lines = useRef<readonly ChalkLeeRuleLine[]>([]);
  useEffect(() => {
    let timer: number | undefined;
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { if (!editor.isDestroyed) setDoc(editor.state.doc); }, 400); };
    editor.on("update", later);
    return () => {
      window.clearTimeout(timer); editor.off("update", later);
      if (!editor.isDestroyed && chalkLeeTidyKey.getState(editor.state)?.items.length) editor.view.dispatch(chalkLeeTidyClear(editor.state));
    };
  }, [editor]);

  const show = useCallback((index: number) => {
    const id = lines.current[index]?.id;
    let from = -1, to = -1;
    if (id) editor.state.doc.descendants((node, position) => {
      if (from >= 0) return false;
      if (node.isBlock && node.attrs.id === id) { from = position; to = position + node.nodeSize; }
      return from < 0 && !node.isTextblock;
    });
    if (from < 0) return;
    editor.view.dispatch(chalkLeeTidyShow(editor.state, [{ group: "heading", id, from, to, level: 1, words: "", reason: "" }], 0));
    const root = editor.view.dom, scroller = root.closest(".chalklee-editor-scroll");
    const bring = () => {
      scroller?.removeEventListener("chalklee:pagination-change", bring, true);
      root.querySelector(".chalklee-tidy-hit.current")?.scrollIntoView({ block: "center", inline: "nearest" });
    };
    const viewport = paperViewport(editor);
    if (viewport && (from < viewport.start || to > viewport.end)) {
      scroller?.addEventListener("chalklee:pagination-change", bring, true);
      if (viewport.reveal?.(from)) return;
      scroller?.removeEventListener("chalklee:pagination-change", bring, true);
    }
    requestAnimationFrame(bring);
  }, [editor]);

  const paper = useMemo((): RulePanelDocument => ({
    revision: doc,
    read(set) {
      const preview = chalkLeeRulesPreview(editor.state, set);
      lines.current = preview.lines;
      return preview;
    },
    show,
    apply(set) {
      const before = chalkLeeRulesPreview(editor.state, set).lines, transaction = chalkLeeRulesTransaction(editor.state, set);
      if (transaction) {
        chalkLeeApplyStyle(editor, transaction);
        const made = before.filter(line => line.changed && line.kind === "question").length;
        onNotice(made ? `已识别出 ${made} 道题，可撤销` : "已按标记调整，可撤销");
      }
      onClose();
    }
  }), [doc, editor, show, onNotice, onClose]);
  return <RuleConversionPanel sourcePath="" document={paper} onClose={onClose} />;
}
