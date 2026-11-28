import type {
  WhiteboardBackground,
  WhiteboardImageItem,
  WhiteboardItem,
  WhiteboardShapeItem,
  WhiteboardStrokeItem,
  WhiteboardTextItem
} from "../../../shared/whiteboard/types";
import { buildStrokeOutline, itemBounds, unionBounds, type RectBounds } from "./geometry";
import { WHITEBOARD_SURFACES } from "./palette";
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

export interface RenderWhiteboardOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  background: WhiteboardBackground;
  showGrid: boolean;
  viewport: WhiteboardViewport;
  items: readonly WhiteboardItem[];
  activeStroke?: WhiteboardStrokeItem | null;
  previewShape?: WhiteboardShapeItem | null;
  laserPoints?: readonly LaserTrailPoint[];
  now?: number;
  selectedIds?: ReadonlySet<string>;
  marquee?: RectBounds | null;
  imageCache: ReadonlyMap<string, HTMLImageElement>;
  editingTextId?: string | null;
  /** When true, text items are rendered by the DOM KaTeX overlay instead of Canvas. */
  skipCanvasText?: boolean;
  /** Skip drawing selection boxes/handles/laser when exporting clean board images. */
  exportMode?: boolean;
}

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: WhiteboardStrokeItem): void {
  if (!stroke.points.length) return;
  ctx.save();
  if (stroke.tool === "highlighter") {
    ctx.globalAlpha = 0.34;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(stroke.points[0][0], stroke.points[0][1]);
    for (let i = 1; i < stroke.points.length; i++) ctx.lineTo(stroke.points[i][0], stroke.points[i][1]);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (stroke.dashed) {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash([Math.max(7, stroke.width * 2.8), Math.max(6, stroke.width * 2.2)]);
    ctx.beginPath();
    ctx.moveTo(stroke.points[0][0], stroke.points[0][1]);
    if (stroke.points.length === 1) {
      ctx.lineTo(stroke.points[0][0] + 0.1, stroke.points[0][1] + 0.1);
    } else if (stroke.points.length === 2) {
      ctx.lineTo(stroke.points[1][0], stroke.points[1][1]);
    } else {
      for (let i = 1; i < stroke.points.length - 1; i++) {
        const mx = (stroke.points[i][0] + stroke.points[i + 1][0]) / 2;
        const my = (stroke.points[i][1] + stroke.points[i + 1][1]) / 2;
        ctx.quadraticCurveTo(stroke.points[i][0], stroke.points[i][1], mx, my);
      }
      const last = stroke.points[stroke.points.length - 1];
      ctx.lineTo(last[0], last[1]);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  const outline = buildStrokeOutline(stroke.points, stroke.width);
  if (!outline.length) { ctx.restore(); return; }
  ctx.fillStyle = stroke.color;
  ctx.beginPath();
  ctx.moveTo(outline[0][0], outline[0][1]);
  for (let i = 1; i < outline.length; i++) ctx.lineTo(outline[i][0], outline[i][1]);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawShape(ctx: CanvasRenderingContext2D, shape: WhiteboardShapeItem, forceDashed = false): void {
  if (shape.points.length < 2) return;
  const isDashed = Boolean(shape.dashed || forceDashed);
  ctx.save();
  ctx.strokeStyle = shape.color;
  ctx.lineWidth = shape.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (isDashed) ctx.setLineDash([Math.max(7, shape.width * 2.8), Math.max(6, shape.width * 2.2)]);
  ctx.beginPath();
  if (shape.shapeType === "line" || shape.shapeType === "arrow") {
    const [a, b] = shape.points;
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  } else if (shape.shapeType === "rect") {
    const [a, b] = shape.points;
    ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  } else if (shape.shapeType === "triangle" && shape.points.length >= 3) {
    const [a, b, c] = shape.points;
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(c[0], c[1]);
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

export function drawTextItem(ctx: CanvasRenderingContext2D, item: WhiteboardTextItem): void {
  if (!item.text.trim()) return;
  ctx.save();
  ctx.fillStyle = item.color;
  ctx.font = `${item.fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textBaseline = "top";
  const lineHeight = item.fontSize * 1.45;
  const lines = wrapTextLines(ctx, item.text, Math.max(40, item.width - 8));
  lines.forEach((line, index) => {
    ctx.fillText(line, item.x + 4, item.y + 4 + index * lineHeight);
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
  const img = imageCache.get(item.assetId);
  // Light paper backing keeps black-ink math diagrams readable even on dark chalkboard.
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

export function drawWhiteboardGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  viewport: WhiteboardViewport,
  gridColor: string
): void {
  const stepWorld = 32;
  const stepScreen = stepWorld * viewport.zoom;
  if (stepScreen < 8) return;
  const startX = ((viewport.x % stepScreen) + stepScreen) % stepScreen;
  const startY = ((viewport.y % stepScreen) + stepScreen) % stepScreen;
  ctx.save();
  ctx.strokeStyle = gridColor;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (let x = startX; x < width; x += stepScreen) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = startY; y < height; y += stepScreen) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.restore();
}

export function renderWhiteboardCanvas(options: RenderWhiteboardOptions): void {
  const {
    ctx, width, height, dpr, background, showGrid, viewport, items,
    activeStroke, previewShape, laserPoints, now = Date.now(),
    selectedIds, marquee, imageCache, editingTextId, skipCanvasText, exportMode
  } = options;
  const surface = WHITEBOARD_SURFACES[background];

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (exportMode) {
    ctx.fillStyle = surface.background;
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.clearRect(0, 0, width, height);
  }

  if (showGrid) drawWhiteboardGrid(ctx, width, height, viewport, surface.gridColor);

  ctx.save();
  ctx.translate(viewport.x, viewport.y);
  ctx.scale(viewport.zoom, viewport.zoom);

  // Images sit behind ink so teachers can annotate directly on extracted diagrams.
  for (const item of items) {
    if (item.kind === "image") drawImageItem(ctx, item, imageCache, surface.isDark);
  }
  for (const item of items) {
    if (item.kind === "stroke") drawStroke(ctx, item);
    else if (item.kind === "shape") drawShape(ctx, item);
    else if (item.kind === "text" && !skipCanvasText && (exportMode || item.id !== editingTextId)) drawTextItem(ctx, item);
  }

  if (previewShape) drawShape(ctx, previewShape, false);
  else if (activeStroke) drawStroke(ctx, activeStroke);

  // Laser pointer trail fades out over ~1 second.
  if (!exportMode && laserPoints && laserPoints.length >= 2) {
    for (let i = 1; i < laserPoints.length; i++) {
      const prev = laserPoints[i - 1], curr = laserPoints[i];
      const age = now - curr.time;
      if (age > 950) continue;
      const alpha = Math.max(0, 1 - age / 950);
      ctx.save();
      ctx.strokeStyle = `rgba(229, 72, 77, ${alpha * 0.88})`;
      ctx.lineWidth = (3 + alpha * 4) / viewport.zoom;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
      ctx.stroke();
      ctx.restore();
    }
    const tip = laserPoints[laserPoints.length - 1];
    const tipAge = now - tip.time;
    if (tipAge < 950) {
      const alpha = Math.max(0, 1 - tipAge / 950);
      ctx.save();
      ctx.fillStyle = `rgba(229, 72, 77, ${alpha})`;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 5 / viewport.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Selection box + 4 corner scale handles.
  if (!exportMode && selectedIds && selectedIds.size > 0) {
    const selectedItems = items.filter(item => selectedIds.has(item.id));
    const bounds = unionBounds(selectedItems);
    if (bounds) {
      const pad = 6 / viewport.zoom;
      const x = bounds.minX - pad, y = bounds.minY - pad;
      const w = bounds.maxX - bounds.minX + pad * 2;
      const h = bounds.maxY - bounds.minY + pad * 2;
      ctx.save();
      ctx.strokeStyle = "#3574f0";
      ctx.lineWidth = 1.25 / viewport.zoom;
      ctx.strokeRect(x, y, w, h);
      const handleSize = 8 / viewport.zoom;
      const corners: Array<[number, number]> = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
      ctx.fillStyle = "#ffffff";
      for (const [cx, cy] of corners) {
        ctx.fillRect(cx - handleSize / 2, cy - handleSize / 2, handleSize, handleSize);
        ctx.strokeRect(cx - handleSize / 2, cy - handleSize / 2, handleSize, handleSize);
      }
      ctx.restore();
    }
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
  ctx.restore();
}

export function selectionBoundsForIds(items: readonly WhiteboardItem[], selectedIds: ReadonlySet<string>): RectBounds | null {
  if (!selectedIds.size) return null;
  const matched = items.filter(item => selectedIds.has(item.id));
  return matched.length ? unionBounds(matched) : null;
}

export function itemBoundsForSelection(item: WhiteboardItem): RectBounds {
  return itemBounds(item);
}

function collectDocumentCssText(): string {
  let cssText = "";
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) cssText += `${rule.cssText}\n`;
    } catch { /* ignore cross-origin stylesheets */ }
  }
  return cssText;
}

/** Captures a whiteboard text annotation containing KaTeX formulas into an Image for 2x export. */
async function rasterizeMathTextItem(item: WhiteboardTextItem, cssText: string): Promise<{ img: HTMLImageElement; width: number; height: number } | null> {
  const host = document.createElement("div");
  host.style.position = "fixed";
  host.style.left = "-99999px";
  host.style.top = "0";
  host.style.width = `${Math.max(80, item.width)}px`;
  host.style.padding = "4px 6px";
  host.style.boxSizing = "border-box";
  host.style.color = item.color;
  host.style.fontSize = `${item.fontSize}px`;
  host.style.lineHeight = "1.45";
  host.style.whiteSpace = "pre-wrap";
  host.style.wordBreak = "break-word";
  host.style.fontFamily = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
  host.innerHTML = renderWhiteboardRichTextHtml(item.text);
  document.body.append(host);
  const width = Math.ceil(host.scrollWidth || item.width);
  const height = Math.ceil(host.scrollHeight || item.fontSize * 1.6);
  const inner = host.innerHTML;
  host.remove();

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;padding:4px 6px;box-sizing:border-box;color:${item.color};font-size:${item.fontSize}px;line-height:1.45;white-space:pre-wrap;word-break:break-word;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;"><style>${cssText}</style>${inner}</div></foreignObject></svg>`;
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
    return { img, width, height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Captures the rendered question DOM element into an Image via SVG foreignObject (export-only rasterization). */
async function rasterizeQuestionElement(element: HTMLElement, cssText: string): Promise<HTMLImageElement | null> {
  const rect = element.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;

  const clone = element.cloneNode(true) as HTMLElement;
  // Remove whiteboard-only UI handles from the exported clone.
  clone.querySelectorAll(".wb-question-resize-handle, .wb-question-drag-bar, .wb-image-extract-btn").forEach(node => node.remove());

  // Inline blob/object images so SVG serialization stays self-contained.
  const origImgs = [...element.querySelectorAll("img")];
  const cloneImgs = [...clone.querySelectorAll("img")];
  for (let i = 0; i < Math.min(origImgs.length, cloneImgs.length); i++) {
    const srcImg = origImgs[i];
    if (!srcImg.complete || !srcImg.naturalWidth) continue;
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

  const xhtml = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml"><style>${cssText}</style>${xhtml}</div></foreignObject></svg>`;
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
    return img;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportWhiteboardPageToPng(params: {
  width: number;
  height: number;
  background: WhiteboardBackground;
  showGrid: boolean;
  viewport: WhiteboardViewport;
  items: readonly WhiteboardItem[];
  imageCache: ReadonlyMap<string, HTMLImageElement>;
  questionElement?: HTMLElement | null;
  questionLayout?: { x: number; y: number; fontScale: number } | null;
}): Promise<ArrayBuffer> {
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(params.width * scale);
  canvas.height = Math.round(params.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建导出画布。");

  const surface = WHITEBOARD_SURFACES[params.background];
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = surface.background;
  ctx.fillRect(0, 0, params.width, params.height);
  if (params.showGrid) drawWhiteboardGrid(ctx, params.width, params.height, params.viewport, surface.gridColor);

  const needsCss = Boolean(params.questionElement && params.questionLayout) || params.items.some(item => item.kind === "text" && hasWhiteboardMath(item.text));
  const cssText = needsCss ? collectDocumentCssText() : "";

  // Draw question layer first (only on page 1 when provided).
  if (params.questionElement && params.questionLayout) {
    const qImg = await rasterizeQuestionElement(params.questionElement, cssText);
    if (qImg) {
      ctx.save();
      ctx.translate(params.viewport.x, params.viewport.y);
      ctx.scale(params.viewport.zoom, params.viewport.zoom);
      ctx.drawImage(
        qImg,
        params.questionLayout.x,
        params.questionLayout.y,
        qImg.width * params.questionLayout.fontScale,
        qImg.height * params.questionLayout.fontScale
      );
      ctx.restore();
    }
  }

  // Pre-rasterize text annotations that contain LaTeX formulas so KaTeX renders sharply in exports.
  const mathTextImages = new Map<string, { img: HTMLImageElement; width: number; height: number }>();
  for (const item of params.items) {
    if (item.kind === "text" && item.text.trim() && hasWhiteboardMath(item.text)) {
      const rendered = await rasterizeMathTextItem(item, cssText);
      if (rendered) mathTextImages.set(item.id, rendered);
    }
  }

  // Draw whiteboard items on top without clearing background/question.
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.translate(params.viewport.x, params.viewport.y);
  ctx.scale(params.viewport.zoom, params.viewport.zoom);
  for (const item of params.items) {
    if (item.kind === "image") drawImageItem(ctx, item, params.imageCache, surface.isDark);
  }
  for (const item of params.items) {
    if (item.kind === "stroke") drawStroke(ctx, item);
    else if (item.kind === "shape") drawShape(ctx, item);
    else if (item.kind === "text") {
      const mathImg = mathTextImages.get(item.id);
      if (mathImg) ctx.drawImage(mathImg.img, item.x, item.y, mathImg.width, mathImg.height);
      else drawTextItem(ctx, item);
    }
  }
  ctx.restore();

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("生成板书图片失败。");
  return blob.arrayBuffer();
}
