import { Book, Calendar, ChevronDown, ChevronRight, CircleCheck, Flower2, GraduationCap, LibraryBig, ListOrdered, MessageSquareText, NotebookPen, PanelBottom, PanelLeftDashed, PanelTop, Plus, Stamp, TableOfContents, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CHALKLEE_NOTE_MAX_LENGTH, type ChalkLeePageAppearance } from "@chalklee/format";
import type { ChalkLeeQuestionStats } from "../../../shared/document/questionStats";
import { ChalkLeeRegionRow } from "./ChalkLeeRegionRow";
import { QUESTION_GRADES, QUESTION_SUBJECTS, questionGradeLabel, questionYearsName } from "../../../shared/questionBank/search";
import { PRESET_COURSES } from "../../../shared/questionBank/tagPresets/presetCourses";
import { AppSelect } from "../ui/AppSelect";
import { ChalkLeePaperElementRow } from "./ChalkLeePaperElementRow";
import { ChalkLeePaperProperties } from "./ChalkLeePaperProperties";
import { ChalkLeeCitationField } from "./ChalkLeeCitationField";
import type { ChalkLeePagePatch } from "./pageSettings";
import { CHALKLEE_LAY_PAGES, CHALKLEE_TEMPLATE_LAY_PAGES, type ChalkLeeLayPage, type ChalkLeePaperCourse, type ChalkLeeTypeset } from "./inspectorContext";
import { chalkLeeDocumentNote, type ChalkLeePaperSettings } from "./paperSettings";
import type { ChalkLeePaperElement, ChalkLeePaperElements } from "./paperElements";

const AUTO = "auto";

export function ChalkLeeDocumentProperties({ template, skill, questions, onRevealQuestionWithout, page, onPageChange, elements, paperLabels, openPaperElement, togglePaperElement, stylesHost, tidyHost, rowHosts, paper, detected, detectedCitation, course, onPaperChange, typeset, layPage = "styles" }: {
  /**
   * A template's sample paper: only what the template keeps shows, its looks, paper, header, footer and what is drawn
   * on the page. A cover, contents and the questions' citations and difficulty belong to each document, and the
   * questions are sample text.
   */
  template?: boolean;
  /** A document in the "技能" folder is a skill: what it is for shows first. */
  skill?: { description: string };
  /** The questions and which have answers and analyses, with a way to go to those without. */
  questions?: ChalkLeeQuestionStats;
  onRevealQuestionWithout?(region: "answer" | "analysis"): void;
  page: ChalkLeePageAppearance;
  onPageChange?(patch: ChalkLeePagePatch): void;
  elements?: ChalkLeePaperElements;
  /** The look each part of the paper is in and the way to its settings, in 排版 and when editing a template. */
  paperLabels?: Partial<Record<ChalkLeePaperElement, string | null>>;
  openPaperElement?(element: ChalkLeePaperElement): void;
  togglePaperElement?(element: ChalkLeePaperElement, on: boolean): void;
  /** Where the editor puts “样式”: the document's layout, and the looks of every heading, question number and answer. */
  stylesHost?(host: HTMLDivElement | null): void;
  /** Where 排版 puts its 整理, a page of its own: what in the document can be put in order in one go. */
  tidyHost?(host: HTMLDivElement | null): void;
  /** Where the app puts its own rows of the overview: the original and conversion record, and the version history. */
  rowHosts?: { conversion(host: HTMLDivElement | null): void; versions(host: HTMLDivElement | null): void };
  paper?: ChalkLeePaperSettings;
  /** What the paper's title, file name and folders say, used until the teacher picks a value. */
  detected?: { years: number[]; grades: number[]; region?: string | null };
  /** Where the paper's file name or title says it comes from, its questions' citation elsewhere until the teacher writes one. */
  detectedCitation?: string | null;
  /** The subject and stage the paper names itself, shown until the teacher sets a subject. */
  course?: ChalkLeePaperCourse;
  onPaperChange?(patch: Partial<ChalkLeePaperSettings>): void;
  /**
   * 排版, for a document: written, the page is the document's own record — what it holds and what the teacher keeps
   * about it; laid out, it is 排版's pane. A template's sample paper is always laid out.
   */
  typeset?: ChalkLeeTypeset;
  /** Which page of 排版 shows. */
  layPage?: ChalkLeeLayPage;
}) {
  // 样式: the template, then what it made of each kind in the paper. 版面: the sheet, and what goes on it. 整理: what
  // the document holds put in order, a document's own. All stay mounted, the editor putting its own in the first and last.
  if (template || typeset?.on) return <div className="chalklee-document-settings" aria-label={template ? "模板" : "排版"}>
    {(template ? CHALKLEE_TEMPLATE_LAY_PAGES : CHALKLEE_LAY_PAGES).map(({ id }) => <div key={id} className="chalklee-lay-page" hidden={layPage !== id}>
      {id === "page" ? <ChalkLeePageLayout page={page} onPageChange={onPageChange} elements={elements} template={template} paperLabels={paperLabels} openPaperElement={openPaperElement} togglePaperElement={togglePaperElement} />
        : id === "tidy" ? tidyHost ? <div ref={tidyHost} className="chalklee-property-rows-host" /> : null
        : stylesHost ? <div ref={stylesHost} className="chalklee-document-styles-host" /> : null}
    </div>)}
  </div>;
  return <div className="chalklee-document-settings" aria-label="文档属性">
    {skill ? <section className="chalklee-property-group" aria-label="技能">
      <header>技能</header>
      <div className="chalklee-property-card">
        <div className="chalklee-property-row chalklee-skill-use"><span>用途</span><p>{skill.description || "未写用途"}</p></div>
      </div>
    </section> : null}
    {/* First, untitled as on the question and knowledge pages, what the teacher fills in and keeps up: year, grade,
        subject, citation and note, so switching between the pages keeps the same kind of card on top. Then the
        document at a glance, what ChalkLee keeps track of: its questions, what they lack folded under them, where it
        came from and its versions. A document's looks and paper are laid out in 排版, opened from the toolbar. */}
    {paper ? <section className="chalklee-property-group" aria-label="信息">
      <div className="chalklee-property-card">
        {detected ? <ChalkLeePaperContext paper={paper} detected={detected} course={course} onChange={onPaperChange} /> : null}
        <ChalkLeeRegionRow document value={paper.region} auto={detected?.region} disabled={!onPaperChange}
          onChange={region => onPaperChange?.({ region })} />
        <ChalkLeeCitationField value={paper.citation ?? null} auto={detectedCitation ?? null} empty="未识别" label="文档出处"
          title="这份文档的题插入其他文档时，印在题号后面，如 2018 蛟川二模；自动时从文件名和文档标题识别"
          onChange={onPaperChange ? citation => onPaperChange({ citation }) : undefined} />
        <ChalkLeeDocumentNote note={paper.note} onChange={onPaperChange ? note => onPaperChange({ note }) : undefined} />
      </div>
    </section> : null}
    <section className="chalklee-property-group" aria-label="概况">
      <header>概况</header>
      <div className="chalklee-property-card chalklee-document-overview">
        {questions?.total ? <ChalkLeeQuestionCounts stats={questions} onReveal={onRevealQuestionWithout} /> : null}
        {rowHosts ? <div ref={rowHosts.conversion} className="chalklee-property-rows-host" /> : null}
        {rowHosts ? <div ref={rowHosts.versions} className="chalklee-property-rows-host" /> : null}
      </div>
    </section>
  </div>;
}

