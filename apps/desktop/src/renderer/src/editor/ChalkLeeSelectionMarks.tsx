import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { BookOpenText, CornerLeftUp, SquarePen } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { chalkLeeKnowledgeBounds, chalkLeeKnowledgeSelection, type ChalkLeeKnowledgePiece } from "./knowledgePieces";
import { chalkLeeMarkQuestionsTransaction, chalkLeeQuestionMarkOffer } from "./questionMarking";
import { useChalkLeeSelectionMarginPlace } from "./selectionMarginPlace";

type Place = {
  left: number;
  top: number;
  question: "make" | "join" | null;
  /** The question 并入 adds to, as 第 5 题. */
  questionName: string | null;
  knowledgeFirst: string | null;
  knowledgeLast: string | null;
};

/**
 * What the teacher can say selected words are, in the right margin beside them, as a word processor shows a comment
 * button beside selected text: 设为题目 (or, for words left after a question, 并入第 N 题) and 设为知识. It waits while
 * the selection is being dragged, and stays in view beside a selection taller than the window.
 */
export function ChalkLeeSelectionMarks({ editor, active, spans, onMarkKnowledge, onNotice }: {
  editor: Editor;
  active: boolean;
  spans: readonly ChalkLeeKnowledgePiece[];
  onMarkKnowledge(range: { firstId: string; lastId: string }): void;
  onNotice(notice: string): void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const spansRef = useRef(spans);
  spansRef.current = spans;
  const locate = (state: Editor["state"]) => {
    const selected = chalkLeeKnowledgeSelection(state);
    // Already a piece, as right after 设为知识: it has been said what it is. Or a box selected whole inside one, as after
    // knowledge ending in a box is put in, which is part of it rather than a piece to make.
    const piece = selected && spansRef.current.some(span => span.from === selected.from && span.to === selected.to);
    const knowledge = selected && !piece && !spansRef.current.some(span => selected.from === selected.to && span.from <= selected.from && selected.to <= span.to) ? selected : null;
    const question = piece ? null : chalkLeeQuestionMarkOffer(state);
    const bounds = knowledge ? chalkLeeKnowledgeBounds(state.doc, knowledge) : null;
    if (!question && !bounds) return null;
    return {
      from: question?.from ?? bounds!.from,
      lastFrom: question?.lastFrom ?? bounds!.to - state.doc.child(knowledge!.to).nodeSize,
      extra: {
        question: question?.kind ?? null,
        questionName: question?.kind === "join" ? question.name : null,
        knowledgeFirst: bounds ? knowledge!.firstId : null,
        knowledgeLast: bounds ? knowledge!.lastId : null
      }
    };
  };
  // Placed again once what it offers is drawn, so a wider pill still keeps clear of the window's edge.
  const [offered, setOffered] = useState("");
  const revision = useMemo(() => ({ spans, offered }), [spans, offered]);
  const place = useChalkLeeSelectionMarginPlace<Place>(editor, active, rootRef, locate, revision);
  const offer = place ? `${place.question}|${place.questionName}|${place.knowledgeFirst !== null}` : "";
  useLayoutEffect(() => { setOffered(offer); }, [offer]);

  const markQuestions = () => {
    const result = chalkLeeMarkQuestionsTransaction(editor.state);
    if (!result) return;
    editor.view.dispatch(closeHistory(result.transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.view.focus();
    onNotice(result.notice);
  };
  const shown = place;
  return <div ref={rootRef} className="chalklee-question-add chalklee-question-merge" role="group" aria-label="标记选中的内容"
    style={shown ? { left: shown.left, top: shown.top } : { left: 0, top: 0, visibility: "hidden", pointerEvents: "none" }} aria-hidden={shown ? undefined : true}>
    {shown?.question === "make" ? <button type="button" title="按题号、选项、答案和解析把选中的内容设为题目，可撤销"
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => { event.preventDefault(); markQuestions(); }}>
      <SquarePen size={14} strokeWidth={1.9} /><span>设为题目</span>
    </button> : null}
    {shown?.question === "join" ? <button type="button" title={`把选中的选项、答案和解析放回${shown.questionName}，可撤销`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => { event.preventDefault(); markQuestions(); }}>
      <CornerLeftUp size={14} strokeWidth={1.9} /><span>并入{shown.questionName}</span>
    </button> : null}
    {shown?.knowledgeFirst && shown.knowledgeLast ? <button type="button" title="把选中的内容设为一段知识，可在题库中搜到，可撤销"
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.preventDefault();
        if (shown.knowledgeFirst && shown.knowledgeLast) onMarkKnowledge({ firstId: shown.knowledgeFirst, lastId: shown.knowledgeLast });
      }}>
      <BookOpenText size={14} strokeWidth={1.9} /><span>设为知识</span>
    </button> : null}
  </div>;
}
