import { Calendar, GraduationCap } from "lucide-react";
import { ChalkLeePropertySelect } from "./ChalkLeePropertySelect";
import { QUESTION_GRADES, questionGradeLabel, questionYearsName, type QuestionContext, type QuestionContextValue, type OwnQuestionContext } from "../../../shared/questionBank/search";

// Two years or grades tagged at once, kept until one is chosen.
const SEVERAL = "several";

function chosen(values: number[], unset?: boolean) {
  if (!values.length) return unset ? "" : null;
  return values.length === 1 ? String(values[0]) : SEVERAL;
}

/** Document properties and a question's corresponding tags share the same choices. */
export function ChalkLeeQuestionContextRows({ own, auto, disabled, document, knowledge, onChange }: {
  own: OwnQuestionContext;
  auto: QuestionContext;
  disabled?: boolean;
  document?: boolean;
  knowledge?: boolean;
  onChange(kind: "year" | "grade", value: QuestionContextValue): void;
}) {
  const latest = new Date().getFullYear() + 1;
  const years = [...new Set([...own.years, ...Array.from({ length: latest - 1990 + 1 }, (_, index) => latest - index)])].sort((left, right) => right - left);
  const source = document ? "自动时从文档标题、文件名和文件夹识别" : "自动时取出处中的年份或年级，出处没写时与文档相同";
  const choose = (kind: "year" | "grade", value: string | null) => {
    if (value !== SEVERAL) onChange(kind, value == null || value === "" ? value : Number(value));
  };
  return <>
    {knowledge ? null : <div className="chalklee-property-row">
      <Calendar size={16} strokeWidth={1.75} aria-hidden="true" /><span>年份</span>
      <ChalkLeePropertySelect label={document ? "年份" : "题目年份"} value={chosen(own.years, own.yearUnset)} disabled={disabled}
        title={`用于题库的年份筛选；${source}`} auto={questionYearsName(auto.years)}
        options={[...own.years.length > 1 ? [{ value: SEVERAL, label: own.years.join("/") }] : [],
          ...years.map(year => ({ value: String(year), label: String(year) }))]}
        onChange={value => choose("year", value)} />
    </div>}
    <div className="chalklee-property-row">
      <GraduationCap size={16} strokeWidth={1.75} aria-hidden="true" /><span>年级</span>
      <ChalkLeePropertySelect label={knowledge ? "知识年级" : document ? "年级" : "题目年级"} value={chosen(own.grades, own.gradeUnset)} disabled={disabled}
        title={knowledge ? "用于题库的年级筛选；自动时与文档相同" : `用于题库的年级筛选；${source}`}
        auto={auto.grades.map(questionGradeLabel).join("/")} allowUnset={!knowledge}
        options={[...own.grades.length > 1 ? [{ value: SEVERAL, label: own.grades.map(questionGradeLabel).join("/") }] : [],
          ...QUESTION_GRADES.map(grade => ({ value: String(grade.value), label: grade.label, group: grade.stage }))]}
        onChange={value => choose("grade", value)} />
    </div>
  </>;
}
