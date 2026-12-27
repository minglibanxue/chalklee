import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WhiteboardAxesItem, WhiteboardAxesRow, WhiteboardBlobResult, WhiteboardData, WhiteboardFigureGuides, WhiteboardItem, WhiteboardPage, WhiteboardPolygonForm, WhiteboardQuestionLayout, WhiteboardShapeKind, WhiteboardSolidKind } from "../../shared/whiteboard/types";
import { DEFAULT_WHITEBOARD_QUESTION_LAYOUT, WHITEBOARD_CURVE_MARKS, WHITEBOARD_GUIDE_LINES, WHITEBOARD_GUIDE_POINTS, WHITEBOARD_HUES } from "../../shared/whiteboard/types";
import { workspaceStorageDirectory } from "./storage";

const BOARD_FILE = /^[a-f0-9]{24}\.json$/;
const FIGURES_FILE = /^([a-f0-9]{24})\.figures\.json$/;
/** The files a question's board is kept in, by name. */
export const WHITEBOARD_FILE = /^[a-f0-9]{24}(?:\.figures)?\.json$/;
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
const MAX_AXES_ROWS = 40, MAX_LATEX = 600, MAX_LETTERS = 40, MAX_SPOTS = 60;
/** The fewest places each shape is given by, and how many of them count. */
const SHAPE_POINTS: Record<WhiteboardShapeKind, [least: number, most: number]> = { line: [2, 2], arrow: [2, 2], circle: [2, 2], ellipse: [2, 2], rect: [2, 2], triangle: [3, 3], polygon: [3, 12], sector: [3, 3], dot: [1, 1] };
const SOLID_POINTS: Record<WhiteboardSolidKind, number> = { box: 4, prism3: 4, pyramid3: 4, pyramid4: 4, frustum4: 5, cylinder: 3, cone: 3, frustum: 4, sphere: 2 };
const FORMS: readonly WhiteboardPolygonForm[] = ["right", "isosceles", "parallelogram", "rhombus", "trapezoid", "regular"];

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

const colorOf = (value: unknown) => typeof value === "string" && value.trim() ? value.slice(0, 40) : "#1c2024";
const namesOf = (value: unknown) => typeof value === "string" && value.trim() ? { names: value.trim().slice(0, 60) } : {};
/** Where letters were dragged to, close to their corners as the board keeps them. */
function lettersAtOf(value: unknown): { lettersAt?: Array<[number, number] | null> } {
  if (!Array.isArray(value)) return {};
  const lettersAt = value.slice(0, 40).map((place): [number, number] | null => Array.isArray(place) && place.length === 2 && place.every(Number.isFinite) && Math.hypot(place[0], place[1]) <= 100 ? [place[0], place[1]] : null);
  return lettersAt.some(Boolean) ? { lettersAt } : {};
}

function places(value: unknown, most: number): Array<[number, number]> {
  if (!Array.isArray(value)) return [];
  return value.slice(0, most).flatMap((place): Array<[number, number]> => {
    if (!Array.isArray(place) || place.length < 2) return [];
    const x = Number(place[0]), y = Number(place[1]);
    return Number.isFinite(x) && Number.isFinite(y) ? [[x, y]] : [];
  });
}

function sanitizeAxes(id: string, item: Record<string, unknown>): WhiteboardAxesItem | null {
  const [xMin, xMax, yMin, yMax] = [item.xMin, item.xMax, item.yMin, item.yMax].map(value => typeof value === "number" && Math.abs(value) <= 1e9 ? value : NaN);
  if (!(xMax - xMin > 1e-6) || !(yMax - yMin > 1e-6)) return null;
  const rows = (Array.isArray(item.rows) ? item.rows : []).slice(0, MAX_AXES_ROWS).flatMap((raw, i): WhiteboardAxesRow[] => {
    if (!raw || typeof raw !== "object" || typeof raw.latex !== "string") return [];
    const marks = WHITEBOARD_CURVE_MARKS.filter(mark => Array.isArray(raw.marks) && raw.marks.includes(mark)), spots = places(raw.spots, MAX_SPOTS);
    return [{
      id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 80) : `row_${i + 1}`, latex: raw.latex.slice(0, MAX_LATEX), hue: WHITEBOARD_HUES.find(hue => hue === raw.hue) ?? "blue",
      ...(marks.length ? { marks } : {}), ...(spots.length ? { spots } : {})
    }];
  });
  const params = Object.fromEntries(Object.entries(item.params && typeof item.params === "object" ? item.params : {}).filter(([name, value]) => name.length <= 24 && typeof value === "number" && Number.isFinite(value)).slice(0, MAX_LETTERS)) as Record<string, number>;
  const axisName = (key: "xName" | "yName") => typeof item[key] === "string" && item[key].trim() ? { [key]: item[key].trim().slice(0, 12) } : {};
  return {
    id, kind: "axes", ...(item.line === true ? { line: true } : {}),
    x: finiteNumber(item.x, 0, -50000, 50000), y: finiteNumber(item.y, 0, -50000, 50000), width: finiteNumber(item.width, 400, 40, 20000), height: finiteNumber(item.height, 400, 20, 20000),
    xMin, xMax, yMin, yMax, color: colorOf(item.color), grid: item.grid === true, numbers: item.numbers !== false, labels: item.labels !== false, ...(item.pi === true ? { pi: true } : {}),
    ...axisName("xName"), ...axisName("yName"), rows, params
  };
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
    const shapeType = item.shapeType as WhiteboardShapeKind;
    if (typeof shapeType !== "string" || !Object.hasOwn(SHAPE_POINTS, shapeType)) return null;
    const [least, most] = SHAPE_POINTS[shapeType], points = places(item.points, most);
    if (points.length < least) return null;
    const form = shapeType === "polygon" && FORMS.includes(item.form as WhiteboardPolygonForm) ? { form: item.form as WhiteboardPolygonForm } : {};
    return { id, kind: "shape", shapeType, color: colorOf(item.color), width: finiteNumber(item.width, 3, 1, 40), ...(item.dashed === true ? { dashed: true } : {}), points, ...form, ...namesOf(item.names), ...lettersAtOf(item.lettersAt) };
  }

  if (item.kind === "solid") {
    const solid = item.solid as WhiteboardSolidKind;
    if (typeof solid !== "string" || !Object.hasOwn(SOLID_POINTS, solid)) return null;
    const points = places(item.points, SOLID_POINTS[solid]);
    if (points.length < SOLID_POINTS[solid]) return null;
    return { id, kind: "solid", solid, color: colorOf(item.color), width: finiteNumber(item.width, 3, 1, 40), points, ...namesOf(item.names), ...lettersAtOf(item.lettersAt) };
  }

  if (item.kind === "axes") return sanitizeAxes(id, item);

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

