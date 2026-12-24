import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WhiteboardBlobResult, WhiteboardData, WhiteboardFigureGuides, WhiteboardItem, WhiteboardPage, WhiteboardQuestionLayout } from "../../shared/whiteboard/types";
import { DEFAULT_WHITEBOARD_QUESTION_LAYOUT, WHITEBOARD_GUIDE_LINES, WHITEBOARD_GUIDE_POINTS } from "../../shared/whiteboard/types";
import { workspaceStorageDirectory } from "./storage";

const BOARD_FILE = /^[a-f0-9]{24}\.json$/;
const BLOB_FILE = /^([a-f0-9]{64})\.(png|jpg|jpeg|webp|gif)$/;
const MAX_BLOB_BYTES = 15 * 1024 * 1024;
const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif"
};
const EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif"
};
const MAX_PAGES = 100;
const MAX_ITEMS_PER_PAGE = 5000;
const MAX_POINTS_PER_STROKE = 20000;

export function normalizeWhiteboardRelativePath(workspaceRoot: string, filePath: string): string {
  const rel = path.relative(path.resolve(workspaceRoot), path.resolve(filePath)).split(path.sep).join("/");
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("白板目标不在当前工作区内。");
  return rel;
}

export function whiteboardStorageKey(relativePath: string, documentId: string, questionId: string): string {
  return createHash("sha256").update(`${relativePath}\0${documentId}\0${questionId}`).digest("hex").slice(0, 24);
}

function finiteNumber(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(min, Math.min(max, numeric)) : fallback;
}

function sanitizeLayout(raw: unknown): WhiteboardQuestionLayout {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<WhiteboardQuestionLayout>;
  return {
    x: finiteNumber(input.x, DEFAULT_WHITEBOARD_QUESTION_LAYOUT.x, -20000, 20000),
    y: finiteNumber(input.y, DEFAULT_WHITEBOARD_QUESTION_LAYOUT.y, -20000, 20000),
    width: finiteNumber(input.width, DEFAULT_WHITEBOARD_QUESTION_LAYOUT.width, 360, 1400),
    fontScale: finiteNumber(input.fontScale, DEFAULT_WHITEBOARD_QUESTION_LAYOUT.fontScale, 0.7, 2)
  };
}

/** Shares of a picture's width and height; labels may reach a little past its edges. */
const shares = (value: unknown, count: number): number[] | null => {
  if (!Array.isArray(value)) return null;
  const numbers = value.slice(0, count);
  return numbers.length === count && numbers.every(share => typeof share === "number" && share >= -1 && share <= 2) ? numbers : null;
};

function sanitizeGuides(raw: unknown): WhiteboardFigureGuides | null {
  if (!raw || typeof raw !== "object") return null;
  const { points, lines } = raw as Record<string, unknown>;
  const guides: WhiteboardFigureGuides = { points: [], lines: [] };
  for (const point of Array.isArray(points) ? points.slice(0, WHITEBOARD_GUIDE_POINTS) : []) {
    const at = shares(point, 2);
    if (at) guides.points.push(point[2] === true ? [at[0], at[1], true] : [at[0], at[1]]);
  }
  for (const line of Array.isArray(lines) ? lines.slice(0, WHITEBOARD_GUIDE_LINES) : []) {
    const at = shares(line, 4);
    if (at) guides.lines.push(line[4] === true ? [at[0], at[1], at[2], at[3], true] : [at[0], at[1], at[2], at[3]]);
  }
  return guides.points.length || guides.lines.length ? guides : null;
}

