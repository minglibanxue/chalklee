import type { MarkdownConversion } from "../markdown/MarkdownToolbar";
import type { ChalkLeeArchive, ChalkLeeDocument } from "@chalklee/format";
import { isHtmlKind, isLatexKind, isMarkdownKind, usesPagedTextViewer } from "../../../shared/document/kinds";
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DocumentKind, WorkspaceFileNode, WriteDocumentResult } from "../../../shared/contracts";
import type { ChalkWordViewAnchor } from "../viewers/ChalkWordViewer";
import { HtmlViewer } from "../viewers/HtmlViewer";
import { prewarmChalkLeeMathFonts } from "../editor/mathFonts";
import { mergePreviewState, outlinesEqual, previewStatesEqual } from "../viewers/types";
import type { OutlineItem, PreviewController, PreviewState } from "../viewers/types";
import { type OpenTab, type ActivePreviewRuntime, DEFAULT_PREVIEW_STATE } from "./tabs";
import { createPaperAgentConnection, type DormantPaperView } from "../editor/dormantPaper";
import type { FigureActivity } from "../editor/figureRedraws";
import { LoadingState, ErrorState } from "./viewStates";
import { DocumentViewControls } from "./DocumentViewControls";
import { afterNextPaint } from "./afterNextPaint";

const loadChalkLeeEditor = () => import("../editor/ChalkLeeEditor");
const loadMarkdownEditor = () => import("../markdown/MarkdownEditor");
const loadWordViewer = () => import("../viewers/ChalkWordViewer");
const loadPdfViewer = () => import("../viewers/PdfViewer");
const loadLatexViewer = () => import("../viewers/LatexSourceViewer");
const ChalkLeeEditor = lazy(() => loadChalkLeeEditor().then(module => ({ default: module.LoadedChalkLeeEditor })));
const MarkdownEditor = lazy(() => loadMarkdownEditor().then(module => ({ default: module.MarkdownEditor })));
const ChalkWordViewer = lazy(() => loadWordViewer().then(module => ({ default: module.ChalkWordViewer })));
const PdfViewer = lazy(() => loadPdfViewer().then(module => ({ default: module.PdfViewer })));
const LatexSourceViewer = lazy(() => loadLatexViewer().then(module => ({ default: module.LatexSourceViewer })));

const ignorePreviewCommand = () => {};
const disconnectedPreviewController: PreviewController = {
  zoomIn: ignorePreviewCommand, zoomOut: ignorePreviewCommand, beginZoomGesture: ignorePreviewCommand,
  setZoom: ignorePreviewCommand, endZoomGesture: ignorePreviewCommand, fitWidth: ignorePreviewCommand,
  goToPage: ignorePreviewCommand, goToOutline: ignorePreviewCommand
};

/** Retained controls can only reach the viewer that is currently mounted in their pane. */
function exposePreviewController(current: { current: PreviewController | null }): PreviewController {
  return new Proxy(disconnectedPreviewController, {
    get: (disconnected, command) => Reflect.get(current.current ?? disconnected, command)
  });
}

/** Load only the requested viewer, in parallel with reading the document bytes. */
export function prepareDocumentViewer(kind: DocumentKind, original = false) {
  if (kind === "chalklee") {
    prewarmChalkLeeMathFonts(document.fonts);
    return loadChalkLeeEditor();
  }
  if (isMarkdownKind(kind)) return original ? loadWordViewer() : loadMarkdownEditor();
  if (usesPagedTextViewer(kind)) return loadWordViewer();
  if (kind === "pdf") return loadPdfViewer();
  if (isLatexKind(kind)) return loadLatexViewer();
}

