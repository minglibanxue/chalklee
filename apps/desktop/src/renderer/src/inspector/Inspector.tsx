import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { documentKindLabel, isHtmlKind, isMarkdownKind } from "../../../shared/document/kinds";
import { ChevronDown, ChevronUp, SlidersHorizontal, WandSparkles, X } from "lucide-react";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { resolvePaperSource, questionPaperDetected } from "../../../shared/questionBank/search";
import type { OutlineItem } from "../viewers/types";
import { PanelEmptyNote } from "../ui/PanelEmptyNote";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";
import { activeChalkLeeInspectorTarget, CHALKLEE_LAY_PAGES, CHALKLEE_TEMPLATE_LAY_PAGES, chalkLeeInspectorPane, useChalkLeeInspector, type ChalkLeeLayPage, type ChalkLeeInspectorPage, type ChalkLeeInspectorTab, type ChalkLeeInspectorTarget } from "../editor/inspectorContext";
import { ChalkLeeDocumentProperties } from "../editor/ChalkLeeDocumentProperties";
import { ChalkLeeStyleAskBar } from "../editor/ChalkLeeBoxProperties";
import { ChalkLeeTypesetHostProvider, useChalkLeeTypesetHost } from "../editor/InspectorSubpage";
import { isLayoutSamplePath } from "../editor/layoutSampleTab";
import { DocumentFileIcon } from "../ui/DocumentFileIcon";

const TAB_NAMES: Record<ChalkLeeInspectorTab, string> = { document: "文档", question: "题目", box: "样式", knowledge: "知识" };

