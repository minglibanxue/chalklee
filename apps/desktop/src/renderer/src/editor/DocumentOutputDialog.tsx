import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DocumentOutputOptions } from "../../../shared/document/output";
import { ImportDialog } from "../conversion/SingleImport";
import { AppSelect } from "../ui/AppSelect";
import { changePaperView, chooseOutputVersion, initialOutputChoice, outputChoiceOptions, outputChoiceVersion, type OutputChoice, type OutputVersion, type PaperView } from "./outputChoice";

export type DocumentOutputAction = "pdf" | "docx" | "md" | "print";

const VERSIONS: { value: OutputVersion; label: string }[] = [
  { value: "student", label: "学生版" }, { value: "teacher", label: "教师版" }, { value: "both", label: "教师版和学生版" }
];

/**
 * Print or export the paper as it shows. The dialog starts from the paper and what is chosen in it shows on the paper
 * behind it at once, as the same switches under the paper do: there is one way the paper is shown, and it is what
 * goes out. With answers or analysis in it, the teacher first picks whose paper it is; a PDF or Word file can bring the
 * student's version with the teacher's. Only what the picked paper can vary is offered under it.
 */
export function DocumentOutputDialog({ action, view, paired, solutionsPresent, withNotes = false, pageCount, note, onView, onConfirm, onClose }: {
  action: DocumentOutputAction;
  /** The paper as shown when the dialog opens. */
  view: PaperView;
  /** The last file put out from this paper also brought the student's version, with or without room to write in. */
  paired: { studentAnswerSpace: boolean } | null;
  /** What the document holds: a paper without answers or analysis has no versions to pick. */
  solutionsPresent?: { answers: boolean; analysis: boolean };
  /** Some question has the teacher's note, which can go with the teacher's paper. */
  withNotes?: boolean;
  /** Pages of the paper as it shows now; left out while it is laid out again. */
  pageCount?: number;
  /** A line above the buttons, such as what Word leaves out. */
  note?: string | null;
  /** Shows a change on the paper behind the dialog. */
  onView(view: PaperView): void;
  onConfirm(options: DocumentOutputOptions, choice: OutputChoice): void;
  onClose(): void;
}) {
  const present = solutionsPresent ?? { answers: true, analysis: true };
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
  // The teacher's paper prints answers or analysis: the last of them cannot be left out.
  const solution = (kind: "answers" | "analysis", label: string) => teacher && present[kind]
    ? <label key={kind}><input type="checkbox" checked={shown[kind]}
      disabled={shown[kind] && changePaperView(shown, { [kind]: false }, present) === shown}
      onChange={event => change({ [kind]: event.target.checked })} />{label}</label> : null;
  const room = action !== "md"
    ? <label key="room" title="题后不带答案和解析时，解答题等要写过程的题没有作答区的，自动留出空白"><input type="checkbox" checked={shown.answerSpace} onChange={event => change({ answerSpace: event.target.checked })} />作答区</label> : null;
  const studentRoom = action !== "md"
    ? <label key="student-room" title="解答题等要写过程的题没有作答区的，自动留出空白"><input type="checkbox" checked={choice.studentAnswerSpace} onChange={event => update({ ...choice, studentAnswerSpace: event.target.checked })} />作答区</label> : null;
  const notes = withNotes && version !== "student"
    ? <label key="notes"><input type="checkbox" checked={shown.notes} onChange={event => change({ notes: event.target.checked })} />备注</label> : null;
  const contents = (legend: string, items: ReactNode[]) => items.some(Boolean) ? <fieldset><legend>{legend}</legend>{items}</fieldset> : null;
  const placement = teacher ? <label className="chalklee-output-placement"><span>答案与解析位置</span>
    <AppSelect value={shown.placement} label="答案与解析位置"
      options={[{ value: "after-question", label: "每道题后" }, { value: "end", label: "文档末尾" }]}
      onChange={value => change({ placement: value as PaperView["placement"] })} />
  </label> : null;
  return createPortal(<ImportDialog title={printing ? "打印" : action === "docx" ? "导出 Word" : action === "md" ? "导出 Markdown" : "导出 PDF"}
    className="chalklee-output-dialog" initialFocus='.chalklee-output-options [aria-checked="true"], .chalklee-output-options input, .chalklee-output-options button.primary' onClose={onClose}>
    <form className="chalklee-output-options" onSubmit={event => { event.preventDefault(); onConfirm(outputChoiceOptions(choice, present), choice); }}>
      {version ? <div className="chalklee-output-version" role="radiogroup" aria-label="版本">
        {VERSIONS.filter(item => pairs || item.value !== "both").map(item => <button key={item.value} type="button" role="radio"
          aria-checked={version === item.value} onClick={() => update(chooseOutputVersion(choice, item.value, present))}>{item.label}</button>)}
      </div> : null}
      {version === "both"
        // Two files: each says what it holds.
        ? <>{contents("教师版包含", [solution("answers", "答案"), solution("analysis", "解析"), room, notes])}{placement}{contents("学生版包含", [studentRoom])}</>
        : <>{contents("包含内容", [solution("answers", "答案"), solution("analysis", "解析"), room, notes])}{placement}</>}
      {note ? <p className="chalklee-output-note">{note}</p> : null}
      <footer>
        {pageCount && action !== "md" && action !== "docx" && version !== "both" ? <span className="chalklee-output-pages">共 {pageCount} 页</span> : null}
        <button type="button" onClick={onClose}>取消</button><button type="submit" className="primary">{printing ? "打印" : "导出"}</button>
      </footer>
    </form>
  </ImportDialog>, document.body);
}
