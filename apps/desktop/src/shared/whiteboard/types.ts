/** Shared data structures for the per-question teaching whiteboard (讲解白板). */

export type WhiteboardBackground = "light" | "warm" | "chalkboard";

export type WhiteboardTool = "select" | "hand" | "pen" | "highlighter" | "shape" | "eraser" | "laser" | "text";

export type WhiteboardEraserMode = "stroke" | "partial";

export type WhiteboardShapeKind = "line" | "arrow" | "circle" | "ellipse" | "rect" | "triangle" | "polygon" | "sector" | "dot";

/** What a polygon stays while its corners are dragged. */
export type WhiteboardPolygonForm = "right" | "isosceles" | "parallelogram" | "rhombus" | "trapezoid" | "regular";

/** World-space point with optional pointer pressure (0..1). */
export type WhiteboardStrokePoint = [x: number, y: number, pressure?: number];

export interface WhiteboardStrokeItem {
  id: string;
  kind: "stroke";
  tool: "pen" | "highlighter";
  color: string;
  width: number;
  dashed?: boolean;
  points: WhiteboardStrokePoint[];
}

export interface WhiteboardShapeItem {
  id: string;
  kind: "shape";
  shapeType: WhiteboardShapeKind;
  color: string;
  width: number;
  dashed?: boolean;
  /**
   * - line / arrow: [start, end]
   * - rect / circle / ellipse: [topLeft, bottomRight]
   * - triangle: [p1, p2, p3]
   * - polygon: its corners in turn
   * - sector: [center, start, end], counterclockwise as seen
   * - dot: [place]
   */
  points: Array<[number, number]>;
  form?: WhiteboardPolygonForm;
  /** The letters at its corners as typed, such as ABC. */
  names?: string;
  /** Where the middles of letters were dragged to, from their corners; null for one that finds its own place. */
  lettersAt?: Array<[x: number, y: number] | null>;
}

export type WhiteboardSolidKind = "box" | "prism3" | "pyramid3" | "pyramid4" | "frustum4" | "cylinder" | "cone" | "frustum" | "sphere";

/** A solid drawn as in a textbook, its edges at the back dashed. */
export interface WhiteboardSolidItem {
  id: string;
  kind: "solid";
  solid: WhiteboardSolidKind;
  color: string;
  width: number;
  /**
   * The corners the rest follow from:
   * - box: [A, B, D, A₁]; prism3: [A, B, C, A₁]
   * - pyramid3: [A, B, C, P]; pyramid4: [A, B, D, P]; frustum4: [A, B, D, A₁, B₁]
   * - cylinder: [O, a place on its rim, O₁]; cone: [O, rim, P]; frustum: [O, rim, O₁, upper rim]; sphere: [O, rim]
   */
  points: Array<[number, number]>;
  names?: string;
  lettersAt?: Array<[x: number, y: number] | null>;
}

/** Colors by name, so that a curve is readable on every board surface. */
export const WHITEBOARD_HUES = ["blue", "red", "green", "orange", "violet", "ink"] as const;
export type WhiteboardHue = (typeof WHITEBOARD_HUES)[number];

export const WHITEBOARD_CURVE_MARKS = ["vertex", "symmetry", "xAxis", "yAxis", "crossing", "center", "focus", "directrix", "asymptote"] as const;
export type WhiteboardCurveMark = (typeof WHITEBOARD_CURVE_MARKS)[number];

/** One line typed for a coordinate system or a number line: a function, an equation, points or an inequality. */
export interface WhiteboardAxesRow {
  id: string;
  latex: string;
  hue: WhiteboardHue;
  /** Special points and lines of the curve the teacher asked for; they follow it as it changes. */
  marks?: WhiteboardCurveMark[];
  /** Places marked on the curve by hand, in its own coordinates. */
  spots?: Array<[x: number, y: number]>;
}