interface InspectorProps {
  width?: number;
  /** Beside the paper for 排版 rather than on the right. */
  pane?: "typeset";
  hidden?: boolean;
  file: WorkspaceFileNode | null;
  inspectorTarget: ChalkLeeInspectorTarget | null;
  /** Which page a ChalkLee shows: its own properties, or those of the question or box selected on its paper. */
  page?: ChalkLeeInspectorTab;
  onPageChange?(page: ChalkLeeInspectorTab): void;
  /** The teacher clicked or typed on a ChalkLee's document page, so it is the page wanted. */
  onDocumentPageUse?(): void;
  /** The file's path within the workspace, whose folders may name the paper's year and grade. */
  relativePath?: string | null;
  /** The paper's outline, in order; question properties step through its questions. */
  outline: OutlineItem[];
  onOutline(item: OutlineItem): void;
  /**
   * Selects a question or box on the paper for its page: the one given, else the one selected last, else the one the
   * teacher is looking at; false when there is none. Quietly, only its page shows it, the caret and view kept.
   */
  onSelect?(kind: "question" | "box" | "knowledge", id?: string, options?: { quiet?: boolean }): boolean;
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
 * The right pane's properties. A ChalkLee has the document's page, and, when it has questions or boxes, a page for the
 * question and one for the box selected last, each kept while the other is used. Opening either selects that question
 * or box on the paper, or the one in view before any is selected, and steps through them. Selecting on the paper turns
 * to its page only until the teacher chooses or works on the document's, which then stays put while the teacher selects
 * and types. A page that shows with none selected in this document, as on opening another or after removing the one it
 * showed, shows the one in view without moving the caret. A row that opens many choices, such as the document's heading looks, opens them on a page of their own
 * over its page, with a way back to the row; a cover, contents, header or footer selected opens so too.
 *
 * 排版 has two pages of its own, 样式 and 版面, switched in the title as these are; what is picked on the paper opens
 * over the page it belongs to. A template's sample paper shows the same two, with only what the template keeps: its
 * questions are sample text, so they have no page, and it has no file to have a record or versions of.
 */
export function Inspector({ width, pane, hidden, file, inspectorTarget, page = "document", onPageChange, onDocumentPageUse, relativePath, outline, onOutline, onSelect, rowHosts, conversions, onOpenFile }: InspectorProps) {
  const id = useId();
  const questionInspector = useChalkLeeInspector();
  const target = activeChalkLeeInspectorTarget(inspectorTarget, file?.path, file?.extension);
  const paperLead = target?.paperLead, documentTags = target?.documentTags;
  const detectedPaper = useMemo(() => {
    if (paperLead == null) return undefined;
    const path = relativePath ?? file?.name ?? "";
    const { autoRegion, autoCitation } = resolvePaperSource(paperLead, path, target?.paper ?? {});
    return { ...questionPaperDetected(paperLead, path, documentTags), region: autoRegion, citation: autoCitation };
  }, [paperLead, documentTags, relativePath, file?.name, target?.paper]);
  const isChalkLee = file?.extension === "chalklee";
  const template = Boolean(file && isLayoutSamplePath(file.path));
  const paged = Boolean(isChalkLee && target);
  const heldQuestion = target?.question ?? null, heldBox = target?.box ?? null, heldKnowledge = target?.knowledge ?? null;
  const boxes = target?.boxes ?? NO_BOXES, knowledgePieces = target?.knowledgePieces ?? NO_BOXES;
  // 排版 is a pane of its own: the properties of what is selected come back once the paper is written again.
  const laying = Boolean(target?.typeset?.on);
  const tabs: ChalkLeeInspectorTab[] = paged ? template || laying ? ["document"] : ["document",
    ...(target?.questionStats?.total || heldQuestion ? ["question" as const] : []),
    // A box has no properties of its own: its look is laid out in 排版, for all boxes of its kind.
    ...(knowledgePieces.length || heldKnowledge ? ["knowledge" as const] : [])] : ["document"];
  const shownTab: ChalkLeeInspectorTab = tabs.includes(page) ? page : "document";
  const laid = paged && (template || laying), opened = laid ? target?.layPage ?? null : null;
  const openedSeq = laid ? target?.layPageSeq ?? 0 : 0;
  const [chosenLayPage, setChosenLayPage] = useState<ChalkLeeLayPage>(() => opened ?? "styles");
  // Keep manual tab switches intact so switching 样式 ↔ 版面 preserves open subpages; only auto-jump when the paper
  // or a panel link explicitly opens a subpage on a tab (`openedSeq` advances or `opened` changes from null).
  const layPage = chosenLayPage;
  const prevLayReset = useRef<string>(`${file?.path ?? ""}|${laid}`);
  useLayoutEffect(() => {
    const key = `${file?.path ?? ""}|${laid}`;
    if (prevLayReset.current === key) return;
    prevLayReset.current = key;
    setChosenLayPage(opened ?? "styles");
  }, [file?.path, laid, opened]);
  useLayoutEffect(() => { if (opened) setChosenLayPage(opened); }, [opened, openedSeq]);
  const tidyShown = laid && layPage === "tidy", setTidyShown = questionInspector.setTidyShown;
  useLayoutEffect(() => {
    if (!tidyShown || !setTidyShown) return;
    setTidyShown(true);
    return () => setTidyShown(false);
  }, [tidyShown, setTidyShown]);
  const shownPage = chalkLeeInspectorPane(shownTab);
  const questionStepsShown = shownTab === "question" && heldQuestion ? questionSteps(outline, heldQuestion.id) : null;
  // A box and a piece of knowledge step through the paper's others of their kind.
  const listed = shownTab === "box" ? { held: heldBox, all: boxes } : shownTab === "knowledge" ? { held: heldKnowledge, all: knowledgePieces } : null;
  const listedIndex = listed?.held ? listed.all.findIndex(item => item.id === listed.held!.id) : -1;
  const listedSteps = listed && listedIndex >= 0 ? { previous: listed.all[listedIndex - 1] ?? null, next: listed.all[listedIndex + 1] ?? null } : null;
  const detail = questionStepsShown ? heldQuestion?.label : listedSteps ? listed?.held?.label : null;
  // Each page keeps its own place, also when a selection turns the page; going back finds it where it was left.
  const scrollers = useRef<Record<ChalkLeeInspectorPage, HTMLElement | null>>({ document: null, selection: null });
  const scrollTops = useRef<Record<ChalkLeeInspectorTab | ChalkLeeLayPage, number>>({ document: 0, question: 0, box: 0, knowledge: 0, styles: 0, page: 0, tidy: 0 });
  const shownTabRef = useRef(shownTab);
  shownTabRef.current = shownTab;
  const place = laid ? layPage : shownTab;
  const placeRef = useRef(place);
  placeRef.current = place;
  useEffect(() => {
    const stops = (["document", "selection"] as const).map(name => {
      const scroller = scrollers.current[name];
      const keep = () => {
        if (!scroller || scroller.closest("[hidden]")) return;
        scrollTops.current[name === "selection" && shownTabRef.current === "document" ? "question" : placeRef.current] = scroller.scrollTop;
      };
      scroller?.addEventListener("scroll", keep, { passive: true });
      return () => scroller?.removeEventListener("scroll", keep);
    });
    return () => stops.forEach(stop => stop());
  }, [paged]);
  const choosePage = (next: ChalkLeeInspectorTab) => { if (next !== shownTab) onPageChange?.(next); };
  useLayoutEffect(() => {
    const scroller = scrollers.current[shownPage];
    if (scroller && scroller.scrollTop !== scrollTops.current[place]) scroller.scrollTop = scrollTops.current[place];
  }, [place, shownPage]);
  const documentPage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = documentPage.current;
    if (!element || !paged || !onDocumentPageUse) return;
    // Styling a cover, contents, header or footer selected on the paper is not choosing the document's page.
    const use = (event: Event) => { if (!(event.target as Element | null)?.closest?.("[data-paper-element]")) onDocumentPageUse(); };
    element.addEventListener("pointerdown", use, true);
    element.addEventListener("keydown", use, true);
    return () => { element.removeEventListener("pointerdown", use, true); element.removeEventListener("keydown", use, true); };
  }, [paged, onDocumentPageUse]);
  // Opening the question's or box's page selects that one on the paper, scrolled to when out of view: the one selected
  // last, or before any, the one in view. Opening it again goes back to it.
  const openPage = (next: ChalkLeeInspectorTab) => {
    if (next !== "document") onSelect?.(next);
    choosePage(next);
  };
  // Switching to another tab preserves each tab's open subpage; tapping the already-active tab pops back to its root.
  const openLayPage = (next: ChalkLeeLayPage) => {
    if (next === layPage) target?.closeLayPages?.(next);
    else setChosenLayPage(next);
  };
  const paneName = laid ? template ? "模板" : "排版" : "属性";
  const step = (target: OutlineItem | { id: string } | null) => {
    if (!target) return;
    if ("target" in target) onOutline(target);
    else onSelect?.(shownTab === "knowledge" ? "knowledge" : "box", target.id);
  };
  const steps = questionStepsShown ?? listedSteps;
  const unit = shownTab === "box" ? "种" : shownTab === "knowledge" ? "条知识" : "题";
  const selectionHeld = shownTab === "box" ? heldBox : shownTab === "knowledge" ? heldKnowledge : heldQuestion;
  // None selected yet in this document, the page takes the one in view rather than sending the teacher to the paper;
  // quietly, as the teacher did not ask: selecting a whole question or piece would let a keystroke replace it.
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const unheld = paged && !hidden && shownTab !== "document" && !selectionHeld ? shownTab : null;
  useEffect(() => {
    if (!unheld) return;
    // A document just opened publishes its properties a moment before its paper can be asked: tried again until then.
    let timer = 0, tries = 0;
    const attempt = () => { if (!selectRef.current?.(unheld, undefined, { quiet: true }) && ++tries < 10) timer = window.setTimeout(attempt, 100); };
    attempt();
    return () => window.clearTimeout(timer);
  }, [unheld, file?.path]);

  const layRootLabel = (template ? CHALKLEE_TEMPLATE_LAY_PAGES : CHALKLEE_LAY_PAGES).find(item => item.id === layPage)?.name ?? "样式";
  const showPinnedAsk = Boolean(laid && layPage !== "tidy" && questionInspector.askAssistant);
  const sharedTypesetHost = useChalkLeeTypesetHost();
  useLayoutEffect(() => {
    if (!sharedTypesetHost || hidden) return;
    sharedTypesetHost.setHostState({ pinnedAsk: Boolean(laid), activeLayPage: layPage, rootLabel: layRootLabel });
  }, [sharedTypesetHost, hidden, laid, layPage, layRootLabel]);
  useEffect(() => {
    if (!sharedTypesetHost || !laid) return;
    return () => sharedTypesetHost.setHostState({ pinnedAsk: false, activeLayPage: "styles", rootLabel: "样式" });
  }, [sharedTypesetHost, laid]);

  const aside = (
    <aside className={`workspace-inspector document-outline-panel${pane ? " is-typeset-pane" : ""}`} style={{ width, flexBasis: width, display: hidden ? "none" : undefined }}>
      <section className="inspector-section">
        <h2 className="inspector-section-heading">
          <span id={`${id}-heading`} className={`inspector-section-toggle${tabs.length > 2 ? " three-pages" : ""}${tabs.length > 3 ? " four-pages" : ""}`}>
            {laid ? <WandSparkles className="inspector-section-icon" size={15} aria-hidden="true" />
              : <SlidersHorizontal className="inspector-section-icon" size={15} aria-hidden="true" />}
            {laid || tabs.length > 1 ? <>
              <span className="inspector-section-title inspector-pages-title" aria-hidden="true">{paneName}</span>
              {laid ? <PageTabs label={paneName} pages={template ? CHALKLEE_TEMPLATE_LAY_PAGES : CHALKLEE_LAY_PAGES} shown={layPage} tabId={page => `${id}-${page}-tab`} controls={() => `${id}-document`} onOpen={openLayPage} />
                : <PageTabs label={paneName} pages={tabs.map(tab => ({ id: tab, name: TAB_NAMES[tab] }))} shown={shownTab} tabId={tab => `${id}-${tab}-tab`} controls={tab => `${id}-${chalkLeeInspectorPane(tab)}`} onOpen={openPage} />}
            </> : <span className="inspector-section-title">文档属性</span>}
            {laying ? <span className="sidebar-pane-actions inspector-typeset-close">
              <button type="button" title="退出排版模式（Esc）" aria-label="退出排版模式" onClick={() => target?.typeset?.set(false)}><X size={15} aria-hidden="true" /></button>
            </span> : null}
            {steps && detail ? <span className="inspector-section-detail" aria-live="polite">{detail}</span> : null}
            {steps ? <span className="sidebar-pane-actions inspector-question-steps">
              <button type="button" title={`上一${unit}`} aria-label={`上一${unit}`} disabled={!steps.previous} onClick={() => step(steps.previous)}><ChevronUp size={15} aria-hidden="true" /></button>
              <button type="button" title={`下一${unit}`} aria-label={`下一${unit}`} disabled={!steps.next} onClick={() => step(steps.next)}><ChevronDown size={15} aria-hidden="true" /></button>
            </span> : null}
          </span>
        </h2>
        <div role="region" aria-labelledby={`${id}-heading`} className="inspector-section-content">
          {paged ? <div className="inspector-page" id={`${id}-selection`} role="tabpanel" aria-labelledby={`${id}-${shownTab === "document" ? "question" : shownTab}-tab`} hidden={shownPage !== "selection"}>
            <SidebarOverlayScrollArea ref={element => { scrollers.current.selection = element; }} className="chalklee-question-settings-scroll">
              <div ref={questionInspector.setHost} className="inspector-selection-host" />
              {selectionHeld ? null : <PanelEmptyNote icon={<SlidersHorizontal size={20} />} title={shownTab === "box" ? "在纸上选中要改的样式" : shownTab === "knowledge" ? "在纸上选中知识" : "在纸上选中题目"} />}
            </SidebarOverlayScrollArea>
            <div ref={questionInspector.setSubpageHosts?.selection} className="inspector-subpage-host" />
          </div> : null}
          <div ref={documentPage} className="inspector-page" id={`${id}-document`} role={laid || tabs.length > 1 ? "tabpanel" : undefined} aria-labelledby={laid ? `${id}-${layPage}-tab` : tabs.length > 1 ? `${id}-document-tab` : undefined} hidden={shownPage !== "document"}>
            <SidebarOverlayScrollArea ref={element => { scrollers.current.document = element; }} className="inspector-tab-content document-properties-tab">
              {isChalkLee ? (target ? template ? <ChalkLeeDocumentProperties key={file?.path} template layPage={layPage} page={target.page} onPageChange={target.changePage}
                elements={target.paperElements} paperLabels={target.paperLabels} openPaperElement={target.openPaperElement} togglePaperElement={target.togglePaperElement} stylesHost={questionInspector.setStylesHost} />
                : <ChalkLeeDocumentProperties key={file?.path} archiveSource={!hidden && relativePath && file ? { path: file.path, relativePath } : undefined} skill={file?.skill} questions={target.questionStats} onRevealQuestionWithout={target.revealQuestionWithout} layPage={layPage} page={target.page} onPageChange={target.changePage}
                elements={target.paperElements} paperLabels={target.paperLabels} openPaperElement={target.openPaperElement} togglePaperElement={target.togglePaperElement}
                stylesHost={questionInspector.setStylesHost} tidyHost={questionInspector.setTidyHost} rowHosts={rowHosts}
                paper={target.paper} detected={detectedPaper} detectedCitation={detectedPaper?.citation} course={target.paperCourse} onPaperChange={target.changePaper} typeset={target.typeset} />
                : <p className="property-source-copy" role="status">正在读取文档属性…</p>) : file ? <SourceFileProperties file={file} conversions={conversions} onOpenFile={onOpenFile} />
                : <PanelEmptyNote icon={<SlidersHorizontal size={20} />} title="尚未打开文件" />}
              {file && !isChalkLee ? <section className="chalklee-property-group inspector-versions" aria-label="版本">
                <header>版本</header>
                <div ref={rowHosts?.versions} className="chalklee-property-card" />
              </section> : null}
            </SidebarOverlayScrollArea>
            {paged ? <div ref={questionInspector.setSubpageHosts?.document} className="inspector-subpage-host" /> : null}
          </div>
          {showPinnedAsk ? <TypesetPinnedAskFooter template={template} layPage={layPage} onFallbackAsk={questionInspector.askAssistant!} /> : null}
        </div>
      </section>
    </aside>
  );
  return sharedTypesetHost ? aside : <ChalkLeeTypesetHostProvider pinnedAsk={Boolean(laid)} activeLayPage={layPage} rootLabel={layRootLabel}>{aside}</ChalkLeeTypesetHostProvider>;
}

