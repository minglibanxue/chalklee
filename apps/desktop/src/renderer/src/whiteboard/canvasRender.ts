import type {
  WhiteboardAxesItem,
  WhiteboardBackground,
  WhiteboardImageItem,
  WhiteboardItem,
  WhiteboardShapeItem,
  WhiteboardSolidItem,
  WhiteboardStrokeItem,
  WhiteboardTextItem
} from "../../../shared/whiteboard/types";
import { base64 } from "../editor/imageDisplayUrls";
import { renderMath } from "../markdown/render";
import { chalkPicture } from "./chalkPicture";
import { axesLabels, LABEL_SIZE } from "./figures/axesLabels";
import { axesScene, type HeldAxis } from "./figures/axes";
import { dashOf, dotRadius, drawAxes, drawDot, drawHeldAxis, drawHeldLetter, drawLetters, drawSolid, type FigureColors } from "./figures/drawFigures";
import type { PlacedLetter } from "./figures/letters";
import { sectorArc, shapeCorners } from "./figures/flatShapes";
import type { Holds } from "./figures/holds";
import { buildStrokeOutline, exportFrame, itemBounds, rectsIntersect, unionBounds, unionRects, type RectBounds } from "./geometry";
import type { LineMark } from "./lineUp";
import { figureColors, WHITEBOARD_SURFACES } from "./palette";
import { hasWhiteboardMath, renderWhiteboardRichTextHtml } from "./textMath";

export interface LaserTrailPoint {
  x: number;
  y: number;
  time: number;
}

export interface WhiteboardViewport {
  x: number;
  y: number;
  zoom: number;
}

export type WhiteboardPattern = "none" | "dots" | "grid" | "lined";

export interface WhiteboardToolCursor {
  x: number;
  y: number;
  kind: "pen" | "highlighter" | "eraser" | "laser";
  color: string;
  radius: number;
  highlighterOnly?: boolean;
}

export interface RenderWhiteboardOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  background: WhiteboardBackground;
  showGrid?: boolean;
  pattern?: WhiteboardPattern;
  viewport: WhiteboardViewport;
  items: readonly WhiteboardItem[];
  activeStroke?: WhiteboardStrokeItem | null;
  previewShape?: WhiteboardShapeItem | WhiteboardSolidItem | WhiteboardAxesItem | null;
  laserPoints?: readonly LaserTrailPoint[];
  now?: number;
  selectedIds?: ReadonlySet<string>;
  /** How the selected item is taken hold of. */
  holds?: Holds;
  marquee?: RectBounds | null;
  lasso?: readonly (readonly [number, number])[] | null;
  toolCursor?: WhiteboardToolCursor | null;
  imageCache: ReadonlyMap<string, HTMLImageElement>;
  /** Pictures of the question that keep their light background on a dark board. */
  lightPictures?: readonly RectBounds[];
  /** Where the line being drawn is lined up with a figure. */
  lineMarks?: readonly LineMark[];
  /** The axis of a coordinate system that is being moved, or would be. */
  heldAxis?: { id: string; axis: HeldAxis } | null;
  /** The letters at the corners of the items, where they stand. */
  letters?: readonly PlacedLetter[];
  heldLetter?: { id: string; index: number } | null;
  editingTextId?: string | null;
  /** Measured world-space heights of DOM-rendered text items so selection frames hug wrapped text and formulas. */
  textHeights?: ReadonlyMap<string, number>;
  /** When true, text items are rendered by the DOM text layer instead of Canvas. */
  skipCanvasText?: boolean;
  /** When true, highlighter strokes are rendered on their own blend-mode layer instead of this canvas. */
  skipHighlighters?: boolean;
  /** Skip drawing selection boxes/handles/laser when exporting clean board images. */
  exportMode?: boolean;
}

/** How far the board's color reaches past chalk on a light picture, so that it can be seen there. */
const CASING = 1.75;

function traceSmoothPolyline(ctx: CanvasRenderingContext2D, points: readonly (readonly [number, number, ...unknown[]])[]): void {
  ctx.moveTo(points[0][0], points[0][1]);
  if (points.length === 1) {
    ctx.lineTo(points[0][0] + 0.1, points[0][1] + 0.1);
  } else if (points.length === 2) {
    ctx.lineTo(points[1][0], points[1][1]);
  } else {
    for (let i = 1; i < points.length - 1; i++) {
      const mx = (points[i][0] + points[i + 1][0]) / 2;
      const my = (points[i][1] + points[i + 1][1]) / 2;
      ctx.quadraticCurveTo(points[i][0], points[i][1], mx, my);
    }
    const last = points[points.length - 1];
    ctx.lineTo(last[0], last[1]);
  }
}

