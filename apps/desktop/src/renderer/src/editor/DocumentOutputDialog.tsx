import { useState } from "react";
import { createPortal } from "react-dom";
import type { DocumentOutputOptions } from "../../../shared/document/output";
import { ImportDialog } from "../conversion/SingleImport";
import { AppSelect } from "../ui/AppSelect";

export type DocumentOutputAction = "pdf" | "docx" | "md" | "print";
export function DocumentOutputDialog({ action, initialOptions, withNotes = false, note, onConfirm, onClose }: {
  action: DocumentOutputAction;
  initialOptions: DocumentOutputOptions;
  /** Some question has the teacher's note, which can go with the output. */
  withNotes?: boolean;
  /** A line above the buttons, such as what Word leaves out. */
  note?: string | null;
  onConfirm(options: DocumentOutputOptions): void;
  onClose(): void;
}) {
  const [options, setOptions] = useState(initialOptions);
  const printing = action === "print";
  // A version with answers or analysis can bring the student's version with it; printing makes one copy.
  const withSolutions = options.answers !== false || options.analysis !== false;
  return createPortal(<ImportDialog title={printing ? "打印" : action === "docx" ? "导出 Word" : action === "md" ? "导出 Markdown" : "导出 PDF"}
    className="chalklee-output-dialog" initialFocus=".chalklee-output-options input" onClose={onClose}>
    <form className="chalklee-output-options" onSubmit={event => { event.preventDefault(); onConfirm({ ...options, studentCopy: !printing && action !== "md" && withSolutions && Boolean(options.studentCopy) }); }}>
      <fieldset><legend>包含内容</legend>
        <label><input type="checkbox" checked={options.answers !== false} onChange={event => setOptions({ ...options, answers: event.target.checked })} />答案</label>
        <label><input type="checkbox" checked={options.analysis !== false} onChange={event => setOptions({ ...options, analysis: event.target.checked })} />解析</label>
        {action !== "md" ? <label><input type="checkbox" checked={options.answerSpace !== false} onChange={event => setOptions({ ...options, answerSpace: event.target.checked })} />作答区</label> : null}
        {withNotes ? <label><input type="checkbox" checked={options.notes !== false} onChange={event => setOptions({ ...options, notes: event.target.checked })} />备注</label> : null}
      </fieldset>
      <label className="chalklee-output-placement"><span>答案与解析位置</span>
        <AppSelect value={options.solutionPlacement ?? "after-question"} label="答案与解析位置" disabled={options.answers === false && options.analysis === false}
          options={[{ value: "after-question", label: "每道题后" }, { value: "end", label: "文档末尾" }]}
          onChange={value => setOptions({ ...options, solutionPlacement: value as DocumentOutputOptions["solutionPlacement"] })} />
      </label>
      {!printing && action !== "md" ? <fieldset className="chalklee-output-student">
        <label title={withNotes ? "在同一文件夹另存一份不含答案、解析和备注，留有作答区的文件" : "在同一文件夹另存一份不含答案和解析、留有作答区的文件"}><input type="checkbox" disabled={!withSolutions} checked={withSolutions && Boolean(options.studentCopy)}
          onChange={event => setOptions({ ...options, studentCopy: event.target.checked })} />同时导出学生版</label>
      </fieldset> : null}
      {note ? <p className="chalklee-output-note">{note}</p> : null}
      <footer><button type="button" onClick={onClose}>取消</button><button type="submit" className="primary">{printing ? "打印" : "导出"}</button></footer>
    </form>
  </ImportDialog>, document.body);
}
