import type { PaperView, TeacherContentPresent } from "./outputChoice";

type Count = NonNullable<PaperView["solutionColumns"]>;
type Place = NonNullable<PaperView["subquestionSolutions"]>;
export const columnLabel = (count: Count) => ["一栏", "两栏", "三栏"][count - 1];
export const subquestionLabel = (place: Place) => place === "each" ? "各小题下方" : "大题末尾";

/** One additional choice, shared by the paper, print and PDF. */
export function SolutionLayoutChoice({ view, present, dialog, disabled, onChange }: {
  view: PaperView;
  present: TeacherContentPresent;
  dialog?: boolean;
  disabled?: boolean;
  onChange(change: Partial<PaperView>): void;
}) {
  const end = view.placement === "end";
  if (!end && !present.subquestionSolutions) return null;
  const label = end ? "答案与解析分栏" : "小题答案与解析";
  const choices = end ? [1, 2, 3] as const : ["together", "each"] as const;
  const value = end ? view.solutionColumns ?? 1 : view.subquestionSolutions ?? present.subquestionSolutions;
  const choose = (option: Count | Place) => onChange(typeof option === "number" ? { solutionColumns: option } : { subquestionSolutions: option });
  const field = <>
    <span className={dialog ? "chalklee-output-field-label" : "chalklee-view-settings-sublabel"}>{label}</span>
    <div className="chalklee-view-settings-segment" role="radiogroup" aria-label={label}>
      {choices.map((option, index) => <button key={option} type="button" role="radio" aria-checked={value === option}
        disabled={disabled} tabIndex={value === option ? 0 : -1} onMouseDown={event => event.preventDefault()}
        onClick={() => choose(option)}
        onKeyDown={event => {
          const delta = ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : 0;
          if (!delta) return;
          event.preventDefault();
          const next = (index + delta + choices.length) % choices.length;
          event.currentTarget.parentElement?.querySelectorAll("button")[next].focus();
          choose(choices[next]);
        }}>{typeof option === "number" ? columnLabel(option) : subquestionLabel(option)}</button>)}
    </div>
  </>;
  return dialog ? <div className="chalklee-output-columns">{field}</div> : field;
}
