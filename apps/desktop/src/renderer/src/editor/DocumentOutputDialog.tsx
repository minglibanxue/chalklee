import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { parseOutputPageSelection, type DocumentOutputOptions } from "../../../shared/document/output";
import { ImportDialog } from "../conversion/SingleImport";
import { AppSelect } from "../ui/AppSelect";
import { SolutionLayoutChoice } from "./SolutionLayoutChoice";
import { changePaperView, chooseOutputVersion, initialOutputChoice, outputChoiceOptions, outputChoiceVersion, outputSolutionsShown, paperViewOffersAnswerSpace, type OutputChoice, type OutputVersion, type PaperView, type TeacherContentPresent } from "./outputChoice";

export type DocumentOutputAction = "pdf" | "docx" | "wsd" | "md" | "print";
type OutputPageMode = "all" | "current" | "solutions" | "custom";

const VERSIONS: { value: OutputVersion; label: string }[] = [
  { value: "teacher", label: "教师版" }, { value: "student", label: "学生版" }, { value: "both", label: "两版同时" }
];

/**
 * Print or export the paper as it shows. The dialog starts from the paper and what is chosen in it shows on the paper
 * behind it at once, as the same switches under the paper do: there is one way the paper is shown, and it is what
 * goes out. With answers or analysis in it, the teacher first picks whose paper it is; a PDF or Word file can bring the
 * student's version with the teacher's. Only what the picked paper can vary is offered under it.
 */