/** A coordinate system, or with `line` a number line. */
export interface WhiteboardAxesItem {
  id: string;
  kind: "axes";
  line?: true;
  x: number;
  y: number;
  width: number;
  height: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  color: string;
  grid: boolean;
  /** Numbers along the axes. */
  numbers: boolean;
  /** What was typed, written beside its curve. */
  labels: boolean;
  /** Counts the horizontal axis in parts of π. */
  pi?: true;
  /** What the axes are called where that is not x and y. */
  xName?: string;
  yName?: string;
  rows: WhiteboardAxesRow[];
  /** The values of the letters in the rows, set with sliders. */
  params: Record<string, number>;
}

export interface WhiteboardTextItem {
  id: string;
  kind: "text";
  x: number;
  y: number;
  width: number;
  text: string;
  color: string;
  fontSize: number;
}

/**
 * What drawn lines can be lined up with on a picture whose exact drawing is known. Places are shares of the
 * picture's width and height, so they hold wherever it is moved and however it is enlarged.
 */
export interface WhiteboardFigureGuides {
  /** Ends and corners, with `true` for the center of a circle. */
  points: Array<[x: number, y: number, center?: true]>;
  /** Straight lines, with `true` for a short piece of a curve. */
  lines: Array<[x1: number, y1: number, x2: number, y2: number, curve?: true]>;
}

export const WHITEBOARD_GUIDE_POINTS = 300;
export const WHITEBOARD_GUIDE_LINES = 800;

/**
 * Reference to either an existing asset in the source ChalkLee document (`assetId`)
 * or a content-addressed image saved under `.chalklee/whiteboard/blobs/` (`blobId`).
 * Never embeds Base64 in JSON.
 */
export interface WhiteboardImageItem {
  id: string;
  kind: "image";
  x: number;
  y: number;
  width: number;
  height: number;
  assetId: string;
  blobId?: string;
  sha256?: string;
  guides?: WhiteboardFigureGuides;
}

export interface WhiteboardBlobResult {
  blobId: string;
  sha256: string;
  mimeType: string;
}

export interface WhiteboardBlobData {
  bytes: ArrayBuffer;
  mimeType: string;
}

export type WhiteboardItem =
  | WhiteboardStrokeItem
  | WhiteboardShapeItem
  | WhiteboardTextItem
  | WhiteboardImageItem
  | WhiteboardSolidItem
  | WhiteboardAxesItem;

export interface WhiteboardPage {
  id: string;
  items: WhiteboardItem[];
  /** Snapshot kept before "清空本页板书" so cleared strokes stay recoverable after closing the board. */
  clearedBackup?: WhiteboardItem[];
}

export interface WhiteboardQuestionLayout {
  x: number;
  y: number;
  width: number;
  fontScale: number;
}

export interface WhiteboardData {
  version: 1;
  relativePath: string;
  documentId: string;
  questionId: string;
  updatedAt: number;
  questionLayout: WhiteboardQuestionLayout;
  pages: WhiteboardPage[];
  activePageIndex: number;
}

/** Stands for the question on a document's board without one, for teaching what no question asks yet. */
export const WHITEBOARD_BLANK = "blank";

export interface WhiteboardTarget {
  documentPath: string;
  documentId: string;
  questionId: string;
}

export interface WhiteboardExportPngRequest {
  sourcePath: string;
  suggestedName: string;
  png: ArrayBuffer;
}

export interface WhiteboardExportPdfRequest {
  sourcePath: string;
  suggestedName: string;
  pages: Array<{ png: ArrayBuffer; width: number; height: number }>;
}

export interface WhiteboardExportResult {
  canceled: boolean;
  filePath?: string;
  byteLength?: number;
}

export const DEFAULT_WHITEBOARD_QUESTION_LAYOUT: WhiteboardQuestionLayout = {
  x: 48,
  y: 40,
  width: 760,
  fontScale: 1
};

export function createEmptyWhiteboardData(relativePath: string, documentId: string, questionId: string): WhiteboardData {
  return {
    version: 1,
    relativePath,
    documentId,
    questionId,
    updatedAt: Date.now(),
    questionLayout: { ...DEFAULT_WHITEBOARD_QUESTION_LAYOUT },
    pages: [{ id: "page_1", items: [] }],
    activePageIndex: 0
  };
}