/** Whether the answers and analyses show under the question count, kept for the next document and the next run. */
const COUNTS_OPEN_KEY = "chalklee.inspector.question-counts-open";

/**
 * How many questions the document has, and how many still lack an answer or analysis, as before printing the
 * teacher's version or after a conversion. The lacks fold under the count, which names them in short; opened, each
 * goes to those questions one by one.
 */
function ChalkLeeQuestionCounts({ stats, onReveal }: { stats: ChalkLeeQuestionStats; onReveal?(region: "answer" | "analysis"): void }) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(COUNTS_OPEN_KEY) === "true"; } catch { return false; } });
  const toggle = () => {
    try { localStorage.setItem(COUNTS_OPEN_KEY, String(!open)); } catch { /* kept for this document only */ }
    setOpen(!open);
  };
  const lacking = [stats.withoutAnswer ? "答案" : "", stats.withoutAnalysis ? "解析" : ""].filter(Boolean);
  const lack = (region: "answer" | "analysis", label: string, Icon: LucideIcon, missing: number) => missing && onReveal
    ? <button type="button" className="chalklee-property-row chalklee-property-link chalklee-property-subrow" title={`转到下一道没有${label}的题`} onClick={() => onReveal(region)}>
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" /><span>{label}</span><small>{missing} 道没有</small><ChevronRight size={14} aria-hidden="true" />
    </button>
    : <div className="chalklee-property-row chalklee-property-count chalklee-property-subrow">
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" /><span>{label}</span><small>{missing ? `${missing} 道没有` : "都有"}</small>
    </div>;
  return <>
    <button type="button" className="chalklee-property-row chalklee-property-link chalklee-question-counts" aria-expanded={open}
      title={open ? "收起答案、解析" : "看哪些题没有答案、解析"} onClick={toggle}>
      <ListOrdered size={16} strokeWidth={1.75} aria-hidden="true" /><span>题目</span>
      <small>{`${stats.total} 道${lacking.length ? `，缺${lacking.join("和")}` : ""}`}</small><ChevronDown size={14} aria-hidden="true" />
    </button>
    {open ? <>
      {lack("answer", "答案", CircleCheck, stats.withoutAnswer)}
      {lack("analysis", "解析", MessageSquareText, stats.withoutAnalysis)}
    </> : null}
  </>;
}

