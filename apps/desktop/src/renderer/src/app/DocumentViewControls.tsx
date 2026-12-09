import { ChevronDown, ChevronLeft, ChevronRight, Fullscreen, ScanEye, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { isHtmlKind, isMarkdownKind, isUnsupportedKind } from "../../../shared/document/kinds";
import { displayZoomPercent, resolvePreviewPageStep } from "../viewers/types";
import type { PreviewController, PreviewState } from "../viewers/types";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import { changePaperView, outputSolutionsShown, type PaperView } from "../editor/outputChoice";

/** The details of the version shown, as the output dialog offers them under that version. */
function paperViewDetails(view: PaperView, present: { answers: boolean; analysis: boolean }, notes: boolean): AppSelectOption[] {
  const room: AppSelectOption = { value: "answerSpace", label: "作答区", title: "题后不带答案和解析时，解答题等要写过程的题没有作答区的，自动留出空白", toggle: true };
  if (view.version === "student") return [room];
  // The teacher's paper prints answers or analysis: the last of them cannot be left out.
  const solution = (kind: "answers" | "analysis", label: string): AppSelectOption[] => present[kind]
    ? [{ value: kind, label, toggle: true, disabled: view[kind] && changePaperView(view, { [kind]: false }, present) === view }] : [];
  // Where answers and analysis print: chosen like the output dialog's, and shown on the paper as they print.
  const placement = (value: PaperView["placement"], label: string): AppSelectOption => ({ value: `placement:${value}`, label, group: "答案与解析位置" });
  return [...solution("answers", "答案"), ...solution("analysis", "解析"), room,
    ...notes ? [{ value: "notes", label: "备注", toggle: true }] : [],
    placement("after-question", "每道题后"), placement("end", "文档末尾")];
}

/**
 * How the paper shows, which is what it prints and exports as: the teacher's or the student's paper, and the details
 * of the one shown, the same as the output dialog offers under it. A paper without answers or analysis is one paper,
 * with its room to write in and notes. The shading only helps reading on screen and never prints.
 */
function PaperViewSwitches({ view, present, notes, stripes, disabled, onChange, onStripes }: {
  view: PaperView;
  present: { answers: boolean; analysis: boolean };
  /** Some question has a note. */
  notes: boolean;
  /** Absent with fewer than two questions. */
  stripes?: boolean;
  disabled: boolean;
  onChange(change: Partial<PaperView>): void;
  onStripes(visible: boolean): void;
}) {
  const versions = outputSolutionsShown(present);
  const details = paperViewDetails(view, present, notes);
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
        <AppSelect className="chalklee-paper-view-details" label={view.version === "teacher" ? "教师版显示内容" : "学生版显示内容"}
          title="显示内容" disabled={disabled} menuAlign="end" menuWidth={132}
          triggerIcon={<ChevronDown size={12} aria-hidden="true" />}
          value="" selectedValues={details.filter(option => option.value === `placement:${view.placement}` || view[option.value as keyof PaperView] === true).map(option => option.value)}
          options={details}
          onChange={key => onChange(key.startsWith("placement:") ? { placement: key.slice("placement:".length) as PaperView["placement"] }
            : { [key]: !view[key as "answers" | "analysis" | "answerSpace" | "notes"] })} />
      </> : <>
        {toggle("answerSpace", "作答区", "显示作答区", "隐藏作答区")}
        {notes ? toggle("notes", "备注", "显示备注", "隐藏备注") : null}
      </>}
      {typeof stripes === "boolean" ? <label title={stripes ? "去掉交替底色" : "隔一道题加浅灰底色，方便区分题目"}>
        <input type="checkbox" checked={stripes} disabled={disabled} aria-label="题目交替底色" onChange={(event) => onStripes(event.currentTarget.checked)} />
        <span>交替底色</span>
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
  const activeFileId = file?.fileId ?? null;
  const displayedPage = pendingPage ?? state.currentPage;
  const displayedZoom = displayZoomPercent(state.zoom);

  const clearPendingPage = useCallback(() => {
    if (pendingPageTimerRef.current !== null) window.clearTimeout(pendingPageTimerRef.current);
    pendingPageTimerRef.current = null;
    pendingPageRef.current = null;
    setPendingPage(null);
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

  const stepPage = useCallback((delta: -1 | 1) => {
    if (!controller || state.pageCount < 1) return;
    const targetPage = resolvePreviewPageStep(state.currentPage, state.pageCount, pendingPageRef.current, delta);
    if (targetPage === (pendingPageRef.current ?? state.currentPage)) return;
    pendingPageRef.current = targetPage;
    setPendingPage(targetPage);
    controller.goToPage(targetPage);
    if (pendingPageTimerRef.current !== null) window.clearTimeout(pendingPageTimerRef.current);
    pendingPageTimerRef.current = window.setTimeout(clearPendingPage, 2500);
  }, [clearPendingPage, controller, state.currentPage, state.pageCount]);

  if (file && (isMarkdownKind(file.extension) && !original || isUnsupportedKind(file.extension))) return null;
  return (
    <div className={`workspace-view-controls${pages ? "" : " app-global-status-actions"}`}>
      {pages && file && !isHtmlKind(file.extension) ? <span className="app-global-status-page">
        <button type="button" title="上一页" aria-label="上一页" disabled={!controller || displayedPage <= 1} onClick={() => stepPage(-1)}><ChevronLeft size={12} /></button>
        <span className="app-global-status-page-label" aria-live="polite" aria-atomic="true" title={`第 ${displayedPage} 页，共 ${state.pageCount || "—"} 页`}>{displayedPage} / {state.pageCount || "—"}</span>
        <button type="button" title="下一页" aria-label="下一页" disabled={!controller || !state.pageCount || displayedPage >= state.pageCount} onClick={() => stepPage(1)}><ChevronRight size={12} /></button>
      </span> : null}
      {file?.extension === "chalklee" && state.paperView ? (
        <PaperViewSwitches view={state.paperView} present={state.solutionsPresent ?? { answers: false, analysis: false }} notes={Boolean(state.notesPresent)}
          stripes={state.showQuestionStripes} disabled={!controller}
          onChange={change => controller?.changePaperView?.(change)}
          onStripes={visible => controller?.setQuestionStripesVisible?.(visible)} />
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
        <ZoomPercentInput value={displayedZoom} disabled={!controller} onCommit={percent => controller?.setZoom(percent)} />
        <i className="app-global-zoom-divider" aria-hidden="true" />
        <button type="button" title="适合页宽" aria-label="适合页宽" aria-pressed={state.zoomMode === "fit-width"}
          disabled={!controller} onClick={() => controller?.fitWidth()}><Fullscreen size={14} /></button>
        {controller?.present ? <button type="button" title="全屏放映" aria-label="放映" disabled={!state.pageCount} onClick={() => controller.present?.()}><ScanEye size={14} /></button> : null}
      </span>
    </div>
  );
}

/** The zoom percentage, typed in: Enter or leaving the field applies it (25–200), Esc keeps the current zoom. */
function ZoomPercentInput({ value, disabled, onCommit }: { value: number; disabled: boolean; onCommit(percent: number): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelledRef = useRef(false);
  const commit = () => {
    const typed = draft === null || cancelledRef.current ? Number.NaN : Number.parseInt(draft.replace(/[^\d]/g, ""), 10);
    cancelledRef.current = false;
    setDraft(null);
    if (Number.isFinite(typed)) onCommit(Math.min(200, Math.max(25, typed)));
  };
  return <input className="app-global-zoom-value" type="text" inputMode="numeric" aria-label="缩放比例（%）" disabled={disabled}
    value={draft ?? `${value}%`}
    onFocus={event => { const field = event.currentTarget; setDraft(String(value)); requestAnimationFrame(() => field.select()); }}
    onChange={event => setDraft(event.currentTarget.value)}
    onBlur={commit}
    onKeyDown={event => {
      if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelledRef.current = true; event.currentTarget.blur(); }
    }} />;
}

function isZoomRangeKey(key: string): boolean {
  return ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(key);
}
