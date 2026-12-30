import { hideManualPopover, showManualPopover } from "../ui/manualPopover";
import { Check, ChevronLeft, ChevronRight, Fullscreen, Presentation, ScanEye, SlidersHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { isHtmlKind, isMarkdownKind } from "../../../shared/document/kinds";
import { displayZoomPercent, resolvePreviewPageStep } from "../viewers/types";
import type { PreviewController, PreviewState } from "../viewers/types";
import { APP_MENU_OPEN_EVENT } from "../ui/appSelectBehavior";
import { columnLabel, SolutionLayoutChoice, subquestionLabel } from "../editor/SolutionLayoutChoice";
import { changePaperView, outputHasVersions, outputSolutionsShown, paperViewDetailsCustomized, teacherOffersAnswerSpace, type PaperView, type TeacherContentPresent } from "../editor/outputChoice";

const usePopoverLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function paperDetailsTitle(view: PaperView, present: TeacherContentPresent, notes: boolean, ownAnswerSpace: boolean, customized: boolean): string {
  if (!customized) return "显示设置";
  if (view.version === "student") return "显示设置（学生版不含留白）";
  const hasSolutions = outputSolutionsShown(present);
  if (!hasSolutions) return "显示设置（教师版不含留白）";
  const parts: string[] = [];
  if (present.answers && view.answers) parts.push("答案");
  if (present.analysis && view.analysis) parts.push("解析");
  if (teacherOffersAnswerSpace(view, present, ownAnswerSpace) && view.answerSpace) parts.push("留白");
  if (notes && view.notes) parts.push("备注");
  if (present.aiMarks && view.aiMarks) parts.push("AI 标记");
  parts.push(view.placement === "end" ? "文档末尾" : "每道题后");
  if (view.placement === "end" && view.solutionColumns && view.solutionColumns > 1) parts.push(columnLabel(view.solutionColumns));
  if (view.placement === "after-question" && present.subquestionSolutions && view.subquestionSolutions) parts.push(subquestionLabel(view.subquestionSolutions));
  return `显示设置（教师版：${parts.join("、")}）`;
}

/**
 * Two-column popover above the bottom view controls: teacher's version on the left, student's on the right,
 * keeping toggles and the placement segmented switch visually distinct while matching the output dialog.
 */
function PaperViewSettingsPopover({ view, present, notes, ownAnswerSpace, customized, disabled, onChange }: {
  view: PaperView;
  /** `aiMarks`: some answer or analysis ChalkLee AI wrote waits to be checked. */
  present: TeacherContentPresent;
  notes: boolean;
  ownAnswerSpace: boolean;
  customized: boolean;
  disabled: boolean;
  onChange(change: Partial<PaperView>): void;
}) {
  const id = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const close = useCallback(() => setOpen(false), []);
  const toggleOpen = () => {
    if (disabled) return;
    if (open) { close(); return; }
    window.dispatchEvent(new CustomEvent(APP_MENU_OPEN_EVENT, { detail: id }));
    setOpen(true);
  };

  const positionPopover = useCallback(() => {
    const panel = popoverRef.current;
    const anchor = triggerRef.current;
    if (!panel || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const width = panel.offsetWidth || 338;
    const height = panel.offsetHeight || 160;
    const margin = 10;
    const left = Math.max(margin, Math.min(window.innerWidth - width - margin, rect.right - width));
    const aboveTop = rect.top - height - 8;
    const top = aboveTop >= margin ? aboveTop : Math.min(window.innerHeight - height - margin, rect.bottom + 8);
    Object.assign(panel.style, { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` });
  }, []);

  usePopoverLayoutEffect(() => {
    if (!open) return;
    const panel = popoverRef.current;
    const anchor = triggerRef.current;
    if (!panel || !anchor || disabled) { close(); return; }
    showManualPopover(panel);
    positionPopover();
    window.addEventListener("resize", positionPopover);
    return () => {
      hideManualPopover(panel);
      window.removeEventListener("resize", positionPopover);
    };
  }, [open, disabled, close, positionPopover]);

  usePopoverLayoutEffect(() => {
    if (open) positionPopover();
  }, [open, positionPopover, view.placement, present.subquestionSolutions, notes, ownAnswerSpace]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (rootRef.current?.contains(target) || popoverRef.current?.contains(target))) return;
      close();
    };
    const closeOther = (event: Event) => { if ((event as CustomEvent<string>).detail !== id) close(); };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener(APP_MENU_OPEN_EVENT, closeOther);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      window.removeEventListener(APP_MENU_OPEN_EVENT, closeOther);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [id, open, close]);

  const fullPresent = { ...present, notes };
  const hasSolutions = outputSolutionsShown(present);
  const showTeacherRoom = teacherOffersAnswerSpace(view, fullPresent, ownAnswerSpace);
  const keepFocus = (event: React.MouseEvent) => event.preventDefault();
  const chip = (key: string, label: string, checked: boolean, onToggle: () => void, opts?: { disabled?: boolean; title?: string; full?: boolean }) => (
    <button key={key} type="button" className={`chalklee-view-settings-chip${opts?.full ? " is-full" : ""}`}
      aria-pressed={checked} disabled={disabled || opts?.disabled} title={opts?.title}
      onMouseDown={keepFocus} onClick={onToggle}>
      <span className="chalklee-view-settings-check" aria-hidden="true">{checked ? <Check size={11} strokeWidth={2.4} /> : null}</span>
      <span>{label}</span>
    </button>
  );

  const teacherItems = [
    present.answers ? chip("answers", "答案", view.answers, () => onChange({ version: "teacher", answers: !view.answers }), {
      disabled: view.answers && changePaperView(view, { answers: false }, fullPresent) === view
    }) : null,
    present.analysis ? chip("analysis", "解析", view.analysis, () => onChange({ version: "teacher", analysis: !view.analysis }), {
      disabled: view.analysis && changePaperView(view, { analysis: false }, fullPresent) === view
    }) : null,
    showTeacherRoom ? chip("answerSpace", "留白", view.answerSpace, () => onChange({ version: "teacher", answerSpace: !view.answerSpace }), {
      title: !hasSolutions || view.placement === "end" ? "显示题目下方的留白；解答题等要写过程的题自动留出" : "显示每道题的留白"
    }) : null,
    notes ? chip("notes", "备注", view.notes, () => onChange({ version: "teacher", notes: !view.notes }), {
      disabled: view.notes && changePaperView(view, { notes: false }, fullPresent) === view
    }) : null,
    present.aiMarks && hasSolutions ? chip("aiMarks", "AI 标记", view.aiMarks, () => onChange({ version: "teacher", aiMarks: !view.aiMarks }), {
      title: "AI 写的答案和解析还没核对时，标签写作“答案（AI）”"
    }) : null
  ].filter(Boolean);

  return (
    <span className={`chalklee-paper-view-details${customized ? " is-customized" : ""}`} ref={rootRef}>
      <button ref={triggerRef} type="button" className="chalklee-paper-view-details-trigger"
        aria-label="显示设置" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? `${id}-panel` : undefined}
        title={paperDetailsTitle(view, present, notes, ownAnswerSpace, customized)} disabled={disabled}
        onClick={toggleOpen}>
        <SlidersHorizontal size={12} aria-hidden="true" />
      </button>
      {open ? (
        <div ref={popoverRef} id={`${id}-panel`} className="chalklee-view-settings-popover" role="dialog" aria-label="卷面显示设置">
          <div className="chalklee-view-settings-columns">
            <section className="chalklee-view-settings-col" data-active={view.version === "teacher" ? "true" : undefined}>
              <button type="button" className="chalklee-view-settings-heading" onMouseDown={keepFocus}
                onClick={() => onChange({ version: "teacher" })}>
                <span>教师版</span>
                {view.version === "teacher" ? <i className="chalklee-view-settings-dot" aria-hidden="true" /> : null}
              </button>
              <div className="chalklee-view-settings-chips">{teacherItems}</div>
              {hasSolutions ? (
                <div className="chalklee-view-settings-placement">
                  <span className="chalklee-view-settings-sublabel">答案与解析位置</span>
                  <div className="chalklee-view-settings-segment" role="radiogroup" aria-label="答案与解析位置">
                    {([["after-question", "每道题后"], ["end", "文档末尾"]] as const).map(([value, label]) => (
                      <button key={value} type="button" role="radio" aria-checked={view.placement === value}
                        disabled={disabled} onMouseDown={keepFocus}
                        onClick={() => onChange({ version: "teacher", placement: value })}>{label}</button>
                    ))}
                  </div>
                  <SolutionLayoutChoice view={view} present={present} disabled={disabled}
                    onChange={change => onChange({ version: "teacher", ...change })} />
                </div>
              ) : null}
            </section>
            <section className="chalklee-view-settings-col" data-active={view.version === "student" ? "true" : undefined}>
              <button type="button" className="chalklee-view-settings-heading" onMouseDown={keepFocus}
                onClick={() => onChange({ version: "student" })}>
                <span>学生版</span>
                {view.version === "student" ? <i className="chalklee-view-settings-dot" aria-hidden="true" /> : null}
              </button>
              <div className="chalklee-view-settings-chips">
                {chip("student-room", "留白", view.studentAnswerSpace, () => onChange({ version: "student", studentAnswerSpace: !view.studentAnswerSpace }), {
                  title: "显示题目下方的留白；解答题等要写过程的题自动留出", full: true
                })}
              </div>
            </section>
          </div>
        </div>
      ) : null}
    </span>
  );
}

/**
 * How the paper shows, which is what it prints and exports as: the teacher's or the student's paper, and one
 * consistent settings button for both versions' details. A pure blank paper (without answers, analysis or notes)
 * stays one paper with its room to write in. The shading only helps reading on screen and never prints.
 */
function PaperViewSwitches({ view, present, notes, ownAnswerSpace, stripes, ruler, disabled, onChange, onStripes, onRuler }: {
  view: PaperView;
  /** `aiMarks`: some answer or analysis ChalkLee AI wrote waits to be checked. */
  present: TeacherContentPresent;
  /** Some question has a note. */
  notes: boolean;
  /** The document itself holds an answer area, aside from rooms added for the view. */
  ownAnswerSpace: boolean;
  /** Absent with fewer than two questions. */
  stripes?: boolean;
  /** Absent for a paper that is not written in. */
  ruler?: boolean;
  disabled: boolean;
  onChange(change: Partial<PaperView>): void;
  onStripes(visible: boolean): void;
  onRuler(visible: boolean): void;
}) {
  const versions = outputHasVersions({ ...present, notes });
  const customized = paperViewDetailsCustomized(view, present, notes, ownAnswerSpace);
  const toggle = (key: "answerSpace" | "notes", label: string, shown: string, hidden: string) => <label key={key} title={view[key] ? hidden : shown}>
    <input type="checkbox" checked={view[key]} disabled={disabled} aria-label={shown} onChange={event => onChange({ [key]: event.currentTarget.checked })} />
    <span>{label}</span>
  </label>;
  return (
    <span className="chalklee-global-visibility-controls" aria-label="卷面显示">
      {versions ? <>
        <span className="chalklee-paper-version" role="radiogroup" aria-label="版本">
          {(["teacher", "student"] as const).map(version => <button key={version} type="button" role="radio" aria-checked={view.version === version}
            disabled={disabled} onClick={() => onChange({ version })}>{version === "teacher" ? "教师版" : "学生版"}</button>)}
        </span>
        <PaperViewSettingsPopover view={view} present={present} notes={notes} ownAnswerSpace={ownAnswerSpace}
          customized={customized} disabled={disabled} onChange={onChange} />
      </> : <>
        {toggle("answerSpace", "留白", "显示题目下方的留白", "隐藏留白")}
        {notes ? toggle("notes", "备注", "显示备注", "隐藏备注") : null}
      </>}
      {typeof stripes === "boolean" || typeof ruler === "boolean" ? <i className="chalklee-visibility-divider" aria-hidden="true" /> : null}
      {typeof stripes === "boolean" ? <label title={stripes ? "去掉交替底色" : "隔一道题加浅灰底色，方便区分题目"}>
        <input type="checkbox" checked={stripes} disabled={disabled} aria-label="题目交替底色" onChange={(event) => onStripes(event.currentTarget.checked)} />
        <span>交替底色</span>
      </label> : null}
      {typeof ruler === "boolean" ? <label title={ruler ? "收起标尺" : "在卷面上方显示标尺，调缩进和制表位"}>
        <input type="checkbox" checked={ruler} disabled={disabled} aria-label="标尺" onChange={(event) => onRuler(event.currentTarget.checked)} />
        <span>标尺</span>
      </label> : null}
    </span>
  );
}

/** The browser document view's footer: a way into the app and the paper's view controls. */
export function GlobalStatusBar({ logoSource, onOpenInApp, file, fileMissing, state, controller }: {
  logoSource: string;
  onOpenInApp(): Promise<void>;
  file: WorkspaceFileNode | null;
  fileMissing: boolean;
  state: PreviewState;
  controller: PreviewController | null;
}) {
  const [openingInApp, setOpeningInApp] = useState(false);
  const openingInAppRef = useRef(false);
  return (
    <footer className="app-global-statusbar">
      <div className="app-global-status-left">
        <button type="button" className="document-view-brand" title="在 ChalkLee 中打开" aria-label="在 ChalkLee 中打开"
          disabled={!file || fileMissing || openingInApp} aria-busy={openingInApp}
          onClick={async () => {
            if (openingInAppRef.current) return;
            openingInAppRef.current = true; setOpeningInApp(true);
            try { await onOpenInApp(); }
            finally { openingInAppRef.current = false; setOpeningInApp(false); }
          }}><img src={logoSource} alt="ChalkLee" width={20} height={20} /><span>在 ChalkLee 中打开</span></button>
      </div>
      <DocumentViewControls file={file} state={state} controller={controller} pages={false} />
    </footer>
  );
}

/** Page, solutions, room to write and zoom for the open paper; floats over the bottom of the middle in the workspace. */
export function DocumentViewControls({ file, state, controller, pages = true, original = false }: {
  file: WorkspaceFileNode | null;
  state: PreviewState;
  controller: PreviewController | null;
  pages?: boolean;
  /** Beside the document converted from it, where a Markdown is laid out in pages too. */
  original?: boolean;
}) {
  const [pendingPage, setPendingPage] = useState<number | null>(null);
  const pendingPageRef = useRef<number | null>(null);
  const pendingPageTimerRef = useRef<number | null>(null);
  /** A page typed in while a long paper is still being divided into pages, gone to once it is there. */
  const [awaitedPage, setAwaitedPage] = useState<number | null>(null);
  const activeFileId = file?.fileId ?? null;
  const displayedPage = awaitedPage ?? pendingPage ?? state.currentPage;
  const displayedZoom = displayZoomPercent(state.zoom);

  const clearPendingPage = useCallback(() => {
    if (pendingPageTimerRef.current !== null) window.clearTimeout(pendingPageTimerRef.current);
    pendingPageTimerRef.current = null;
    pendingPageRef.current = null;
    setPendingPage(null);
    setAwaitedPage(null);
  }, []);

  useEffect(() => {
    clearPendingPage();
  }, [activeFileId, clearPendingPage]);

  useEffect(() => {
    if (!controller || (pendingPageRef.current !== null && state.currentPage === pendingPageRef.current)) {
      clearPendingPage();
    }
  }, [clearPendingPage, controller, state.currentPage]);

  useEffect(() => () => {
    if (pendingPageTimerRef.current !== null) window.clearTimeout(pendingPageTimerRef.current);
  }, []);

  const goToPage = useCallback((page: number) => {
    if (!controller || state.pageCount < 1) return;
    if (pendingPageTimerRef.current !== null) window.clearTimeout(pendingPageTimerRef.current);
    if (state.partialPages && page > state.pageCount) {
      clearPendingPage();
      setAwaitedPage(page);
      return;
    }
    const shownPage = Math.max(1, Math.min(state.pageCount, page));
    setAwaitedPage(null);
    pendingPageRef.current = shownPage;
    setPendingPage(shownPage);
    // Past the last page the viewer decides: a Word original still laying out its pages waits for the one asked for.
    controller.goToPage(Math.max(1, page));
    pendingPageTimerRef.current = window.setTimeout(clearPendingPage, 2500);
  }, [clearPendingPage, controller, state.pageCount, state.partialPages]);

  const stepPage = (delta: -1 | 1) => {
    const targetPage = resolvePreviewPageStep(state.currentPage, state.pageCount, pendingPageRef.current, delta);
    if (awaitedPage !== null || targetPage !== (pendingPageRef.current ?? state.currentPage)) goToPage(targetPage);
  };

  useEffect(() => {
    if (awaitedPage === null || !controller) return;
    if (!state.partialPages || awaitedPage <= state.pageCount) { goToPage(awaitedPage); return; }
    // Scrolling, clicking or writing on the paper meanwhile is where the teacher wants to be instead.
    const paper = controller.scrollElement?.();
    const stay = () => setAwaitedPage(null);
    const events = ["wheel", "pointerdown", "keydown"] as const;
    for (const name of events) paper?.addEventListener(name, stay, { passive: true });
    return () => { for (const name of events) paper?.removeEventListener(name, stay); };
  }, [awaitedPage, controller, goToPage, state.pageCount, state.partialPages]);

  const barRef = useRef<HTMLDivElement>(null);
  const versions = state.paperView ? outputHasVersions({ ...state.solutionsPresent ?? { answers: false, analysis: false }, notes: Boolean(state.notesPresent) }) : null;
  const striped = typeof state.showQuestionStripes === "boolean";
  const ruled = typeof state.showRuler === "boolean";
  usePopoverLayoutEffect(() => {
    const bar = barRef.current, room = bar?.parentElement;
    if (!pages || !bar || !room || typeof ResizeObserver === "undefined") return;
    const fit = () => fitViewControls(bar);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(room);
    return () => observer.disconnect();
  }, [pages, controller, activeFileId, state.pageCount, versions, striped, ruled]);

  if (file && isMarkdownKind(file.extension) && !original) return null;
  const controls = (
    <div ref={barRef} className={`workspace-view-controls${pages ? "" : " app-global-status-actions"}`}>
      {pages && file && !isHtmlKind(file.extension) ? <span className="app-global-status-page">
        <button type="button" title="上一页" aria-label="上一页" disabled={!controller || displayedPage <= 1} onClick={() => stepPage(-1)}><ChevronLeft size={12} /></button>
        <span className="app-global-status-page-label" title={state.partialPages ? `正在分页，已排好 ${state.pageCount} 页` : `第 ${displayedPage} 页，共 ${state.pageCount || "—"} 页`}>
          <StatusNumberInput className="app-global-page-value" label="页码" value={displayedPage} disabled={!controller || (state.pageCount < 2 && !state.partialPages)}
            style={{ "--page-digits": state.partialPages ? 3 : String(state.pageCount).length } as CSSProperties} onCommit={goToPage} />
          <span>/ {state.partialPages ? "正在分页…" : state.pageCount || "—"}</span>
        </span>
        <button type="button" title="下一页" aria-label="下一页" disabled={!controller || !state.pageCount || displayedPage >= state.pageCount} onClick={() => stepPage(1)}><ChevronRight size={12} /></button>
      </span> : null}
      {file?.extension === "chalklee" && state.paperView ? (
        <PaperViewSwitches view={state.paperView} present={{ ...state.solutionsPresent ?? { answers: false, analysis: false }, aiMarks: state.aiMarksPresent }} notes={Boolean(state.notesPresent)}
          ownAnswerSpace={Boolean(state.answerSpacePresent)}
          stripes={state.showQuestionStripes} disabled={!controller}
          onChange={change => controller?.changePaperView?.(change)}
          onStripes={visible => controller?.setQuestionStripesVisible?.(visible)}
          ruler={state.showRuler} onRuler={visible => controller?.setRulerVisible?.(visible)} />
      ) : null}
      <span className="app-global-zoom-controls">
        <button type="button" title="缩小" disabled={!controller} onClick={() => controller?.zoomOut()}><ZoomOut size={14} /></button>
        <input
          aria-label="缩放比例"
          type="range"
          min={25}
          max={200}
          step={1}
          value={displayedZoom}
          disabled={!controller}
          style={{ "--zoom-fill": `${Math.min(100, Math.max(0, ((displayedZoom - 25) / 175) * 100))}%` } as CSSProperties}
          onPointerDown={() => controller?.beginZoomGesture()}
          onPointerUp={() => controller?.endZoomGesture()}
          onPointerCancel={() => controller?.endZoomGesture()}
          onLostPointerCapture={() => controller?.endZoomGesture()}
          onKeyDown={(event) => {
            if (isZoomRangeKey(event.key)) controller?.beginZoomGesture();
          }}
          onKeyUp={(event) => {
            if (isZoomRangeKey(event.key)) controller?.endZoomGesture();
          }}
          onBlur={() => controller?.endZoomGesture()}
          onChange={(event) => controller?.setZoom(Number(event.target.value))}
        />
        <button type="button" title="放大" disabled={!controller} onClick={() => controller?.zoomIn()}><ZoomIn size={14} /></button>
        <StatusNumberInput className="app-global-zoom-value" label="缩放比例（%）" value={displayedZoom} unit="%" disabled={!controller}
          onCommit={percent => controller?.setZoom(Math.min(200, Math.max(25, percent)))} />
        <i className="app-global-zoom-divider" aria-hidden="true" />
        <button type="button" title="适合页宽" aria-label="适合页宽" aria-pressed={state.zoomMode === "fit-width"}
          disabled={!controller} onClick={() => controller?.fitWidth()}><Fullscreen size={14} /></button>
        {controller?.present ? <button type="button" title="全屏放映" aria-label="放映" disabled={!state.pageCount} onClick={() => controller.present?.()}><ScanEye size={14} /></button> : null}
        {controller?.openWhiteboard ? <button type="button" title="讲解白板" aria-label="讲解白板" onClick={() => controller.openWhiteboard?.()}><Presentation size={14} /></button> : null}
      </span>
    </div>
  );
  // The active tab creates a stacking context. Keep the floating controls in it alongside the outline rail.
  const host = pages && file?.extension === "chalklee" ? controller?.scrollElement?.()?.parentElement : null;
  return host ? createPortal(controls, host) : controls;
}

/** What steps aside, in turn, where the bar is wider than the paper's pane: the slider, whose buttons and percentage
 * stay, then the stripes. Fitting the page's width and presenting, at its end, are always in reach. */
function fitViewControls(bar: HTMLElement) {
  delete bar.dataset.room;
  for (const room of ["tight", "tightest"]) {
    if (bar.scrollWidth <= bar.clientWidth) return;
    bar.dataset.room = room;
  }
}

/** A number in the bar that can be typed over: Enter, or leaving the field once it is changed, applies it; Esc keeps
 * the current one. Until something is typed it follows the paper, as when scrolling with the field still focused. */
function StatusNumberInput({ className, label, value, unit = "", disabled, style, onCommit }: {
  className: string;
  label: string;
  value: number;
  /** Shown after the number except while typing. */
  unit?: string;
  disabled: boolean;
  style?: CSSProperties;
  onCommit(value: number): void;
}) {
  const fieldRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const leavingRef = useRef<"enter" | "escape" | null>(null);
  useEffect(() => {
    if (!focused || draft !== null) return;
    const frame = requestAnimationFrame(() => fieldRef.current?.select());
    return () => cancelAnimationFrame(frame);
  }, [focused, draft, value]);
  const leave = () => {
    const typed = leavingRef.current === "escape" ? null : draft ?? (leavingRef.current === "enter" ? String(value) : null);
    leavingRef.current = null;
    setFocused(false);
    setDraft(null);
    const number = Number.parseInt((typed ?? "").normalize("NFKC").replace(/[^\d]/g, ""), 10);
    if (Number.isFinite(number)) onCommit(number);
  };
  return <input ref={fieldRef} className={className} type="text" inputMode="numeric" autoComplete="off" aria-label={label} disabled={disabled} style={style}
    value={focused ? draft ?? String(value) : `${value}${unit}`}
    onFocus={() => setFocused(true)}
    onChange={event => setDraft(event.currentTarget.value)}
    onBlur={leave}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter") { event.preventDefault(); leavingRef.current = "enter"; event.currentTarget.blur(); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); leavingRef.current = "escape"; event.currentTarget.blur(); }
    }} />;
}

function isZoomRangeKey(key: string): boolean {
  return ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(key);
}
