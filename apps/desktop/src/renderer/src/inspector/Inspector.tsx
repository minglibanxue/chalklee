import { useEffect, useId, useLayoutEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { documentKindLabel, isHtmlKind, isMarkdownKind } from "../../../shared/document/kinds";
import { ChevronDown, ChevronUp, SlidersHorizontal } from "lucide-react";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { questionPaperDetected } from "../../../shared/questionBank/search";
import type { OutlineItem } from "../viewers/types";
import { PanelEmptyNote } from "../ui/PanelEmptyNote";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";
import { activeChalkLeeInspectorTarget, useChalkLeeInspector, type ChalkLeeInspectorPage, type ChalkLeeInspectorSubject, type ChalkLeeInspectorTarget } from "../editor/inspectorContext";
import { ChalkLeeDocumentProperties } from "../editor/ChalkLeeDocumentProperties";
import { isLayoutSamplePath } from "../editor/layoutSampleTab";
import { DocumentFileIcon } from "../ui/DocumentFileIcon";

const PAPER_ELEMENT_NAMES = { cover: "封面", toc: "目录", header: "页眉", footer: "页脚" } as const;

/** The selection page's name: what is selected, in two characters, so the switch keeps its width. */
function subjectName(subject: ChalkLeeInspectorSubject | null) {
  return !subject || subject.kind === "question" ? "题目" : subject.kind === "box" ? "盒子" : PAPER_ELEMENT_NAMES[subject.element];
}

interface InspectorProps {
  width?: number;
  hidden?: boolean;
  file: WorkspaceFileNode | null;
  inspectorTarget: ChalkLeeInspectorTarget | null;
  /** Which page a ChalkLee shows: its own properties, or those of the thing selected on its paper. */
  page?: ChalkLeeInspectorPage;
  onPageChange?(page: ChalkLeeInspectorPage): void;
  /** The teacher clicked or typed on a ChalkLee's document page, so it is the page wanted. */
  onDocumentPageUse?(): void;
  /** The file's path within the workspace, whose folders may name the paper's year and grade. */
  relativePath?: string | null;
  /** The paper's outline, in order; question properties step through its questions. */
  outline: OutlineItem[];
  onOutline(item: OutlineItem): void;
  /** With nothing selected yet, selects the question the teacher is looking at on the paper; false when there is none. */
  onSelectQuestion?(): boolean;
  /**
   * Where the app puts rows of the document's properties: a ChalkLee's original and conversion record and its version
   * history go in its overview card; a page's or note's version history in a card of its own.
   */
  rowHosts?: { conversion(host: HTMLDivElement | null): void; versions(host: HTMLDivElement | null): void };
  /** What a Markdown note was converted to, the ones made before it was last edited marked. */
  conversions?: Array<{ file: WorkspaceFileNode; edited: boolean }>;
  onOpenFile?(file: WorkspaceFileNode): void;
}

/**
 * The right pane's properties. A ChalkLee has two pages: the document's, and the selected question's, box's, cover's,
 * contents', header's or footer's. Selecting on the paper turns to the second page only until the teacher chooses or
 * works on the document's, which then stays put while the teacher selects and types. A row that opens many choices,
 * such as the document's heading looks, opens them on a page of their own over its page, with a way back to the row.
 */
export function Inspector({ width, hidden, file, inspectorTarget, page = "document", onPageChange, onDocumentPageUse, relativePath, outline, onOutline, onSelectQuestion, rowHosts, conversions, onOpenFile }: InspectorProps) {
  const id = useId();
  const questionInspector = useChalkLeeInspector();
  const target = activeChalkLeeInspectorTarget(inspectorTarget, file?.path, file?.extension);
  const paperLead = target?.paperLead, documentTags = target?.documentTags;
  const detectedPaper = useMemo(() => paperLead == null ? undefined : questionPaperDetected(paperLead, relativePath ?? file?.name ?? "", documentTags),
    [paperLead, documentTags, relativePath, file?.name]);
  const isChalkLee = file?.extension === "chalklee";
  const paged = Boolean(isChalkLee && target);
  const subject = target?.subject ?? null;
  const shownPage: ChalkLeeInspectorPage = paged ? page : "document";
  const steps = shownPage === "selection" && subject?.kind === "question" ? questionSteps(outline, subject.id) : null;
  // Each page keeps its own place, also when a selection turns the page; going back finds it where it was left.
  const scrollers = useRef<Record<ChalkLeeInspectorPage, HTMLElement | null>>({ document: null, selection: null });
  const scrollTops = useRef<Record<ChalkLeeInspectorPage, number>>({ document: 0, selection: 0 });
  useEffect(() => {
    const stops = (["document", "selection"] as const).map(name => {
      const scroller = scrollers.current[name];
      const keep = () => { if (scroller && !scroller.closest("[hidden]")) scrollTops.current[name] = scroller.scrollTop; };
      scroller?.addEventListener("scroll", keep, { passive: true });
      return () => scroller?.removeEventListener("scroll", keep);
    });
    return () => stops.forEach(stop => stop());
  }, [paged]);
  const choosePage = (next: ChalkLeeInspectorPage) => { if (next !== shownPage) onPageChange?.(next); };
  useLayoutEffect(() => {
    const scroller = scrollers.current[shownPage];
    if (scroller && scroller.scrollTop !== scrollTops.current[shownPage]) scroller.scrollTop = scrollTops.current[shownPage];
  }, [shownPage]);
  const documentPage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = documentPage.current;
    if (!element || !paged || !onDocumentPageUse) return;
    const use = () => onDocumentPageUse();
    element.addEventListener("pointerdown", use, true);
    element.addEventListener("keydown", use, true);
    return () => { element.removeEventListener("pointerdown", use, true); element.removeEventListener("keydown", use, true); };
  }, [paged, onDocumentPageUse]);
  // A paper with questions offers their page before anything is selected: opening it selects the question in view.
  const selectionAvailable = Boolean(subject) || shownPage === "selection" || Boolean(target?.questionStats?.total && onSelectQuestion);
  const openPage = (next: ChalkLeeInspectorPage) => {
    if (next === "selection" && !subject) onSelectQuestion?.();
    choosePage(next);
  };
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next = shownPage === "document" ? "selection" : "document";
    if (next === "selection" && !selectionAvailable) return;
    openPage(next);
    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-page="${next}"]`)?.focus();
  };

  return (
    <aside className="workspace-inspector document-outline-panel" style={{ width, flexBasis: width, display: hidden ? "none" : undefined }}>
      <section className="inspector-section">
        <h2 className="inspector-section-heading">
          <span id={`${id}-heading`} className="inspector-section-toggle">
            <SlidersHorizontal className="inspector-section-icon" size={15} aria-hidden="true" />
            {paged ? <span className="inspector-section-title inspector-pages-title" aria-hidden="true">属性</span> : null}
            {paged ? <span className="inspector-pages" role="tablist" aria-label="属性">
              <button type="button" role="tab" data-page="document" id={`${id}-document-tab`} aria-controls={`${id}-document`} aria-selected={shownPage === "document"}
                tabIndex={shownPage === "document" ? 0 : -1} onClick={() => choosePage("document")} onKeyDown={onTabKey}>文档</button>
              <button type="button" role="tab" data-page="selection" id={`${id}-selection-tab`} aria-controls={`${id}-selection`} aria-selected={shownPage === "selection"}
                tabIndex={shownPage === "selection" ? 0 : -1} disabled={!selectionAvailable} title={selectionAvailable ? undefined : "在纸上选中题目、盒子或页眉页脚后可用"}
                onClick={() => openPage("selection")} onKeyDown={onTabKey}>{subjectName(subject)}</button>
            </span> : <span className="inspector-section-title">文档属性</span>}
            {steps && subject?.kind === "question" && subject.label ? <span className="inspector-section-detail" aria-live="polite">{subject.label}</span> : null}
            {steps ? <span className="sidebar-pane-actions inspector-question-steps">
              <button type="button" title="上一题" aria-label="上一题" disabled={!steps.previous} onClick={() => steps.previous && onOutline(steps.previous)}><ChevronUp size={15} aria-hidden="true" /></button>
              <button type="button" title="下一题" aria-label="下一题" disabled={!steps.next} onClick={() => steps.next && onOutline(steps.next)}><ChevronDown size={15} aria-hidden="true" /></button>
            </span> : null}
          </span>
        </h2>
        <div role="region" aria-labelledby={`${id}-heading`} className="inspector-section-content">
          {paged ? <div className="inspector-page" id={`${id}-selection`} role="tabpanel" aria-labelledby={`${id}-selection-tab`} hidden={shownPage !== "selection"}>
            <SidebarOverlayScrollArea ref={element => { scrollers.current.selection = element; }} className="chalklee-question-settings-scroll">
              <div ref={questionInspector.setHost} className="inspector-selection-host" />
              {subject ? null : <PanelEmptyNote icon={<SlidersHorizontal size={20} />} title="在纸上选中题目或盒子" />}
            </SidebarOverlayScrollArea>
            <div ref={questionInspector.setSubpageHosts?.selection} className="inspector-subpage-host" />
          </div> : null}
          <div ref={documentPage} className="inspector-page" id={`${id}-document`} role={paged ? "tabpanel" : undefined} aria-labelledby={paged ? `${id}-document-tab` : undefined} hidden={shownPage !== "document"}>
            <SidebarOverlayScrollArea ref={element => { scrollers.current.document = element; }} className="inspector-tab-content document-properties-tab">
              {isChalkLee ? (target ? <ChalkLeeDocumentProperties key={file?.path} skill={file?.skill} questions={target.questionStats} onRevealQuestionWithout={target.revealQuestionWithout} page={target.page} onPageChange={target.changePage}
                elements={target.paperElements} onElementsChange={target.changePaperElements} stylesHost={questionInspector.setStylesHost} rowHosts={rowHosts}
                paper={file && isLayoutSamplePath(file.path) ? undefined : target.paper} detected={detectedPaper} course={target.paperCourse} onPaperChange={target.changePaper} />
                : <p className="property-source-copy" role="status">正在读取文档属性…</p>) : file ? <SourceFileProperties file={file} conversions={conversions} onOpenFile={onOpenFile} />
                : <PanelEmptyNote icon={<SlidersHorizontal size={20} />} title="尚未打开文件" />}
              {file && !isChalkLee ? <section className="chalklee-property-group inspector-versions" aria-label="版本">
                <header>版本</header>
                <div ref={rowHosts?.versions} className="chalklee-property-card" />
              </section> : null}
            </SidebarOverlayScrollArea>
            {paged ? <div ref={questionInspector.setSubpageHosts?.document} className="inspector-subpage-host" /> : null}
          </div>
        </div>
      </section>
    </aside>
  );
}

/**
 * The outline questions before and after the selected one. A subquestion steps from its numbered group; a passage
 * whose questions are listed one by one steps from its first and last.
 */
export function questionSteps(outline: readonly OutlineItem[], questionId: string) {
  const questions = outline.filter(item => item.kind === "question");
  const exact = questions.findIndex(item => item.id === questionId);
  const matches = exact >= 0 ? [exact] : questions.flatMap((item, index) =>
    item.groupId === questionId || item.childQuestionIds?.includes(questionId) ? [index] : []);
  if (!matches.length) return null;
  return { previous: questions[matches[0] - 1] ?? null, next: questions[matches.at(-1)! + 1] ?? null };
}

function SourceFileProperties({ file, conversions = [], onOpenFile }: Pick<InspectorProps, "conversions" | "onOpenFile"> & { file: WorkspaceFileNode }) {
  const modifiedAt = new Date(file.modifiedAt);
  const hasModifiedAt = Number.isFinite(modifiedAt.getTime());
  return <div className="source-file-properties">
    <div className="source-file-overview">
      <span className="source-file-overview-icon" aria-hidden="true"><DocumentFileIcon kind={file.extension} size={22} /></span>
      <div><strong>{isHtmlKind(file.extension) ? "HTML 页面" : file.skill ? "技能" : isMarkdownKind(file.extension) ? "Markdown 文档" : `${documentKindLabel(file.extension)} 原稿`}</strong><span>{isMarkdownKind(file.extension) ? "可编辑" : "只读预览"}</span></div>
    </div>
    <dl className="source-file-details">
      <div><dt>文件大小</dt><dd>{formatBytes(file.size)}</dd></div>
      <div><dt>修改时间</dt><dd>{hasModifiedAt ? <time dateTime={modifiedAt.toISOString()}>
        <span>{modifiedAt.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" })}</span>
        <small>{modifiedAt.toLocaleTimeString("zh-CN", { hour12: false })}</small>
      </time> : "未知"}</dd></div>
      {file.skill?.description ? <div><dt>用途</dt><dd>{file.skill.description}</dd></div> : null}
      {/* Converting makes a separate document: later edits here do not reach it, which "转换后改过" says. */}
      {conversions.length ? <div><dt>已转换为</dt><dd>{conversions.slice(0, 3).map(({ file: result, edited }) =>
        <button key={result.path} type="button" className="source-file-conversion" title="打开转换出的 ChalkLee" onClick={() => onOpenFile?.(result)}>
          《{result.name.replace(/\.chalklee$/i, "")}》{edited ? <small>转换后改过</small> : null}
        </button>)}</dd></div> : null}
    </dl>
  </div>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
