import { Book, BookMarked, Calendar, ChevronDown, ChevronRight, CircleCheck, Flower2, Gauge, GraduationCap, LibraryBig, ListOrdered, MessageSquareText, NotebookPen, PanelBottom, PanelLeftDashed, PanelTop, Plus, RectangleVertical, Stamp, TableOfContents, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CHALKLEE_NOTE_MAX_LENGTH, type ChalkLeePageAppearance } from "@chalklee/format";
import type { ChalkLeeQuestionStats } from "../../../shared/document/questionStats";
import { SettingsSwitch } from "../settings/settingsControls";
import { QUESTION_GRADES, QUESTION_SUBJECTS, questionGradeLabel, questionYearsName } from "../../../shared/questionBank/search";
import { PRESET_COURSES } from "../../../shared/questionBank/tagPresets/presetCourses";
import { AppSelect } from "../ui/AppSelect";
import { ChalkLeePaperProperties, chalkLeePaperSummary } from "./ChalkLeePaperProperties";
import { ChalkLeeCitationField } from "./ChalkLeeCitationField";
import { arriveAtSubpage, InspectorSubpage } from "./InspectorSubpage";
import type { ChalkLeePagePatch } from "./pageSettings";
import type { ChalkLeePaperCourse, ChalkLeeTypeset } from "./inspectorContext";
import { chalkLeeDocumentNote, type ChalkLeePaperSettings } from "./paperSettings";
import { CHALKLEE_WATERMARK_MAX_LENGTH } from "../../../shared/document/paperMarks";
import type { ChalkLeePaperElement, ChalkLeePaperElements, ChalkLeePaperElementsPatch } from "./paperElements";

const AUTO = "auto";

export function ChalkLeeDocumentProperties({ template, skill, questions, onRevealQuestionWithout, page, onPageChange, elements, onElementsChange, paperLabels, openPaperElement, stylesHost, tidyHost, rowHosts, paper, detected, detectedCitation, course, onPaperChange, typeset }: {
  /**
   * A template's sample paper: only what the template keeps shows, its looks, paper, header and footer. A cover,
   * contents and the questions' citations and difficulty belong to each document, and the questions are sample text.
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
  onElementsChange?(patch: ChalkLeePaperElementsPatch): void;
  /** Header/footer preset labels and direct entry to their styles, in 排版 and when editing a template. */
  paperLabels?: Partial<Record<ChalkLeePaperElement, string | null>>;
  openPaperElement?(element: ChalkLeePaperElement): void;
  /** Where the editor puts “样式”: the document's layout, and the looks of every heading, question number and answer. */
  stylesHost?(host: HTMLDivElement | null): void;
  /** Where 排版 puts its 整理, first on its pane: what in the document can be tidied in one go. */
  tidyHost?(host: HTMLDivElement | null): void;
  /** Where the app puts its own rows of the overview: the original and conversion record, and the version history. */
  rowHosts?: { conversion(host: HTMLDivElement | null): void; versions(host: HTMLDivElement | null): void };
  paper?: ChalkLeePaperSettings;
  /** What the paper's title, file name and folders say, used until the teacher picks a value. */
  detected?: { years: number[]; grades: number[] };
  /** Where the paper's file name or title says it comes from, its questions' citation elsewhere until the teacher writes one. */
  detectedCitation?: string | null;
  /** The subject and stage the paper names itself, shown until the teacher sets a subject. */
  course?: ChalkLeePaperCourse;
  onPaperChange?(patch: Partial<ChalkLeePaperSettings>): void;
  /**
   * 排版, for a document: written, the page is the document's own record — what it holds and what the teacher keeps
   * about it — with a row into 排版; laid out, it is 排版's pane: tidying, the looks and the page. A template's sample
   * paper, always laid out, shows the looks alone.
   */
  typeset?: ChalkLeeTypeset;
}) {
  const laying = Boolean(typeset?.on), writing = Boolean(typeset && !typeset.on);
  // The template first, with what tidying found, when it found anything; then what the template made of each kind in
  // the paper; the page, its paper, header and footer, last.
  if (laying) return <div className="chalklee-document-settings" aria-label="排版">
    {tidyHost ? <div ref={tidyHost} className="chalklee-property-rows-host" /> : null}
    {stylesHost ? <div ref={stylesHost} className="chalklee-document-styles-host" /> : null}
    <ChalkLeePageLayout page={page} onPageChange={onPageChange} elements={elements} onElementsChange={onElementsChange}
      paperLabels={paperLabels} openPaperElement={openPaperElement} />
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
        came from and its versions. A document's looks and paper are laid out in 排版, opened from the toolbar; only a
        sample, which has no 排版, keeps them here. */}
    {paper ? <section className="chalklee-property-group" aria-label="信息">
      <div className="chalklee-property-card">
        {detected ? <ChalkLeePaperContext paper={paper} detected={detected} course={course} onChange={onPaperChange} /> : null}
        <ChalkLeeCitationField value={paper.citation ?? null} auto={detectedCitation ?? null} empty="未识别" label="文档出处"
          title="这份文档的题插入其他文档时，印在题号后面，如 2018 蛟川二模；自动时从文件名和文档标题识别"
          onChange={onPaperChange ? citation => onPaperChange({ citation }) : undefined} />
        <ChalkLeeDocumentNote note={paper.note} onChange={onPaperChange ? note => onPaperChange({ note }) : undefined} />
      </div>
    </section> : null}
    {template ? null : <section className="chalklee-property-group" aria-label="概况">
      <header>概况</header>
      <div className="chalklee-property-card chalklee-document-overview">
        {questions?.total ? <ChalkLeeQuestionCounts stats={questions} onReveal={onRevealQuestionWithout} /> : null}
        {rowHosts ? <div ref={rowHosts.conversion} className="chalklee-property-rows-host" /> : null}
        {rowHosts ? <div ref={rowHosts.versions} className="chalklee-property-rows-host" /> : null}
      </div>
    </section>}
    {writing ? null : <>
      <ChalkLeePageLayout page={page} onPageChange={onPageChange} elements={elements} onElementsChange={onElementsChange}
        runningLinesOnly={template} paperLabels={paperLabels} openPaperElement={openPaperElement} />
      {stylesHost ? <div ref={stylesHost} className="chalklee-document-styles-host" /> : null}
    </>}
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
 * “版面”: the paper, a row naming its size and orientation that opens its settings on a page of their own, set once
 * for most documents; then the common parts of a paper, turned on and off.
 */