const NO_BOXES: readonly { id: string; label: string }[] = [];

const ROOT_ASK_PLACEHOLDERS = {
  documentStyles: ["描述想要的排版效果，让 ChalkLee AI 调整", "让 ChalkLee AI 调整整份排版", "描述想要的排版效果", "描述排版"],
  documentPage: ["描述想要的纸张、页眉页脚或装饰", "让 ChalkLee AI 调整版面", "描述版面修改"],
  template: ["描述想要的修改，让 ChalkLee AI 调整模板", "让 ChalkLee AI 调整模板", "描述想要的模板修改", "描述修改"]
} as const;

/** One contextual ChalkLee AI bar pinned at the foot of the 排版 / 模板 pane, automatically scoped to the active page. */
function TypesetPinnedAskFooter({ template, layPage, onFallbackAsk }: {
  template: boolean;
  layPage: ChalkLeeLayPage;
  onFallbackAsk(text: string): void;
}) {
  const host = useChalkLeeTypesetHost();
  const active = host?.activeAsk ?? null;
  const fallbackScope = template ? "当前模板" : layPage === "page" ? "整份版面" : "整份文档";
  const fallbackPlaceholders = template ? ROOT_ASK_PLACEHOLDERS.template
    : layPage === "page" ? ROOT_ASK_PLACEHOLDERS.documentPage : ROOT_ASK_PLACEHOLDERS.documentStyles;
  const fallbackAsk = (wish: string) => onFallbackAsk(
    template ? `调整当前模板样式：${wish}` : layPage === "page" ? `调整这份文档的版面和纸张：${wish}` : `调整这份文档的排版样式：${wish}`
  );
  return <div className="inspector-typeset-ask-footer">
    <ChalkLeeStyleAskBar
      scope={active?.scope ?? fallbackScope}
      label={active?.label ?? `描述想要的样式，由 ChalkLee AI 调整${fallbackScope}`}
      placeholders={active?.placeholders ?? fallbackPlaceholders}
      onAsk={active?.onAsk ?? fallbackAsk}
    />
  </div>;
}

