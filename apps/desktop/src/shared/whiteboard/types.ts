/** Shared data structures for the per-question teaching whiteboard (讲解白板). */

export type WhiteboardBackground = "light" | "warm" | "chalkboard";

export type WhiteboardTool = "select" | "hand" | "pen" | "highlighter" | "eraser" | "laser" | "text";

export type WhiteboardEraserMode = "stroke" | "partial";

export type WhiteboardShapeKind = "line" | "arrow" | "circle" | "ellipse" | "rect" | "triangle";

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
   */
  points: Array<[number, number]>;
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
  | WhiteboardImageItem;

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
