import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DocumentOutputOptions } from "../../../shared/document/output";
import { ImportDialog } from "../conversion/SingleImport";
import { AppSelect } from "../ui/AppSelect";
import { initialOutputChoice, outputChoiceLeavesRoom, outputChoiceOptions, outputChoicePrintsSolutions, type OutputChoice, type OutputVersion } from "./outputChoice";

export type DocumentOutputAction = "pdf" | "docx" | "md" | "print";

const VERSIONS: { value: OutputVersion; label: string }[] = [
  { value: "student", label: "学生版" }, { value: "teacher", label: "教师版" }, { value: "both", label: "教师版和学生版" }
];

/**
 * Print or export a document. With answers or analysis in it, the teacher first picks whose paper it is: the student's
 * leaves them out and leaves room to write in, the teacher's prints them, and a PDF or Word file can be both at once.
 * Only what the picked paper can vary is offered under it.
 */
export function DocumentOutputDialog({ action, initialOptions, solutionsPresent, withNotes = false, note, onConfirm, onClose }: {
  action: DocumentOutputAction;
  initialOptions: DocumentOutputOptions;
  /** What the document holds: a paper without answers or analysis has no versions to pick. */
  solutionsPresent?: { answers: boolean; analysis: boolean };
  /** Some question has the teacher's note, which can go with the teacher's paper. */
  withNotes?: boolean;
  /** A line above the buttons, such as what Word leaves out. */
  note?: string | null;
  onConfirm(options: DocumentOutputOptions): void;
  onClose(): void;
}) {
  const present = solutionsPresent ?? { answers: true, analysis: true };
  const printing = action === "print";
  // A PDF or Word file can bring the student's version with it; printing and Markdown put out one paper.
  const pairs = action === "pdf" || action === "docx";
  const [choice, setChoice] = useState(() => initialOutputChoice(initialOptions, present, pairs));
  const set = (next: Partial<OutputChoice>) => setChoice({ ...choice, ...next });
  const teacher = choice.version === "teacher" || choice.version === "both";
  // The teacher's paper prints answers or analysis: the last of them cannot be left out.
  const solution = (kind: "answers" | "analysis", label: string) => teacher && present[kind]
    ? <label key={kind}><input type="checkbox" checked={choice[kind]} disabled={choice[kind] && !outputChoicePrintsSolutions({ ...choice, [kind]: false }, present)}
      onChange={event => set({ [kind]: event.target.checked })} />{label}</label> : null;
  const room = action !== "md" && outputChoiceLeavesRoom(choice, present)
    ? <label key="room" title="题后不带答案和解析时，解答题等要写过程的题没有作答区的，自动留出空白"><input type="checkbox" checked={choice.answerSpace} onChange={event => set({ answerSpace: event.target.checked })} />作答区</label> : null;
  const notes = withNotes && choice.version !== "student"
    ? <label key="notes"><input type="checkbox" checked={choice.notes} onChange={event => set({ notes: event.target.checked })} />备注</label> : null;
  const contents = (legend: string, items: ReactNode[]) => items.some(Boolean) ? <fieldset><legend>{legend}</legend>{items}</fieldset> : null;
  const placement = teacher ? <label className="chalklee-output-placement"><span>答案与解析位置</span>
    <AppSelect value={choice.placement} label="答案与解析位置"
      options={[{ value: "after-question", label: "每道题后" }, { value: "end", label: "文档末尾" }]}
      onChange={value => set({ placement: value as OutputChoice["placement"] })} />
  </label> : null;
  return createPortal(<ImportDialog title={printing ? "打印" : action === "docx" ? "导出 Word" : action === "md" ? "导出 Markdown" : "导出 PDF"}
    className="chalklee-output-dialog" initialFocus='.chalklee-output-options [aria-checked="true"], .chalklee-output-options input, .chalklee-output-options button.primary' onClose={onClose}>
    <form className="chalklee-output-options" onSubmit={event => { event.preventDefault(); onConfirm(outputChoiceOptions(choice, present)); }}>
      {choice.version ? <div className="chalklee-output-version" role="radiogroup" aria-label="版本">
        {VERSIONS.filter(item => pairs || item.value !== "both").map(item => <button key={item.value} type="button" role="radio"
          aria-checked={choice.version === item.value} onClick={() => set({ version: item.value })}>{item.label}</button>)}
      </div> : null}
      {choice.version === "both"
        // Two files: each says what it holds, the room to write in being the student's.
        ? <>{contents("教师版包含", [solution("answers", "答案"), solution("analysis", "解析"), notes])}{placement}{contents("学生版包含", [room])}</>
        : <>{contents("包含内容", [solution("answers", "答案"), solution("analysis", "解析"), room, notes])}{placement}</>}
      {note ? <p className="chalklee-output-note">{note}</p> : null}
      <footer><button type="button" onClick={onClose}>取消</button><button type="submit" className="primary">{printing ? "打印" : "导出"}</button></footer>
    </form>
  </ImportDialog>, document.body);
}
