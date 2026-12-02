import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { chalkLeeRedrawFields, chalkLeeRedrawIssues } from "@chalklee/format";
import type { FigureStep } from "../../shared/redraw/figureHistory";
import { FIGURE_SAID_MAX_LENGTH } from "../../shared/redraw/figureRedraw";
import { workspaceStorageDirectory } from "../workspace/storage";

/**
 * What was done to a document's pictures, kept by document id beside its versions in `.chalklee/history/<documentId>/`.
 * They stay with a document that is moved or renamed and go with its versions once it has been gone long enough.
 */
interface StoredStep extends Omit<FigureStep, "elsewhere"> {
  /** The document's workspace path at the time, as copies of a document share its id. */
  file: string;
}
interface StoredSteps { version: 1; imageId: string; steps: StoredStep[] }

const MAX_STEPS = 60;
const KINDS: readonly string[] = ["draw", "revise", "original"] satisfies FigureStep["kind"][];
const isName = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200;

/** A step with only what belongs in it, or nothing when something in it is not what it should be. */
function validStep(value: unknown): Omit<FigureStep, "elsewhere"> | null {
  const { id, assetId, at, kind, from, said, redraw, waits } = (value ?? {}) as FigureStep;
  const valid = isName(id) && isName(assetId) && Number.isFinite(at) && KINDS.includes(kind) && (from === null || isName(from))
    && (said === undefined || typeof said === "string" && said.length <= FIGURE_SAID_MAX_LENGTH)
    && (redraw === undefined || kind !== "original" && !chalkLeeRedrawIssues(redraw).length);
  if (!valid) return null;
  return {
    id, assetId, at, kind, from, ...(said === undefined ? {} : { said }),
    ...(redraw ? { redraw: chalkLeeRedrawFields(redraw), ...(waits === true ? { waits } : {}) } : {})
  };
}

const workspacePath = (root: string, filePath: string) => path.relative(root, filePath).split(path.sep).join("/");
const isWorkspacePath = (file: unknown): file is string => isName(file) && !path.isAbsolute(file) && !file.split("/").includes("..");

async function stepsFile(root: string, documentId: string, imageId: string, create: boolean): Promise<string> {
  const directory = await workspaceStorageDirectory(root, ["history", documentId, "redraws"], create);
  return path.join(directory, `${createHash("sha256").update(imageId).digest("hex").slice(0, 24)}.json`);
}

/** The steps in a file, none when there is no file. Anything else there is an error, so it is never written over. */
async function readStored(file: string): Promise<StoredStep[]> {
  let text: string;
  try { text = await readFile(file, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  const stored = JSON.parse(text) as StoredSteps;
  if (stored?.version !== 1 || !Array.isArray(stored.steps)) throw new Error("题图修改记录的格式不对。");
  return stored.steps.flatMap(value => {
    const step = validStep(value);
    return step && isWorkspacePath(value.file) ? [{ ...step, file: value.file }] : [];
  });
}

export async function readFigureSteps(root: string, filePath: string, documentId: string, imageId: string): Promise<FigureStep[]> {
  let steps: StoredStep[];
  try { steps = await readStored(await stepsFile(root, documentId, imageId, false)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  // Where a file is gone, this document was moved or renamed from there; where it is not, the other one is a copy.
  const here = workspacePath(root, filePath), copies = new Set<string>();
  for (const file of new Set(steps.map(step => step.file))) {
    if (file !== here && await lstat(path.join(root, file)).then(() => true, () => false)) copies.add(file);
  }
  return steps.map(({ file, ...step }) => copies.has(file) ? { ...step, elsewhere: true } : step);
}

/** The pictures of a document something was done to, so only those are read when it is opened. Files that cannot be read are left out. */
export async function figuresWithSteps(root: string, documentId: string): Promise<string[]> {
  let directory: string, names: string[];
  try {
    directory = await workspaceStorageDirectory(root, ["history", documentId, "redraws"], false);
    names = await readdir(directory);
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  const found = await Promise.all(names.filter(name => /^[0-9a-f]{24}\.json$/.test(name)).map(async name => {
    try {
      const { imageId } = JSON.parse(await readFile(path.join(directory, name), "utf8")) as StoredSteps;
      return isName(imageId) ? [imageId] : [];
    } catch { return []; }
  }));
  return found.flat();
}

const writing = new Map<string, Promise<void>>();

/** Adds one step after those already there. Several at once, also from copies of the document, all stay. */
export function addFigureStep(root: string, filePath: string, documentId: string, imageId: string, value: unknown): Promise<void> {
  const step = validStep(value);
  if (!step || !isName(imageId)) return Promise.reject(new Error("题图修改记录无效。"));
  const key = [root, documentId, imageId].join("\0");
  const added = (writing.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const file = await stepsFile(root, documentId, imageId, true), steps = await readStored(file);
    if (steps.some(({ id }) => id === step.id)) return;
    const stored: StoredSteps = { version: 1, imageId, steps: [...steps, { ...step, file: workspacePath(root, filePath) }].slice(-MAX_STEPS) };
    const temporary = `${file}.${randomUUID()}.next`;
    try {
      await writeFile(temporary, JSON.stringify(stored), { mode: 0o600, flag: "wx" });
      await rename(temporary, file);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  });
  writing.set(key, added);
  void added.catch(() => {}).finally(() => { if (writing.get(key) === added) writing.delete(key); });
  return added;
}