/** With `casing`, only the edge of that color around the stroke. */
export function drawStroke(ctx: CanvasRenderingContext2D, stroke: WhiteboardStrokeItem, casing?: string, isDark = false): void {
  if (!stroke.points.length || casing && stroke.tool === "highlighter") return;
  ctx.save();
  if (stroke.tool === "highlighter") {
    if (!isDark) {
      ctx.globalCompositeOperation = "multiply";
      ctx.globalAlpha = 0.78;
    } else {
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = 0.36;
    }
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    traceSmoothPolyline(ctx, stroke.points);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (stroke.dashed) {
    ctx.strokeStyle = casing ?? stroke.color;
    ctx.lineWidth = stroke.width + (casing ? 2 * CASING : 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash([Math.max(7, stroke.width * 2.8), Math.max(6, stroke.width * 2.2)]);
    ctx.beginPath();
    traceSmoothPolyline(ctx, stroke.points);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (stroke.points.length === 1) {
    const [x, y] = stroke.points[0];
    const r = Math.max(0.8, stroke.width * 0.5) + (casing ? CASING : 0);
    ctx.fillStyle = casing ?? stroke.color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const outline = buildStrokeOutline(stroke.points, stroke.width);
  if (outline.length < 4) { ctx.restore(); return; }
  const half = outline.length >> 1;
  const left = outline.slice(0, half);
  const right = outline.slice(half);

  ctx.fillStyle = casing ?? stroke.color;
  ctx.beginPath();
  ctx.moveTo(left[0][0], left[0][1]);
  for (let i = 1; i < left.length - 1; i++) {
    const mx = (left[i][0] + left[i + 1][0]) / 2;
    const my = (left[i][1] + left[i + 1][1]) / 2;
    ctx.quadraticCurveTo(left[i][0], left[i][1], mx, my);
  }
  const leftEnd = left[left.length - 1], rightStart = right[0];
  ctx.lineTo(leftEnd[0], leftEnd[1]);

  const endMx = (leftEnd[0] + rightStart[0]) / 2, endMy = (leftEnd[1] + rightStart[1]) / 2;
  const endR = Math.hypot(leftEnd[0] - rightStart[0], leftEnd[1] - rightStart[1]) / 2;
  if (endR > 0.2) {
    ctx.arc(endMx, endMy, endR, Math.atan2(leftEnd[1] - endMy, leftEnd[0] - endMx), Math.atan2(rightStart[1] - endMy, rightStart[0] - endMx), true);
  } else {
    ctx.lineTo(rightStart[0], rightStart[1]);
  }

  for (let i = 1; i < right.length - 1; i++) {
    const mx = (right[i][0] + right[i + 1][0]) / 2;
    const my = (right[i][1] + right[i + 1][1]) / 2;
    ctx.quadraticCurveTo(right[i][0], right[i][1], mx, my);
  }
  const rightEnd = right[right.length - 1], leftStart = left[0];
  ctx.lineTo(rightEnd[0], rightEnd[1]);

  const startMx = (rightEnd[0] + leftStart[0]) / 2, startMy = (rightEnd[1] + leftStart[1]) / 2;
  const startR = Math.hypot(rightEnd[0] - leftStart[0], rightEnd[1] - leftStart[1]) / 2;
  if (startR > 0.2) {
    ctx.arc(startMx, startMy, startR, Math.atan2(rightEnd[1] - startMy, rightEnd[0] - startMx), Math.atan2(leftStart[1] - startMy, leftStart[0] - startMx), true);
  }
  ctx.closePath();
  ctx.fill();
  if (casing) {
    ctx.strokeStyle = casing;
    ctx.lineWidth = 2 * CASING;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  ctx.restore();
}

export function drawShape(ctx: CanvasRenderingContext2D, shape: WhiteboardShapeItem, forceDashed = false, casing?: string): void {
  if (shape.shapeType === "dot") {
    if (shape.points.length) drawDot(ctx, shape.points[0], dotRadius(shape.width) + (casing ? CASING : 0), casing ?? shape.color);
    return;
  }
  if (shape.points.length < 2) return;
  const isDashed = Boolean(shape.dashed || forceDashed);
  ctx.save();
  ctx.strokeStyle = casing ?? shape.color;
  ctx.lineWidth = shape.width + (casing ? 2 * CASING : 0);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (isDashed) ctx.setLineDash(dashOf(shape.width));
  ctx.beginPath();
  if (shape.shapeType === "line" || shape.shapeType === "arrow") {
    const [a, b] = shape.points;
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  } else if (shape.shapeType === "rect") {
    const [a, b] = shape.points;
    ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  } else if (shape.shapeType === "triangle" || shape.shapeType === "polygon" || shape.shapeType === "sector") {
    const outline = shape.shapeType === "sector" ? [shape.points[0], ...sectorArc(shape.points)] : shapeCorners(shape);
    outline.forEach(([x, y], i) => { if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.closePath();
  } else {
    const [a, b] = shape.points;
    const cx = (a[0] + b[0]) / 2;
    const cy = (a[1] + b[1]) / 2;
    const rx = Math.max(1, Math.abs(b[0] - a[0]) / 2);
    const ry = Math.max(1, Math.abs(b[1] - a[1]) / 2);
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  }
  ctx.stroke();

  if (shape.shapeType === "arrow") {
    const [a, b] = shape.points;
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const headLen = Math.max(11, shape.width * 4.2);
    const wing = (27 * Math.PI) / 180;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(b[0] - headLen * Math.cos(angle - wing), b[1] - headLen * Math.sin(angle - wing));
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(b[0] - headLen * Math.cos(angle + wing), b[1] - headLen * Math.sin(angle + wing));
    ctx.stroke();
  }
  ctx.restore();
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const result: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (!paragraph) { result.push(""); continue; }
    let line = "";
    for (const char of Array.from(paragraph)) {
      const next = line + char;
      if (line && ctx.measureText(next).width > maxWidth) {
        result.push(line);
        line = char;
      } else {
        line = next;
      }
    }
    if (line) result.push(line);
  }
  return result.length ? result : [""];
}

const textFont = (item: WhiteboardTextItem) => `${item.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;

export function drawTextItem(ctx: CanvasRenderingContext2D, item: WhiteboardTextItem, casing?: string): void {
  if (!item.text.trim()) return;
  ctx.save();
  ctx.fillStyle = item.color;
  ctx.font = textFont(item);
  ctx.textBaseline = "top";
  const lineHeight = item.fontSize * 1.45;
  const lines = wrapTextLines(ctx, item.text, Math.max(40, item.width - 8));
  if (casing) {
    ctx.strokeStyle = casing;
    ctx.lineWidth = 2 * CASING;
    ctx.lineJoin = "round";
  }
  lines.forEach((line, index) => {
    if (casing) ctx.strokeText(line, item.x + 4, item.y + 4 + index * lineHeight);
    else ctx.fillText(line, item.x + 4, item.y + 4 + index * lineHeight);
  });
  ctx.restore();
}

export function drawImageItem(
  ctx: CanvasRenderingContext2D,
  item: WhiteboardImageItem,
  imageCache: ReadonlyMap<string, HTMLImageElement>,
  isDark: boolean
): void {
  ctx.save();
  const img = imageCache.get(item.assetId), chalk = isDark && img ? chalkPicture(img) : null;
  if (chalk) {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(chalk, item.x, item.y, item.width, item.height);
    ctx.restore();
    return;
  }
  // Light paper keeps photographs and shaded pictures as they are on a dark chalkboard.
  if (isDark) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
    ctx.fillRect(item.x - 4, item.y - 4, item.width + 8, item.height + 8);
  }
  if (img && img.complete && img.naturalWidth > 0) {
    ctx.drawImage(img, item.x, item.y, item.width, item.height);
  } else {
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.2)";
    ctx.lineWidth = 1;
    ctx.strokeRect(item.x, item.y, item.width, item.height);
  }
  ctx.restore();
}

/** Pictures on the canvas that keep their light background on a dark board. */
export function lightCanvasPictures(items: readonly WhiteboardItem[], imageCache: ReadonlyMap<string, HTMLImageElement>): RectBounds[] {
  return items.filter(item => item.kind === "image" && !(imageCache.has(item.assetId) && chalkPicture(imageCache.get(item.assetId)!))).map(item => itemBounds(item));
}

/** What lies behind the ink, except pictures. */
function drawBehind(ctx: CanvasRenderingContext2D, item: WhiteboardItem, colors: FigureColors): void {
  if (item.kind === "axes") drawAxes(ctx, item, colors);
  else if (item.kind === "solid") drawSolid(ctx, item);
}

/** Around the chalk that lies on light pictures, the board's color. It is drawn before all ink, so no line cuts another. */
function drawCasings(ctx: CanvasRenderingContext2D, items: readonly WhiteboardItem[], light: readonly RectBounds[], color: string, withText: (item: WhiteboardTextItem) => boolean): void {
  if (!light.length) return;
  for (const item of items) {
    if (item.kind === "image" || item.kind === "axes" || !light.some(picture => rectsIntersect(picture, itemBounds(item)))) continue;
    if (item.kind === "stroke") drawStroke(ctx, item, color);
    else if (item.kind === "shape") drawShape(ctx, item, false, color);
    else if (item.kind === "solid") drawSolid(ctx, item, { color, by: CASING });
    else if (withText(item)) drawTextItem(ctx, item, color);
  }
}

/** Rings where a line is lined up with a figure, named where that is not plain to see. */
function drawLineMarks(ctx: CanvasRenderingContext2D, marks: readonly LineMark[], zoom: number, color: string, board: string): void {
  ctx.save();
  ctx.lineJoin = "round";
  ctx.font = `${12 / zoom}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textBaseline = "bottom";
  for (const { at: [x, y], name } of marks) {
    ctx.beginPath();
    ctx.arc(x, y, 6 / zoom, 0, Math.PI * 2);
    for (const [style, width] of [[board, 4], [color, 1.5]] as const) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width / zoom;
      ctx.stroke();
    }
    if (!name) continue;
    ctx.strokeStyle = board;
    ctx.lineWidth = 3 / zoom;
    ctx.strokeText(name, x + 12 / zoom, y - 10 / zoom);
    ctx.fillStyle = color;
    ctx.fillText(name, x + 12 / zoom, y - 10 / zoom);
  }
  ctx.restore();
}

export function drawWhiteboardPattern(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  viewport: WhiteboardViewport,
  gridColor: string,
  pattern: WhiteboardPattern
): void {
  if (pattern === "none") return;
  const stepWorld = pattern === "dots" ? 28 : pattern === "lined" ? 36 : 32;
  const stepScreen = stepWorld * viewport.zoom;
  if (stepScreen < 8) return;
  const startX = ((viewport.x % stepScreen) + stepScreen) % stepScreen;
  const startY = ((viewport.y % stepScreen) + stepScreen) % stepScreen;
  ctx.save();
  if (pattern === "dots") {
    ctx.fillStyle = gridColor;
    ctx.globalAlpha = 0.58;
    const r = Math.max(0.9, Math.min(1.8, 1.2 * viewport.zoom));
    ctx.beginPath();
    for (let x = startX; x < width; x += stepScreen) {
      for (let y = startY; y < height; y += stepScreen) {
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
    }
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.strokeStyle = gridColor;
  ctx.globalAlpha = pattern === "lined" ? 0.48 : 0.45;
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  if (pattern === "grid") {
    for (let x = startX; x < width; x += stepScreen) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
  }
  for (let y = startY; y < height; y += stepScreen) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.restore();
}

export function drawWhiteboardGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  viewport: WhiteboardViewport,
  gridColor: string
): void {
  drawWhiteboardPattern(ctx, width, height, viewport, gridColor, "grid");
}

function drawToolCursor(ctx: CanvasRenderingContext2D, cursor: WhiteboardToolCursor, boardColor: string, chromeText: string): void {
  ctx.save();
  const { x, y, kind, color, radius } = cursor;
  if (kind === "laser") {
    const glow = ctx.createRadialGradient(x, y, 1, x, y, 16);
    glow.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    glow.addColorStop(0.28, "rgba(229, 72, 77, 0.92)");
    glow.addColorStop(0.6, "rgba(229, 72, 77, 0.34)");
    glow.addColorStop(1, "rgba(229, 72, 77, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (kind === "eraser") {
    const r = Math.max(5, radius);
    ctx.fillStyle = "rgba(128, 128, 128, 0.12)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = boardColor;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.strokeStyle = chromeText;
    ctx.lineWidth = 1;
    if (cursor.highlighterOnly) ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (kind === "highlighter") {
    const r = Math.max(4, radius);
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = chromeText;
    ctx.lineWidth = 0.75;
    ctx.stroke();
    ctx.restore();
    return;
  }
  // Pen nib preview: filled dot in current ink color with contrasting outer halo.
  const r = Math.max(2.5, radius);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = boardColor;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r + 1.25, 0, Math.PI * 2);
  ctx.strokeStyle = chromeText;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 0.75;
  ctx.stroke();
  ctx.restore();
}

/** Renders only highlighter strokes onto a dedicated blend-mode canvas so DOM question text stays crisp. */
export function renderHighlighterCanvas(options: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  background: WhiteboardBackground;
  viewport: WhiteboardViewport;
  items: readonly WhiteboardItem[];
  activeStroke?: WhiteboardStrokeItem | null;
}): void {
  const { ctx, width, height, dpr, background, viewport, items, activeStroke } = options;
  const surface = WHITEBOARD_SURFACES[background];
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.translate(viewport.x, viewport.y);
  ctx.scale(viewport.zoom, viewport.zoom);
  for (const item of items) {
    if (item.kind === "stroke" && item.tool === "highlighter") drawStroke(ctx, item, undefined, surface.isDark);
  }
  if (activeStroke?.tool === "highlighter") drawStroke(ctx, activeStroke, undefined, surface.isDark);
  ctx.restore();
}

export function renderWhiteboardCanvas(options: RenderWhiteboardOptions): void {
  const {
    ctx, width, height, dpr, background, showGrid, pattern, viewport, items,
    activeStroke, previewShape, laserPoints, now = Date.now(),
    selectedIds, holds, marquee, lasso, toolCursor, imageCache, lightPictures = [], lineMarks, heldAxis, letters = [], heldLetter, editingTextId, textHeights, skipCanvasText, skipHighlighters, exportMode
  } = options;
  const surface = WHITEBOARD_SURFACES[background], colors = figureColors(background);
  const resolvedPattern: WhiteboardPattern = pattern ?? (showGrid ? "grid" : "none");

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (exportMode) {
    ctx.fillStyle = surface.background;
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.clearRect(0, 0, width, height);
  }

  if (resolvedPattern !== "none") drawWhiteboardPattern(ctx, width, height, viewport, surface.gridColor, resolvedPattern);

  ctx.save();
  ctx.translate(viewport.x, viewport.y);
  ctx.scale(viewport.zoom, viewport.zoom);

  // Images sit behind ink so teachers can annotate directly on extracted diagrams.
  for (const item of items) {
    if (item.kind === "image") drawImageItem(ctx, item, imageCache, surface.isDark);
  }
  // Highlighters sit on their own blend-mode layer during live editing; render here only when compositing single-canvas.
  if (!skipHighlighters) {
    for (const item of items) {
      if (item.kind === "stroke" && item.tool === "highlighter") drawStroke(ctx, item, undefined, surface.isDark);
    }
    if (activeStroke?.tool === "highlighter") drawStroke(ctx, activeStroke, undefined, surface.isDark);
  }

  if (surface.isDark) {
    const drawing = previewShape ?? activeStroke;
    drawCasings(ctx, drawing ? [...items, drawing] : items, [...lightPictures, ...lightCanvasPictures(items, imageCache)], surface.background, () => false);
  }
  for (const item of items) {
    if (!exportMode && item.kind === "axes" && item.id === heldAxis?.id) drawHeldAxis(ctx, item, heldAxis.axis, viewport.zoom, SELECTION);
    drawBehind(ctx, item, colors);
  }
  if (previewShape) drawBehind(ctx, previewShape, colors);
  for (const item of items) {
    if (item.kind === "stroke" && item.tool !== "highlighter") drawStroke(ctx, item, undefined, surface.isDark);
    else if (item.kind === "shape") drawShape(ctx, item);
    else if (item.kind === "text" && !skipCanvasText && (exportMode || item.id !== editingTextId)) drawTextItem(ctx, item);
  }

  drawLetters(ctx, items, letters, surface.background);
  const held = heldLetter && !exportMode ? letters.find(({ id, index }) => id === heldLetter.id && index === heldLetter.index) : undefined;
  if (held) drawHeldLetter(ctx, held, viewport.zoom, SELECTION);

  if (previewShape?.kind === "shape") drawShape(ctx, previewShape, false);
  else if (activeStroke && activeStroke.tool !== "highlighter") drawStroke(ctx, activeStroke, undefined, surface.isDark);
  if (!exportMode && lineMarks?.length) drawLineMarks(ctx, lineMarks, viewport.zoom, surface.chromeSelectedFg, surface.background);

  // Glowing laser pointer trail fades smoothly over ~1.1 seconds.
  if (!exportMode && laserPoints && laserPoints.length >= 2) {
    const life = 1100;
    for (let i = 1; i < laserPoints.length; i++) {
      const prev = laserPoints[i - 1], curr = laserPoints[i];
      const age = now - curr.time;
      if (age > life) continue;
      const alpha = Math.max(0, 1 - age / life);
      const ease = alpha * alpha;
      ctx.save();
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
      ctx.strokeStyle = `rgba(229, 72, 77, ${ease * 0.28})`;
      ctx.lineWidth = (9 + ease * 8) / viewport.zoom;
      ctx.stroke();
      ctx.strokeStyle = `rgba(229, 72, 77, ${alpha * 0.92})`;
      ctx.lineWidth = (2.5 + ease * 4.5) / viewport.zoom;
      ctx.stroke();
      ctx.strokeStyle = `rgba(255, 245, 245, ${ease * 0.9})`;
      ctx.lineWidth = (1 + ease * 1.6) / viewport.zoom;
      ctx.stroke();
      ctx.restore();
    }
    const tip = laserPoints[laserPoints.length - 1];
    const tipAge = now - tip.time;
    if (tipAge < life) {
      const alpha = Math.max(0, 1 - tipAge / life);
      ctx.save();
      const glowR = 14 / viewport.zoom;
      const glow = ctx.createRadialGradient(tip.x, tip.y, 1 / viewport.zoom, tip.x, tip.y, glowR);
      glow.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
      glow.addColorStop(0.32, `rgba(229, 72, 77, ${alpha * 0.95})`);
      glow.addColorStop(1, "rgba(229, 72, 77, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, glowR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Selection box with its 4 corner scale handles, and the places a single figure is reshaped by.
  // Skip the text item currently being typed into so its DOM editor doesn't sit inside a second canvas box.
  const visibleSelectedIds = editingTextId && selectedIds?.has(editingTextId)
    ? new Set([...selectedIds].filter(id => id !== editingTextId))
    : selectedIds;
  if (!exportMode && visibleSelectedIds && visibleSelectedIds.size > 0) {
    const bounds = selectionBoundsForIds(items, visibleSelectedIds, textHeights);
    ctx.save();
    ctx.strokeStyle = SELECTION;
    ctx.fillStyle = "#ffffff";
    ctx.lineWidth = 1.25 / viewport.zoom;
    if (bounds && holds?.frame !== false) {
      const { x, y, width: w, height: h } = selectionFrame(bounds, viewport.zoom, holds?.pad);
      ctx.strokeRect(x, y, w, h);
      const handleSize = 8 / viewport.zoom;
      const corners: Array<[number, number]> = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
      for (const [cx, cy] of corners) {
        ctx.fillRect(cx - handleSize / 2, cy - handleSize / 2, handleSize, handleSize);
        ctx.strokeRect(cx - handleSize / 2, cy - handleSize / 2, handleSize, handleSize);
      }
    }
    ctx.lineWidth = 1.75 / viewport.zoom;
    for (const [hx, hy] of holds?.at ?? []) {
      ctx.beginPath();
      ctx.arc(hx, hy, 5 / viewport.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // Freehand lasso selection loop.
  if (!exportMode && lasso && lasso.length >= 2) {
    ctx.save();
    ctx.fillStyle = "rgba(53, 116, 240, 0.08)";
    ctx.strokeStyle = SELECTION;
    ctx.lineWidth = 1.25 / viewport.zoom;
    ctx.setLineDash([5 / viewport.zoom, 3 / viewport.zoom]);
    ctx.lineJoin = "round";
    ctx.beginPath();
    traceSmoothPolyline(ctx, lasso);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Marquee selection rectangle.
  if (!exportMode && marquee) {
    ctx.save();
    ctx.fillStyle = "rgba(53, 116, 240, 0.08)";
    ctx.strokeStyle = "#3574f0";
    ctx.lineWidth = 1 / viewport.zoom;
    ctx.setLineDash([5 / viewport.zoom, 3 / viewport.zoom]);
    ctx.fillRect(marquee.minX, marquee.minY, marquee.maxX - marquee.minX, marquee.maxY - marquee.minY);
    ctx.strokeRect(marquee.minX, marquee.minY, marquee.maxX - marquee.minX, marquee.maxY - marquee.minY);
    ctx.restore();
  }

  ctx.restore();

  if (!exportMode && toolCursor) drawToolCursor(ctx, toolCursor, surface.background, surface.chromeText);

  ctx.restore();
}

const SELECTION = "#3574f0";

/** The frame around what is selected, so many screen pixels off. */
export function selectionFrame({ minX, minY, maxX, maxY }: RectBounds, zoom: number, off = 6) {
  const pad = off / zoom;
  return { x: minX - pad, y: minY - pad, width: maxX - minX + 2 * pad, height: maxY - minY + 2 * pad };
}

export function selectionBoundsForIds(items: readonly WhiteboardItem[], selectedIds: ReadonlySet<string>, textHeights?: ReadonlyMap<string, number>): RectBounds | null {
  if (!selectedIds.size) return null;
  const matched = items.filter(item => selectedIds.has(item.id));
  return matched.length ? unionBounds(matched, textHeights) : null;
}

export function itemBoundsForSelection(item: WhiteboardItem): RectBounds {
  return itemBounds(item);
}

const fontData = new Map<string, Promise<string | null>>();

/** A font file as a `data:` address, which is all a picture may load; null when it cannot be read. */
function fontAddress(url: string): Promise<string | null> {
  let data = fontData.get(url);
  if (!data) fontData.set(url, data = fetch(url).then(async response => {
    if (!response.ok && response.status) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length ? `data:font/woff2;base64,${base64(bytes)}` : null;
  }).catch(() => null));
  return data;
}

/** The page's styles for use inside an SVG, with the fonts in use now, so its lines break and lie as on the screen. */
async function collectDocumentCssText(): Promise<string> {
  const used = new Set([...document.fonts].filter(({ status }) => status === "loaded").map(({ family, weight, style, unicodeRange }) => [family.replace(/["']/g, ""), weight, style, unicodeRange].join("|")));
  const rules: (string | Promise<string>)[] = [];
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    try {
      for (const rule of Array.from(sheet.cssRules)) {
        if (!(rule instanceof CSSFontFaceRule)) { rules.push(rule.cssText); continue; }
        const of = (name: string, initial: string) => rule.style.getPropertyValue(name).trim() || initial;
        if (!used.has([of("font-family", "").replace(/["']/g, ""), of("font-weight", "normal"), of("font-style", "normal"), of("unicode-range", "U+0-10FFFF")].join("|"))) continue;
        const source = /url\("?([^")]+)"?\)/.exec(rule.style.getPropertyValue("src"))?.[1];
        if (source) rules.push(fontAddress(new URL(source, sheet.href ?? document.baseURI).href).then(data => data
          ? `@font-face{font-family:${of("font-family", "")};font-weight:${of("font-weight", "normal")};font-style:${of("font-style", "normal")};unicode-range:${of("unicode-range", "U+0-10FFFF")};src:url("${data}") format("woff2")}` : ""));
      }
    } catch { /* ignore cross-origin stylesheets */ }
  }
  return (await Promise.all(rules)).join("\n");
}

/**
 * Page content as a picture, under the same root and with the same inherited look as `like` has on the page. It is laid
 * out at the screen's own scale, where lines get the same heights as on the screen, so ink stays on what it was drawn on.
 */
async function contentPicture(content: Element, width: number, height: number, cssText: string, like: Element | null): Promise<ContentPicture> {
  const scale = window.devicePixelRatio || 1;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), foreign = document.createElementNS("http://www.w3.org/2000/svg", "foreignObject");
  // Rules for the theme and platform are written for the page's root.
  for (const { name, value } of Array.from(document.documentElement.attributes)) svg.setAttribute(name, value);
  svg.setAttribute("width", String(width * scale));
  svg.setAttribute("height", String(height * scale));
  svg.style.setProperty("background", "none", "important");
  foreign.setAttribute("width", "100%");
  foreign.setAttribute("height", "100%");
  const style = document.createElementNS("http://www.w3.org/1999/xhtml", "style"), holder = document.createElement("div");
  style.textContent = cssText;
  holder.setAttribute("style", document.querySelector(".wb-overlay")?.getAttribute("style") ?? "");
  holder.style.background = "none";
  holder.style.zoom = String(scale);
  if (like) {
    const look = getComputedStyle(like);
    for (const name of ["font-family", "font-size", "font-weight", "line-height", "letter-spacing", "color", "text-rendering", "white-space"]) holder.style.setProperty(name, look.getPropertyValue(name));
  }
  holder.append(content);
  foreign.append(style, holder);
  svg.append(foreign);
  return { img: await svgPicture(new XMLSerializer().serializeToString(svg)), width, height };
}

interface ContentPicture { img: HTMLImageElement; width: number; height: number }

/** An SVG with page content in it as a picture. From a `blob:` address it would keep the board from being exported. */
async function svgPicture(svg: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  try {
    await image.decode();
  } catch {
    // A board without its question must not be handed out as if it were complete.
    throw new Error("题目或文字没有画出来，请重试。");
  }
  return image;
}

/** Captures a whiteboard text annotation containing formulas into an Image for 2x export. */
async function rasterizeMathTextItem(item: WhiteboardTextItem, cssText: string, casing?: string): Promise<ContentPicture> {
  const host = document.createElement("div");
  Object.assign(host.style, {
    position: "fixed", left: "-99999px", top: "0", width: `${Math.max(80, item.width)}px`, padding: "4px 6px", boxSizing: "border-box",
    color: item.color, fontSize: `${item.fontSize}px`, lineHeight: "1.45", whiteSpace: "pre-wrap", wordBreak: "break-word",
    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
  });
  if (casing) host.setAttribute("style", `${host.getAttribute("style")}-webkit-text-stroke:${2 * CASING}px ${casing};paint-order:stroke fill;`);
  host.innerHTML = renderWhiteboardRichTextHtml(item.text);
  document.body.append(host);
  const width = Math.ceil(host.scrollWidth || item.width);
  const height = Math.ceil(host.scrollHeight || item.fontSize * 1.6);
  host.remove();
  host.style.position = "static";
  host.style.width = `${width}px`;
  return contentPicture(host, width, height, cssText, null);
}

/** Captures the formulas on a coordinate system, each where it stands on it. */
async function rasterizeAxesLabels(item: WhiteboardAxesItem, colors: FigureColors, cssText: string): Promise<ContentPicture | null> {
  const labels = axesLabels(item);
  if (!labels.length) return null;
  const { rows } = axesScene(item), sheet = document.createElement("div"), width = Math.ceil(item.width + 2 * LABEL_EDGE), height = Math.ceil(item.height + 2 * LABEL_EDGE);
  Object.assign(sheet.style, { position: "relative", width: `${width}px`, height: `${height}px` });
  for (const { latex, row, x, y, back } of labels) {
    const label = document.createElement("div");
    label.className = "wb-figure-label";
    Object.assign(label.style, { left: `${x + LABEL_EDGE}px`, top: `${y + LABEL_EDGE}px`, transform: `translate(${back[0] * 100}%, ${back[1] * 100}%)`, color: colors.hues[rows[row].row.hue].text, fontSize: `${LABEL_SIZE}px` });
    label.innerHTML = renderMath(latex, false);
    sheet.append(label);
  }
  return contentPicture(sheet, width, height, cssText, null);
}
/** Room for labels that reach past the edge of a coordinate system. */
const LABEL_EDGE = 80;

/** Captures the rendered question DOM element into an Image via SVG foreignObject (export-only rasterization). */
async function rasterizeQuestionElement(element: HTMLElement, cssText: string): Promise<ContentPicture> {
  const rect = element.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) throw new Error("题目还没有显示出来，请稍后重试。");

  const clone = element.cloneNode(true) as HTMLElement;
  // Remove whiteboard-only UI handles from the exported clone.
  clone.querySelectorAll(".wb-question-resize-handle, .wb-question-drag-bar, .wb-image-extract-btn").forEach(node => node.remove());

  // Inline blob/object images so SVG serialization stays self-contained.
  const origImgs = [...element.querySelectorAll("img")];
  const cloneImgs = [...clone.querySelectorAll("img")];
  for (let i = 0; i < Math.min(origImgs.length, cloneImgs.length); i++) {
    const srcImg = origImgs[i];
    if (!srcImg.complete || !srcImg.naturalWidth) continue;
    const chalk = srcImg.dataset.chalk === undefined ? null : chalkPicture(srcImg);
    if (chalk) {
      cloneImgs[i].setAttribute("src", chalk.toDataURL("image/png"));
      Object.assign(cloneImgs[i].style, { content: "", width: `${srcImg.offsetWidth}px`, height: `${srcImg.offsetHeight}px`, aspectRatio: "auto" });
      continue;
    }
    try {
      const c = document.createElement("canvas");
      c.width = srcImg.naturalWidth;
      c.height = srcImg.naturalHeight;
      c.getContext("2d")?.drawImage(srcImg, 0, 0);
      cloneImgs[i].setAttribute("src", c.toDataURL("image/png"));
    } catch { /* keep existing src */ }
  }

  const width = Math.ceil(element.scrollWidth || rect.width);
  const height = Math.ceil(element.scrollHeight || rect.height);
  clone.style.margin = "0";
  clone.style.transform = "none";
  clone.style.position = "static";
  clone.style.width = `${width}px`;

  return contentPicture(clone, width, height, cssText, element.parentElement);
}

/** The most pixels along a side and in all that a page is exported with. */
const EXPORT_SIDE = 8192, EXPORT_PIXELS = 40_000_000;

/** One page as a picture, with its size on the board. `width`, `height` and `viewport` are what the screen shows now. */
export async function exportWhiteboardPageToPng(params: {
  width: number;
  height: number;
  background: WhiteboardBackground;
  showGrid?: boolean;
  pattern?: WhiteboardPattern;
  viewport: WhiteboardViewport;
  items: readonly WhiteboardItem[];
  imageCache: ReadonlyMap<string, HTMLImageElement>;
  lightPictures?: readonly RectBounds[];
  letters?: readonly PlacedLetter[];
  questionElement?: HTMLElement | null;
  questionLayout?: { x: number; y: number; fontScale: number } | null;
}): Promise<{ png: ArrayBuffer; width: number; height: number }> {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建导出画布。");

  const surface = WHITEBOARD_SURFACES[params.background], colors = figureColors(params.background);
  const light = surface.isDark ? [...params.lightPictures ?? [], ...lightCanvasPictures(params.items, params.imageCache)] : [];
  const casingOf = (item: WhiteboardItem) => light.some(picture => rectsIntersect(picture, itemBounds(item))) ? surface.background : undefined;
  const needsCss = Boolean(params.questionElement && params.questionLayout) || params.items.some(item => item.kind === "text" && hasWhiteboardMath(item.text) || item.kind === "axes" && axesLabels(item).length > 0);
  const cssText = needsCss ? await collectDocumentCssText() : "";

  const layout = params.questionLayout;
  const question = params.questionElement && layout ? await rasterizeQuestionElement(params.questionElement, cssText) : null;

  // Pre-rasterize text annotations that contain LaTeX formulas so they are sharp in exports.
  const mathTextImages = new Map<string, ContentPicture>();
  for (const item of params.items) {
    if (item.kind === "text" && item.text.trim() && hasWhiteboardMath(item.text)) {
      mathTextImages.set(item.id, await rasterizeMathTextItem(item, cssText, casingOf(item)));
    }
  }

  const axesImages = new Map<string, ContentPicture>();
  for (const item of params.items) {
    const labels = item.kind === "axes" ? await rasterizeAxesLabels(item, colors, cssText) : null;
    if (labels) axesImages.set(item.id, labels);
  }

  // Text is measured as it is drawn: its lines wrap, which its bounds on the board do not count.
  const bounds = params.items.filter(item => item.kind !== "text" || item.text.trim()).map((item): RectBounds => {
    if (item.kind !== "text") return itemBounds(item);
    const drawn = mathTextImages.get(item.id);
    if (drawn) return { minX: item.x, minY: item.y, maxX: item.x + drawn.width, maxY: item.y + drawn.height };
    ctx.font = textFont(item);
    return { minX: item.x, minY: item.y, maxX: item.x + item.width, maxY: item.y + 8 + wrapTextLines(ctx, item.text, Math.max(40, item.width - 8)).length * item.fontSize * 1.45 };
  });
  for (const { x, y, w, h } of params.letters ?? []) bounds.push({ minX: x - w, minY: y - h, maxX: x + w, maxY: y + h });
  if (question && layout) bounds.push({ minX: layout.x, minY: layout.y, maxX: layout.x + question.width * layout.fontScale, maxY: layout.y + question.height * layout.fontScale });
  const { width, height, viewport } = exportFrame(params, params.viewport, bounds.length ? bounds.reduce(unionRects) : null);

  const scale = Math.min(2, EXPORT_SIDE / Math.max(width, height), Math.sqrt(EXPORT_PIXELS / (width * height)));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = surface.background;
  ctx.fillRect(0, 0, width, height);
  const resolvedPattern: WhiteboardPattern = params.pattern ?? (params.showGrid ? "grid" : "none");
  if (resolvedPattern !== "none") drawWhiteboardPattern(ctx, width, height, viewport, surface.gridColor, resolvedPattern);

  ctx.save();
  ctx.translate(viewport.x, viewport.y);
  ctx.scale(viewport.zoom, viewport.zoom);
  if (question && layout) ctx.drawImage(question.img, layout.x, layout.y, question.width * layout.fontScale, question.height * layout.fontScale);
  for (const item of params.items) {
    if (item.kind === "image") drawImageItem(ctx, item, params.imageCache, surface.isDark);
  }
  drawCasings(ctx, params.items, light, surface.background, item => !mathTextImages.has(item.id));
  for (const item of params.items) {
    drawBehind(ctx, item, colors);
    const labels = axesImages.get(item.id);
    if (labels && item.kind === "axes") ctx.drawImage(labels.img, item.x - LABEL_EDGE, item.y - LABEL_EDGE, labels.width, labels.height);
  }
  for (const item of params.items) {
    if (item.kind === "stroke" && item.tool !== "highlighter") drawStroke(ctx, item, undefined, surface.isDark);
    else if (item.kind === "shape") drawShape(ctx, item);
    else if (item.kind === "text") {
      const mathImg = mathTextImages.get(item.id);
      if (mathImg) ctx.drawImage(mathImg.img, item.x, item.y, mathImg.width, mathImg.height);
      else drawTextItem(ctx, item);
    }
  }
  drawLetters(ctx, params.items, params.letters ?? [], surface.background);
  for (const item of params.items) {
    if (item.kind === "stroke" && item.tool === "highlighter") drawStroke(ctx, item, undefined, surface.isDark);
  }
  ctx.restore();

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("生成板书图片失败。");
  return { png: await blob.arrayBuffer(), width, height };
}