function sanitizeItem(raw: unknown): WhiteboardItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const id = typeof item.id === "string" && item.id.trim() ? item.id.slice(0, 80) : null;
  if (!id) return null;

  if (item.kind === "stroke") {
    const tool = item.tool === "highlighter" ? "highlighter" : "pen";
    const color = typeof item.color === "string" && item.color.trim() ? item.color.slice(0, 40) : "#1c2024";
    const width = finiteNumber(item.width, tool === "highlighter" ? 18 : 3, 1, 80);
    if (!Array.isArray(item.points) || !item.points.length) return null;
    const points: Array<[number, number, number?]> = [];
    for (const point of item.points.slice(0, MAX_POINTS_PER_STROKE)) {
      if (!Array.isArray(point) || point.length < 2) continue;
      const x = Number(point[0]), y = Number(point[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const pressure = point.length >= 3 && Number.isFinite(Number(point[2])) ? Math.max(0, Math.min(1, Number(point[2]))) : undefined;
      points.push(pressure === undefined ? [x, y] : [x, y, pressure]);
    }
    if (!points.length) return null;
    return { id, kind: "stroke", tool, color, width, ...(item.dashed === true ? { dashed: true } : {}), points };
  }

  if (item.kind === "shape") {
    const shapeType = item.shapeType;
    if (shapeType !== "line" && shapeType !== "arrow" && shapeType !== "circle" && shapeType !== "ellipse" && shapeType !== "rect" && shapeType !== "triangle") return null;
    const color = typeof item.color === "string" && item.color.trim() ? item.color.slice(0, 40) : "#1c2024";
    const width = finiteNumber(item.width, 3, 1, 40);
    if (!Array.isArray(item.points) || item.points.length < 2) return null;
    const points: Array<[number, number]> = [];
    for (const point of item.points.slice(0, 6)) {
      if (!Array.isArray(point) || point.length < 2) continue;
      const x = Number(point[0]), y = Number(point[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) points.push([x, y]);
    }
    if (points.length < (shapeType === "triangle" ? 3 : 2)) return null;
    return { id, kind: "shape", shapeType, color, width, ...(item.dashed === true ? { dashed: true } : {}), points };
  }

  if (item.kind === "text") {
    const text = typeof item.text === "string" ? item.text.slice(0, 10000) : "";
    const color = typeof item.color === "string" && item.color.trim() ? item.color.slice(0, 40) : "#1c2024";
    return {
      id,
      kind: "text",
      x: finiteNumber(item.x, 0, -50000, 50000),
      y: finiteNumber(item.y, 0, -50000, 50000),
      width: finiteNumber(item.width, 240, 60, 2000),
      text,
      color,
      fontSize: finiteNumber(item.fontSize, 18, 12, 72)
    };
  }

  if (item.kind === "image") {
    const assetId = typeof item.assetId === "string" && item.assetId.trim() ? item.assetId.slice(0, 160) : null;
    if (!assetId) return null;
    const blobId = typeof item.blobId === "string" && BLOB_FILE.test(item.blobId) ? item.blobId : undefined;
    const sha256 = typeof item.sha256 === "string" && /^[a-f0-9]{64}$/i.test(item.sha256) ? item.sha256.toLowerCase() : undefined;
    const guides = sanitizeGuides(item.guides);
    return {
      id,
      kind: "image",
      x: finiteNumber(item.x, 0, -50000, 50000),
      y: finiteNumber(item.y, 0, -50000, 50000),
      width: finiteNumber(item.width, 280, 24, 4000),
      height: finiteNumber(item.height, 200, 24, 4000),
      assetId,
      ...(blobId ? { blobId } : {}),
      ...(sha256 ? { sha256 } : {}),
      ...(guides ? { guides } : {})
    };
  }

  return null;
}

function sanitizePage(raw: unknown, fallbackId: string): WhiteboardPage {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const id = typeof input.id === "string" && input.id.trim() ? input.id.slice(0, 80) : fallbackId;
  const items = Array.isArray(input.items)
    ? input.items.slice(0, MAX_ITEMS_PER_PAGE).map(sanitizeItem).filter((item): item is WhiteboardItem => item !== null)
    : [];
  const clearedBackup = Array.isArray(input.clearedBackup)
    ? input.clearedBackup.slice(0, MAX_ITEMS_PER_PAGE).map(sanitizeItem).filter((item): item is WhiteboardItem => item !== null)
    : undefined;
  return clearedBackup?.length ? { id, items, clearedBackup } : { id, items };
}

export function sanitizeWhiteboardData(raw: unknown, relativePath: string, documentId: string, questionId: string): WhiteboardData | null {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Record<string, unknown>;
  if (input.version !== 1) return null;
  const pagesRaw = Array.isArray(input.pages) && input.pages.length ? input.pages.slice(0, MAX_PAGES) : [{ id: "page_1", items: [] }];
  const pages = pagesRaw.map((page, index) => sanitizePage(page, `page_${index + 1}`));
  const activePageIndex = Math.max(0, Math.min(pages.length - 1, Math.floor(finiteNumber(input.activePageIndex, 0, 0, pages.length - 1))));
  return {
    version: 1,
    relativePath,
    documentId,
    questionId,
    updatedAt: finiteNumber(input.updatedAt, Date.now(), 0, Number.MAX_SAFE_INTEGER),
    questionLayout: sanitizeLayout(input.questionLayout),
    pages,
    activePageIndex
  };
}

async function existingWhiteboardDirectory(workspaceRoot: string): Promise<string | undefined> {
  try { return await workspaceStorageDirectory(workspaceRoot, ["whiteboard"], false); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}

async function fileExists(filePath: string): Promise<boolean> {
  try { return (await lstat(filePath)).isFile(); }
  catch { return false; }
}

async function writeAtomically(filePath: string, content: string): Promise<void> {
  const temporary = `${filePath}.${randomUUID()}.next`;
  await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
  await rename(temporary, filePath);
}

/**
 * Reads a question's whiteboard from `.chalklee/whiteboard/`.
 * Keyed by `(relativePath, documentId, questionId)` so byte-copied duplicates and slide copies stay isolated.
 * When `uniqueDocumentInWorkspace` is true (no other file in the workspace shares `documentId`), an orphaned
 * board whose previous relative path no longer exists on disk is adopted and migrated to the new path.
 */
export async function readQuestionWhiteboard(
  workspaceRoot: string,
  filePath: string,
  documentId: string,
  questionId: string,
  options: { uniqueDocumentInWorkspace?: boolean } = {}
): Promise<WhiteboardData | null> {
  const relativePath = normalizeWhiteboardRelativePath(workspaceRoot, filePath);
  const directory = await existingWhiteboardDirectory(workspaceRoot);
  if (!directory) return null;

  const exactFile = path.join(directory, `${whiteboardStorageKey(relativePath, documentId, questionId)}.json`);
  try {
    const parsed = JSON.parse(await readFile(exactFile, "utf8"));
    return sanitizeWhiteboardData(parsed, relativePath, documentId, questionId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }

  if (!options.uniqueDocumentInWorkspace) return null;

  // Adopt a single moved/renamed document's board only when its old relative path is gone from disk.
  const entries = await readdir(directory);
  let matched: { file: string; data: WhiteboardData } | null = null;
  for (const name of entries) {
    if (!BOARD_FILE.test(name)) continue;
    const candidatePath = path.join(directory, name);
    try {
      const parsed = JSON.parse(await readFile(candidatePath, "utf8")) as Partial<WhiteboardData>;
      if (parsed?.version !== 1 || parsed.documentId !== documentId || parsed.questionId !== questionId || typeof parsed.relativePath !== "string") continue;
      if (parsed.relativePath === relativePath) continue;
      const oldAbsPath = path.resolve(workspaceRoot, parsed.relativePath.split("/").join(path.sep));
      if (await fileExists(oldAbsPath)) continue;
      const sanitized = sanitizeWhiteboardData(parsed, relativePath, documentId, questionId);
      if (!sanitized) continue;
      if (!matched || sanitized.updatedAt > matched.data.updatedAt) matched = { file: candidatePath, data: sanitized };
    } catch { continue; }
  }

  if (!matched) return null;
  await writeAtomically(exactFile, JSON.stringify(matched.data));
  await unlink(matched.file).catch(() => undefined);
  return matched.data;
}

export async function writeQuestionWhiteboard(
  workspaceRoot: string,
  filePath: string,
  data: WhiteboardData
): Promise<WhiteboardData> {
  const relativePath = normalizeWhiteboardRelativePath(workspaceRoot, filePath);
  const directory = await workspaceStorageDirectory(workspaceRoot, ["whiteboard"], true);
  const sanitized = sanitizeWhiteboardData({ ...data, updatedAt: Date.now() }, relativePath, data.documentId, data.questionId);
  if (!sanitized) throw new Error("白板数据无效，无法保存。");
  const target = path.join(directory, `${whiteboardStorageKey(relativePath, sanitized.documentId, sanitized.questionId)}.json`);
  await writeAtomically(target, JSON.stringify(sanitized));
  return sanitized;
}

/**
 * Updates stored whiteboard paths when a file or folder is moved/renamed inside the workspace.
 * Leaves copied files untouched so duplicates start with isolated boards.
 */
export async function relocateQuestionWhiteboards(
  workspaceRoot: string,
  sourcePath: string,
  targetPath: string
): Promise<void> {
  const directory = await existingWhiteboardDirectory(workspaceRoot);
  if (!directory) return;
  const oldRel = normalizeWhiteboardRelativePath(workspaceRoot, sourcePath);
  const newRel = normalizeWhiteboardRelativePath(workspaceRoot, targetPath);
  if (oldRel === newRel) return;

  for (const name of await readdir(directory)) {
    if (!BOARD_FILE.test(name)) continue;
    const candidatePath = path.join(directory, name);
    try {
      const parsed = JSON.parse(await readFile(candidatePath, "utf8")) as Partial<WhiteboardData>;
      if (parsed?.version !== 1 || typeof parsed.relativePath !== "string" || typeof parsed.documentId !== "string" || typeof parsed.questionId !== "string") continue;
      const relocated = parsed.relativePath === oldRel
        ? newRel
        : parsed.relativePath.startsWith(`${oldRel}/`)
          ? `${newRel}${parsed.relativePath.slice(oldRel.length)}`
          : null;
      if (!relocated) continue;
      const sanitized = sanitizeWhiteboardData(parsed, relocated, parsed.documentId, parsed.questionId);
      if (!sanitized) continue;
      const nextPath = path.join(directory, `${whiteboardStorageKey(relocated, sanitized.documentId, sanitized.questionId)}.json`);
      await writeAtomically(nextPath, JSON.stringify(sanitized));
      if (nextPath !== candidatePath) await unlink(candidatePath).catch(() => undefined);
    } catch { continue; }
  }
}

export function safeWhiteboardExportName(title: string, questionNumber: string | undefined, format: "png" | "pdf"): string {
  const baseTitle = title.trim().replace(/\.chalklee$/i, "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/[. ]+$/g, "").slice(0, 80) || "未命名文档";
  const numberPart = questionNumber?.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "") ?? "";
  const label = numberPart ? `${baseTitle}-第${numberPart}题板书` : `${baseTitle}-板书`;
  return `${label}.${format}`;
}

/**
 * Stores a pasted whiteboard image under `.chalklee/whiteboard/blobs/<sha256>.<ext>` so
 * whiteboard JSON never embeds Base64 and identical images are deduplicated.
 */
export async function saveWhiteboardBlob(
  workspaceRoot: string,
  bytes: Uint8Array,
  mimeType: string
): Promise<WhiteboardBlobResult> {
  if (!bytes || bytes.byteLength < 8) throw new Error("粘贴的图片内容无效。");
  if (bytes.byteLength > MAX_BLOB_BYTES) throw new Error("粘贴的图片超过 15 MB 上限。");
  const normalizedMime = mimeType.toLowerCase().split(";")[0].trim();
  const ext = MIME_TO_EXT[normalizedMime] ?? "png";
  const resolvedMime = EXT_TO_MIME[ext] ?? "image/png";
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const blobId = `${sha256}.${ext}`;
  const directory = await workspaceStorageDirectory(workspaceRoot, ["whiteboard", "blobs"], true);
  const target = path.join(directory, blobId);
  if (!(await fileExists(target))) {
    const temporary = `${target}.${randomUUID()}.next`;
    await writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
    try {
      await rename(temporary, target);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      if (!(await fileExists(target))) throw error;
    }
  }
  return { blobId, sha256, mimeType: resolvedMime };
}

export async function readWhiteboardBlob(
  workspaceRoot: string,
  blobId: string
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  const match = BLOB_FILE.exec(blobId);
  if (!match) return null;
  let directory: string;
  try {
    directory = await workspaceStorageDirectory(workspaceRoot, ["whiteboard", "blobs"], false);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const target = path.join(directory, blobId);
  try {
    const buf = await readFile(target);
    return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), mimeType: EXT_TO_MIME[match[2]] ?? "image/png" };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
