import type { Editor } from "@tiptap/core";
import { ArrowDownUp, ListOrdered } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ChalkLeeKindByWriting } from "./ChalkLeeKindByWriting";
import { chalkLeeQuestionTypeMarks } from "./questionTypeMarks";
import { chalkLeeApplyStyle } from "./styleSteps";
import { chalkLeeTypeOrder, chalkLeeTypeOrderTransaction, type ChalkLeeTypeOrder, type ChalkLeeTypeOrderKnowledge } from "./typeOrder";

const hasQuestion = (editor: Editor) => {
  let found = false;
  editor.state.doc.descendants(node => {
    if (found) return false;
    if (node.type.name === "question" || node.type.name === "questionGroup") found = true;
    return !found && !node.isTextblock;
  });
  return found;
};

/**
 * 题目, on 整理's page of 排版: the questions brought together by type, 按题型排, which says how many move and, pointed
 * at, the order they will stand in; and the questions opening with words the teacher types set to a kind. Both are
 * there whenever the document has questions, as they are what the teacher comes to do, found or not; a lecture keeps
 * the order of its lesson and is not offered the first. 按规则识别题目 is there with no question read yet as well.
 */
export function ChalkLeeTidyQuestions({ editor, course, knowledge, onOpenRules, onNotice }: {
  editor: Editor;
  /** The paper's stage and subject, whose types and their order it follows. */
  course: string | null;
  /** The knowledge on the paper: standing in its lessons, it makes the document a lecture. */
  knowledge: readonly ChalkLeeTypeOrderKnowledge[];
  onOpenRules?(): void;
  onNotice(text: string): void;
}) {
  const [state, setState] = useState<{ questions: boolean; order: ChalkLeeTypeOrder | null }>({ questions: false, order: null });
  const read = useCallback(() => {
    if (editor.isDestroyed) return;
    const questions = hasQuestion(editor);
    setState({ questions, order: questions ? chalkLeeTypeOrder(editor.state.doc, course, chalkLeeQuestionTypeMarks(editor.state), knowledge) : null });
  }, [editor, course, knowledge]);
  useEffect(() => {
    read();
    // The paper is read again a moment after it changes, never on every step of a change.
    let timer: number | undefined;
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(read, 400); };
    editor.on("update", later);
    return () => { window.clearTimeout(timer); editor.off("update", later); };
  }, [editor, read]);
  if (!state.questions && !onOpenRules) return null;
  const { order } = state;
  const sort = () => {
    const transaction = chalkLeeTypeOrderTransaction(editor.state, course, chalkLeeQuestionTypeMarks(editor.state), knowledge);
    if (!transaction || !order) return;
    chalkLeeApplyStyle(editor, transaction);
    onNotice(`已挪动 ${order.moved} 道题${order.added ? `，补上 ${order.added} 个大题标题` : ""}，可撤销`);
    read();
  };
  return <section className="chalklee-inspector-section" aria-label="题目">
    <header><strong>题目</strong></header>
    <div className="chalklee-property-card">
      {order ? <button type="button" className="chalklee-property-row chalklee-property-link chalklee-option-add" disabled={!order.moved}
        title={order.moved ? `排好后：${order.types.map(item => `${item.type} ${item.count}`).join("、")}` : undefined} onClick={sort}>
        <ArrowDownUp size={15} strokeWidth={2} aria-hidden="true" /><span>按题型排</span>
        <small>{order.moved ? `挪动 ${order.moved} 道` : "已排好"}</small>
      </button> : null}
      {onOpenRules ? <button type="button" className="chalklee-property-row chalklee-property-link chalklee-option-add" onClick={onOpenRules}>
        <ListOrdered size={15} strokeWidth={2} aria-hidden="true" /><span>按规则识别题目</span>
      </button> : null}
      {state.questions ? <ChalkLeeKindByWriting editor={editor} onNotice={onNotice} /> : null}
    </div>
  </section>;
}
