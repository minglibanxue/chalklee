import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DocumentOutputOptions } from "../../../shared/document/output";
import { ImportDialog } from "../conversion/SingleImport";
import { AppSelect } from "../ui/AppSelect";
import { changePaperView, chooseOutputVersion, initialOutputChoice, outputChoiceOptions, outputChoiceVersion, outputSolutionsShown, paperViewOffersAnswerSpace, type OutputChoice, type OutputVersion, type PaperView } from "./outputChoice";

export type DocumentOutputAction = "pdf" | "docx" | "md" | "print";

const VERSIONS: { value: OutputVersion; label: string }[] = [
  { value: "teacher", label: "教师版" }, { value: "student", label: "学生版" }, { value: "both", label: "两版同时" }
];

/**
 * Print or export the paper as it shows. The dialog starts from the paper and what is chosen in it shows on the paper
 * behind it at once, as the same switches under the paper do: there is one way the paper is shown, and it is what
 * goes out. With answers or analysis in it, the teacher first picks whose paper it is; a PDF or Word file can bring the
 * student's version with the teacher's. Only what the picked paper can vary is offered under it.
 */
export function DocumentOutputDialog({ action, view, paired, solutionsPresent, withNotes = false, withAnswerSpace = true, pageCount, note, onView, onConfirm, onClose }: {
  action: DocumentOutputAction;
  /** The paper as shown when the dialog opens. */
  view: PaperView;
  /** The last file put out from this paper also brought the student's version. */
  paired: boolean;
  /** What the document holds: a paper without answers or analysis has no versions to pick. */
  solutionsPresent?: { answers: boolean; analysis: boolean };
  /** Some question has the teacher's note, which can go with the teacher's paper. */
  withNotes?: boolean;
  /** The document itself holds an answer area, aside from rooms added for the current view. */
  withAnswerSpace?: boolean;
  /** Pages of the paper as it shows now; left out while it is laid out again. */
  pageCount?: number;
  /** A line above the buttons, such as what Word leaves out. */
  note?: string | null;
  /** Shows a change on the paper behind the dialog. */
  onView(view: PaperView): void;
  onConfirm(options: DocumentOutputOptions, choice: OutputChoice): void;
  onClose(): void;
}) {
  const present = { ...(solutionsPresent ?? { answers: true, analysis: true }), notes: withNotes };
  const hasSolutions = outputSolutionsShown(present);
  const printing = action === "print";
  // A PDF or Word file can bring the student's version with it; printing and Markdown put out one paper.
  const pairs = action === "pdf" || action === "docx";
  const [choice, setChoice] = useState(() => initialOutputChoice(view, paired, pairs));
  const update = (next: OutputChoice) => {
    setChoice(next);
    if (next.view !== choice.view) onView(next.view);
  };
  const change = (next: Partial<PaperView>) => update({ ...choice, view: changePaperView(choice.view, next, present) });
  const version = outputChoiceVersion(choice, present);
  const teacher = version === "teacher" || version === "both";
  const shown = choice.view;
  // The teacher's paper keeps its teacher-only content: the last of answers/analysis (or notes when only notes exist) stays on.
  const solution = (kind: "answers" | "analysis", label: string) => teacher && present[kind]
    ? <label key={kind}><input type="checkbox" checked={shown[kind]}
      disabled={shown[kind] && changePaperView(shown, { [kind]: false }, present) === shown}
      onChange={event => change({ [kind]: event.target.checked })} />{label}</label> : null;
  const studentOnly = version === "student";
  const room = action !== "md" && paperViewOffersAnswerSpace(shown, present, withAnswerSpace)
    ? <label key="room" title={hasSolutions && shown.version === "teacher" && shown.placement === "after-question" ? "显示文档中已有的作答区" : "解答题等要写过程的题没有作答区的，自动留出空白"}><input type="checkbox"
      checked={studentOnly ? shown.studentAnswerSpace : shown.answerSpace}
      onChange={event => change(studentOnly ? { studentAnswerSpace: event.target.checked } : { answerSpace: event.target.checked })} />作答区</label> : null;
  const studentRoom = action !== "md"
    ? <label key="student-room" title="解答题等要写过程的题没有作答区的，自动留出空白"><input type="checkbox" checked={shown.studentAnswerSpace} onChange={event => change({ studentAnswerSpace: event.target.checked })} />作答区</label> : null;
  const notes = withNotes && version !== "student"
    ? <label key="notes"><input type="checkbox" checked={shown.notes}
      disabled={shown.notes && changePaperView(shown, { notes: false }, present) === shown}
      onChange={event => change({ notes: event.target.checked })} />备注</label> : null;
  const contents = (legend: string, items: ReactNode[], className?: string) => items.some(Boolean) ? <fieldset className={className}><legend>{legend}</legend>{items}</fieldset> : null;
  const placement = teacher && hasSolutions ? <label className="chalklee-output-placement"><span>答案与解析位置</span>
    <AppSelect value={shown.placement} label="答案与解析位置"
      options={[{ value: "after-question", label: "每道题后" }, { value: "end", label: "文档末尾" }]}
      onChange={value => change({ placement: value as PaperView["placement"] })} />
  </label> : null;
  const pairNote = version === "both" ? "学生版将自动保存在同目录旁。" : null;
  return createPortal(<ImportDialog title={printing ? "打印" : action === "docx" ? "导出 Word" : action === "md" ? "导出 Markdown" : "导出 PDF"}
    className="chalklee-output-dialog" initialFocus='.chalklee-output-options [aria-checked="true"], .chalklee-output-options input, .chalklee-output-options button.primary' onClose={onClose}>
    <form className="chalklee-output-options" onSubmit={event => { event.preventDefault(); onConfirm(outputChoiceOptions(choice, present), choice); }}>
      {version ? <div className="chalklee-output-version" role="radiogroup" aria-label="版本">
        {VERSIONS.filter(item => pairs || item.value !== "both").map(item => <button key={item.value} type="button" role="radio"
          aria-checked={version === item.value} onClick={() => update(chooseOutputVersion(choice, item.value, present))}>{item.label}</button>)}
      </div> : null}
      {version === "both"
        // Two files: teacher's group (contents + placement) separated from the student's copy below.
        ? <>{contents("教师版包含", [solution("answers", "答案"), solution("analysis", "解析"), room, notes])}{placement}{contents("学生版包含", [studentRoom], "chalklee-output-student-group")}</>
        : <>{contents("包含内容", [solution("answers", "答案"), solution("analysis", "解析"), room, notes])}{placement}</>}
      {pairNote ? <p className="chalklee-output-note">{pairNote}</p> : null}
      {note ? <p className="chalklee-output-note">{note}</p> : null}
      <footer>
        {pageCount && action !== "md" && action !== "docx" && version !== "both" ? <span className="chalklee-output-pages">共 {pageCount} 页</span> : null}
        <button type="button" onClick={onClose}>取消</button><button type="submit" className="primary">{printing ? "打印" : "导出"}</button>
      </footer>
    </form>
  </ImportDialog>, document.body);
}
