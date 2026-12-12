import { Calendar, GraduationCap } from "lucide-react";
import { AppSelect } from "../ui/AppSelect";
import { QUESTION_GRADES, questionGradeLabel, questionYearsName, type QuestionContext } from "../../../shared/questionBank/search";

const AUTO = "auto";
// Two years or grades tagged at once, kept until one is chosen.
const SEVERAL = "several";

/**
 * A question's year and grade, which the question library filters by. Each row first offers what the question takes
 * on its own, marked “（自动）”: the year or grade its citation names (2018 蛟川二模), else its document's. Choosing
 * another sets it on this question as a year or grade tag; choosing the first again takes that off.
 */
export function ChalkLeeQuestionContextRows({ own, auto, disabled, knowledge, onChange }: {
  /** The years and grades the question is tagged with. */
  own: QuestionContext;
  auto: QuestionContext;
  disabled?: boolean;
  /** For a piece of knowledge: its grade only, taken from its document unless set on it. */
  knowledge?: boolean;
  onChange(kind: "year" | "grade", value: number | null): void;
}) {
  const latest = new Date().getFullYear() + 1;
  const years = [...new Set([...own.years, ...Array.from({ length: latest - 1990 + 1 }, (_, index) => latest - index)])].sort((left, right) => right - left);
  const automatic = (name: string) => name ? `${name}（自动）` : "未识别";
  const chosen = (values: number[]) => !values.length ? AUTO : values.length === 1 ? String(values[0]) : SEVERAL;
  return <>
    {knowledge ? null : <div className="chalklee-property-row">
      <Calendar size={16} strokeWidth={1.75} aria-hidden="true" /><span>年份</span>
      <AppSelect className="chalklee-property-select" label="题目年份" menuWidth="fit" menuAlign="end" value={chosen(own.years)} disabled={disabled}
        title="用于题库的年份筛选；自动时取出处中的年份，出处没写时与文档相同"
        options={[{ value: AUTO, label: automatic(questionYearsName(auto.years)) },
          ...own.years.length > 1 ? [{ value: SEVERAL, label: own.years.join("/") }] : [],
          ...years.map(year => ({ value: String(year), label: String(year) }))]}
        onChange={value => { if (value !== SEVERAL) onChange("year", value === AUTO ? null : Number(value)); }} />
    </div>}
    <div className="chalklee-property-row">
      <GraduationCap size={16} strokeWidth={1.75} aria-hidden="true" /><span>年级</span>
      <AppSelect className="chalklee-property-select" label={knowledge ? "知识年级" : "题目年级"} menuWidth="fit" menuAlign="end" value={chosen(own.grades)} disabled={disabled}
        title={knowledge ? "用于题库的年级筛选；自动时与文档相同" : "用于题库的年级筛选；自动时取出处中的年级，出处没写时与文档相同"}
        options={[{ value: AUTO, label: automatic(auto.grades.map(questionGradeLabel).join("/")) },
          ...own.grades.length > 1 ? [{ value: SEVERAL, label: own.grades.map(questionGradeLabel).join("/") }] : [],
          ...QUESTION_GRADES.map(grade => ({ value: String(grade.value), label: grade.label, group: grade.stage }))]}
        onChange={value => { if (value !== SEVERAL) onChange("grade", value === AUTO ? null : Number(value)); }} />
    </div>
  </>;
}