/**
 * Coordinate systems, solids and the newer shapes stand in a second file beside the board's own. Versions up to 0.7.0 leave
 * out of a board what they do not know when they save it, and do not touch that file, so nothing is lost by using both.
 */
interface FiguresPage {
  id: string;
  /** Each with its place among all items of the page. */
  items: { at: number; item: unknown }[];
  clearedBackup?: { at: number; item: unknown }[];
  /** Letters at the corners of shapes that are in the board's own file. */
  names?: Record<string, string>;
  /** Where some of those were dragged to. */
  lettersAt?: Record<string, unknown>;
}
interface FiguresFile { version: 1; relativePath: string; documentId: string; questionId: string; pages: FiguresPage[] }

const figuresFileOf = (boardFile: string) => boardFile.replace(/\.json$/, ".figures.json");
const isNewer = (item: WhiteboardItem) => item.kind === "axes" || item.kind === "solid" || item.kind === "shape" && (item.shapeType === "polygon" || item.shapeType === "sector" || item.shapeType === "dot");

async function readFiguresFile(file: string): Promise<FiguresFile | null> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as FiguresFile;
    if (parsed?.version !== 1 || !Array.isArray(parsed.pages) || typeof parsed.relativePath !== "string" || typeof parsed.documentId !== "string" || typeof parsed.questionId !== "string") return null;
    const listed = (value: unknown) => Array.isArray(value) ? value.flatMap(entry => entry && typeof entry === "object" && entry.item ? [{ at: finiteNumber(entry.at, Number.MAX_SAFE_INTEGER, 0, Number.MAX_SAFE_INTEGER), item: entry.item as unknown }] : []) : [];
    return {
      ...parsed,
      pages: parsed.pages.flatMap((page): FiguresPage[] => page && typeof page.id === "string" ? [{ id: page.id, items: listed(page.items), clearedBackup: listed(page.clearedBackup), names: page.names && typeof page.names === "object" ? page.names : {}, lettersAt: page.lettersAt && typeof page.lettersAt === "object" ? page.lettersAt : {} }] : [])
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

function withFigures(data: WhiteboardData, figures: FiguresFile | null): WhiteboardData {
  if (!figures) return data;
  const into = (items: readonly WhiteboardItem[], more: FiguresPage["items"] = []) => {
    const all = [...items], known = new Set(items.map(({ id }) => id));
    for (const { at, item: raw } of [...more].sort((a, b) => a.at - b.at)) { const item = sanitizeItem(raw); if (item && !known.has(item.id)) { known.add(item.id); all.splice(Math.min(at, all.length), 0, item); } }
    return all.slice(0, MAX_ITEMS_PER_PAGE);
  };
  const pages = data.pages.map((page): WhiteboardPage => {
    const more = figures.pages.find(({ id }) => id === page.id);
    if (!more) return page;
    const named = (items: readonly WhiteboardItem[]) => items.map(item => item.kind === "shape" && typeof more.names?.[item.id] === "string" ? { ...item, ...namesOf(more.names[item.id]), ...lettersAtOf(more.lettersAt?.[item.id]) } : item), clearedBackup = into(named(page.clearedBackup ?? []), more.clearedBackup);
    return { id: page.id, items: into(named(page.items), more.items), ...(clearedBackup.length ? { clearedBackup } : {}) };
  });
  // An earlier version shows a page with nothing but such figures as a blank one, which may have been deleted there.
  for (const { id, items } of figures.pages) if (items.length && !data.pages.some(page => page.id === id) && pages.length < MAX_PAGES) { const kept = into([], items); if (kept.length) pages.push({ id, items: kept }); }
  return { ...data, pages };
}

/** Writes a board. What is only in the figures' file goes first, so that at no moment it is in neither. */
async function writeBoard(boardFile: string, data: WhiteboardData): Promise<void> {
  const figuresFile = figuresFileOf(boardFile), before = await readFiguresFile(figuresFile);
  const apart = (items: readonly WhiteboardItem[]) => items.flatMap((item, at) => isNewer(item) ? [{ at, item: item as unknown }] : []);
  const pages = data.pages.flatMap((page): FiguresPage[] => {
    // What a later version drew and this one cannot read stays in the file.
    const unread = (entries: FiguresPage["items"] = []) => entries.filter(({ item }) => !sanitizeItem(item)), was = before?.pages.find(({ id }) => id === page.id);
    const items = [...apart(page.items), ...unread(was?.items)], clearedBackup = [...apart(page.clearedBackup ?? []), ...unread(was?.clearedBackup)];
    const lettered = [...page.items, ...page.clearedBackup ?? []].flatMap(item => item.kind === "shape" && item.names && !isNewer(item) ? [item] : []), names = Object.fromEntries(lettered.map(({ id, names }) => [id, names!]));
    const lettersAt = Object.fromEntries(lettered.flatMap(item => item.lettersAt ? [[item.id, item.lettersAt]] : []));
    return items.length || clearedBackup.length || Object.keys(names).length ? [{ id: page.id, items, ...(clearedBackup.length ? { clearedBackup } : {}), ...(Object.keys(names).length ? { names } : {}), ...(Object.keys(lettersAt).length ? { lettersAt } : {}) }] : [];
  });
  const older = (items: readonly WhiteboardItem[]) => items.filter(item => !isNewer(item)).map(item => { if (item.kind !== "shape" || !item.names) return item; const { names: _, lettersAt: __, ...rest } = item; return rest; });
  const { relativePath, documentId, questionId } = data;
  if (pages.length) await writeAtomically(figuresFile, JSON.stringify({ version: 1, relativePath, documentId, questionId, pages } satisfies FiguresFile));
  await writeAtomically(boardFile, JSON.stringify({ ...data, pages: data.pages.map(({ id, items, clearedBackup }) => { const cleared = older(clearedBackup ?? []); return { id, items: older(items), ...(cleared.length ? { clearedBackup: cleared } : {}) }; }) }));
  if (!pages.length && before) await unlink(figuresFile).catch(() => undefined);
}

/** The figures of a board that an earlier version moved to a new path, which left their file behind. */
async function strayFigures(workspaceRoot: string, directory: string, boardFile: string, documentId: string, questionId: string): Promise<FiguresFile | null> {
  for (const name of await readdir(directory)) {
    const key = FIGURES_FILE.exec(name)?.[1], file = path.join(directory, name);
    if (!key || file === figuresFileOf(boardFile) || await fileExists(path.join(directory, `${key}.json`))) continue;
    const figures = await readFiguresFile(file).catch(() => null);
    if (figures?.documentId !== documentId || figures.questionId !== questionId || await fileExists(path.resolve(workspaceRoot, figures.relativePath.split("/").join(path.sep)))) continue;
    await rename(file, figuresFileOf(boardFile));
    return figures;
  }
  return null;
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
    const data = sanitizeWhiteboardData(JSON.parse(await readFile(exactFile, "utf8")), relativePath, documentId, questionId);
    return data && withFigures(data, await readFiguresFile(figuresFileOf(exactFile)) ?? await strayFigures(workspaceRoot, directory, exactFile, documentId, questionId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    // Saving may have been cut off between the two files.
    const figures = await readFiguresFile(figuresFileOf(exactFile)), empty = figures && sanitizeWhiteboardData({ version: 1 }, relativePath, documentId, questionId);
    if (empty) return withFigures(empty, figures);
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
  return moveBoard(matched.file, exactFile, matched.data);
}

/** Puts a board with its figures under a new name, and only then takes the old files away. */
async function moveBoard(from: string, to: string, data: WhiteboardData): Promise<WhiteboardData> {
  const figures = await readFiguresFile(figuresFileOf(from));
  // Copied as it is, as it may hold what this version cannot read.
  if (figures && from !== to) await writeAtomically(figuresFileOf(to), JSON.stringify({ ...figures, relativePath: data.relativePath }));
  await writeBoard(to, withFigures(data, figures));
  if (from !== to) for (const file of [from, figuresFileOf(from)]) await unlink(file).catch(() => undefined);
  return withFigures(data, figures);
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
  await writeBoard(target, sanitized);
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
      await moveBoard(candidatePath, nextPath, sanitized);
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