/**
 * “版面”: the paper's size, columns and margins, then what goes on every sheet — the header and footer, changed the most,
 * first; then the pages put before the text, and what is drawn on the page. Each part is a row saying whether it is on
 * and in which look; its settings open from it.
 */
function ChalkLeePageLayout({ page, onPageChange, elements, template, paperLabels, openPaperElement, togglePaperElement }: {
  page: ChalkLeePageAppearance;
  onPageChange?(patch: ChalkLeePagePatch): void;
  elements?: ChalkLeePaperElements;
  /** A template keeps no cover or contents. */
  template?: boolean;
  paperLabels?: Partial<Record<ChalkLeePaperElement, string | null>>;
  openPaperElement?(element: ChalkLeePaperElement): void;
  togglePaperElement?(element: ChalkLeePaperElement, on: boolean): void;
}) {
  const row = (element: ChalkLeePaperElement, Icon: LucideIcon) => elements && openPaperElement
    ? <ChalkLeePaperElementRow key={element} element={element} Icon={Icon} elements={elements} labels={paperLabels} onOpen={openPaperElement}
      onToggle={togglePaperElement ? on => togglePaperElement(element, on) : undefined} /> : null;
  return <>
    <section className="chalklee-property-group" aria-label="纸张">
      <header>纸张</header>
      <ChalkLeePaperProperties page={page} onChange={onPageChange} />
    </section>
    <section className="chalklee-property-group" aria-label="版面">
      <header>页面元素</header>
      <div className="chalklee-property-card">
        {row("header", PanelTop)}
        {row("footer", PanelBottom)}
        {template ? null : row("cover", Book)}
        {template ? null : row("toc", TableOfContents)}
        {row("seal", PanelLeftDashed)}
        {row("watermark", Stamp)}
        {row("decoration", Flower2)}
      </div>
    </section>
  </>;
}

/** How long typing pauses before the note is kept, so a window closed right after typing still saves it. */
const NOTE_PAUSE_MS = 800;

/**
 * The teacher's own note on the document, such as which school set the paper, when and how the class did;
 * searching the file tree or the question bank finds the document by it. Named like any other row, its text under
 * the name; without one, the row offers to add it. Each kept note is one undoable step of the document; ⌘Z while
 * typing undoes the typing. The question bank's note on a question is the same row, kept only when the teacher
 * leaves it (`keepWhileTyping` false), since each keep there writes the document's file.
 */
export function ChalkLeeDocumentNote({ note, onChange, keepWhileTyping = true }: {
  note: string | null;
  onChange?(note: string | null): void;
  keepWhileTyping?: boolean;
}) {
  const [draft, setDraft] = useState(note ?? "");
  // Open while the teacher types in it, so clearing the text does not take the box away; “添加” opens it empty.
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const draftRef = useRef(draft);
  const keptRef = useRef(note);
  const typingRef = useRef(false);
  const composingRef = useRef(false);
  const pauseRef = useRef<number>();
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const keep = () => {
    window.clearTimeout(pauseRef.current);
    const next = chalkLeeDocumentNote(draftRef.current);
    if (next === keptRef.current) return;
    keptRef.current = next;
    changeRef.current?.(next);
  };
  const edit = (value: string) => { draftRef.current = value; setDraft(value); };
  // Undo, another window or ChalkLee AI changing the note shows here unless the teacher is typing in it.
  useEffect(() => {
    keptRef.current = note;
    if (!typingRef.current) edit(note ?? "");
  }, [note]);
  useEffect(() => () => {
    // The document may already be closed; its last typing was kept when the box lost focus.
    try { keep(); } catch { /* nothing left to keep it in */ }
  }, []);
  useLayoutEffect(() => { if (open) field.current?.focus(); }, [open]);
  // Left empty, the row offers to add again.
  const shown = Boolean(draft) || open;
  return <div className="chalklee-property-row chalklee-document-note">
    <div className="chalklee-document-note-head">
      <NotebookPen size={16} strokeWidth={1.75} aria-hidden="true" />
      <span>备注</span>
      {!shown && onChange ? <button type="button" className="chalklee-property-action" title="添加备注" onClick={() => setOpen(true)}>
        <Plus size={12} aria-hidden="true" />添加
      </button> : null}
    </div>
    {shown ? <textarea ref={field} aria-label="备注" rows={1} maxLength={CHALKLEE_NOTE_MAX_LENGTH} value={draft} disabled={!onChange}
      data-chalklee-note="" spellCheck={false}
      onFocus={() => { typingRef.current = true; setOpen(true); }}
      onBlur={() => { typingRef.current = false; setOpen(false); keep(); edit(keptRef.current ?? ""); }}
      onCompositionStart={() => { composingRef.current = true; window.clearTimeout(pauseRef.current); }}
      onCompositionEnd={() => { composingRef.current = false; if (keepWhileTyping) pauseRef.current = window.setTimeout(keep, NOTE_PAUSE_MS); }}
      onChange={event => {
        edit(event.target.value);
        window.clearTimeout(pauseRef.current);
        if (!composingRef.current && keepWhileTyping) pauseRef.current = window.setTimeout(keep, NOTE_PAUSE_MS);
      }} /> : null}
  </div>;
}

