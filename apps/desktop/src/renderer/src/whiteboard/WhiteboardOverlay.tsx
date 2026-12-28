import { chalkLeeQuestionNumberName, type ChalkLeeDocument } from "@chalklee/format";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Grid2x2,
  Hand,
  Highlighter,
  Lock,
  Maximize2,
  Minimize2,
  MousePointer2,
  PenTool,
  Plus,
  Pointer,
  Redo2,
  RotateCcw,
  Shapes,
  SlidersHorizontal,
  Trash2,
  Type,
  Undo2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import {
  createEmptyWhiteboardData,
  WHITEBOARD_BLANK,
  DEFAULT_WHITEBOARD_QUESTION_LAYOUT,
  type WhiteboardAxesItem,
  type WhiteboardBackground,
  type WhiteboardData,
  type WhiteboardEraserMode,
  type WhiteboardFigureGuides,
  type WhiteboardImageItem,
  type WhiteboardItem,
  type WhiteboardPage,
  type WhiteboardQuestionLayout,
  type WhiteboardShapeItem,
  type WhiteboardSolidItem,
  type WhiteboardStrokeItem,
  type WhiteboardTextItem,
  type WhiteboardTool
} from "../../../shared/whiteboard/types";
import { exportWhiteboardPageToPng, lightCanvasPictures, renderHighlighterCanvas, renderWhiteboardCanvas, selectionBoundsForIds, selectionFrame, type LaserTrailPoint, type WhiteboardPattern, type WhiteboardToolCursor, type WhiteboardViewport } from "./canvasRender";
import { eraseItems, hitTestItem, insideShape, isBehindInk, itemAt, itemBounds, itemInsideLasso, recognizeHeldShape, rectsIntersect, scaleItem, straightenHighlighterEndpoints, translateItem, whiteboardZoomPivot, type RectBounds } from "./geometry";
import { axisNear, curveSpotNear, onBoard, slidAxes, type HeldAxis } from "./figures/axes";
import { AxesPanel } from "./figures/AxesPanel";
import { loadFigureFonts } from "./figures/drawFigures";
import { FigureIcon } from "./figures/FigureIcon";
import { FigureLabels } from "./figures/FigureLabels";
import { heldAt, holdsOf } from "./figures/holds";
import { letterAt, lettersOn, withLetterAt, type PlacedLetter } from "./figures/letters";
import { tidyNames } from "./figures/names";
import { FIGURE_NAMES, figureAt, figureBetween, isDrawnOn, isFigureChoice, lettersTaken, namesFor, type FigureChoice } from "./figures/placing";
import { SelectionBar, type SelectionLook } from "./figures/SelectionBar";
import { ShapePicker } from "./figures/ShapePicker";
import { guidesOfRedraw } from "./figureGuides";
import { clonePages, createWhiteboardHistory, pushWhiteboardHistory, redoWhiteboardHistory, undoWhiteboardHistory, type WhiteboardHistoryState } from "./history";
import { guidesOnBoard, lineEnd, lineStart, lineUpShape, type BoardFigure, type LineMark } from "./lineUp";
import { inkOnPicture, withInkOnPictures, type BoardPicture } from "./pictureInk";
import { PenAnchorPopover, PenInlineShortcuts, type PenPopoverState } from "./PenShortcutBar";
import { adaptPenColorForSurface, defaultPenShortcuts, migrateLegacyDefaultColor, readPenShortcuts, shortcutKeys, type PenShortcuts } from "./penShortcuts";
import { figureColors, penSwatchesForBackground, resolveReadableInkColor, whiteboardDisplayItems, WHITEBOARD_HIGHLIGHTER_SWATCHES, WHITEBOARD_SURFACES } from "./palette";
import { hasWhiteboardMath, renderWhiteboardRichTextHtml } from "./textMath";
import { inspectQuestionSolutions, questionRedraws, WHITEBOARD_QUESTION_PICTURES, WhiteboardQuestionView, type WhiteboardAssetBinary, type WhiteboardExtractedImage } from "./WhiteboardQuestionView";

const PREFS_STORAGE_KEY = "chalklee:whiteboard:prefs:v3";
const HOLD_SHAPE_DELAY_MS = 480;
const ERASER_SIZES = [12, 22, 38] as const;
const WHITEBOARD_PATTERNS: ReadonlyArray<{ id: WhiteboardPattern; label: string }> = [
  { id: "none", label: "无" },
  { id: "dots", label: "点阵" },
  { id: "grid", label: "方格" },
  { id: "lined", label: "横线" }
];
/** How close, in screen pixels, a line must come to a figure's point or line to be put on it. */
const LINE_UP_REACH = { mouse: 10, pen: 14 };
/** How far the light paper behind a picture reaches past it, as in whiteboard.css. */
const PAPER_EDGE = 5;
/** How far the pen may tremble before it changes a shape that was just recognized. */
const HELD_SHAPE_SLACK = 8;
/**
 * A pen's eraser end, and its side button. Drawing tablets that act as a mouse send the side button as the right button,
 * so that erases too. The eraser end is also among the buttons held while it touches.
 */
const PEN_ERASER_BUTTON = 5, PEN_SIDE_BUTTON = 2, PEN_ERASER_HELD = 32;
/** How far a press may stray and still be a mere click or tap. */
const TAP_SLACK = 5;
/** The least room between a menu and the window's edge. */
const MENU_EDGE = 12;
/** How close a press must come to a place a figure is taken hold of by. A finger covers more than it points at. */
const HOLD_REACH = { mouse: 10, pen: 14, touch: 20 };
/** How far an axis is moved across itself, in screen pixels, before it goes along itself as well. */
const ALONG_SLACK = 12;
/** The room the toolbar takes at the right edge. */
const TOOLBAR_ROOM = 72;
const INITIAL_VIEWPORT: WhiteboardViewport = { x: 0, y: 0, zoom: 1 };
/** How far a copy is put from what it was made of. */
const COPY_OFF = 28;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;

interface WhiteboardPrefs {
  /** null means follow app appearance (light -> light, dark -> chalkboard) until manually switched. */
  background: WhiteboardBackground | null;
  showGrid: boolean;
  pattern: WhiteboardPattern;
  shortcuts: PenShortcuts;
  penColor: string;
  penWidth: number;
  penDashed: boolean;
  highlighterColor: string;
  highlighterWidth: number;
  highlighterStraight: boolean;
  eraserMode: WhiteboardEraserMode;
  eraserSize: number;
  eraserHighlighterOnly: boolean;
  eraserAutoReturn: boolean;
  /** The shape chosen last. */
  figure: FigureChoice | null;
  defaultQuestionWidth: number;
  defaultFontScale: number;
}

function defaultBackgroundForAppearance(appearance: "light" | "dark"): WhiteboardBackground {
  return appearance === "dark" ? "chalkboard" : "light";
}

function createDefaultPrefs(fallbackBackground: WhiteboardBackground): WhiteboardPrefs {
  return {
    background: null,
    showGrid: false,
    pattern: "none",
    shortcuts: defaultPenShortcuts,
    penColor: WHITEBOARD_SURFACES[fallbackBackground].defaultInk,
    penWidth: 3,
    penDashed: false,
    highlighterColor: WHITEBOARD_HIGHLIGHTER_SWATCHES[0].color,
    highlighterWidth: 18,
    highlighterStraight: false,
    eraserMode: "stroke",
    eraserSize: 22,
    eraserHighlighterOnly: false,
    eraserAutoReturn: false,
    figure: null,
    defaultQuestionWidth: DEFAULT_WHITEBOARD_QUESTION_LAYOUT.width,
    defaultFontScale: DEFAULT_WHITEBOARD_QUESTION_LAYOUT.fontScale
  };
}

function readWhiteboardPrefs(fallbackBackground: WhiteboardBackground): WhiteboardPrefs {
  const defaults = createDefaultPrefs(fallbackBackground);
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) || "null") as Partial<WhiteboardPrefs> | null;
    if (!raw || typeof raw !== "object") return defaults;
    const background: WhiteboardBackground | null =
      raw.background === "light" || raw.background === "warm" || raw.background === "chalkboard"
        ? raw.background
        : null;
    const activeBackground = background ?? fallbackBackground;
    const rawPenColor = typeof raw.penColor === "string" && raw.penColor
      ? migrateLegacyDefaultColor(raw.penColor, false, raw.shortcuts)
      : WHITEBOARD_SURFACES[activeBackground].defaultInk;
    const rawHighlighterColor = typeof raw.highlighterColor === "string"
      ? migrateLegacyDefaultColor(raw.highlighterColor, true, raw.shortcuts)
      : defaults.highlighterColor;
    const pattern: WhiteboardPattern =
      raw.pattern === "none" || raw.pattern === "dots" || raw.pattern === "grid" || raw.pattern === "lined"
        ? raw.pattern
        : raw.showGrid === true ? "grid" : "none";
    return {
      background,
      showGrid: pattern === "grid",
      pattern,
      shortcuts: readPenShortcuts(raw.shortcuts),
      penColor: resolveReadableInkColor(rawPenColor, activeBackground).color,
      penWidth: typeof raw.penWidth === "number" ? raw.penWidth : defaults.penWidth,
      penDashed: raw.penDashed === true,
      highlighterColor: rawHighlighterColor,
      highlighterWidth: typeof raw.highlighterWidth === "number" ? raw.highlighterWidth : defaults.highlighterWidth,
      highlighterStraight: raw.highlighterStraight === true,
      eraserMode: raw.eraserMode === "partial" ? "partial" : "stroke",
      eraserSize: typeof raw.eraserSize === "number" ? Math.max(8, Math.min(64, raw.eraserSize)) : defaults.eraserSize,
      eraserHighlighterOnly: raw.eraserHighlighterOnly === true,
      eraserAutoReturn: raw.eraserAutoReturn === true,
      figure: isFigureChoice(raw.figure) ? raw.figure : null,
      defaultQuestionWidth: typeof raw.defaultQuestionWidth === "number" ? Math.max(360, Math.min(1400, raw.defaultQuestionWidth)) : defaults.defaultQuestionWidth,
      defaultFontScale: typeof raw.defaultFontScale === "number" ? Math.max(0.7, Math.min(2, raw.defaultFontScale)) : defaults.defaultFontScale
    };
  } catch {
    return defaults;
  }
}