function ChalkLeePageLayout({ page, onPageChange, elements, onElementsChange, runningLinesOnly, paperLabels, openPaperElement }: {
  page: ChalkLeePageAppearance;
  onPageChange?(patch: ChalkLeePagePatch): void;
  elements?: ChalkLeePaperElements;
  onElementsChange?(patch: ChalkLeePaperElementsPatch): void;
  /** Only the header and footer switches, as a template keeps them. */
  runningLinesOnly?: boolean;
  paperLabels?: Partial<Record<ChalkLeePaperElement, string | null>>;
  openPaperElement?(element: ChalkLeePaperElement): void;
}) {
  const [paperOpen, setPaperOpen] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  const subpage = useRef<HTMLDivElement>(null);
  // Where keyboard focus goes once the page has changed: into the paper's page, or back to its row.
  const moved = useRef<"in" | "back" | null>(null);
  useEffect(() => {
    const close = () => setPaperOpen(false);
    window.addEventListener("chalklee:close-paper-subpage", close);
    return () => window.removeEventListener("chalklee:close-paper-subpage", close);
  }, []);
  useLayoutEffect(() => {
    const to = moved.current;
    moved.current = null;
    if (to === "in") arriveAtSubpage(subpage.current);
    else if (to === "back") row.current?.focus({ preventScroll: true });
  }, [paperOpen]);
  const back = () => {
    if (subpage.current?.contains(document.activeElement)) moved.current = "back";
    setPaperOpen(false);
  };
  return <section className="chalklee-property-group" aria-label="版面">
    <header>版面</header>
    <div className="chalklee-property-card">
      <button ref={row} type="button" className="chalklee-property-row chalklee-property-link" onClick={() => { moved.current = "in"; setPaperOpen(true); }}>
        <RectangleVertical size={16} strokeWidth={1.75} aria-hidden="true" /><span>纸张</span><small>{chalkLeePaperSummary(page)}</small><ChevronRight size={14} aria-hidden="true" />
      </button>
      {elements ? <ChalkLeePaperElementSwitches elements={elements} onChange={onElementsChange} runningLinesOnly={runningLinesOnly}
        paperLabels={paperLabels} openPaperElement={openPaperElement} /> : null}
    </div>
    {paperOpen ? <InspectorSubpage ref={subpage} page="document" title="纸张" onBack={back}>
      <ChalkLeePaperProperties page={page} onChange={onPageChange} />
    </InspectorSubpage> : null}
  </section>;
}

/**
 * Common parts of a paper, added in their standard look, rows of “版面”. Their style is set by selecting them on the paper.
 * In template editing, an enabled header or footer row also opens its style page directly.
 */