/** The subjects of the paper's stage, or every subject when the stage is unclear; the one set stays offered. */
function stageSubjects(stage: string | null, set: string | null) {
  const subjects = stage ? PRESET_COURSES.filter(course => course.stage === stage).map(course => course.subject) : [...QUESTION_SUBJECTS];
  return set && !subjects.includes(set) ? [set, ...subjects] : subjects;
}

/**
 * Year and grade for question search, and the subject whose question types the paper offers: read from the paper
 * until the teacher sets them here.
 */
function ChalkLeePaperContext({ paper, detected, course, onChange }: {
  paper: ChalkLeePaperSettings;
  detected: { years: number[]; grades: number[] };
  course?: ChalkLeePaperCourse;
  onChange?(patch: Partial<ChalkLeePaperSettings>): void;
}) {
  const latest = new Date().getFullYear() + 1;
  const years = Array.from({ length: latest - 1990 + 1 }, (_, index) => latest - index);
  const auto = (values: string[], none: string) => values.length ? `${values.join("/")}（自动）` : none;
  // A school year the paper does not place in either half reads as one, 2025-2026.
  const detectedYears = detected.years.length ? [questionYearsName(detected.years)] : [];
  return <>
    <div className="chalklee-property-row">
      <Calendar size={16} strokeWidth={1.75} aria-hidden="true" /><span>年份</span>
      <AppSelect className="chalklee-property-select" label="年份" menuWidth="fit" menuAlign="end" value={paper.year == null ? AUTO : String(paper.year)} disabled={!onChange}
        title="用于题库的年份筛选；自动时从文档标题、文件名和文件夹识别"
        options={[{ value: AUTO, label: auto(detectedYears, "未识别") }, ...years.map(year => ({ value: String(year), label: String(year) }))]}
        onChange={value => onChange?.({ year: value === AUTO ? null : Number(value) })} />
    </div>
    <div className="chalklee-property-row">
      <GraduationCap size={16} strokeWidth={1.75} aria-hidden="true" /><span>年级</span>
      <AppSelect className="chalklee-property-select" label="年级" menuWidth="fit" menuAlign="end" value={paper.grade == null ? AUTO : String(paper.grade)} disabled={!onChange}
        title="用于题库的年级筛选；自动时从文档标题、文件名和文件夹识别"
        options={[{ value: AUTO, label: auto(detected.grades.map(questionGradeLabel), "未识别") },
          ...QUESTION_GRADES.map(grade => ({ value: String(grade.value), label: grade.label, group: grade.stage }))]}
        onChange={value => onChange?.({ grade: value === AUTO ? null : Number(value) })} />
    </div>
    <div className="chalklee-property-row">
      <LibraryBig size={16} strokeWidth={1.75} aria-hidden="true" /><span>学科</span>
      <AppSelect className="chalklee-property-select" label="学科" menuWidth="fit" menuAlign="end" value={paper.subject ?? AUTO} disabled={!onChange}
        title="题目的题型按学科列出；自动时从文档标题、开头、文件名和文件夹识别"
        options={[{ value: AUTO, label: auto(course?.subject ? [course.subject] : [], "未识别") },
          ...stageSubjects(course?.stage ?? null, paper.subject ?? null).map(subject => ({ value: subject, label: subject }))]}
        onChange={value => onChange?.({ subject: value === AUTO ? null : value })} />
    </div>
  </>;
}