function writeWhiteboardPrefs(prefs: WhiteboardPrefs): void {
  try { localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
}

/** Coordinates as plain text, for beside the pointer. */
const plainPlace = (spot: [number, number], pi: boolean) => pi ? "" : `(${spot.map(value => String(Number(value.toFixed(2))).replace("-", "−")).join(", ")})`;

const nextId = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

export interface WhiteboardQuestionDescriptor {
  questionId: string;
  number?: string;
}

export interface WhiteboardSession {
  source: "library" | "document" | "presentation";
  documentPath: string;
  documentTitle: string;
  questionId: string;
  questionNumber?: string;
  /** When opened from an active document or presentation, provides live document state + sibling question list. */
  liveDocument?: ChalkLeeDocument;
  liveAssets?: ReadonlyMap<string, WhiteboardAssetBinary>;
  questionList?: WhiteboardQuestionDescriptor[];
}

export interface WhiteboardOverlayProps {
  session: WhiteboardSession;
  appearance?: "light" | "dark";
  onClose(): void;
}

interface LoadedQuestionBundle {
  document: ChalkLeeDocument;
  assets: Map<string, WhiteboardAssetBinary>;
  questionId: string;
  questionNumber?: string;
}

type OpenPopover =
  | PenPopoverState
  | { kind: "shape" | "eraser" | "questions" | "pages" | "surface" | "export" }
  | null;

const isPenPopover = (p: OpenPopover): p is PenPopoverState =>
  p !== null && (p.kind === "highlighter" || p.kind === "color" || p.kind === "stroke");

export function WhiteboardOverlay({ session, appearance, onClose }: WhiteboardOverlayProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const highlighterCanvasRef = useRef<HTMLCanvasElement>(null);
  const questionElRef = useRef<HTMLElement | null>(null);

  const resolvedAppearance: "light" | "dark" =
    appearance ?? (typeof document !== "undefined" && document.documentElement.dataset.appearance === "dark" ? "dark" : "light");
  const fallbackBackground = defaultBackgroundForAppearance(resolvedAppearance);

  const [prefs, setPrefs] = useState<WhiteboardPrefs>(() => readWhiteboardPrefs(fallbackBackground));
  const [chosenTool, setTool] = useState<WhiteboardTool>("pen");
  const lastWritingToolRef = useRef<"pen" | "highlighter">("pen");
  const [writingHidden, setWritingHidden] = useState(false);
  const [spacePan, setSpacePan] = useState(false);
  // While reading a solution or holding Space, a drag pans the page without disturbing ink.
  const tool = writingHidden && chosenTool !== "laser" ? "hand" : spacePan ? "hand" : chosenTool;
  const [popover, setPopover] = useState<OpenPopover>(null);
  const [subbarHidden, setSubbarHidden] = useState(false);
  const [pickedSlots, setPickedSlots] = useState({ penColor: 0, penWidth: 1, hiColor: 0, hiWidth: 1 });
  const questionsMenuRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [notice, setNotice] = useState<{ message: string; firstPage: boolean } | null>(null);

  const [currentQuestionId, setCurrentQuestionId] = useState(session.questionId);
  const [loaded, setLoaded] = useState<LoadedQuestionBundle | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [pages, setPages] = useState<WhiteboardPage[]>([{ id: "page_1", items: [] }]);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [questionLayout, setQuestionLayout] = useState<WhiteboardQuestionLayout>({
    ...DEFAULT_WHITEBOARD_QUESTION_LAYOUT,
    width: prefs.defaultQuestionWidth,
    fontScale: prefs.defaultFontScale
  });
  const [questionUnlocked, setQuestionUnlocked] = useState(false);
  const [showAnswer, setShowAnswer] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [viewport, setViewport] = useState<WhiteboardViewport>(INITIAL_VIEWPORT);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [history, setHistory] = useState<WhiteboardHistoryState>(() => createWhiteboardHistory());
  const [exporting, setExporting] = useState(false);
  /** The pen is erasing by itself; the chosen tool is back when it is lifted. */
  const [erasingForNow, setErasingForNow] = useState(false);
  /** Something is being dragged; what stands beside it keeps out of the way. */
  const [dragging, setDragging] = useState(false);
  /** The coordinate system just drawn, whose first formula is typed next. */
  const [newAxesId, setNewAxesId] = useState<string | null>(null);
  // Chosen again later, it is there to be moved or deleted, not typed into.
  useEffect(() => { if (newAxesId && !selectedIds.has(newAxesId)) setNewAxesId(null); }, [newAxesId, selectedIds]);
  /** The run of changes that is still one step to undo, such as a formula being typed. */
  const stepRef = useRef<string | null>(null);
  /** The last press came from a finger or a pen. */
  const byTouchRef = useRef(false);

  // Runtime refs for smooth 60fps pointer interaction without React re-render per pointermove.
  const activeStrokeRef = useRef<WhiteboardStrokeItem | null>(null);
  const previewShapeRef = useRef<WhiteboardShapeItem | WhiteboardSolidItem | WhiteboardAxesItem | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdAnchorRef = useRef<[number, number] | null>(null);
  const heldShapeRef = useRef<{ shape: WhiteboardShapeItem; at: [number, number]; onFigure: boolean; marks: LineMark[] } | null>(null);
  const lineMarksRef = useRef<LineMark[]>([]);
  const heldAxisRef = useRef<{ id: string; axis: HeldAxis } | null>(null);
  /** The letter that is being moved, or that a press would take hold of. */
  const heldLetterRef = useRef<{ id: string; index: number } | null>(null);
  /** Coordinate systems whose axes were moved by hand. */
  const [placedAxes, setPlacedAxes] = useState<ReadonlySet<string>>(() => new Set());
  const laserRef = useRef<LaserTrailPoint[]>([]);
  const marqueeRef = useRef<RectBounds | null>(null);
  const lassoRef = useRef<Array<[number, number]> | null>(null);
  const toolCursorRef = useRef<WhiteboardToolCursor | null>(null);
  const lastPointerRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const paintCanvasRef = useRef<(() => void) | null>(null);
  const paintRafRef = useRef<number | null>(null);
  const scheduleCanvasPaint = useCallback(() => {
    if (paintRafRef.current !== null) return;
    paintRafRef.current = window.requestAnimationFrame(() => {
      paintRafRef.current = null;
      paintCanvasRef.current?.();
    });
  }, []);
  useEffect(() => () => {
    if (paintRafRef.current !== null) window.cancelAnimationFrame(paintRafRef.current);
  }, []);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const boardMetaRef = useRef<{ relativePath: string; documentId: string; questionId: string } | null>(null);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const activePageIndexRef = useRef(activePageIndex);
  activePageIndexRef.current = activePageIndex;
  const questionLayoutRef = useRef(questionLayout);
  questionLayoutRef.current = questionLayout;

  /** What lines can be lined up with on the question's redrawn figures, by the figure's node. */
  const [figureGuides, setFigureGuides] = useState<ReadonlyMap<string, WhiteboardFigureGuides>>(() => new Map());
  /** The question's pictures that keep their light background on the dark board. */
  const [lightPictures, setLightPictures] = useState<RectBounds[]>([]);
  /** The question's redrawn pictures, whose lines letters keep off. */
  const [questionFigures, setQuestionFigures] = useState<BoardFigure[]>([]);

  const [renderTick, setRenderTick] = useState(0);
  const requestRedraw = useCallback(() => setRenderTick(t => t + 1), []);

  useEffect(() => loadFigureFonts(requestRedraw), [requestRedraw]);
  useEffect(() => {
    const endStep = (event: PointerEvent) => { stepRef.current = null; byTouchRef.current = event.pointerType !== "mouse"; };
    window.addEventListener("pointerdown", endStep, true);
    return () => window.removeEventListener("pointerdown", endStep, true);
  }, []);

  /** Another tool than the selection leaves nothing selected behind that a key could delete unseen. */
  const chooseTool = useCallback((next: WhiteboardTool, menu: OpenPopover = null) => {
    if (next !== "hand" && next !== "laser") setWritingHidden(false);
    if (next === "pen" || next === "highlighter") lastWritingToolRef.current = next;
    setTool(next);
    setSubbarHidden(false);
    setPopover(menu);
    if (next !== "select") setSelectedIds(new Set());
  }, []);

  const flashNotice = useCallback((message: string, firstPage = false) => {
    setNotice({ message, firstPage });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const updatePrefs = useCallback((patch: Partial<WhiteboardPrefs>) => {
    setPrefs(current => {
      const next = { ...current, ...patch };
      writeWhiteboardPrefs(next);
      return next;
    });
  }, []);

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const meta = boardMetaRef.current;
    if (!dirtyRef.current || !meta) return;
    dirtyRef.current = false;
    const payload: WhiteboardData = {
      version: 1,
      relativePath: meta.relativePath,
      documentId: meta.documentId,
      questionId: meta.questionId,
      updatedAt: Date.now(),
      questionLayout: questionLayoutRef.current,
      pages: pagesRef.current,
      activePageIndex: activePageIndexRef.current
    };
    try {
      await window.chalkLee.writeWhiteboard(session.documentPath, payload);
    } catch (error) {
      dirtyRef.current = true;
      flashNotice(`板书保存失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [flashNotice, session.documentPath]);

  const scheduleSave = useCallback(() => {
    dirtyRef.current = true;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => { void flushSave(); }, 600);
  }, [flushSave]);

  // Ensure pending board changes save if window closes unexpectedly.
  useEffect(() => {
    const onBeforeUnload = () => { void flushSave(); };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      void flushSave();
    };
  }, [flushSave]);

  /** No question is on this board. */
  const isBlank = currentQuestionId === WHITEBOARD_BLANK;

  const currentQuestionIndex = useMemo(() => {
    if (!session.questionList?.length) return -1;
    return session.questionList.findIndex(item => item.questionId === currentQuestionId);
  }, [session.questionList, currentQuestionId]);
  /** Where a question without a number is among the document's. */
  const questionPlace = (index: number) => {
    const blanks = session.questionList?.[0]?.questionId === WHITEBOARD_BLANK ? 1 : 0;
    return `${index - blanks + 1} / ${(session.questionList?.length ?? 0) - blanks}`;
  };

  // Load current question snapshot + persisted board state.
  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    setSelectedIds(new Set());
    setEditingTextId(null);
    setQuestionUnlocked(false);
    setShowAnswer(false);
    setShowAnalysis(false);
    setViewport(INITIAL_VIEWPORT);
    setHistory(createWhiteboardHistory());

    (async () => {
      try {
        let doc: ChalkLeeDocument;
        const assetMap = new Map<string, WhiteboardAssetBinary>();
        const questionNumber = session.questionList?.find(q => q.questionId === currentQuestionId)?.number ?? session.questionNumber;

        if (session.liveDocument && session.liveAssets) {
          doc = session.liveDocument;
          session.liveAssets.forEach((value, key) => assetMap.set(key, value));
        } else {
          const snapshot = await window.chalkLee.readQuestionSnapshot(session.documentPath, currentQuestionId, true);
          if (!snapshot.document) throw new Error("未能读取题目内容，请重新打开后再试。");
          doc = snapshot.document;
          for (const asset of snapshot.assets) {
            assetMap.set(asset.id, { id: asset.id, mediaType: asset.mediaType, data: new Uint8Array(asset.data) });
          }
        }
        if (cancelled) return;

        // Preload HTMLImageElement cache for any extracted document images.
        imageCacheRef.current.clear();
        for (const [id, asset] of assetMap) {
          const blob = new Blob([asset.data.slice().buffer], { type: asset.mediaType });
          const url = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = () => { requestRedraw(); };
          img.src = url;
          imageCacheRef.current.set(id, img);
        }

        const persisted = await window.chalkLee.readWhiteboard(session.documentPath, doc.id, currentQuestionId).catch(() => null);
        if (cancelled) return;

        const base = persisted ?? createEmptyWhiteboardData(session.documentPath, doc.id, currentQuestionId);
        boardMetaRef.current = { relativePath: base.relativePath, documentId: doc.id, questionId: currentQuestionId };
        dirtyRef.current = false;

        // Preload any workspace-stored pasted images referenced via `blobId`.
        const blobPairs = new Map<string, string>();
        for (const page of base.pages) {
          for (const item of page.items) {
            if (item.kind === "image" && item.blobId && !imageCacheRef.current.has(item.assetId)) {
              blobPairs.set(item.assetId, item.blobId);
            }
          }
        }
        if (blobPairs.size > 0 && window.chalkLee.readWhiteboardBlob) {
          await Promise.all([...blobPairs.entries()].map(async ([assetKey, blobId]) => {
            try {
              const loadedBlob = await window.chalkLee.readWhiteboardBlob!(blobId);
              if (!loadedBlob || cancelled) return;
              const url = URL.createObjectURL(new Blob([loadedBlob.bytes], { type: loadedBlob.mimeType }));
              const img = new Image();
              img.onload = () => { requestRedraw(); };
              img.src = url;
              imageCacheRef.current.set(assetKey, img);
            } catch { /* ignore unreadable blob */ }
          }));
        }
        if (cancelled) return;

        setLoaded({ document: doc, assets: assetMap, questionId: currentQuestionId, questionNumber });
        setPages(base.pages.length ? base.pages : [{ id: "page_1", items: [] }]);
        setActivePageIndex(Math.max(0, Math.min(base.pages.length - 1, base.activePageIndex)));
        setQuestionLayout(persisted ? base.questionLayout : {
          ...DEFAULT_WHITEBOARD_QUESTION_LAYOUT,
          width: prefs.defaultQuestionWidth,
          fontScale: prefs.defaultFontScale
        });
      } catch (error) {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
      }
    })();

    return () => {
      cancelled = true;
      for (const img of imageCacheRef.current.values()) {
        if (img.src.startsWith("blob:")) URL.revokeObjectURL(img.src);
      }
      imageCacheRef.current.clear();
    };
  }, [currentQuestionId, session.documentPath, session.liveDocument, session.liveAssets, session.questionList, session.questionNumber, requestRedraw]);

  const solutionsInfo = useMemo(
    () => (loaded && loaded.questionId !== WHITEBOARD_BLANK ? inspectQuestionSolutions(loaded.document, loaded.questionId) : { hasAnswer: false, hasAnalysis: false }),
    [loaded]
  );

  useEffect(() => {
    setFigureGuides(new Map());
    if (!loaded) return;
    let cancelled = false;
    void Promise.all(questionRedraws(loaded.document, loaded.questionId).map(async ([id, redraw]) =>
      [id, await guidesOfRedraw(redraw).catch(() => null)] as const
    )).then(found => { if (!cancelled) setFigureGuides(new Map(found.flatMap(([id, guides]) => guides ? [[id, guides]] : []))); });
    return () => { cancelled = true; };
  }, [loaded]);

  const activePage = pages[activePageIndex] ?? pages[0];
  // Keep the previous page hidden until its replacement has actually loaded.
  useLayoutEffect(() => { setWritingHidden(false); }, [activePage?.id, loaded]);
  /** The one item selected, which can be reshaped. */
  const onlySelected = tool === "select" && selectedIds.size === 1 ? activePage?.items.find(item => selectedIds.has(item.id)) : undefined;
  const effectiveBackground: WhiteboardBackground = prefs.background ?? fallbackBackground;
  const surface = WHITEBOARD_SURFACES[effectiveBackground];
  const displayItems = useMemo(() => writingHidden ? [] : whiteboardDisplayItems(activePage?.items ?? [], effectiveBackground), [activePage, effectiveBackground, writingHidden]);
  const boardLetters = useMemo(() => lettersOn(displayItems, activePageIndex === 0 ? questionFigures : []), [activePageIndex, displayItems, questionFigures]);
  const effectivePenColor = useMemo(
    () => resolveReadableInkColor(prefs.penColor, effectiveBackground).color,
    [prefs.penColor, effectiveBackground]
  );

  /** Keeps the board as it is at this moment, before a drag changes it. */
  const recordUndo = useCallback(() => {
    const before = pagesRef.current;
    stepRef.current = null;
    setHistory(h => pushWhiteboardHistory(h, before));
  }, []);

  /** Shows other items on this page right away, as while something is dragged. */
  const showItems = useCallback((items: WhiteboardItem[]) => {
    const index = activePageIndexRef.current;
    pagesRef.current = pagesRef.current.map((page, i) => i === index ? { ...page, items } : page);
    setPages(pagesRef.current);
    scheduleSave();
  }, [scheduleSave]);

  /** Changes one item. Changes of the same `step` in a row are undone together. */
  const changeItem = useCallback((next: WhiteboardItem, step: string | null = null) => {
    const items = pagesRef.current[activePageIndexRef.current]?.items ?? [], key = step && `${next.id}:${step}`;
    if (!items.some(item => item.id === next.id) || items.includes(next)) return;
    if (!key || key !== stepRef.current) recordUndo();
    stepRef.current = key;
    showItems(items.map(item => item.id === next.id ? next : item));
  }, [recordUndo, showItems]);

  const commitPages = useCallback((updater: (prev: WhiteboardPage[]) => WhiteboardPage[], undoable = true) => {
    if (undoable) recordUndo();
    // Another change may follow before the board is drawn again.
    pagesRef.current = updater(clonePages(pagesRef.current));
    setPages(pagesRef.current);
    scheduleSave();
  }, [recordUndo, scheduleSave]);

  const updateActivePageItems = useCallback((updater: (items: WhiteboardItem[]) => WhiteboardItem[], undoable = true) => {
    const pageIdx = activePageIndexRef.current;
    commitPages(prev => {
      const target = prev[pageIdx];
      if (!target) return prev;
      target.items = updater(target.items);
      return prev;
    }, undoable);
  }, [commitPages]);

  const handleUndo = useCallback(() => {
    const result = undoWhiteboardHistory(history, pagesRef.current);
    if (!result) return;
    setHistory(result.history);
    setPages(result.pages);
    setActivePageIndex(idx => Math.min(idx, result.pages.length - 1));
    const there = new Set(result.pages.flatMap(page => page.items.map(item => item.id)));
    setSelectedIds(ids => new Set([...ids].filter(id => there.has(id))));
    scheduleSave();
  }, [history, scheduleSave]);

  const handleRedo = useCallback(() => {
    const result = redoWhiteboardHistory(history, pagesRef.current);
    if (!result) return;
    setHistory(result.history);
    setPages(result.pages);
    setActivePageIndex(idx => Math.min(idx, result.pages.length - 1));
    const there = new Set(result.pages.flatMap(page => page.items.map(item => item.id)));
    setSelectedIds(ids => new Set([...ids].filter(id => there.has(id))));
    scheduleSave();
  }, [history, scheduleSave]);

  const handleClearCurrentPage = useCallback(() => {
    const pageIdx = activePageIndexRef.current;
    const current = pagesRef.current[pageIdx];
    if (!current || !current.items.length) return;
    commitPages(prev => {
      const target = prev[pageIdx];
      if (!target) return prev;
      // Persist last cleared snapshot so it stays recoverable even after closing the board.
      target.clearedBackup = clonePages([target])[0].items;
      target.items = [];
      return prev;
    }, true);
    setSelectedIds(new Set());
    setEditingTextId(null);
    setPopover(null);
    flashNotice("已清空本页板书，可撤销或在橡皮菜单中恢复");
  }, [commitPages, flashNotice]);

  const handleRestoreClearedBackup = useCallback(() => {
    const pageIdx = activePageIndexRef.current;
    const current = pagesRef.current[pageIdx];
    if (!current?.clearedBackup?.length) return;
    commitPages(prev => {
      const target = prev[pageIdx];
      if (!target?.clearedBackup?.length) return prev;
      target.items = [...target.items, ...target.clearedBackup];
      delete target.clearedBackup;
      return prev;
    }, true);
    setPopover(null);
    flashNotice("已恢复清空前的板书");
  }, [commitPages, flashNotice]);

  const handleAddPage = useCallback(() => {
    commitPages(prev => {
      prev.push({ id: nextId("page"), items: [] });
      return prev;
    }, true);
    setActivePageIndex(pagesRef.current.length - 1);
    setSelectedIds(new Set());
    setEditingTextId(null);
    setPopover(null);
  }, [commitPages]);

  const handleDeletePage = useCallback((index: number) => {
    if (index <= 0 || pagesRef.current.length <= 1 || index >= pagesRef.current.length) return;
    commitPages(prev => {
      prev.splice(index, 1);
      return prev;
    }, true);
    setActivePageIndex(curr => {
      if (curr === index) return Math.max(0, index - 1);
      if (curr > index) return curr - 1;
      return curr;
    });
    setSelectedIds(new Set());
    setEditingTextId(null);
    flashNotice(`已删除第 ${index + 1} 页，可撤销恢复`);
  }, [commitPages, flashNotice]);

  const goToQuestion = useCallback(async (index: number) => {
    const question = session.questionList?.[index];
    if (!question || index === currentQuestionIndex) return;
    await flushSave();
    setCurrentQuestionId(question.questionId);
  }, [currentQuestionIndex, flushSave, session.questionList]);

  const handleClose = useCallback(async () => {
    await flushSave();
    if (document.fullscreenElement === overlayRef.current) {
      await document.exitFullscreen().catch(() => undefined);
    }
    onClose();
  }, [flushSave, onClose]);

  const toggleFullscreen = useCallback(() => {
    const el = overlayRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void el.requestFullscreen?.().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(document.fullscreenElement === overlayRef.current);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const readTextHeights = useCallback((): ReadonlyMap<string, number> => {
    const heights = new Map<string, number>();
    stageRef.current?.querySelectorAll<HTMLElement>("[data-text-id]").forEach(el => {
      const id = el.dataset.textId;
      if (id && el.offsetHeight > 0) heights.set(id, el.offsetHeight);
    });
    return heights;
  }, []);

  // Keep canvas sized to stage container and redraw whenever state or animations update.
  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    const paint = () => {
      const rect = stage.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const textHeights = readTextHeights();
      renderWhiteboardCanvas({
        ctx,
        width: rect.width,
        height: rect.height,
        dpr,
        background: effectiveBackground,
        pattern: prefs.pattern,
        viewport,
        items: displayItems,
        activeStroke: activeStrokeRef.current,
        previewShape: previewShapeRef.current,
        laserPoints: laserRef.current,
        selectedIds,
        holds: holdsOf(onlySelected, viewport.zoom, textHeights),
        marquee: marqueeRef.current,
        lasso: lassoRef.current,
        toolCursor: toolCursorRef.current,
        imageCache: imageCacheRef.current,
        lightPictures: activePageIndex === 0 ? lightPictures : [],
        lineMarks: lineMarksRef.current,
        heldAxis: heldAxisRef.current,
        letters: boardLetters,
        heldLetter: heldLetterRef.current,
        editingTextId,
        textHeights,
        skipCanvasText: true,
        skipHighlighters: true
      });
      const hiCanvas = highlighterCanvasRef.current;
      if (hiCanvas) {
        if (hiCanvas.width !== targetW || hiCanvas.height !== targetH) {
          hiCanvas.width = targetW;
          hiCanvas.height = targetH;
        }
        const hiCtx = hiCanvas.getContext("2d");
        if (hiCtx) {
          renderHighlighterCanvas({
            ctx: hiCtx,
            width: rect.width,
            height: rect.height,
            dpr,
            background: effectiveBackground,
            viewport,
            items: displayItems,
            activeStroke: activeStrokeRef.current
          });
        }
      }
    };

    paintCanvasRef.current = paint;
    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(stage);
    return () => {
      if (paintCanvasRef.current === paint) paintCanvasRef.current = null;
      ro.disconnect();
    };
  }, [displayItems, activePageIndex, boardLetters, editingTextId, effectiveBackground, lightPictures, onlySelected, prefs.pattern, readTextHeights, renderTick, selectedIds, viewport]);

  // Laser animation loop while laser trail has active points.
  useEffect(() => {
    let raf = 0;
    const step = () => {
      const now = Date.now();
      const before = laserRef.current.length;
      if (before) {
        laserRef.current = laserRef.current.filter(p => now - p.time <= 1100);
        paintCanvasRef.current?.();
      }
      if (laserRef.current.length) raf = window.requestAnimationFrame(step);
    };
    if (laserRef.current.length) raf = window.requestAnimationFrame(step);
    return () => { if (raf) window.cancelAnimationFrame(raf); };
  }, [renderTick]);

  /** A copy of what is selected beside it, with what is written on it and letters of its own. */
  const copySelection = useCallback(() => {
    const items = pagesRef.current[activePageIndexRef.current]?.items ?? [], taken = lettersTaken(items), made: WhiteboardItem[] = [], chosen = new Set<string>(), all = withInkOnPictures(selectedIds, items);
    for (const item of items) {
      if (!all.has(item.id)) continue;
      const copy = { ...translateItem(structuredClone(item), COPY_OFF, COPY_OFF), id: nextId(item.kind) };
      if ((copy.kind === "shape" || copy.kind === "solid") && copy.names) { copy.names = namesFor(copy, taken); taken.push(copy.names); }
      made.push(copy);
      if (selectedIds.has(item.id)) chosen.add(copy.id);
    }
    if (!made.length) return;
    updateActivePageItems(now => [...now, ...made]);
    setSelectedIds(chosen);
  }, [selectedIds, updateActivePageItems]);

  // Keyboard shortcuts (Esc never directly closes the board; exits system fullscreen first or cancels active state).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" && (target as HTMLInputElement).type !== "range" || target.tagName === "MATH-FIELD" || target.isContentEditable));

      if (event.key === "Escape") {
        event.stopPropagation();
        if (document.fullscreenElement === overlayRef.current) {
          event.preventDefault();
          void document.exitFullscreen().catch(() => undefined);
          return;
        }
        event.preventDefault();
        if (editingTextId) { setEditingTextId(null); return; }
        if (typing && target?.closest(".wb-axes-panel, .wb-selection-bar")) { target.blur(); return; }
        if (popover) { setPopover(null); return; }
        if (selectedIds.size) { setSelectedIds(new Set()); return; }
        if (questionUnlocked) { setQuestionUnlocked(false); return; }
        if (tool === "shape") setTool("select");
        return;
      }

      if (typing) return;

      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        event.stopPropagation();
        if (writingHidden) return;
        if (event.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedIds.size > 0) {
        event.preventDefault();
        event.stopPropagation();
        const doomed = new Set(selectedIds);
        updateActivePageItems(items => items.filter(item => !doomed.has(item.id)), true);
        setSelectedIds(new Set());
        return;
      }
      if (mod && event.key.toLowerCase() === "d" && selectedIds.size > 0) {
        event.preventDefault();
        event.stopPropagation();
        copySelection();
        return;
      }
      if (mod || event.altKey) return;
      if (event.code === "Space") {
        event.preventDefault();
        if (!event.repeat) setSpacePan(true);
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "v") chooseTool("select");
      else if (key === "h") chooseTool("hand");
      else if (key === "p") chooseTool("pen");
      else if (key === "m") chooseTool("highlighter");
      else if (key === "s") setPopover(current => current?.kind === "shape" ? null : { kind: "shape" });
      else if (key === "e") chooseTool("eraser");
      else if (key === "l") chooseTool("laser");
      else if (key === "t") chooseTool("text");
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpacePan(false);
    };
    const onBlur = () => setSpacePan(false);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [chooseTool, copySelection, editingTextId, handleRedo, handleUndo, popover, questionUnlocked, selectedIds, tool, updateActivePageItems, writingHidden]);

  const clientToWorld = useCallback((clientX: number, clientY: number): [number, number] => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return [0, 0];
    return [
      (clientX - rect.left - viewport.x) / viewport.zoom,
      (clientY - rect.top - viewport.y) / viewport.zoom
    ];
  }, [viewport]);

  /** The question's pictures where they are on the first page now. */
  const questionPictures = useCallback((): (BoardPicture & { imageId?: string; chalk: boolean })[] => {
    return [...questionElRef.current?.querySelectorAll<HTMLImageElement>(WHITEBOARD_QUESTION_PICTURES) ?? []].flatMap(image => {
      const rect = image.getBoundingClientRect();
      if (!rect.width || !rect.height) return [];
      const [x, y] = clientToWorld(rect.left, rect.top), [right, bottom] = clientToWorld(rect.right, rect.bottom);
      return [{ x, y, width: right - x, height: bottom - y, imageId: image.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId, chalk: image.dataset.chalk !== undefined }];
    });
  }, [clientToWorld]);

  const readLightPictures = useCallback(() => {
    const light = questionPictures().filter(({ chalk }) => !chalk).map(({ x, y, width, height }) => ({ minX: x - PAPER_EDGE, minY: y - PAPER_EDGE, maxX: x + width + PAPER_EDGE, maxY: y + height + PAPER_EDGE }));
    const same = (a: RectBounds, b?: RectBounds) => b && Math.max(Math.abs(a.minX - b.minX), Math.abs(a.minY - b.minY), Math.abs(a.maxX - b.maxX), Math.abs(a.maxY - b.maxY)) < 0.5;
    setLightPictures(known => known.length === light.length && light.every((picture, i) => same(picture, known[i])) ? known : light);
    const drawn = questionPictures().flatMap(({ x, y, width, height, imageId }): BoardFigure[] => { const guides = figureGuides.get(imageId ?? ""); return guides ? [{ x, y, width, height, guides }] : []; });
    const still = (a: BoardFigure, b?: BoardFigure) => b && a.guides === b.guides && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height)) < 0.5;
    setQuestionFigures(known => known.length === drawn.length && drawn.every((figure, i) => still(figure, known[i])) ? known : drawn);
  }, [figureGuides, questionPictures]);
  useEffect(readLightPictures, [readLightPictures, questionLayout, showAnswer, showAnalysis, effectiveBackground, loaded]);

  /** The pictures on this page, with what lines can be lined up with on each. */
  const boardFigures = useCallback((): BoardFigure[] => {
    const items = pagesRef.current[activePageIndexRef.current]?.items ?? [];
    return [
      ...(activePageIndexRef.current === 0 ? questionPictures() : []).map(picture => ({ ...picture, guides: figureGuides.get(picture.imageId ?? "") })),
      ...items.flatMap(item => item.kind === "image" ? [{ x: item.x, y: item.y, width: item.width, height: item.height, guides: item.guides }] : [])
    ];
  }, [figureGuides, questionPictures]);
  /** All that a line or a figure can be lined up with here, without the one being changed. */
  const boardGuides = useCallback((without?: string) => guidesOnBoard(boardFigures(), (pagesRef.current[activePageIndexRef.current]?.items ?? []).filter(item => item.id !== without)), [boardFigures]);

  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const page = activePageIndexRef.current;
    const question = page === 0 ? questionLayoutRef.current : null;
    const items = writingHidden ? [] : pagesRef.current[page]?.items ?? [];
    setViewport(prev => {
      const { x: pivotX, y: pivotY } = clientX !== undefined && clientY !== undefined
        ? { x: clientX - rect.left, y: clientY - rect.top } : whiteboardZoomPivot(rect, prev, question, items);
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((prev.zoom * factor).toFixed(3))));
      const ratio = nextZoom / prev.zoom;
      return {
        zoom: nextZoom,
        x: pivotX - (pivotX - prev.x) * ratio,
        y: pivotY - (pivotY - prev.y) * ratio
      };
    });
  }, [writingHidden]);

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAt(factor, event.clientX, event.clientY);
    } else {
      setViewport(prev => ({ ...prev, x: prev.x - event.deltaX, y: prev.y - event.deltaY }));
    }
  };

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const coalescedPointerEvents = (e: PointerEvent): readonly PointerEvent[] => {
    const samples = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
    return samples.length ? samples : [e];
  };

  const updateStageCursor = useCallback((clientX: number, clientY: number, kindOverride?: WhiteboardToolCursor["kind"]) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const active = kindOverride ?? (erasingForNow ? "eraser" : tool);
    if (active !== "pen" && active !== "highlighter" && active !== "eraser" && active !== "laser") {
      if (toolCursorRef.current) {
        toolCursorRef.current = null;
        scheduleCanvasPaint();
      }
      return;
    }
    toolCursorRef.current = {
      x: clientX - rect.left,
      y: clientY - rect.top,
      kind: active,
      color: active === "highlighter" ? prefs.highlighterColor : effectivePenColor,
      radius: active === "eraser" ? prefs.eraserSize : active === "highlighter" ? (prefs.highlighterWidth * viewport.zoom) / 2 : (prefs.penWidth * viewport.zoom) / 2,
      highlighterOnly: active === "eraser" ? prefs.eraserHighlighterOnly : undefined
    };
    scheduleCanvasPaint();
  }, [effectivePenColor, erasingForNow, prefs.eraserHighlighterOnly, prefs.eraserSize, prefs.highlighterColor, prefs.highlighterWidth, prefs.penWidth, scheduleCanvasPaint, tool, viewport.zoom]);

  useEffect(() => {
    const active = erasingForNow ? "eraser" : tool;
    if (active === "pen" || active === "highlighter" || active === "eraser" || active === "laser") {
      if (lastPointerRef.current) {
        updateStageCursor(lastPointerRef.current.clientX, lastPointerRef.current.clientY);
      }
    } else if (toolCursorRef.current) {
      toolCursorRef.current = null;
      scheduleCanvasPaint();
    }
  }, [erasingForNow, scheduleCanvasPaint, tool, updateStageCursor]);

  /** Erases along a drag until it ends, for a moment too when the chosen tool is another (`forNow`). */
  const startErasing = (event: ReactPointerEvent<HTMLDivElement>, forNow: boolean) => {
    event.preventDefault();
    const { pointerId, clientX, clientY } = event;
    const pageIdx = activePageIndexRef.current, radius = prefs.eraserSize / viewport.zoom, on = itemAt(pagesRef.current[pageIdx]?.items ?? [], ...clientToWorld(clientX, clientY), radius);
    let at: [number, number] | null = null, recorded = false;
    const eraseTo = (e: { clientX: number; clientY: number; pointerType: string; pressure: number; buttons: number }) => {
      if (e.pointerType !== "touch") updateStageCursor(e.clientX, e.clientY, "eraser");
      if (forNow && !recorded && !at && e.pointerType === "mouse" && Math.hypot(e.clientX - clientX, e.clientY - clientY) < TAP_SLACK) return;
      // A side button can be held while the pen is still in the air.
      if (forNow && e.pointerType === "pen" && !(e.buttons & PEN_ERASER_HELD) && e.pressure === 0) { at = null; return; }
      if (forNow) setErasingForNow(true);
      const [x, y] = clientToWorld(e.clientX, e.clientY), from = at ?? [x, y];
      at = [x, y];
      // A quick wipe comes as a few points far apart.
      const steps = Math.max(1, Math.ceil(Math.hypot(x - from[0], y - from[1]) / radius));
      const before: readonly WhiteboardItem[] = pagesRef.current[pageIdx]?.items ?? [];
      let left = before;
      for (let i = 1; i <= steps; i++) left = eraseItems(left, from[0] + (x - from[0]) * i / steps, from[1] + (y - from[1]) * i / steps, radius, prefs.eraserMode, () => nextId("stroke"), prefs.eraserHighlighterOnly);
      if (left === before) return;
      if (!recorded) { recordUndo(); recorded = true; }
      // The next point may come before the board is drawn again.
      pagesRef.current = pagesRef.current.map((page, i) => i === pageIdx ? { ...page, items: [...left] } : page);
      setPages(pagesRef.current);
      scheduleSave();
    };
    eraseTo(event);
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      for (const sample of coalescedPointerEvents(e)) eraseTo(sample);
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (forNow) {
        setErasingForNow(false);
      } else {
        if (!recorded && !prefs.eraserHighlighterOnly && (on?.kind === "axes" || on?.kind === "solid")) {
          flashNotice(`${on.kind === "solid" ? "立体图形" : on.line ? "数轴" : "坐标系"}用“选择”点中后可以删除`);
        }
        if (prefs.eraserAutoReturn && recorded) chooseTool(lastWritingToolRef.current);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const erasesNow = event.button === PEN_ERASER_BUTTON || event.button === PEN_SIDE_BUTTON;
    if (event.button !== 0 && !erasesNow) return;
    if ((event.target as HTMLElement).closest(".wb-right-bar, .wb-right-subbar, .wb-bottom-bar, .wb-corner-btn, .wb-popover, .wb-text-editor-box, .wb-question-drag-bar, .wb-question-resize-handle, .wb-image-extract-btn, .wb-axes-panel, .wb-selection-bar")) {
      return;
    }
    // A formula or letters being typed are done with. The press itself leaves the focus where it is.
    const typedIn = document.activeElement;
    if (typedIn instanceof HTMLElement && typedIn.closest(".wb-axes-panel, .wb-selection-bar")) typedIn.blur();
    if (editingTextId) setEditingTextId(null);
    const closesPenSettings = isPenPopover(popover);
    if (popover) {
      setPopover(null);
      // Pressing beside a menu only closes it. Beside the pen, highlighter, color/width, or eraser popover,
      // a drag goes straight on writing or erasing, while a mere tap beside pen controls leaves no dot.
      if (!closesPenSettings && popover.kind !== "eraser") return;
    }

    if (erasesNow) {
      if (!writingHidden) startErasing(event, true);
      return;
    }

    const [wx, wy] = clientToWorld(event.clientX, event.clientY);

    // Hand tool or Ctrl/Cmd + drag pans the viewport regardless of active tool.
    if (tool === "hand" || event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const startX = event.clientX, startY = event.clientY;
      const origX = viewport.x, origY = viewport.y;
      const onMove = (e: PointerEvent) => {
        setViewport(prev => ({ ...prev, x: origX + (e.clientX - startX), y: origY + (e.clientY - startY) }));
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      return;
    }

    // Text tool: click on canvas creates an editable text box (or opens existing text item).
    if (tool === "text") {
      event.preventDefault();
      const textHeights = readTextHeights();
      const existing = [...(activePage?.items ?? [])].reverse().find(item => item.kind === "text" && hitTestItem(item, wx, wy, 6, textHeights)) as WhiteboardTextItem | undefined;
      if (existing) {
        setEditingTextId(existing.id);
        return;
      }
      const ink = resolveReadableInkColor(effectivePenColor, effectiveBackground);
      const item: WhiteboardTextItem = {
        id: nextId("txt"),
        kind: "text",
        x: wx,
        y: wy,
        width: 260,
        text: "",
        color: ink.color,
        fontSize: 18
      };
      updateActivePageItems(items => [...items, item], true);
      setEditingTextId(item.id);
      return;
    }

    // Laser pointer: ephemeral glowing red trail.
    if (tool === "laser") {
      event.preventDefault();
      if (event.pointerType !== "touch") updateStageCursor(event.clientX, event.clientY, "laser");
      laserRef.current.push({ x: wx, y: wy, time: Date.now() });
      requestRedraw();
      const onMove = (e: PointerEvent) => {
        if (e.pointerType !== "touch") updateStageCursor(e.clientX, e.clientY, "laser");
        for (const sample of coalescedPointerEvents(e)) {
          const [nx, ny] = clientToWorld(sample.clientX, sample.clientY);
          laserRef.current.push({ x: nx, y: ny, time: Date.now() });
        }
        paintCanvasRef.current?.();
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      return;
    }

    // Pen & Highlighter: draw smoothly, with dashed/arrow/Shift straight-line and hold-to-snap shape recognition.
    if (tool === "pen" || tool === "highlighter") {
      event.preventDefault();
      const chosenColor = tool === "highlighter" ? prefs.highlighterColor : effectivePenColor;
      const checked = tool === "pen" ? resolveReadableInkColor(chosenColor, effectiveBackground) : { color: chosenColor, adjusted: false };
      if (checked.adjusted && checked.notice) {
        updatePrefs({ penColor: checked.color });
        flashNotice(checked.notice);
      }

      // Straight highlighter bar when straight mode is enabled or Shift is held.
      if (tool === "highlighter" && (prefs.highlighterStraight || event.shiftKey)) {
        const origin: [number, number] = [wx, wy];
        const bar: WhiteboardStrokeItem = {
          id: nextId("stroke"),
          kind: "stroke",
          tool: "highlighter",
          color: checked.color,
          width: prefs.highlighterWidth,
          points: [origin, origin]
        };
        activeStrokeRef.current = bar;
        previewShapeRef.current = null;
        scheduleCanvasPaint();

        const onMove = (e: PointerEvent) => {
          if (e.pointerType !== "touch") updateStageCursor(e.clientX, e.clientY, "highlighter");
          const [nx, ny] = clientToWorld(e.clientX, e.clientY);
          const end = straightenHighlighterEndpoints(origin, [nx, ny], e.shiftKey ? 15 : undefined);
          activeStrokeRef.current = { ...bar, points: [origin, end] };
          scheduleCanvasPaint();
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          const finished = activeStrokeRef.current;
          activeStrokeRef.current = null;
          if (finished) {
            const [a, b] = finished.points;
            if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 4 / viewport.zoom) {
              updateActivePageItems(items => [...items, finished], true);
            }
          }
          scheduleCanvasPaint();
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        return;
      }

      // Lines go to the points and lines of a figure they come close to.
      const guides = tool === "pen" ? boardGuides() : guidesOnBoard([]);
      const reach = (event.pointerType === "mouse" ? LINE_UP_REACH.mouse : LINE_UP_REACH.pen) / viewport.zoom;
      lineMarksRef.current = [];

      // Holding Shift with pen draws a crisp straight line immediately.
      if (tool === "pen" && event.shiftKey) {
        const start = lineStart(guides, [wx, wy], reach), origin = start?.at ?? [wx, wy];
        const shape: WhiteboardShapeItem = {
          id: nextId("shape"),
          kind: "shape",
          shapeType: "line",
          color: checked.color,
          width: prefs.penWidth,
          ...(prefs.penDashed ? { dashed: true } : {}),
          points: [origin, origin]
        };
        activeStrokeRef.current = null;
        previewShapeRef.current = shape;
        lineMarksRef.current = start ? [start] : [];
        scheduleCanvasPaint();

        const onMove = (e: PointerEvent) => {
          if (e.pointerType !== "touch") updateStageCursor(e.clientX, e.clientY, "pen");
          const [nx, ny] = clientToWorld(e.clientX, e.clientY);
          const { end, mark } = lineEnd(guides, origin, [nx, ny], reach, { onFigure: Boolean(start), steps: e.shiftKey });
          previewShapeRef.current = { ...shape, points: [origin, end] };
          lineMarksRef.current = [start, mark].flatMap(found => found ?? []);
          scheduleCanvasPaint();
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          const finished = previewShapeRef.current;
          previewShapeRef.current = null;
          lineMarksRef.current = [];
          if (finished?.kind === "shape") {
            const [a, b] = finished.points;
            if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 4 / viewport.zoom) {
              updateActivePageItems(items => [...items, finished], true);
            }
          }
          scheduleCanvasPaint();
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        return;
      }

      const stroke: WhiteboardStrokeItem = {
        id: nextId("stroke"),
        kind: "stroke",
        tool,
        color: checked.color,
        width: tool === "highlighter" ? prefs.highlighterWidth : prefs.penWidth,
        ...(tool === "pen" && prefs.penDashed ? { dashed: true } : {}),
        points: [[wx, wy, event.pressure]]
      };
      activeStrokeRef.current = stroke;
      previewShapeRef.current = null;
      holdAnchorRef.current = [wx, wy];
      heldShapeRef.current = null;
      let heldHighlighterOrigin: [number, number] | null = null;
      scheduleCanvasPaint();

      const armHoldShape = () => {
        clearHoldTimer();
        holdTimerRef.current = window.setTimeout(() => {
          const current = activeStrokeRef.current;
          if (!current) return;
          if (tool === "highlighter") {
            if (current.points.length < 3) return;
            const start: [number, number] = [current.points[0][0], current.points[0][1]];
            const lastPt = current.points[current.points.length - 1];
            const end = straightenHighlighterEndpoints(start, [lastPt[0], lastPt[1]]);
            if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 18 / viewport.zoom) return;
            heldHighlighterOrigin = start;
            activeStrokeRef.current = { ...current, points: [start, end] };
            scheduleCanvasPaint();
            return;
          }
          const drawn = recognizeHeldShape(current.points);
          if (!drawn) return;
          const { shape: recognized, onFigure, marks } = lineUpShape(guides, drawn, reach);
          const shape: WhiteboardShapeItem = {
            id: nextId("shape"),
            kind: "shape",
            shapeType: recognized.shapeType,
            color: current.color,
            width: current.width,
            ...(current.dashed ? { dashed: true } : {}),
            points: recognized.points
          };
          const [x, y] = current.points[current.points.length - 1];
          previewShapeRef.current = shape;
          heldShapeRef.current = { shape, at: [x, y], onFigure, marks };
          lineMarksRef.current = marks;
          flashNotice("已修正形状，拖动可调整大小");
          scheduleCanvasPaint();
        }, HOLD_SHAPE_DELAY_MS);
      };
      armHoldShape();

      const onMove = (e: PointerEvent) => {
        if (e.pointerType !== "touch") updateStageCursor(e.clientX, e.clientY, tool);
        if (heldHighlighterOrigin && activeStrokeRef.current) {
          const [nx, ny] = clientToWorld(e.clientX, e.clientY);
          const end = straightenHighlighterEndpoints(heldHighlighterOrigin, [nx, ny], e.shiftKey ? 15 : undefined);
          activeStrokeRef.current = { ...activeStrokeRef.current, points: [heldHighlighterOrigin, end] };
          scheduleCanvasPaint();
          return;
        }
        const held = heldShapeRef.current;
        if (held) {
          const [nx, ny] = clientToWorld(e.clientX, e.clientY);
          // Once recognized, dragging moves a line's end or scales the shape. Trembling while letting go does neither.
          const { shape, at, onFigure, marks } = held;
          if (Math.hypot(nx - at[0], ny - at[1]) < HELD_SHAPE_SLACK / viewport.zoom) {
            previewShapeRef.current = shape;
            lineMarksRef.current = marks;
          } else if (shape.shapeType === "line") {
            const { end, mark } = lineEnd(guides, shape.points[0], [nx, ny], reach, { onFigure, steps: e.shiftKey });
            previewShapeRef.current = { ...shape, points: [shape.points[0], end] };
            lineMarksRef.current = mark ? [mark] : [];
          } else {
            const b = itemBounds(shape), cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
            const ratio = Math.max(12, Math.hypot(nx - cx, ny - cy)) / Math.max(12, Math.hypot(at[0] - cx, at[1] - cy));
            previewShapeRef.current = scaleItem(shape, cx, cy, ratio, ratio) as WhiteboardShapeItem;
            lineMarksRef.current = [];
          }
          scheduleCanvasPaint();
          return;
        }
        const current = activeStrokeRef.current;
        if (!current) return;
        let added = false;
        for (const sample of coalescedPointerEvents(e)) {
          const [nx, ny] = clientToWorld(sample.clientX, sample.clientY);
          const last = current.points[current.points.length - 1];
          if (Math.hypot(nx - last[0], ny - last[1]) < 1.2 / viewport.zoom) continue;
          current.points.push([nx, ny, sample.pressure]);
          added = true;
          if (holdAnchorRef.current && Math.hypot(nx - holdAnchorRef.current[0], ny - holdAnchorRef.current[1]) > 7 / viewport.zoom) {
            holdAnchorRef.current = [nx, ny];
            armHoldShape();
          }
        }
        if (added) scheduleCanvasPaint();
      };

      const onUp = () => {
        clearHoldTimer();
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        const snapped = previewShapeRef.current;
        const finished = activeStrokeRef.current;
        activeStrokeRef.current = null;
        previewShapeRef.current = null;
        heldShapeRef.current = null;
        lineMarksRef.current = [];
        if (snapped) {
          updateActivePageItems(items => [...items, snapped], true);
        } else if (finished && !(closesPenSettings && finished.points.every(([x, y]) => Math.hypot(x - wx, y - wy) < TAP_SLACK / viewport.zoom))) {
          updateActivePageItems(items => [...items, finished], true);
        }
        scheduleCanvasPaint();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      return;
    }

    // A shape from the menu: dragged out, or put there in its usual size by a mere click.
    if (tool === "shape" && prefs.figure) {
      event.preventDefault();
      const choice = prefs.figure, id = nextId(choice), { pointerId } = event, guides = boardGuides(), reach = (event.pointerType === "mouse" ? LINE_UP_REACH.mouse : LINE_UP_REACH.pen) / viewport.zoom;
      const ink = resolveReadableInkColor(effectivePenColor, effectiveBackground).color, look = { color: ink, width: prefs.penWidth, dashed: prefs.penDashed, grid: true, numbers: true };
      const isLine = choice === "line" || choice === "arrow", isPlane = choice === "axes" || choice === "numberLine", start = isPlane ? null : lineStart(guides, [wx, wy], reach), from: [number, number] = start?.at ?? [wx, wy];
      const show = (x: number, y: number, shift: boolean) => {
        const last = isPlane ? null : isLine ? lineEnd(guides, from, [x, y], reach, { onFigure: Boolean(start), steps: shift }) : { end: null, mark: lineStart(guides, [x, y], reach) }, to: [number, number] = last?.end ?? last?.mark?.at ?? [x, y];
        const made = figureBetween(choice, id, from, to, look, shift);
        previewShapeRef.current = made?.kind === "shape" && choice === "dot" ? { ...made, names: namesFor(made, lettersTaken(pagesRef.current[activePageIndexRef.current]?.items ?? [])) } : made;
        lineMarksRef.current = (choice === "dot" ? [last?.mark] : [start, last?.mark]).flatMap(found => found ?? []);
        requestRedraw();
      };
      show(wx, wy, event.shiftKey);
      const onMove = (e: PointerEvent) => { if (e.pointerId === pointerId) show(...clientToWorld(e.clientX, e.clientY), e.shiftKey); };
      const onUp = (e: PointerEvent) => {
        if (e.pointerId !== pointerId) return;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        const drawn = previewShapeRef.current, clicked = Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < TAP_SLACK, rect = stageRef.current!.getBoundingClientRect();
        previewShapeRef.current = null;
        lineMarksRef.current = [];
        requestRedraw();
        if (e.type === "pointercancel") return;
        const made = drawn ?? (clicked ? figureAt(choice, id, from, look, { x: -viewport.x / viewport.zoom, y: -viewport.y / viewport.zoom, width: (rect.width - TOOLBAR_ROOM) / viewport.zoom, height: (rect.height - TOOLBAR_ROOM) / viewport.zoom }) : null);
        if (!made) return;
        updateActivePageItems(items => [...items, made]);
        if (isDrawnOn(choice)) return;
        setTool("select");
        setSelectedIds(new Set([made.id]));
        if (made.kind === "axes") setNewAxesId(made.id);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      return;
    }

    // Eraser: whole-stroke or partial erasing.
    if (tool === "eraser") {
      startErasing(event, false);
      return;
    }

    // Select tool: scale handle drag, item drag, double-click text edit, or marquee selection.
    if (tool === "select") {
      event.preventDefault();
      const pageIdx = activePageIndexRef.current;
      const itemsNow = pagesRef.current[pageIdx]?.items ?? [];
      const textHeights = readTextHeights();

      const only = selectedIds.size === 1 ? itemsNow.find(item => selectedIds.has(item.id)) : undefined, holds = holdsOf(only, viewport.zoom, textHeights);
      const hitR = HOLD_REACH[event.pointerType as keyof typeof HOLD_REACH] ?? HOLD_REACH.mouse, reachHere = hitR / viewport.zoom, { pointerId } = event;
      /** Follows the pointer until it is lifted; `drag` is told of moves once it has gone far enough to be one. */
      const follow = (drag: (x: number, y: number, shift: boolean) => void, end?: (moved: boolean) => void) => {
        let moved = false;
        const onMove = (e: PointerEvent) => {
          if (e.pointerId !== pointerId || !moved && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 3) return;
          if (!moved) { moved = true; recordUndo(); setDragging(true); }
          drag(...clientToWorld(e.clientX, e.clientY), e.shiftKey);
        };
        const onUp = (e: PointerEvent) => {
          if (e.pointerId !== pointerId) return;
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          lineMarksRef.current = [];
          heldAxisRef.current = null;
          heldLetterRef.current = null;
          setDragging(false);
          requestRedraw();
          if (e.type !== "pointercancel") end?.(moved);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      };

      // A corner, side or radius of the figure that is selected.
      const hold = holds.at.map(([x, y], index) => ({ index, away: Math.hypot(wx - x, wy - y) })).sort((one, other) => one.away - other.away)[0];
      // A letter is taken hold of by itself, one of the figure that is selected from a little further off.
      const several = selectedIds.size > 1 ? selectedIds : null, own = only ? letterAt(boardLetters.filter(({ id }) => id === only.id), [wx, wy], reachHere * 0.4) : null;
      const lettered = event.shiftKey ? null : own ?? letterAt(boardLetters.filter(({ id }) => !several?.has(id)), [wx, wy], 2 / viewport.zoom);
      const isLetter = (away: number) => Boolean(own && lettered === own && own.away < away);
      const moveLetter = ({ letter }: { letter: PlacedLetter }) => {
        setSelectedIds(new Set([letter.id]));
        heldLetterRef.current = { id: letter.id, index: letter.index };
        requestRedraw();
        follow((x, y) => showItems(itemsNow.map(item => item.id === letter.id && (item.kind === "shape" || item.kind === "solid") ? withLetterAt(item, letter, [letter.x + x - wx, letter.y + y - wy]) : item)));
      };
      if (only && hold && hold.away <= reachHere && !isLetter(hold.away)) {
        const guides = only.kind === "axes" || only.kind === "text" ? guidesOnBoard([]) : boardGuides(only.id), reach = (event.pointerType === "mouse" ? LINE_UP_REACH.mouse : LINE_UP_REACH.pen) / viewport.zoom;
        follow((x, y, shift) => {
          let to: [number, number] = [x, y], mark: LineMark | null = null;
          if (only.kind === "shape" && (only.shapeType === "line" || only.shapeType === "arrow")) { const found = lineEnd(guides, only.points[1 - hold.index], to, reach, { onFigure: true, steps: shift }); to = found.end; mark = found.mark; }
          else if (only.kind !== "axes" && only.kind !== "text") { mark = lineStart(guides, to, reach); to = mark?.at ?? to; }
          const next = heldAt(only, hold.index, to, shift, viewport.zoom);
          // A corner that is kept from going there has not been lined up with anything.
          const there = holdsOf(next, viewport.zoom, textHeights).at[hold.index];
          lineMarksRef.current = mark && there && Math.hypot(there[0] - mark.at[0], there[1] - mark.at[1]) < 1 ? [mark] : [];
          showItems(itemsNow.map(item => item.id === only.id ? next : item));
        });
        return;
      }

      // The corners of the frame enlarge what is selected.
      const selBounds = holds.frame ? selectionBoundsForIds(itemsNow, selectedIds, textHeights) : null;
      if (selBounds) {
        const { x, y, width, height } = selectionFrame(selBounds, viewport.zoom, holds.pad);
        const corners: Array<{ x: number; y: number; oppX: number; oppY: number }> = [
          { x, y, oppX: x + width, oppY: y + height },
          { x: x + width, y, oppX: x, oppY: y + height },
          { x: x + width, y: y + height, oppX: x, oppY: y },
          { x, y: y + height, oppX: x + width, oppY: y }
        ];
        const corner = corners.find(c => { const away = Math.hypot(wx - c.x, wy - c.y); return away <= reachHere && !isLetter(away); });
        if (corner) {
          const scaled = withInkOnPictures(selectedIds, itemsNow), origDx = corner.x - corner.oppX, origDy = corner.y - corner.oppY;
          const origLenSq = origDx * origDx + origDy * origDy;
          follow((nx, ny, shift) => {
            const rawSx = Math.abs(origDx) > 4 ? (nx - corner.oppX) / origDx : 1;
            const rawSy = Math.abs(origDy) > 4 ? (ny - corner.oppY) / origDy : 1;
            // Project onto the anchor-to-corner diagonal so dragging inward shrinks monotonically and never flips.
            const projected = origLenSq > 16
              ? ((nx - corner.oppX) * origDx + (ny - corner.oppY) * origDy) / origLenSq
              : 1;
            const uniform = Math.max(0.15, Math.min(8, projected));
            // Coordinate systems and single text boxes scale uniformly from corners (width reflow uses left/right side handles).
            const free = shift && only?.kind !== "axes" && only?.kind !== "text";
            const sx = free ? Math.max(0.15, Math.min(8, rawSx)) : uniform;
            const sy = free ? Math.max(0.15, Math.min(8, rawSy)) : uniform;
            showItems(itemsNow.map(item => scaled.has(item.id) ? scaleItem(item, corner.oppX, corner.oppY, sx, sy) : item));
          });
          return;
        }
      }

      if (lettered) { moveLetter(lettered); return; }

      const found = itemAt(itemsNow, wx, wy, 8 / viewport.zoom, textHeights);
      // A closed shape is taken hold of by its lines, and once selected anywhere inside.
      const hit = (!found || isBehindInk(found)) && only?.kind === "shape" && insideShape(only, wx, wy) ? only : found;
      if (hit) {
        const move = (nextSelection: Set<string>, end?: (moved: boolean) => void) => {
          const moved = withInkOnPictures(nextSelection, itemsNow);
          follow((x, y) => showItems(itemsNow.map(item => moved.has(item.id) ? translateItem(item, x - wx, y - wy) : item)), end);
        };
        const spot = hit === only && hit.kind === "axes" ? curveSpotNear(hit, [wx, wy], reachHere) : null;
        // The axes of a coordinate system are taken hold of by themselves. Anywhere else moves the whole.
        const axis = hit.kind === "axes" && spot?.marked === undefined && !event.shiftKey && !(selectedIds.size > 1 && selectedIds.has(hit.id)) ? axisNear(hit, [wx, wy], reachHere) : null;
        const slideAxes = (end?: (moved: boolean) => void) => {
          if (!axis || hit.kind !== "axes") return;
          const [ox, oy] = onBoard(hit, [0, 0]), ink = withInkOnPictures(new Set([hit.id]), itemsNow);
          heldAxisRef.current = { id: hit.id, axis };
          requestRedraw();
          follow((x, y) => {
            // What was written on it stays where it is in the plane.
            const next = slidAxes(hit, axis, [x - wx, y - wy], ALONG_SLACK / viewport.zoom), [nx, ny] = onBoard(next, [0, 0]);
            showItems(itemsNow.map(item => item === hit ? next : ink.has(item.id) ? translateItem(item, nx - ox, ny - oy) : item));
          }, moved => { if (moved) setPlacedAxes(placed => new Set([...placed, hit.id])); end?.(moved); });
        };
        if (spot && hit.kind === "axes") {
          // A place on a curve of the selected coordinate system: a click marks it, or takes the mark there away.
          const withSpots = (change: (spots: [number, number][]) => [number, number][]): WhiteboardAxesItem => ({ ...hit, rows: hit.rows.map((row, i) => i === spot.row ? { ...row, spots: change(row.spots ?? []) } : row) });
          if (spot.marked === undefined) {
            const mark = (dragged: boolean) => { if (!dragged) changeItem(withSpots(spots => [...spots, spot.spot])); };
            if (axis) slideAxes(mark); else move(new Set(selectedIds), mark);
          }
          else follow((x, y) => {
            const on = curveSpotNear(hit, [x, y], 6 / viewport.zoom, spot.row);
            if (on) showItems(itemsNow.map(item => item === hit ? withSpots(spots => spots.map((one, i) => i === spot.marked ? on.spot : one)) : item));
          }, dragged => { if (!dragged) changeItem(withSpots(spots => spots.filter((_, i) => i !== spot.marked))); });
          return;
        }
        if (axis) {
          setSelectedIds(new Set([hit.id]));
          slideAxes();
          return;
        }
        const nextSelection = event.shiftKey
          ? new Set([...selectedIds, hit.id])
          : selectedIds.has(hit.id) ? new Set(selectedIds) : new Set([hit.id]);
        setSelectedIds(nextSelection);
        move(nextSelection);
        return;
      }

      // Pressing anywhere inside an active selection box drags the whole selection; a plain click dismisses it.
      if (!event.shiftKey && selectedIds.size > 0 && selBounds) {
        const frame = selectionFrame(selBounds, viewport.zoom, holds.pad);
        if (wx >= frame.x && wx <= frame.x + frame.width && wy >= frame.y && wy <= frame.y + frame.height) {
          const movedIds = withInkOnPictures(selectedIds, itemsNow);
          follow(
            (x, y) => showItems(itemsNow.map(item => movedIds.has(item.id) ? translateItem(item, x - wx, y - wy) : item)),
            moved => { if (!moved) setSelectedIds(new Set()); }
          );
          return;
        }
      }

      // Empty area drag -> freehand lasso selection.
      setSelectedIds(new Set());
      lassoRef.current = [[wx, wy]];
      scheduleCanvasPaint();
      const onMove = (e: PointerEvent) => {
        const path = lassoRef.current;
        if (!path) return;
        let added = false;
        for (const sample of coalescedPointerEvents(e)) {
          const [nx, ny] = clientToWorld(sample.clientX, sample.clientY);
          const last = path[path.length - 1];
          if (Math.hypot(nx - last[0], ny - last[1]) >= 3 / viewport.zoom) {
            path.push([nx, ny]);
            added = true;
          }
        }
        if (added) scheduleCanvasPaint();
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        const loop = lassoRef.current;
        lassoRef.current = null;
        if (loop && loop.length >= 3) {
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          for (const [lx, ly] of loop) {
            if (lx < minX) minX = lx;
            if (ly < minY) minY = ly;
            if (lx > maxX) maxX = lx;
            if (ly > maxY) maxY = ly;
          }
          if (Math.hypot(maxX - minX, maxY - minY) > 8 / viewport.zoom) {
            const picked = new Set(itemsNow.filter(item => itemInsideLasso(item, loop)).map(item => item.id));
            setSelectedIds(picked);
          }
        }
        scheduleCanvasPaint();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    }
  };

  /** Tells by the pointer what a press would take hold of, shows live nib/eraser/laser previews, and curve spots. */
  const handleStageHover = (event: ReactPointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (!stage || event.buttons || event.pointerType === "touch") return;
    const overChrome = Boolean((event.target as HTMLElement).closest(".wb-axes-panel, .wb-selection-bar, .wb-popover, .wb-right-bar, .wb-right-subbar, .wb-bottom-bar, .wb-corner-btn, .wb-text-editor-box, .wb-question-drag-bar, .wb-question-resize-handle, .wb-image-extract-btn"));
    if (overChrome) {
      lastPointerRef.current = null;
      if (toolCursorRef.current) {
        toolCursorRef.current = null;
        scheduleCanvasPaint();
      }
    } else {
      lastPointerRef.current = { clientX: event.clientX, clientY: event.clientY };
      if (tool === "pen" || tool === "highlighter" || tool === "eraser" || tool === "laser") {
        updateStageCursor(event.clientX, event.clientY);
      } else if (toolCursorRef.current) {
        toolCursorRef.current = null;
        scheduleCanvasPaint();
      }
    }
    if (tool !== "select" || overChrome) {
      if (stage.style.cursor) stage.style.cursor = "";
      if (tool === "select" && (lineMarksRef.current.length || heldAxisRef.current || heldLetterRef.current)) { lineMarksRef.current = []; heldAxisRef.current = null; heldLetterRef.current = null; scheduleCanvasPaint(); }
      return;
    }
    const [x, y] = clientToWorld(event.clientX, event.clientY), items = pagesRef.current[activePageIndexRef.current]?.items ?? [], textHeights = readTextHeights(), holds = holdsOf(onlySelected, viewport.zoom, textHeights), reach = HOLD_REACH.mouse / viewport.zoom;
    const frame = holds.frame ? selectionBoundsForIds(items, selectedIds, textHeights) : null, box = frame && selectionFrame(frame, viewport.zoom, holds.pad);
    const own = onlySelected ? letterAt(boardLetters.filter(({ id }) => id === onlySelected.id), [x, y], reach * 0.4) : null;
    const near = (at: readonly [number, number]) => { const away = Math.hypot(at[0] - x, at[1] - y); return away <= reach && !(own && !event.shiftKey && own.away < away); }, hold = holds.at.findIndex(near);
    const corner = box ? ([[box.x, box.y], [box.x + box.width, box.y + box.height], [box.x + box.width, box.y], [box.x, box.y + box.height]] as const).findIndex(near) : -1;
    const letter = hold >= 0 || corner >= 0 || event.shiftKey ? null : own ?? letterAt(boardLetters.filter(({ id }) => selectedIds.size < 2 || !selectedIds.has(id)), [x, y], 2 / viewport.zoom);
    const under = letter ? undefined : itemAt(items, x, y, 8 / viewport.zoom, textHeights), inside = onlySelected?.kind === "shape" && insideShape(onlySelected, x, y);
    const inSelectionBox = Boolean(box && selectedIds.size > 0 && x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height);
    const spot = hold < 0 && corner < 0 && under && under === onlySelected && under.kind === "axes" ? curveSpotNear(under, [x, y], reach) : null;
    const axis = hold < 0 && corner < 0 && under?.kind === "axes" && spot?.marked === undefined && !(selectedIds.size > 1 && selectedIds.has(under.id)) ? axisNear(under, [x, y], reach) : null;
    stage.style.cursor = hold >= 0 ? onlySelected?.kind === "text" ? "ew-resize" : onlySelected?.kind === "axes" ? hold < 2 ? "ew-resize" : "ns-resize" : "pointer" : corner >= 0 ? corner < 2 ? "nwse-resize" : "nesw-resize" : spot ? "pointer" : axis ? { x: "row-resize", y: "col-resize", origin: "all-scroll" }[axis] : letter || under || inside || inSelectionBox ? "move" : "";
    const marks: LineMark[] = spot && spot.marked === undefined ? [{ at: spot.at, name: plainPlace(spot.spot, under?.kind === "axes" && Boolean(under.pi)) }] : [];
    const was = heldAxisRef.current, wasLetter = heldLetterRef.current;
    if (letter?.letter.id !== wasLetter?.id || letter?.letter.index !== wasLetter?.index) {
      heldLetterRef.current = letter && { id: letter.letter.id, index: letter.letter.index };
      requestRedraw();
    }
    if (marks.length || lineMarksRef.current.length || was?.axis !== (axis ?? undefined) || axis && was?.id !== under?.id) {
      lineMarksRef.current = marks;
      heldAxisRef.current = axis && under ? { id: under.id, axis } : null;
      requestRedraw();
    }
  };
  useEffect(() => {
    if (tool === "select") return;
    if (stageRef.current) stageRef.current.style.cursor = "";
    if (heldAxisRef.current || heldLetterRef.current) { heldAxisRef.current = null; heldLetterRef.current = null; requestRedraw(); }
  }, [requestRedraw, tool]);

  const handleStageDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (tool !== "select") return;
    const [wx, wy] = clientToWorld(event.clientX, event.clientY);
    const textHeights = readTextHeights();
    const hit = [...(activePage?.items ?? [])].reverse().find(item => item.kind === "text" && hitTestItem(item, wx, wy, 8 / viewport.zoom, textHeights));
    if (hit) setEditingTextId(hit.id);
  };

  /** Saves a picture as a workspace blob and loads it for drawing; null where blobs cannot be saved. */
  const storeCanvasPicture = useCallback(async (bytes: ArrayBuffer, mimeType: string) => {
    const saved = await window.chalkLee.saveWhiteboardBlob?.(bytes, mimeType);
    if (!saved) return null;
    const assetId = `blob:${saved.blobId}`;
    const url = URL.createObjectURL(new Blob([bytes], { type: saved.mimeType }));
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const loading = new Image();
      loading.onload = () => resolve(loading);
      loading.onerror = reject;
      loading.src = url;
    });
    imageCacheRef.current.set(assetId, image);
    return { image, item: { assetId, blobId: saved.blobId, sha256: saved.sha256 } };
  }, []);

  const handleExtractImageToCanvas = useCallback(async (info: WhiteboardExtractedImage) => {
    let source: Pick<WhiteboardImageItem, "assetId" | "blobId" | "sha256"> = { assetId: info.assetId, ...(info.sha256 ? { sha256: info.sha256 } : {}) };
    if (info.redrawn) {
      // The document's asset is still the blurry original. Draw what is shown, sharp enough to enlarge.
      try {
        const canvas = document.createElement("canvas"), scale = Math.min(4, 4096 / Math.max(info.width, info.height));
        canvas.width = Math.round(info.width * scale);
        canvas.height = Math.round(info.height * scale);
        canvas.getContext("2d")!.drawImage(info.redrawn, 0, 0, canvas.width, canvas.height);
        const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
        const stored = png && await storeCanvasPicture(await png.arrayBuffer(), "image/png");
        if (!stored) throw new Error("当前环境不支持保存板书图片");
        source = stored.item;
      } catch (error) {
        flashNotice(`图片没有放到画布：${error instanceof Error ? error.message : "无法读取图片"}`);
        return;
      }
    }
    const placeX = questionLayoutRef.current.x + questionLayoutRef.current.width * questionLayoutRef.current.fontScale + 32;
    const placeY = questionLayoutRef.current.y + 12;
    const guides = info.redrawn && info.imageId ? figureGuides.get(info.imageId) : undefined;
    const item: WhiteboardImageItem = {
      id: nextId("img"),
      kind: "image",
      x: placeX,
      y: placeY,
      width: info.width,
      height: info.height,
      ...source,
      ...(guides ? { guides } : {})
    };
    updateActivePageItems(items => [...items, item], true);
    chooseTool("select");
    setSelectedIds(new Set([item.id]));
    flashNotice("已将图片放到画布，可拖动或缩放标注");
  }, [chooseTool, figureGuides, flashNotice, storeCanvasPicture, updateActivePageItems]);

  // Paste clipboard image (Cmd/Ctrl+V) directly onto the whiteboard, stored as a workspace blob.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (editingTextId) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) return;

      const items = Array.from(event.clipboardData?.items ?? []);
      const imageEntry = items.find(entry => entry.kind === "file" && entry.type.startsWith("image/"));
      const file = imageEntry?.getAsFile() ?? Array.from(event.clipboardData?.files ?? []).find(f => f.type.startsWith("image/"));
      if (!file) return;
      event.preventDefault();

      void (async () => {
        try {
          const bytes = await file.arrayBuffer();
          const stored = await storeCanvasPicture(bytes, file.type || "image/png");
          if (!stored) {
            flashNotice("当前环境不支持粘贴板书图片");
            return;
          }
          const img = stored.image;

          const maxW = 420;
          const maxH = 340;
          const natW = img.naturalWidth || 320;
          const natH = img.naturalHeight || 240;
          const ratio = Math.min(1, maxW / natW, maxH / natH);
          const drawW = Math.max(48, Math.round(natW * ratio));
          const drawH = Math.max(48, Math.round(natH * ratio));

          const stageRect = stageRef.current?.getBoundingClientRect();
          const centerX = stageRect ? (stageRect.width * 0.5 - viewport.x) / viewport.zoom : 420;
          const centerY = stageRect ? (stageRect.height * 0.5 - viewport.y) / viewport.zoom : 280;

          const item: WhiteboardImageItem = {
            id: nextId("img"),
            kind: "image",
            x: Math.round(centerX - drawW / 2),
            y: Math.round(centerY - drawH / 2),
            width: drawW,
            height: drawH,
            ...stored.item
          };
          updateActivePageItems(list => [...list, item], true);
          chooseTool("select");
          setSelectedIds(new Set([item.id]));
          requestRedraw();
          flashNotice("已粘贴图片到画布");
        } catch (error) {
          flashNotice(`粘贴图片失败：${error instanceof Error ? error.message : String(error)}`);
        }
      })();
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [chooseTool, editingTextId, flashNotice, requestRedraw, storeCanvasPicture, updateActivePageItems, viewport.x, viewport.y, viewport.zoom]);

  /** A page as it is exported, the first with its question whichever page is shown. */
  const pagePicture = useCallback((index: number) => {
    const { width, height } = stageRef.current!.getBoundingClientRect(), question = index === 0 ? questionElRef.current : null;
    if (index === 0 && !question && !isBlank) throw new Error("题目还没有显示出来，请稍后重试。");
    const items = index === activePageIndex ? displayItems : whiteboardDisplayItems(pages[index]?.items ?? [], effectiveBackground);
    return exportWhiteboardPageToPng({
      width,
      height,
      background: effectiveBackground,
      pattern: prefs.pattern,
      viewport,
      items,
      letters: lettersOn(items, index === 0 ? questionFigures : []),
      imageCache: imageCacheRef.current,
      lightPictures: question ? lightPictures : [],
      questionElement: question,
      questionLayout: question ? questionLayout : null
    });
  }, [activePageIndex, displayItems, effectiveBackground, isBlank, lightPictures, pages, prefs.pattern, questionFigures, questionLayout, viewport]);

  const handleCopyPng = useCallback(async () => {
    if (exporting || !stageRef.current) return;
    setPopover(null);
    setExporting(true);
    try {
      const { png } = await pagePicture(activePageIndex);
      if (window.chalkLee.copyWhiteboardPng) {
        await window.chalkLee.copyWhiteboardPng(png);
      } else if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([png], { type: "image/png" }) })]);
      } else {
        throw new Error("当前环境不支持复制图片到剪贴板。");
      }
      flashNotice("已复制当前页板书图片");
    } catch (error) {
      flashNotice(`复制失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setExporting(false);
    }
  }, [activePageIndex, exporting, flashNotice, pagePicture]);

  const handleExportPng = useCallback(async () => {
    if (exporting || !stageRef.current) return;
    setPopover(null);
    setExporting(true);
    try {
      const { png } = await pagePicture(activePageIndex);
      const numPart = loaded?.questionNumber ? `-${chalkLeeQuestionNumberName(loaded.questionNumber).replace(/\s/g, "")}` : "";
      const suggestedName = `${session.documentTitle || "未命名文档"}${numPart}板书.png`;
      const result = await window.chalkLee.exportWhiteboardPng({ sourcePath: session.documentPath, suggestedName, png });
      if (!result.canceled) flashNotice("已导出当前页板书图片");
    } catch (error) {
      flashNotice(`导出失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setExporting(false);
    }
  }, [activePageIndex, exporting, flashNotice, loaded?.questionNumber, pagePicture, session.documentPath, session.documentTitle]);

  const handleExportPdf = useCallback(async () => {
    if (exporting || !stageRef.current) return;
    setPopover(null);
    setExporting(true);
    try {
      const renderedPages: Array<{ png: ArrayBuffer; width: number; height: number }> = [];
      for (let i = 0; i < pages.length; i++) renderedPages.push(await pagePicture(i));
      const numPart = loaded?.questionNumber ? `-${chalkLeeQuestionNumberName(loaded.questionNumber).replace(/\s/g, "")}` : "";
      const suggestedName = `${session.documentTitle || "未命名文档"}${numPart}板书.pdf`;
      const result = await window.chalkLee.exportWhiteboardPdf({ sourcePath: session.documentPath, suggestedName, pages: renderedPages });
      if (!result.canceled) flashNotice(isBlank ? "已导出板书 PDF" : "已导出本题板书 PDF");
    } catch (error) {
      flashNotice(`导出失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setExporting(false);
    }
  }, [exporting, flashNotice, isBlank, loaded?.questionNumber, pagePicture, pages.length, session.documentPath, session.documentTitle]);

  const editingTextItem = useMemo(
    () => editingTextId ? displayItems.find((item): item is WhiteboardTextItem => item.id === editingTextId && item.kind === "text") : undefined,
    [displayItems, editingTextId]
  );

  // Text is not drawn on the canvas; on a light picture it needs the board's color around it as other chalk does.
  const lightUnderText = surface.isDark && displayItems.some(item => item.kind === "text")
    ? [...(activePageIndex === 0 ? lightPictures : []), ...lightCanvasPictures(displayItems, imageCacheRef.current)] : [];

  // Anchor right-side and bottom-bar popovers directly to their trigger buttons while staying clear of the subbar.
  useLayoutEffect(() => {
    if (!popover) return;
    const place = () => {
      const root = overlayRef.current;
      if (!root) return;
      const rightMenu = root.querySelector<HTMLElement>(".wb-popover-right");
      const rightButton = root.querySelector<HTMLElement>('.wb-right-subbar [aria-expanded="true"], .wb-right-bar [aria-expanded="true"]');
      if (rightMenu && rightButton) {
        const subbar = root.querySelector<HTMLElement>(".wb-right-subbar");
        const bar = root.querySelector<HTMLElement>(".wb-right-bar");
        const anchorLeft = Math.min(
          subbar ? subbar.getBoundingClientRect().left : Infinity,
          bar ? bar.getBoundingClientRect().left : Infinity,
          rightButton.getBoundingClientRect().left
        );
        const { top, height } = rightButton.getBoundingClientRect();
        const menuH = rightMenu.offsetHeight;
        const maxTop = Math.max(MENU_EDGE, window.innerHeight - 74 - menuH);
        rightMenu.style.top = `${Math.round(Math.max(MENU_EDGE, Math.min(maxTop, top + height / 2 - menuH / 2)))}px`;
        rightMenu.style.right = `${Math.round(window.innerWidth - anchorLeft + 10)}px`;
      }
      const bottomMenu = root.querySelector<HTMLElement>(".wb-popover-bottom");
      const bottomButton = root.querySelector<HTMLElement>('.wb-bottom-bar [aria-expanded="true"]');
      if (bottomMenu && bottomButton) {
        const { left, width } = bottomButton.getBoundingClientRect();
        const reach = bottomMenu.offsetWidth / 2 + MENU_EDGE;
        bottomMenu.style.left = `${Math.max(reach, Math.min(window.innerWidth - reach, left + width / 2))}px`;
      }
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  });

  // The questions open at the one on the board.
  useLayoutEffect(() => {
    if (popover?.kind === "questions") questionsMenuRef.current?.querySelector(".active")?.scrollIntoView({ block: "center" });
  }, [popover, currentQuestionId]);

  const changeFontScale = (value: number) => {
    const fontScale = Math.max(0.7, Math.min(2, Number(value.toFixed(2))));
    if (fontScale === questionLayout.fontScale) return;
    setQuestionLayout(prev => ({ ...prev, fontScale }));
    updatePrefs({ defaultFontScale: fontScale });
    scheduleSave();
    if (activePageIndex > 0) flashNotice("已调整第 1 页的题目字号，板书位置不变", true);
    else if (activePage?.items.length) flashNotice("只调整了题目字号。要一起缩放板书，请用画布缩放");
  };

  const toggleSolution = (part: "答案" | "解析") => {
    const next = !(part === "答案" ? showAnswer : showAnalysis);
    if (part === "答案") setShowAnswer(next);
    else setShowAnalysis(next);
    if (activePageIndex > 0) flashNotice(`已在第 1 页${next ? "显示" : "隐藏"}${part}`, true);
  };

  const toggleWriting = () => {
    setPopover(null);
    setSelectedIds(new Set());
    setEditingTextId(null);
    lineMarksRef.current = [];
    setWritingHidden(hidden => !hidden);
  };
  const colors = useMemo(() => figureColors(effectiveBackground), [effectiveBackground]);
  /** What is selected, on the screen. */
  const aroundSelected = (() => {
    const textHeights = readTextHeights();
    const bounds = tool === "select" && !editingTextId ? selectionBoundsForIds(activePage?.items ?? [], selectedIds, textHeights) : null;
    if (!bounds) return null;
    const { x, y, width, height } = selectionFrame(bounds, viewport.zoom, holdsOf(onlySelected, viewport.zoom, textHeights).pad), letters = boardLetters.filter(({ id }) => selectedIds.has(id));
    // The letters are left free as well, to be taken hold of.
    const top = Math.min(y, ...letters.map(letter => letter.y - letter.h)), bottom = Math.max(y + height, ...letters.map(letter => letter.y + letter.h));
    return { left: viewport.x + x * viewport.zoom, top: viewport.y + top * viewport.zoom, right: viewport.x + (x + width) * viewport.zoom, bottom: viewport.y + bottom * viewport.zoom };
  })();
  const chosenItems = displayItems.filter(item => selectedIds.has(item.id)), onlyHighlighters = chosenItems.length > 0 && chosenItems.every(item => item.kind === "stroke" && item.tool === "highlighter");
  const selectionLook = ((): SelectionLook => {
    const shared = <T,>(values: T[]): T | null | undefined => !values.length ? null : values.every(value => value === values[0]) ? values[0] : undefined;
    const drawn = chosenItems.filter(item => item.kind === "shape" || item.kind === "solid" || item.kind === "stroke" && item.tool === "pen"), only = chosenItems.length === 1 ? chosenItems[0] : undefined;
    return {
      color: shared(chosenItems.flatMap(item => item.kind === "image" ? [] : [item.color])), width: shared(drawn.map(({ width }) => width)),
      dashed: shared(drawn.flatMap(item => item.kind === "stroke" || item.kind === "shape" && item.shapeType !== "dot" ? [Boolean(item.dashed)] : [])),
      names: only?.kind === "shape" || only?.kind === "solid" ? only.names ?? "" : null
    };
  })();
  const changeSelected = (change: (item: WhiteboardItem) => WhiteboardItem) => updateActivePageItems(items => items.map(item => selectedIds.has(item.id) ? change(item) : item));
  const deleteSelected = () => { updateActivePageItems(items => items.filter(item => !selectedIds.has(item.id))); setSelectedIds(new Set()); };

  const selectionSwatches = useMemo(() => {
    const base = onlyHighlighters ? WHITEBOARD_HIGHLIGHTER_SWATCHES : penSwatchesForBackground(effectiveBackground);
    const shortcutColors = prefs.shortcuts[shortcutKeys(onlyHighlighters, effectiveBackground).colors];
    const seen = new Set(base.map(s => s.color.toLowerCase()));
    const extras = shortcutColors
      .filter(c => !seen.has(c.toLowerCase()))
      .map((c, i) => ({ id: `custom-${i}`, label: c.toUpperCase(), color: c }));
    return [...base, ...extras];
  }, [effectiveBackground, onlyHighlighters, prefs.shortcuts]);

  const revealed = [showAnswer && "答案", showAnalysis && "解析"].filter(Boolean).join("和");
  const shownTool = erasingForNow ? "eraser" : tool;
  /** The button lit in the toolbar: choosing a shape, no other tool looks to be at work. */
  const litTool = popover?.kind === "shape" ? "shape" : shownTool;
  const activePenKeys = shortcutKeys(chosenTool === "highlighter", effectiveBackground);
  const activePenColors = prefs.shortcuts[activePenKeys.colors];
  const activePenWidths = prefs.shortcuts[activePenKeys.widths];
  const currentStrokeColor = chosenTool === "highlighter" ? prefs.highlighterColor : effectivePenColor;
  const currentStrokeWidth = chosenTool === "highlighter" ? prefs.highlighterWidth : prefs.penWidth;
  const preferredColorSlot = chosenTool === "highlighter" ? pickedSlots.hiColor : pickedSlots.penColor;
  const preferredWidthSlot = chosenTool === "highlighter" ? pickedSlots.hiWidth : pickedSlots.penWidth;
  const activeColorSlot = preferredColorSlot >= 0 && preferredColorSlot < activePenColors.length && activePenColors[preferredColorSlot].toLowerCase() === currentStrokeColor.toLowerCase()
    ? preferredColorSlot
    : activePenColors.findIndex(c => c.toLowerCase() === currentStrokeColor.toLowerCase());
  const strokeMatchesSlot = (slotIndex: number) =>
    activePenWidths[slotIndex] === currentStrokeWidth &&
    (chosenTool === "highlighter" || Boolean(prefs.shortcuts.penDashed[slotIndex]) === prefs.penDashed);
  const activeWidthSlot = preferredWidthSlot >= 0 && preferredWidthSlot < activePenWidths.length && strokeMatchesSlot(preferredWidthSlot)
    ? preferredWidthSlot
    : activePenWidths.findIndex((_, i) => strokeMatchesSlot(i));
  const canvasInteractive = tool === "pen" || tool === "highlighter" || tool === "eraser" || tool === "laser" || tool === "hand" || tool === "text" || tool === "shape";

  const overlayThemeVars = {
    background: surface.backgroundCss,
    "--wb-chrome-bg": surface.chromeBg,
    "--wb-chrome-border": surface.chromeBorder,
    "--wb-chrome-text": surface.chromeText,
    "--wb-chrome-muted": surface.chromeMuted,
    "--wb-chrome-hover": surface.chromeHoverBg,
    "--wb-chrome-fill": surface.chromeFillBg,
    "--wb-chrome-selected-bg": surface.chromeSelectedBg,
    "--wb-chrome-selected-fg": surface.chromeSelectedFg,
    "--wb-chrome-selected-border": surface.chromeSelectedBorder,
    "--wb-chrome-danger": surface.chromeDanger,
    "--wb-board": surface.background,
    "--wb-question-accent": surface.questionAccentColor,
    "--wb-question-muted": surface.questionMutedColor
  } as React.CSSProperties;

  return (
    <div
      ref={overlayRef}
      className={`wb-overlay${surface.isDark ? " is-dark-surface" : ""}`}
      style={overlayThemeVars}
      role="dialog"
      aria-modal="true"
      aria-label="讲解白板"
    >
      <div
        ref={stageRef}
        className={`wb-stage wb-tool-${shownTool}`}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStageHover}
        onPointerLeave={() => {
          lastPointerRef.current = null;
          if (toolCursorRef.current) {
            toolCursorRef.current = null;
            scheduleCanvasPaint();
          }
        }}
        onDoubleClick={handleStageDoubleClick}
        onContextMenu={event => { if (!(event.target as HTMLElement).closest(".wb-text-editor-box")) event.preventDefault(); }}
        onWheel={handleWheel}
      >
        {/* Question layer sits on page 1 and follows the canvas viewport. On other pages it is only out of sight, for exports. */}
        {loaded && loaded.questionId !== WHITEBOARD_BLANK ? (
          <div
            className="wb-question-layer"
            style={{ visibility: activePageIndex === 0 ? undefined : "hidden", transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`, transformOrigin: "0 0" }}
          >
            <WhiteboardQuestionView
              document={loaded.document}
              questionId={loaded.questionId}
              questionNumber={loaded.questionNumber}
              assets={loaded.assets}
              background={effectiveBackground}
              layout={questionLayout}
              zoom={viewport.zoom}
              unlocked={questionUnlocked}
              showAnswer={showAnswer}
              showAnalysis={showAnalysis}
              canvasInteractive={canvasInteractive}
              paperElementRef={el => { questionElRef.current = el; }}
              onChangeLayout={next => {
                setQuestionLayout(next);
                updatePrefs({ defaultQuestionWidth: next.width, defaultFontScale: next.fontScale });
                scheduleSave();
              }}
              onExtractImage={handleExtractImageToCanvas}
              onPicturesChange={readLightPictures}
            />
          </div>
        ) : null}

        {loadError ? <div className="wb-error-banner" role="alert">{loadError}</div> : null}

        <canvas ref={canvasRef} className="wb-canvas" />
        <canvas ref={highlighterCanvasRef} className="wb-highlighter-canvas" />

        {/* Rendered text annotations (supports inline/display $LaTeX$). */}
        <div
          className="wb-text-layer"
          style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`, transformOrigin: "0 0" }}
          aria-hidden="true"
        >
          <FigureLabels items={displayItems} colors={colors} />
          {displayItems.map(item => {
            if (item.kind !== "text" || item.id === editingTextId || !item.text.trim()) return null;
            return (
              <div
                key={item.id}
                data-text-id={item.id}
                className={`wb-text-item${lightUnderText.some(picture => rectsIntersect(picture, itemBounds(item))) ? " is-on-picture" : ""}`}
                style={{
                  left: `${item.x}px`,
                  top: `${item.y}px`,
                  width: `${item.width}px`,
                  color: item.color,
                  fontSize: `${item.fontSize}px`
                }}
                dangerouslySetInnerHTML={{ __html: renderWhiteboardRichTextHtml(item.text) }}
              />
            );
          })}
        </div>

        {/* In-place text editor overlay for the active text item. */}
        {editingTextItem ? (
          <div
            className="wb-text-editor-box"
            style={{
              left: `${viewport.x + editingTextItem.x * viewport.zoom}px`,
              top: `${viewport.y + editingTextItem.y * viewport.zoom}px`,
              width: `${Math.max(160, editingTextItem.width * viewport.zoom)}px`
            }}
          >
            <textarea
              autoFocus
              rows={1}
              value={editingTextItem.text}
              placeholder="输入文字，支持 $LaTeX$ 公式"
              style={{
                color: editingTextItem.color,
                fontSize: `${editingTextItem.fontSize * viewport.zoom}px`
              }}
              ref={el => {
                if (!el) return;
                el.style.height = "auto";
                el.style.height = `${el.scrollHeight}px`;
              }}
              onChange={event => {
                const el = event.currentTarget;
                el.style.height = "auto";
                el.style.height = `${el.scrollHeight}px`;
                const value = el.value;
                updateActivePageItems(items => items.map(item => (item.id === editingTextItem.id && item.kind === "text" ? { ...item, text: value } : item)), false);
              }}
              onBlur={() => {
                if (!editingTextItem.text.trim()) {
                  updateActivePageItems(items => items.filter(item => item.id !== editingTextItem.id), false);
                }
                setEditingTextId(null);
              }}
            />
            {hasWhiteboardMath(editingTextItem.text) ? (
              <div
                className="wb-text-math-preview"
                style={{ color: editingTextItem.color, fontSize: `${Math.max(13, editingTextItem.fontSize * viewport.zoom * 0.92)}px` }}
                dangerouslySetInnerHTML={{ __html: renderWhiteboardRichTextHtml(editingTextItem.text) }}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {aroundSelected && onlySelected?.kind === "axes" ? (
        <AxesPanel
          key={onlySelected.id} item={onlySelected} colors={colors} around={aroundSelected} right={TOOLBAR_ROOM} isNew={onlySelected.id === newAxesId} byTouch={byTouchRef.current} away={dragging || popover?.kind === "shape"}
          staysPut={placedAxes.has(onlySelected.id) || inkOnPicture(onlySelected, (activePage?.items ?? []).slice((activePage?.items ?? []).indexOf(onlySelected) + 1)).size > 0}
          onChange={changeItem} onDelete={deleteSelected}
        />
      ) : aroundSelected && !dragging && !popover ? (
        <SelectionBar
          key={[...selectedIds].join()} look={selectionLook} swatches={selectionSwatches} around={aroundSelected} right={TOOLBAR_ROOM}
          onColor={color => changeSelected(item => item.kind === "image" ? item : { ...item, color: onlyHighlighters ? color : resolveReadableInkColor(color, effectiveBackground).color })}
          onWidth={width => changeSelected(item => item.kind === "shape" || item.kind === "solid" || item.kind === "stroke" && item.tool === "pen" ? { ...item, width } : item)}
          onDashed={dashed => changeSelected(item => { if (item.kind !== "shape" && !(item.kind === "stroke" && item.tool === "pen")) return item; const { dashed: _, ...rest } = item; return dashed ? { ...rest, dashed } : rest; })}
          onNames={names => {
            if (onlySelected?.kind !== "shape" && onlySelected?.kind !== "solid") return;
            const { names: _, lettersAt, ...rest } = onlySelected, next = names === null ? namesFor(onlySelected, lettersTaken((activePage?.items ?? []).filter(item => item !== onlySelected))) : tidyNames(names);
            changeItem(next ? { ...rest, names: next, ...(lettersAt ? { lettersAt } : {}) } : rest, names ? "names" : null);
          }}
          onCopy={copySelection} onDelete={deleteSelected}
        />
      ) : null}

      {/* Left-bottom Back button */}
      <button type="button" className="wb-corner-btn wb-corner-left" title="返回" aria-label="返回" onClick={() => void handleClose()}>
        <ArrowLeft size={18} />
      </button>

      {/* Right-bottom Fullscreen button */}
      <button
        type="button"
        className="wb-corner-btn wb-corner-right"
        title={isFullscreen ? "退出全屏" : "全屏"}
        aria-label={isFullscreen ? "退出全屏" : "全屏"}
        onClick={toggleFullscreen}
      >
        {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
      </button>

      {/* Right primary floating toolbar (compact, stationary) */}
      <aside className="wb-right-bar" aria-label="白板工具">
        <div className="wb-right-group">
          <button type="button" className={litTool === "select" ? "active" : ""} title="套索与选择 (V)" aria-label="选择" onClick={() => chooseTool("select")}>
            <MousePointer2 size={16} />
          </button>
          <button type="button" className={litTool === "hand" ? "active" : ""} title="抓手平移 (H / 按住空格)" aria-label="抓手平移" onClick={() => chooseTool("hand")}>
            <Hand size={16} />
          </button>
          <button
            type="button"
            className={litTool === "pen" ? "active" : ""}
            title={chosenTool === "pen" ? (subbarHidden ? "画笔（再点一次显示快捷栏）" : "画笔（再点一次收起快捷栏）") : "画笔 (P)"}
            aria-label="画笔"
            onClick={() => {
              if (chosenTool !== "pen" || writingHidden) chooseTool("pen");
              else {
                setPopover(null);
                setSubbarHidden(hidden => !hidden);
              }
            }}
          >
            <PenTool size={16} />
          </button>
          <button
            type="button"
            className={litTool === "highlighter" ? "active" : ""}
            title={chosenTool === "highlighter" ? "荧光笔（再点一次设置绘制方式）" : "荧光笔 (M)"}
            aria-label="荧光笔"
            aria-expanded={popover?.kind === "highlighter"}
            onClick={() => {
              if (chosenTool !== "highlighter" || writingHidden) chooseTool("highlighter");
              else setPopover(current => (current?.kind === "highlighter" ? null : { kind: "highlighter" }));
            }}
          >
            <Highlighter size={16} />
          </button>
          <button
            type="button"
            className={litTool === "shape" ? "active" : ""}
            title={shownTool === "shape" && prefs.figure ? `图形：${FIGURE_NAMES[prefs.figure]} (S)` : "坐标系与图形 (S)"}
            aria-label="坐标系与图形"
            aria-expanded={popover?.kind === "shape"}
            onClick={() => setPopover(current => (current?.kind === "shape" ? null : { kind: "shape" }))}
          >
            {tool === "shape" && prefs.figure ? <FigureIcon choice={prefs.figure} size={18} /> : <Shapes size={16} />}
          </button>
          <button
            type="button"
            className={litTool === "eraser" ? "active" : ""}
            title={chosenTool === "eraser" ? "橡皮（再点一次打开设置与清空）" : "橡皮与清空 (E)"}
            aria-label="橡皮"
            aria-expanded={popover?.kind === "eraser"}
            onClick={() => {
              if (chosenTool !== "eraser" || writingHidden) chooseTool("eraser");
              else setPopover(current => (current?.kind === "eraser" ? null : { kind: "eraser" }));
            }}
          >
            <Eraser size={16} />
          </button>
          <button type="button" className={litTool === "laser" ? "active" : ""} title="激光笔 (L)" aria-label="激光笔" onClick={() => chooseTool("laser")}>
            <Pointer size={16} />
          </button>
          <button type="button" className={litTool === "text" ? "active" : ""} title="文字 (T)" aria-label="文字" onClick={() => chooseTool("text")}>
            <Type size={16} />
          </button>
        </div>

        <span className="wb-right-sep" aria-hidden="true" />

        <div className="wb-right-group">
          <button type="button" title="撤销" aria-label="撤销" disabled={writingHidden || !history.past.length} onClick={handleUndo}>
            <Undo2 size={16} />
          </button>
          <button type="button" title="重做" aria-label="重做" disabled={writingHidden || !history.future.length} onClick={handleRedo}>
            <Redo2 size={16} />
          </button>
        </div>
      </aside>

      {/* Compact contextual subbar beside the right toolbar; each active slot opens its own micro-popover on click */}
      {(chosenTool === "pen" || chosenTool === "highlighter") && !writingHidden && !subbarHidden && popover?.kind !== "shape" ? (
        <PenInlineShortcuts
          background={effectiveBackground}
          tool={chosenTool}
          color={currentStrokeColor}
          width={currentStrokeWidth}
          dashed={prefs.penDashed}
          activeColorSlot={activeColorSlot}
          activeWidthSlot={activeWidthSlot}
          shortcuts={prefs.shortcuts}
          openPopover={isPenPopover(popover) ? popover : null}
          onSelectColor={(slot, value) => {
            setPopover(null);
            if (chosenTool === "highlighter") {
              setPickedSlots(s => ({ ...s, hiColor: slot }));
              updatePrefs({ highlighterColor: value });
            } else {
              setPickedSlots(s => ({ ...s, penColor: slot }));
              updatePrefs({ penColor: value });
            }
          }}
          onSelectStroke={(slot, width, dashed) => {
            setPopover(null);
            if (chosenTool === "highlighter") {
              setPickedSlots(s => ({ ...s, hiWidth: slot }));
              updatePrefs({ highlighterWidth: width });
            } else {
              setPickedSlots(s => ({ ...s, penWidth: slot }));
              updatePrefs({ penWidth: width, penDashed: dashed });
            }
          }}
          onToggleColorPopover={slot => setPopover(current =>
            current?.kind === "color" && current.tool === chosenTool && current.slot === slot
              ? null
              : { kind: "color", tool: chosenTool, slot }
          )}
          onToggleStrokePopover={slot => setPopover(current =>
            current?.kind === "stroke" && current.tool === chosenTool && current.slot === slot
              ? null
              : { kind: "stroke", tool: chosenTool, slot }
          )}
        />
      ) : null}

      {chosenTool === "eraser" && !writingHidden && popover?.kind !== "eraser" && popover?.kind !== "shape" ? (
        <aside className="wb-right-subbar" aria-label="橡皮快捷栏">
          <div className="wb-right-group" role="group" aria-label="橡皮大小">
            {ERASER_SIZES.map((size, idx) => {
              const label = idx === 0 ? "小橡皮" : idx === 1 ? "中橡皮" : "大橡皮";
              const dot = idx === 0 ? 7 : idx === 1 ? 11 : 15;
              return (
                <button
                  key={size}
                  type="button"
                  className={`wb-right-slot${prefs.eraserSize === size ? " active" : ""}`}
                  aria-pressed={prefs.eraserSize === size}
                  title={label}
                  aria-label={label}
                  onClick={() => {
                    setPopover(null);
                    updatePrefs({ eraserSize: size });
                  }}
                >
                  <span className="wb-width-dot" style={{ width: dot, height: dot }} />
                </button>
              );
            })}
          </div>
          <span className="wb-right-sep" aria-hidden="true" />
          <button
            type="button"
            className="wb-right-slot"
            title="橡皮设置与清空"
            aria-label="橡皮设置"
            onClick={() => setPopover({ kind: "eraser" })}
          >
            <SlidersHorizontal size={14} />
          </button>
        </aside>
      ) : null}

      {/* Focused single-purpose micro-popover beside the clicked color slot, stroke slot, or highlighter button */}
      {isPenPopover(popover) ? (
        <PenAnchorPopover
          popover={popover}
          background={effectiveBackground}
          highlighterStraight={prefs.highlighterStraight}
          shortcuts={prefs.shortcuts}
          onChangeHighlighterStraight={highlighterStraight => updatePrefs({ highlighterStraight })}
          onUpdateSlotColor={(slotTool, slot, color, shortcuts) => {
            if (slotTool === "highlighter") {
              setPickedSlots(s => ({ ...s, hiColor: slot }));
              updatePrefs({ highlighterColor: color, shortcuts });
            } else {
              setPickedSlots(s => ({ ...s, penColor: slot }));
              updatePrefs({ penColor: color, shortcuts });
            }
          }}
          onUpdateSlotStroke={(slotTool, slot, width, dashed, shortcuts) => {
            if (slotTool === "highlighter") {
              setPickedSlots(s => ({ ...s, hiWidth: slot }));
              updatePrefs({ highlighterWidth: width, shortcuts });
            } else {
              setPickedSlots(s => ({ ...s, penWidth: slot }));
              updatePrefs({ penWidth: width, penDashed: dashed, shortcuts });
            }
          }}
          onNotice={flashNotice}
        />
      ) : null}

      {popover?.kind === "shape" ? <ShapePicker chosen={tool === "shape" ? prefs.figure : null} onChoose={figure => { updatePrefs({ figure }); chooseTool("shape"); }} /> : null}

      {/* Eraser popover */}
      {popover?.kind === "eraser" ? (
        <div className="wb-popover wb-popover-right wb-tool-popover" role="dialog" aria-label="橡皮设置">
          <div className="wb-popover-head">
            <span>橡皮设置</span>
            <button type="button" className="wb-popover-close" title="收起设置" aria-label="收起设置" onClick={() => setPopover(null)}>
              <X size={14} />
            </button>
          </div>
          <div className="wb-popover-row wb-segmented">
            <button type="button" className={prefs.eraserMode === "stroke" ? "active" : ""} onClick={() => updatePrefs({ eraserMode: "stroke" })}>整笔擦除</button>
            <button type="button" className={prefs.eraserMode === "partial" ? "active" : ""} onClick={() => updatePrefs({ eraserMode: "partial" })}>局部擦除</button>
          </div>
          <label className="wb-popover-check">
            <input type="checkbox" checked={prefs.eraserHighlighterOnly} onChange={event => updatePrefs({ eraserHighlighterOnly: event.target.checked })} />
            <span>仅擦除荧光笔</span>
          </label>
          <label className="wb-popover-check">
            <input type="checkbox" checked={prefs.eraserAutoReturn} onChange={event => updatePrefs({ eraserAutoReturn: event.target.checked })} />
            <span>擦完自动切回画笔</span>
          </label>
          <span className="wb-popover-sep" aria-hidden="true" />
          <button type="button" className="wb-popover-action danger" disabled={!activePage?.items.length} onClick={handleClearCurrentPage}>
            <Trash2 size={14} /><span>清空本页板书</span>
          </button>
          {activePage?.clearedBackup?.length ? (
            <button type="button" className="wb-popover-action" onClick={handleRestoreClearedBackup}>
              <RotateCcw size={14} /><span>恢复清空前的板书</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Bottom control capsule */}
      <footer className="wb-bottom-bar" aria-label="白板控制栏">
        {session.questionList && session.questionList.length > 1 ? (
          <div className="wb-bar-group">
            <button type="button" title={currentQuestionIndex === 1 && session.questionList[0].questionId === WHITEBOARD_BLANK ? "空白白板" : "上一题"} aria-label="上一题" disabled={currentQuestionIndex <= 0} onClick={() => void goToQuestion(currentQuestionIndex - 1)}>
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              className={`wb-bar-text-btn${popover?.kind === "questions" ? " active" : ""}`}
              aria-expanded={popover?.kind === "questions"}
              title="切换题目"
              onClick={() => setPopover(current => (current?.kind === "questions" ? null : { kind: "questions" }))}
            >
              {isBlank ? "空白白板" : loaded?.questionNumber ? chalkLeeQuestionNumberName(String(loaded.questionNumber)) : questionPlace(currentQuestionIndex)}
            </button>
            <button type="button" title="下一题" aria-label="下一题" disabled={currentQuestionIndex < 0 || currentQuestionIndex >= session.questionList.length - 1} onClick={() => void goToQuestion(currentQuestionIndex + 1)}>
              <ChevronRight size={15} />
            </button>
          </div>
        ) : null}

        {isBlank ? null : <div className="wb-bar-group">
          <button
            type="button"
            className={questionUnlocked ? "active" : ""}
            title={questionUnlocked ? "锁定题面" : "解锁移动题面"}
            aria-label={questionUnlocked ? "锁定题面" : "解锁移动题面"}
            onClick={() => { setQuestionUnlocked(v => !v); if (!questionUnlocked) chooseTool("select"); }}
          >
            {questionUnlocked ? <Unlock size={14} /> : <Lock size={14} />}
          </button>
          <button
            type="button"
            title="缩小题目字号，板书位置不变"
            aria-label="缩小字号"
            onClick={() => changeFontScale(questionLayout.fontScale - 0.1)}
          >
            A-
          </button>
          <button
            type="button"
            className="wb-bar-text-btn"
            title="恢复默认题目字号，板书位置不变"
            onClick={() => changeFontScale(1)}
          >
            {Math.round(questionLayout.fontScale * 100)}%
          </button>
          <button
            type="button"
            title="放大题目字号，板书位置不变"
            aria-label="放大字号"
            onClick={() => changeFontScale(questionLayout.fontScale + 0.1)}
          >
            A+
          </button>
        </div>}

        <div className="wb-bar-group">
          {!isBlank && <>
            <button
              type="button"
              className={`wb-bar-text-btn${showAnswer ? " active" : ""}`}
              disabled={!solutionsInfo.hasAnswer}
              aria-pressed={showAnswer}
              title={solutionsInfo.hasAnswer ? `${activePageIndex ? "在第 1 页" : ""}${showAnswer ? "隐藏" : "显示"}答案` : "这道题没有答案"}
              onClick={() => toggleSolution("答案")}
            >
              {showAnswer ? "隐藏答案" : "显示答案"}
            </button>
            <button
              type="button"
              className={`wb-bar-text-btn${showAnalysis ? " active" : ""}`}
              disabled={!solutionsInfo.hasAnalysis}
              aria-pressed={showAnalysis}
              title={solutionsInfo.hasAnalysis ? `${activePageIndex ? "在第 1 页" : ""}${showAnalysis ? "隐藏" : "显示"}解析` : "这道题没有解析"}
              onClick={() => toggleSolution("解析")}
            >
              {showAnalysis ? "隐藏解析" : "显示解析"}
            </button>
          </>}
          <button
            type="button"
            className={`wb-bar-text-btn${writingHidden ? " active" : ""}`}
            disabled={!writingHidden && !activePage?.items.length}
            title={writingHidden ? "显示本页板书" : "临时隐藏本页板书"}
            aria-label={writingHidden ? "显示板书" : "隐藏板书"}
            onClick={toggleWriting}
          >
            {writingHidden ? <Eye size={14} /> : <EyeOff size={14} />}
            <span>{writingHidden ? "显示板书" : "隐藏板书"}</span>
          </button>
        </div>

        <div className="wb-bar-group">
          <button type="button" title="上一页" aria-label="上一页" disabled={activePageIndex <= 0} onClick={() => setActivePageIndex(i => Math.max(0, i - 1))}>
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            className={`wb-bar-text-btn${popover?.kind === "pages" ? " active" : ""}`}
            aria-expanded={popover?.kind === "pages"}
            title="切换或删除板书页"
            onClick={() => setPopover(current => (current?.kind === "pages" ? null : { kind: "pages" }))}
          >
            {activePageIndex + 1} / {pages.length} 页
          </button>
          <button type="button" title="下一页" aria-label="下一页" disabled={activePageIndex >= pages.length - 1} onClick={() => setActivePageIndex(i => Math.min(pages.length - 1, i + 1))}>
            <ChevronRight size={15} />
          </button>
          <button type="button" className="wb-bar-text-btn" title="新增一页板书" onClick={handleAddPage}>
            <Plus size={13} /><span>加页</span>
          </button>
        </div>

        <div className="wb-bar-group">
          <button type="button" title={isBlank ? "缩小" : "一起缩小题目和板书"} aria-label="缩小画布" onClick={() => zoomAt(1 / 1.2)}>
            <ZoomOut size={15} />
          </button>
          <button type="button" className="wb-bar-text-btn" title="恢复 100% 视野" onClick={() => setViewport(INITIAL_VIEWPORT)}>
            {Math.round(viewport.zoom * 100)}%
          </button>
          <button type="button" title={isBlank ? "放大" : "一起放大题目和板书"} aria-label="放大画布" onClick={() => zoomAt(1.2)}>
            <ZoomIn size={15} />
          </button>
        </div>

        <div className="wb-bar-group">
          <button
            type="button"
            className={`wb-bar-text-btn${popover?.kind === "surface" ? " active" : ""}`}
            aria-expanded={popover?.kind === "surface"}
            title="底色与底纹"
            onClick={() => setPopover(current => (current?.kind === "surface" ? null : { kind: "surface" }))}
          >
            <Grid2x2 size={14} /><span>底色</span>
          </button>
          <button
            type="button"
            className={`wb-bar-text-btn${popover?.kind === "export" ? " active" : ""}`}
            aria-expanded={popover?.kind === "export"}
            disabled={exporting}
            title="导出板书"
            onClick={() => setPopover(current => (current?.kind === "export" ? null : { kind: "export" }))}
          >
            <Download size={14} /><span>{exporting ? "导出中…" : "导出"}</span>
          </button>
        </div>
      </footer>

      {/* Surface & grid popover */}
      {popover?.kind === "surface" ? (
        <div className="wb-popover wb-popover-bottom" role="dialog" aria-label="底色与网格">
          <div className="wb-popover-label">白板底色</div>
          <div className="wb-popover-row">
            {(Object.values(WHITEBOARD_SURFACES)).map(item => (
              <button
                key={item.id}
                type="button"
                className={`wb-surface-option${effectiveBackground === item.id ? " active" : ""}`}
                aria-pressed={effectiveBackground === item.id}
                onClick={() => {
                  const adapted = adaptPenColorForSurface(effectivePenColor, effectiveBackground, item.id, prefs.shortcuts, chosenTool === "pen" ? activeColorSlot : -1);
                  if (adapted.slot >= 0) setPickedSlots(s => ({ ...s, penColor: adapted.slot }));
                  updatePrefs({ background: item.id, penColor: adapted.color });
                  if (adapted.adjusted && adapted.notice) flashNotice(adapted.notice);
                }}
              >
                <span className="wb-surface-dot" style={{ backgroundColor: item.background }} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
          <div className="wb-popover-label">板面底纹</div>
          <div className="wb-popover-row wb-segmented">
            {WHITEBOARD_PATTERNS.map(item => (
              <button
                key={item.id}
                type="button"
                className={prefs.pattern === item.id ? "active" : ""}
                aria-pressed={prefs.pattern === item.id}
                onClick={() => updatePrefs({ pattern: item.id, showGrid: item.id === "grid" })}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* The blank board and the questions, to go straight to one */}
      {popover?.kind === "questions" && session.questionList ? (
        <div className="wb-popover wb-popover-bottom" role="dialog" aria-label="切换题目">
          <div ref={questionsMenuRef} className="wb-pages-list">
            {session.questionList.map((question, index) => (
              <div key={question.questionId} className={`wb-page-row${index === currentQuestionIndex ? " active" : ""}`}>
                <button type="button" className="wb-page-jump" aria-current={index === currentQuestionIndex ? "true" : undefined}
                  onClick={() => { setPopover(null); void goToQuestion(index); }}>
                  {question.questionId === WHITEBOARD_BLANK ? "空白白板" : question.number ? chalkLeeQuestionNumberName(String(question.number)) : questionPlace(index)}
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Pages management popover */}
      {popover?.kind === "pages" ? (
        <div className="wb-popover wb-popover-bottom wb-pages-popover" role="dialog" aria-label="板书页面">
          <div className="wb-popover-label">板书页面</div>
          <div className="wb-pages-list">
            {pages.map((page, index) => (
              <div key={page.id} className={`wb-page-row${index === activePageIndex ? " active" : ""}`}>
                <button
                  type="button"
                  className="wb-page-jump"
                  onClick={() => { setActivePageIndex(index); setSelectedIds(new Set()); setEditingTextId(null); setPopover(null); }}
                >
                  <span>{index === 0 && !isBlank ? "第 1 页（题面）" : `第 ${index + 1} 页`}</span>
                  <span className="wb-page-count">{page.items.length ? `${page.items.length} 项` : "空白"}</span>
                </button>
                {index > 0 ? (
                  <button
                    type="button"
                    className="wb-page-delete"
                    title={`删除第 ${index + 1} 页`}
                    aria-label={`删除第 ${index + 1} 页`}
                    onClick={() => handleDeletePage(index)}
                  >
                    <Trash2 size={13} />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <button type="button" className="wb-popover-action" onClick={handleAddPage}>
            <Plus size={14} /><span>新增一页</span>
          </button>
        </div>
      ) : null}

      {/* Export popover */}
      {popover?.kind === "export" ? (
        <div className="wb-popover wb-popover-bottom" role="dialog" aria-label="导出板书">
          {writingHidden ? <div className="wb-popover-label">复制和导出时不含第 {activePageIndex + 1} 页已隐藏的板书</div> : null}
          <button type="button" className="wb-popover-action" onClick={() => void handleCopyPng()}>
            <Copy size={14} /><span>复制当前页为图片</span>
          </button>
          <button type="button" className="wb-popover-action" onClick={() => void handleExportPng()}>
            <Download size={14} /><span>导出当前页（PNG）</span>
          </button>
          <button type="button" className="wb-popover-action" onClick={() => void handleExportPdf()}>
            <Download size={14} /><span>{isBlank ? "导出全部页（PDF）" : "导出本题讲义（PDF）"}</span>
          </button>
          {pages.length > 1 ? <div className="wb-popover-label">
            PDF 共 {pages.length} 页{isBlank ? "" : `，首页${revealed ? `含${revealed}` : "不含答案和解析"}`}
          </div> : null}
        </div>
      ) : null}

      {notice ? <div className="wb-notice" role="status" aria-live="polite">
        {notice.message}
        {notice.firstPage && activePageIndex > 0 ? <button type="button" onClick={() => {
          setActivePageIndex(0);
          setNotice(null);
          setPopover(null);
        }}>查看第 1 页</button> : null}
      </div> : null}
    </div>
  );
}