function ChalkLeePaperElementSwitches({ elements, onChange, runningLinesOnly, paperLabels, openPaperElement }: {
  elements: ChalkLeePaperElements;
  onChange?(patch: ChalkLeePaperElementsPatch): void;
  runningLinesOnly?: boolean;
  paperLabels?: Partial<Record<ChalkLeePaperElement, string | null>>;
  openPaperElement?(element: ChalkLeePaperElement): void;
}) {
  const row = (label: string, Icon: LucideIcon, checked: boolean, patch: (checked: boolean) => ChalkLeePaperElementsPatch) => <div className="chalklee-property-row chalklee-paper-element-row" data-on={checked ? "true" : undefined}>
    <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
    <span>{label}</span>
    <SettingsSwitch label={label} checked={checked} disabled={!onChange} onChange={value => onChange?.(patch(value))} />
  </div>;
  // In 排版 and a template a part with settings of its own is a row that opens them, saying whether it is on and in
  // which look: one thing to do on a row, the switch on its page.
  const openRow = (kind: ChalkLeePaperElement, label: string, Icon: LucideIcon, checked: boolean, patch: (checked: boolean) => ChalkLeePaperElementsPatch) => {
    if (!openPaperElement) return row(label, Icon, checked, patch);
    const none = elements.none?.some(item => item === kind);
    return <button type="button" className="chalklee-property-row chalklee-property-link chalklee-paper-element-row" data-on={checked && !none ? "true" : undefined}
      title={checked ? `调整${label}` : `打开${label}`} onClick={() => openPaperElement(kind)}>
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
      <span>{label}</span>
      <small>{none ? "暂无" : checked ? paperLabels?.[kind] ?? "打开" : "关闭"}</small>
      <ChevronRight size={14} aria-hidden="true" />
    </button>;
  };
  const runningLines = <>
    {openRow("header", "页眉", PanelTop, elements.header, header => ({ header }))}
    {openRow("footer", "页脚", PanelBottom, elements.footer, footer => ({ footer }))}
  </>;
  if (runningLinesOnly) return runningLines;
  return <>
    {openRow("cover", "封面", Book, Boolean(elements.cover), on => ({ cover: on ? {} : null }))}
    {openRow("toc", "目录", TableOfContents, Boolean(elements.tableOfContents), on => ({ tableOfContents: on ? {} : null }))}
    {runningLines}
    {openRow("seal", "密封线", PanelLeftDashed, elements.seal, seal => ({ seal }))}
    {openPaperElement ? openRow("watermark", "水印", Stamp, Boolean(elements.watermark || elements.watermarkImage), on => ({ watermark: on ? "内部资料" : "" }))
      : elements.watermarkImage ? row("水印", Stamp, true, () => ({ watermark: "" }))
      : <WatermarkRow value={elements.watermark} onChange={onChange ? watermark => onChange({ watermark }) : undefined} />}
    {/* 装饰 has nothing to turn on: its page lists what is drawn and adds pictures. */}
    {openPaperElement ? <button type="button" className="chalklee-property-row chalklee-property-link chalklee-paper-element-row"
      data-on={paperLabels?.decoration ? "true" : undefined} title="调整装饰" onClick={() => openPaperElement("decoration")}>
      <Flower2 size={16} strokeWidth={1.75} aria-hidden="true" />
      <span>装饰</span>
      <small>{paperLabels?.decoration ?? "无"}</small>
      <ChevronRight size={14} aria-hidden="true" />
    </button> : null}
    {openRow("citations", "题目出处", BookMarked, elements.citations, citations => ({ citations }))}
    {openRow("difficulty", "题目难度", Gauge, elements.difficulty, difficulty => ({ difficulty }))}
  </>;
}

/** 水印: its words, drawn faintly across every page; none without them. Kept on Enter or on leaving the field. */
function WatermarkRow({ value, onChange }: { value: string; onChange?(value: string): void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const keep = () => { if (draft.trim() !== value) onChange?.(draft); };
  return <div className="chalklee-property-row chalklee-paper-element-row" data-on={value ? "true" : undefined}>
    <Stamp size={16} strokeWidth={1.75} aria-hidden="true" />
    <span>水印</span>
    <input className="chalklee-watermark-field" aria-label="水印文字" placeholder="如学校名" value={draft} maxLength={CHALKLEE_WATERMARK_MAX_LENGTH} disabled={!onChange}
      onChange={event => setDraft(event.target.value)} onBlur={keep}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") { event.preventDefault(); keep(); }
        else if (event.key === "Escape" && draft !== value) { event.preventDefault(); event.stopPropagation(); setDraft(value); }
      }} />
  </div>;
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