/** The pages of the pane, switched in its title. */
function PageTabs<Page extends string>({ label, pages, shown, tabId, controls, onOpen }: {
  label: string;
  pages: ReadonlyArray<{ id: Page; name: string }>;
  shown: Page;
  tabId(page: Page): string;
  controls(page: Page): string;
  onOpen(page: Page): void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const at = pages.findIndex(page => page.id === shown), next = pages[(at + (event.key === "ArrowRight" ? 1 : -1) + pages.length) % pages.length].id;
    onOpen(next);
    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-page="${next}"]`)?.focus();
  };
  return <span className="inspector-pages" role="tablist" aria-label={label}>
    {pages.map(({ id, name }) => <button key={id} type="button" role="tab" data-page={id} id={tabId(id)} aria-controls={controls(id)} aria-selected={shown === id}
      tabIndex={shown === id ? 0 : -1} onClick={() => onOpen(id)} onKeyDown={onKeyDown}>{name}</button>)}
  </span>;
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
  // Converted as it is now, a Markdown is an original: the ChalkLee is where it is edited.
  const note = isMarkdownKind(file.extension) && !file.skill && !conversions.some(entry => !entry.edited);
  const hasModifiedAt = Number.isFinite(modifiedAt.getTime());
  return <div className="source-file-properties">
    <div className="source-file-overview">
      <span className="source-file-overview-icon" aria-hidden="true"><DocumentFileIcon kind={file.extension} size={22} /></span>
      <div><strong>{isHtmlKind(file.extension) ? "HTML 页面" : file.skill ? "技能" : note ? "Markdown 文档" : `${documentKindLabel(file.extension)} 原稿`}</strong>
        <span>{note || file.skill ? "可编辑" : "只读预览"}</span></div>
    </div>
    <dl className="source-file-details">
      <div><dt>文件大小</dt><dd>{formatBytes(file.size)}</dd></div>
      <div><dt>修改时间</dt><dd>{hasModifiedAt ? <time dateTime={modifiedAt.toISOString()}>
        <span>{modifiedAt.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" })}</span>
        <small>{modifiedAt.toLocaleTimeString("zh-CN", { hour12: false })}</small>
      </time> : "未知"}</dd></div>
      {file.skill?.displayName && <div><dt>技能名称</dt><dd>{file.skill.displayName}</dd></div>}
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