export function DocumentOutputDialog({ action, view, paired, solutionsPresent, withNotes = false, withAiMarks = false, withAnswerSpace = true, pageCount, currentPage, appendixPage, note, onView, onConfirm, onClose }: {
  action: DocumentOutputAction;
  /** The paper as shown when the dialog opens. */
  view: PaperView;
  /** The last file put out from this paper also brought the student's version. */
  paired: boolean;
  /** What the document holds: a paper without answers or analysis has no versions to pick. */
  solutionsPresent?: TeacherContentPresent;
  /** Some question has the teacher's note, which can go with the teacher's paper. */
  withNotes?: boolean;
  /** Some answer or analysis ChalkLee AI wrote waits to be checked, labelled “答案（AI）” unless the teacher's paper leaves it out. */
  withAiMarks?: boolean;
  /** The document itself holds an answer area, aside from rooms added for the current view. */
  withAnswerSpace?: boolean;
  /** Pages of the paper as it shows now; left out while it is laid out again. */
  pageCount?: number;
  /** Current 1-based page shown on screen, offered as a quick choice when printing or exporting PDF. */
  currentPage?: number;
  /** First sheet of the collected solutions after pagination. */
  appendixPage?: number;
  /** A line above the buttons, such as what Word leaves out. */
  note?: string | null;
  /** Shows a change on the paper behind the dialog. */
  onView(view: PaperView): void;
  onConfirm(options: DocumentOutputOptions, choice: OutputChoice, onlySolutions?: boolean): void;
  onClose(): void;
}) {
  const present = { ...(solutionsPresent ?? { answers: true, analysis: true }), notes: withNotes, aiMarks: withAiMarks };
  const hasSolutions = outputSolutionsShown(present);
  const printing = action === "print";
  // An exported PDF, Word or EE document can bring the student's version with it; printing and Markdown put out one paper.
  const pairs = action === "pdf" || action === "docx" || action === "wsd";
  const [choice, setChoice] = useState(() => initialOutputChoice(view, paired, pairs));
  const [pageMode, setPageMode] = useState<OutputPageMode>("all");
  const [pageRangeText, setPageRangeText] = useState("");
  const [pageErrorShown, setPageErrorShown] = useState(false);
  const pageInputRef = useRef<HTMLInputElement>(null);
  const update = (next: OutputChoice) => {
    if (pageMode === "solutions" && (next.view.placement !== "end" || next.view.version !== "teacher" || next.pair)) setPageMode("all");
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
    ? <label key="room" title={hasSolutions && shown.version === "teacher" && shown.placement === "after-question" ? "留出每道题的留白" : "留出题目下方的留白；解答题等要写过程的题自动留出"}><input type="checkbox"
      checked={studentOnly ? shown.studentAnswerSpace : shown.answerSpace}
      onChange={event => change(studentOnly ? { studentAnswerSpace: event.target.checked } : { answerSpace: event.target.checked })} />留白</label> : null;
  const studentRoom = action !== "md"
    ? <label key="student-room" title="留出题目下方的留白；解答题等要写过程的题自动留出"><input type="checkbox" checked={shown.studentAnswerSpace} onChange={event => change({ studentAnswerSpace: event.target.checked })} />留白</label> : null;
  const notes = withNotes && version !== "student"
    ? <label key="notes"><input type="checkbox" checked={shown.notes}
      disabled={shown.notes && changePaperView(shown, { notes: false }, present) === shown}
      onChange={event => change({ notes: event.target.checked })} />备注</label> : null;
  // Markdown writes 【答案】 for every answer, so only the other outputs say which ChalkLee AI wrote.
  const aiMarks = withAiMarks && teacher && hasSolutions && action !== "md"
    ? <label key="aiMarks" title="AI 写的答案和解析还没核对时，标签写作“答案（AI）”"><input type="checkbox" checked={shown.aiMarks}
      onChange={event => change({ aiMarks: event.target.checked })} />AI 标记</label> : null;
  const contents = (legend: string, items: ReactNode[], className?: string) => items.some(Boolean) ? <fieldset className={className}><legend>{legend}</legend>{items}</fieldset> : null;
  const placement = teacher && hasSolutions ? <><label className="chalklee-output-placement"><span>答案与解析位置</span>
    <AppSelect value={shown.placement} label="答案与解析位置"
      options={[{ value: "after-question", label: "每道题后" }, { value: "end", label: "文档末尾" }]}
      onChange={value => change({ placement: value as PaperView["placement"] })} />
  </label>
    {printing || action === "pdf" ? <SolutionLayoutChoice dialog view={shown} present={present} onChange={change} /> : null}
  </> : null;
  // Single-paper print and PDF output follow the laid-out sheets on screen; both versions paginate differently.
  const canPickPages = (action === "print" || (action === "pdf" && version !== "both")) && Boolean(pageCount && pageCount > 1);
  const safeCurrentPage = pageCount ? Math.max(1, Math.min(pageCount, currentPage ?? 1)) : 1;
  const customParsed = canPickPages && pageMode === "custom" ? parseOutputPageSelection(pageRangeText, pageCount) : null;
  const displayedPageError = customParsed && !customParsed.ok && (customParsed.reason === "range" || pageErrorShown) ? customParsed.error : null;
  const appendixPages = canPickPages && version === "teacher" && shown.placement === "end"
    && appendixPage !== undefined && pageCount !== undefined && appendixPage > 1 && appendixPage <= pageCount
    ? Array.from({ length: pageCount - appendixPage + 1 }, (_, i) => appendixPage + i) : undefined;
  const waitingForSolutions = pageMode === "solutions" && !appendixPages;
  const appendixLabel = shown.answers && present.answers
    ? shown.analysis && present.analysis ? "仅答案与解析" : "仅答案" : "仅解析";
  const selectedPages = !canPickPages ? undefined
    : pageMode === "solutions" ? appendixPages
    : pageMode === "current" ? [safeCurrentPage]
    : customParsed?.ok ? customParsed.pages
    : undefined;
  const pageRangePlaceholder = !pageCount || pageCount <= 2 ? "如 1" : pageCount === 3 ? "如 1、3" : pageCount === 4 ? "如 1-2、4" : "如 1-3、5";
  const pageSelector = canPickPages ? <div className="chalklee-output-pages-field">
    <span className="chalklee-output-field-label">页面</span>
    <div className="chalklee-output-pages-row" data-custom={pageMode === "custom" ? "true" : undefined}>
      <AppSelect className="chalklee-output-pages-select" value={pageMode} label="页面" menuWidth="fit"
        options={[
          { value: "all", label: "全部" },
          { value: "current", label: `当前页（第 ${safeCurrentPage} 页）` },
          ...(appendixPages || waitingForSolutions ? [{ value: "solutions", label: appendixLabel }] : []),
          { value: "custom", label: "指定页码" }
        ]}
        onChange={value => {
          const next = value as OutputPageMode;
          setPageMode(next);
          setPageErrorShown(false);
          if (next === "custom") requestAnimationFrame(() => pageInputRef.current?.focus());
        }} />
      {pageMode === "custom" ? <input ref={pageInputRef} type="text" className="chalklee-output-pages-input"
        aria-label="指定页码" aria-invalid={displayedPageError ? true : undefined}
        placeholder={pageRangePlaceholder} value={pageRangeText}
        onChange={event => { setPageRangeText(event.target.value); setPageErrorShown(false); }}
        onBlur={() => { if (pageRangeText.trim()) setPageErrorShown(true); }} /> : null}
    </div>
    {displayedPageError ? <p className="chalklee-output-pages-error" role="alert">{displayedPageError}</p> : null}
  </div> : null;
  const pairNote = version === "both" ? "学生版将自动保存在同目录旁。" : null;
  const pagesLabel = pageCount && (printing || action === "pdf")
    ? version === "both" ? `教师版共 ${pageCount} 页`
      : selectedPages && selectedPages.length < pageCount ? `已选 ${selectedPages.length} 页，共 ${pageCount} 页`
      : `共 ${pageCount} 页`
    : null;
  return createPortal(<ImportDialog title={printing ? "打印" : action === "docx" ? "导出 Word" : action === "wsd" ? "导出 EE 文档" : action === "md" ? "导出 Markdown" : "导出 PDF"}
    className="chalklee-output-dialog" initialFocus='.chalklee-output-options [aria-checked="true"], .chalklee-output-options input, .chalklee-output-options button.primary' onClose={onClose}>
    <form className="chalklee-output-options" onSubmit={event => {
      event.preventDefault();
      if (waitingForSolutions) return;
      if (canPickPages && pageMode === "custom" && customParsed && !customParsed.ok) {
        setPageErrorShown(true);
        pageInputRef.current?.focus();
        return;
      }
      const baseOptions = outputChoiceOptions(choice, present);
      if (!printing && action !== "pdf") delete baseOptions.subquestionSolutions;
      const pages = selectedPages && pageCount && selectedPages.length < pageCount ? selectedPages : undefined;
      if (pageMode === "solutions") onConfirm({ ...baseOptions, pages }, choice, true);
      else onConfirm(pages ? { ...baseOptions, pages } : baseOptions, choice);
    }}>
      {version ? <div className="chalklee-output-version" role="radiogroup" aria-label="版本">
        {VERSIONS.filter(item => pairs || item.value !== "both").map(item => <button key={item.value} type="button" role="radio"
          aria-checked={version === item.value} onClick={() => update(chooseOutputVersion(choice, item.value, present))}>{item.label}</button>)}
      </div> : null}
      {version === "both"
        // Two files: teacher's group (contents + placement) separated from the student's copy below.
        ? <>{contents("教师版包含", [solution("answers", "答案"), solution("analysis", "解析"), room, notes, aiMarks])}{placement}{contents("学生版包含", [studentRoom], "chalklee-output-student-group")}</>
        : <>{contents("包含内容", [solution("answers", "答案"), solution("analysis", "解析"), room, notes, aiMarks])}{placement}{pageSelector}</>}
      {pairNote ? <p className="chalklee-output-note">{pairNote}</p> : null}
      {note ? <p className="chalklee-output-note">{note}</p> : null}
      <footer>
        {pagesLabel ? <span className="chalklee-output-pages">{pagesLabel}</span> : null}
        <button type="button" onClick={onClose}>取消</button><button type="submit" disabled={waitingForSolutions} className="primary">{printing ? "打印" : "导出"}</button>
      </footer>
    </form>
  </ImportDialog>, document.body);
}
