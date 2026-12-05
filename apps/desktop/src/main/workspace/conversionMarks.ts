import { randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { canSkipConversion, isMarkdownKind, isOriginalKind } from "../../shared/document/kinds";
import type { WorkspaceFileNode } from "../../shared/contracts";
import { readWorkspaceSourceHash } from "../conversion/workspaceLinks";
import { workspaceStorageDirectory } from "./storage";

/**
 * Originals the teacher keeps for reading, such as a textbook, remembered by content so renaming or moving
 * them keeps the mark. Stored as `.chalklee/originals/no-conversion.json`; the size spares hashing other files.
 * A Markdown the teacher keeps editing changes with every edit, so it is remembered by its path in the workspace.
 */
type MarkedOriginal = { sha256: string; size: number };
type Marks = { originals: MarkedOriginal[]; notes: string[] };
const STORE = ["originals"];
const FILE = "no-conversion.json";

async function readMarks(root: string): Promise<Marks> {
  try {
    const file = path.join(await workspaceStorageDirectory(root, STORE, false), FILE);
    const value = JSON.parse(await readFile(file, "utf8")) as { originals?: unknown; notes?: unknown };
    return {
      originals: Array.isArray(value.originals) ? value.originals.filter((item): item is MarkedOriginal =>
        !!item && typeof item.sha256 === "string" && /^[\da-f]{64}$/.test(item.sha256) && Number.isInteger(item.size) && item.size >= 0) : [],
      notes: Array.isArray(value.notes) ? value.notes.filter((item): item is string => typeof item === "string" && !!item) : []
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { originals: [], notes: [] };
    throw error;
  }
}

const notePath = (root: string, file: string) => path.relative(root, file).split(path.sep).join("/");

/**
 * Marks or unmarks one original; `needed` false keeps it out of conversion counts and batches. A Markdown marked
 * opens straight into editing, without offering to convert it.
 */
export async function setOriginalConversionNeeded(root: string, file: { path: string; size: number }, needed: boolean): Promise<void> {
  const kind = path.extname(file.path).slice(1).toLowerCase();
  if (!isOriginalKind(kind) && !isMarkdownKind(kind)) throw new Error("只有 PDF、DOC、DOCX、LaTeX 原稿和 Markdown 需要转换。");
  if (!needed && isOriginalKind(kind) && !canSkipConversion(kind)) throw new Error("LaTeX 原稿是老师自己的源码，不提供“不需要转换”。");
  const marks = await readMarks(root);
  if (isMarkdownKind(kind)) {
    const relative = notePath(root, file.path);
    marks.notes = marks.notes.filter(note => note !== relative);
    if (!needed) marks.notes.push(relative);
  } else {
    const sha256 = await readWorkspaceSourceHash(file.path);
    marks.originals = marks.originals.filter(mark => mark.sha256 !== sha256);
    if (!needed) marks.originals.push({ sha256, size: file.size });
  }
  await writeMarks(root, marks);
}

async function writeMarks(root: string, marks: Marks): Promise<void> {
  const directory = await workspaceStorageDirectory(root, STORE, true), target = path.join(directory, FILE);
  const temporary = `${target}.${randomUUID()}.next`;
  await writeFile(temporary, JSON.stringify(marks.notes.length ? marks : { originals: marks.originals }), { mode: 0o600, flag: "wx" });
  await rename(temporary, target);
}

/** A Markdown kept as a note stays one when the teacher renames or moves it, or the folder it is in, inside the app. */
export async function relocateNoteMarks(root: string, from: string, to: string): Promise<void> {
  const marks = await readMarks(root);
  const source = notePath(root, from), target = notePath(root, to);
  if (!marks.notes.length || source === target) return;
  const notes = marks.notes.map(note => note === source ? target : note.startsWith(`${source}/`) ? target + note.slice(source.length) : note);
  if (notes.every((note, index) => note === marks.notes[index])) return;
  await writeMarks(root, { ...marks, notes: [...new Set(notes)] });
}

/** Sets `noConversion` on scanned originals whose content the teacher marked, and on marked Markdown. */
export async function markOriginalsNotNeedingConversion(root: string, files: WorkspaceFileNode[]): Promise<void> {
  const { originals: marks, notes } = await readMarks(root);
  if (notes.length) {
    const marked = new Set(notes);
    for (const file of files) if (isMarkdownKind(file.extension) && marked.has(notePath(root, file.path))) file.noConversion = true;
  }
  if (!marks.length) return;
  const sizes = new Set(marks.map(mark => mark.size)), hashes = new Set(marks.map(mark => mark.sha256));
  for (const file of files) {
    if (!isOriginalKind(file.extension) || !sizes.has(file.size)) continue;
    try { if (hashes.has(await readWorkspaceSourceHash(file.path))) file.noConversion = true; }
    catch { /* A file being written stays as it was. */ }
  }
}