export const DocumentPreviewPane = memo(function DocumentPreviewPane({ tab, active, visible = active, resizing, showControls, showToolbar, readOnly, original, banner, split, libraryBeside, markdownConversion, onMarkdownPaper, onActiveRuntime, onRetry, onDirtyChange, onSaved, onFigureActivity, onOpenAiSettings, onOpenConnectionSettings }: {
  tab: OpenTab;
  /** The document the window's keys, properties and insertions go to. */
  active: boolean;
  /** On screen: in a split, the document beside the active one is too. */
  visible?: boolean;
  resizing?: boolean;
  /** Workspace controls follow this viewer directly. A standalone document has a separate status bar. */
  showControls?: boolean;
  showToolbar: boolean;
  /** A Markdown converted to ChalkLee as it is now: an original, read but no longer edited. */
  readOnly?: boolean;
  /**
   * Shown beside the document converted from it. A Markdown is then laid out in pages as a Word original is, so the
   * two are compared, scrolled together and framed the same way.
   */
  original?: boolean;
  banner?: ReactNode;
  /** 分屏, from the toolbar. */
  split?: { shown: boolean; onToggle(): void };
  /** 分屏搜索 beside the paper, from the toolbar. */
  libraryBeside?: { shown: boolean; onToggle(): void };
  markdownConversion?: MarkdownConversion;
  /** Whether the Markdown open here reads like a paper for students. */
  onMarkdownPaper?(filePath: string, paper: boolean): void;
  onActiveRuntime(runtime: ActivePreviewRuntime | null): void;
  onRetry(file: WorkspaceFileNode): void;
  onDirtyChange(fileId: string, dirty: boolean): void;
  onSaved(fileId: string, result: WriteDocumentResult, automatic: boolean): void;
  onFigureActivity?(fileId: string, activity: FigureActivity): void;
  onOpenAiSettings?(): void;
  onOpenConnectionSettings?(): void;
}) {
  const [sleeping, setSleeping] = useState(false);
  const dormantView = useRef<DormantPaperView>();
  const connection = useMemo(() => createPaperAgentConnection(crypto.randomUUID(), () => setSleeping(false)), [tab.file.path]);
  const [state, setState] = useState<PreviewState>(DEFAULT_PREVIEW_STATE);
  const [controller, setController] = useState<PreviewController | null>(null);
  const controllerRef = useRef<PreviewController | null>(null);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [viewerError, setViewerError] = useState<string | null>(null);
  const [docxMounted, setDocxMounted] = useState(
    () => visible && usesPagedTextViewer(tab.file.extension)
  );
  const docxViewAnchorRef = useRef<ChalkWordViewAnchor | null>(null);

  const handleController = useCallback((nextController: PreviewController | null) => {
    if (controllerRef.current === nextController) return;
    controllerRef.current = nextController;
    setController(nextController ? exposePreviewController(controllerRef) : null);
  }, []);
  const handlePreviewState = useCallback((partial: Partial<PreviewState>) => {
    setState((current) => mergePreviewState(current, partial));
  }, []);
  const handleOutline = useCallback((items: OutlineItem[]) => {
    setOutline((current) => outlinesEqual(current, items) ? current : items);
  }, []);
  const handleViewerError = useCallback((message: string) => {
    setViewerError((current) => current === message ? current : message);
  }, []);
  const handleDocxViewAnchor = useCallback((anchor: ChalkWordViewAnchor) => {
    docxViewAnchorRef.current = anchor;
  }, []);
  const handleDirtyChange = useCallback((dirty: boolean) => onDirtyChange(tab.file.fileId, dirty), [onDirtyChange, tab.file.fileId]);
  const handleSaved = useCallback((result: WriteDocumentResult, automatic: boolean, document?: ChalkLeeDocument, savedArchive?: ChalkLeeArchive) => {
    // Keep the exact saved revision for conversion warnings. The live editor
    // may already contain newer changes while a save finishes.
    const value = tab.content?.value;
    if (document && value && "archive" in value) {
      value.savedDocument = document;
      value.preview = result.fingerprint && savedArchive ? { fingerprint: result.fingerprint, archive: savedArchive } : undefined;
    }
    onSaved(tab.file.fileId, result, automatic);
  }, [onSaved, tab.file.fileId, tab.content]);
  const handleFigureActivity = useCallback((activity: FigureActivity) => onFigureActivity?.(tab.file.fileId, activity), [onFigureActivity, tab.file.fileId]);
  const handlePaperLike = useCallback((paper: boolean) => onMarkdownPaper?.(tab.file.path, paper), [onMarkdownPaper, tab.file.path]);

  // Scrolling and zooming update just this pane. Only the standalone status bar needs every view change
  // at the window level. The workspace uses the page count for navigation and the scan flag for conversion.
  const publishedRef = useRef<ActivePreviewRuntime | null>(null);
  useLayoutEffect(() => {
    if (!visible) return;
    return () => {
      publishedRef.current = null;
      onActiveRuntime(null);
    };
  }, [visible, onActiveRuntime]);
  useLayoutEffect(() => {
    if (!visible) return;
    const last = publishedRef.current;
    if (last && last.fileId === tab.file.fileId && last.controller === controller && outlinesEqual(last.outline, outline)
      && (showControls ? last.state.pageCount === state.pageCount && last.state.scanned === state.scanned : previewStatesEqual(last.state, state))) return;
    const runtime = { fileId: tab.file.fileId, state, controller, outline };
    publishedRef.current = runtime;
    onActiveRuntime(runtime);
  }, [visible, controller, onActiveRuntime, outline, state, tab.file.fileId, showControls]);

  useEffect(() => {
    if (visible && usesPagedTextViewer(tab.file.extension)) setDocxMounted(true);
  }, [visible, tab.file.extension]);

  const error = tab.error ?? viewerError;
  const content = tab.content?.value;
  const paper = content && "archive" in content;
  // A paper woken by its tab keeps its spinner until that frame is shown: building a long paper's editor holds up
  // the window, and the click would otherwise seem to do nothing until the paper appeared.
  const dormant = Boolean(paper && sleeping);

  // A live registration must remain even when no editor view is mounted. Agent
  // edits wake the tab and use the same editor transaction/undo path as before.
  useEffect(() => {
    if (!paper || !window.chalkLee?.registerAgentEditor || !window.chalkLee.onAgentEditorRequest) return;
    let disposed = false;
    const register = () => { if (!disposed) void window.chalkLee.registerAgentEditor(connection.id, tab.file.path).catch(() => undefined); };
    const off = window.chalkLee.onAgentEditorRequest(request => {
      if (request.editorId !== connection.id) return;
      void connection.dispatch(request).catch(error => window.chalkLee.reportAgentEditorReply({ editorId: connection.id, requestId: request.requestId,
        error: error instanceof Error ? error.message : String(error) }).catch(() => undefined));
    });
    register();
    const heartbeat = setInterval(register, 5000);
    const stop = () => {
      if (disposed) return;
      disposed = true; off(); clearInterval(heartbeat); connection.dispose();
      void window.chalkLee.unregisterAgentEditor(connection.id).catch(() => undefined);
    };
    window.addEventListener("pagehide", stop);
    return () => { window.removeEventListener("pagehide", stop); stop(); };
  }, [Boolean(paper), connection, tab.file.path]);

  useEffect(() => {
    if (visible) return sleeping ? afterNextPaint(() => setSleeping(false)) : undefined;
    if (!paper || sleeping || tab.dirty || !controller) return;
    // Leave recently visited tabs warm for quick back-and-forth navigation.
    let timer: number;
    const attempt = () => {
      if (connection.busy) { timer = window.setTimeout(attempt, 1000); return; }
      const saved = controllerRef.current?.captureDormantView?.();
      if (saved) { dormantView.current = saved; setOutline([]); setState(DEFAULT_PREVIEW_STATE); setSleeping(true); }
    };
    timer = window.setTimeout(attempt, 5000);
    return () => window.clearTimeout(timer);
  }, [visible, Boolean(paper), sleeping, tab.dirty, controller, connection]);
  return (
    <div className={`cached-document-viewer${visible ? " active" : ""}`} aria-hidden={!visible}
      data-paper-ready={tab.file.extension === "chalklee" && state.pageCount > 0 && !dormant ? "true" : undefined}
      data-paper-dormant={dormant ? "true" : undefined}>
      {tab.loading ? <LoadingState label="正在打开文档…" /> : null}
      {!tab.loading && error ? (
        <ErrorState
          message={error} eePath={tab.file.extension === "wsd" ? tab.file.path : undefined}
          onRetry={() => {
            setViewerError(null);
            onRetry(tab.file);
          }}
        />
      ) : null}
      {!tab.loading && !error && content ? <Suspense fallback={<LoadingState label="正在打开文档…" />}>
        {"archive" in content ? dormant ? visible ? <LoadingState label="正在打开文档…" /> : null : (
          <ChalkLeeEditor
            editableArchive={content.archive}
            initialDormantView={dormantView.current}
            agentConnection={connection}
            filePath={tab.file.path}
            modifiedAt={tab.loadedModifiedAt}
            active={active}
            visible={visible}
            showToolbar={showToolbar}
            banner={banner}
            layoutSample={tab.layoutSample}
            split={split}
            libraryBeside={libraryBeside}
            onController={handleController}
            onState={handlePreviewState}
            onOutline={handleOutline}
            onError={handleViewerError}
            onDirtyChange={handleDirtyChange}
            onSaved={handleSaved}
            onFigureActivity={handleFigureActivity}
            onOpenAiSettings={onOpenAiSettings}
            onOpenConnectionSettings={onOpenConnectionSettings}
          />
        ) : isMarkdownKind(tab.file.extension) && !original ? (
          <MarkdownEditor banner={banner} data={content.bytes} filePath={tab.file.path} modifiedAt={tab.loadedModifiedAt} active={active} visible={visible} showToolbar={showToolbar} readOnly={readOnly} conversion={markdownConversion} onPaperLike={handlePaperLike}
            onController={handleController} onState={handlePreviewState} onOutline={handleOutline} onError={handleViewerError}
            onDirtyChange={handleDirtyChange} onSaved={handleSaved} />
        ) : usesPagedTextViewer(tab.file.extension) || isMarkdownKind(tab.file.extension) ? (
          visible || docxMounted ? (
            <ChalkWordViewer data={content.bytes} filePath={tab.file.path} fileName={tab.file.name} modifiedAt={tab.loadedModifiedAt} initialView={state} initialAnchor={docxViewAnchorRef.current} onViewAnchor={handleDocxViewAnchor} onController={handleController} onState={handlePreviewState} onOutline={handleOutline} onError={handleViewerError} />
          ) : null
        ) : isLatexKind(tab.file.extension) ? (
          <LatexSourceViewer data={content.bytes} onController={handleController} onState={handlePreviewState} onOutline={handleOutline} onError={handleViewerError} />
        ) : isHtmlKind(tab.file.extension) ? (
          <HtmlViewer data={content.bytes} filePath={tab.file.path} fileName={tab.file.name} modifiedAt={tab.loadedModifiedAt} onController={handleController} onState={handlePreviewState} onOutline={handleOutline} onError={handleViewerError} />
        ) : (
          <PdfViewer data={content.bytes} active={visible} resizing={resizing} onController={handleController} onState={handlePreviewState} onOutline={handleOutline} onError={handleViewerError} />
        )}
      </Suspense> : null}
      {visible && showControls ? <DocumentViewControls file={tab.file} state={state} controller={controller} original={original} /> : null}
    </div>
  );
});
