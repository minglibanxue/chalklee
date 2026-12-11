import { lstat, open, opendir } from "node:fs/promises";
import path from "node:path";

/** Windows' shell cannot move a path this long or longer to the Recycle Bin. */
const WINDOWS_MAX_PATH = 260;
/** A folder is searched this far for the file that stops it, so a large one does not keep the teacher waiting. */
const PROBE_LIMIT = 500;

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Another program has the file open without letting it be written, as WPS and Word do with an open document. */
async function heldOpen(file: string) {
  try { await (await open(file, "r+")).close(); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EBUSY"; }
}

/**
 * Names why Windows refused to move an entry to the Recycle Bin, which it reports only as a failed operation:
 * the entry or a file in the folder open in another program, a path too long, or else the likely remaining causes.
 */
export async function explainTrashFailure(entryPath: string, isHeldOpen = heldOpen): Promise<string> {
  let probed = 0;
  const reason = (file: string, cause: string) => file === entryPath ? cause : `其中的《${path.basename(file)}》${cause}`;
  const check = async (file: string) => {
    if (file.length >= WINDOWS_MAX_PATH) return reason(file, "路径过长，改短文件夹或文件名称后再试。");
    probed++;
    return await isHeldOpen(file) ? reason(file, "正在其他程序中打开，关闭后再试。") : undefined;
  };
  const visit = async (directory: string): Promise<string | undefined> => {
    if (directory.length >= WINDOWS_MAX_PATH) return reason(directory, "路径过长，改短文件夹或文件名称后再试。");
    const entries = await opendir(directory).catch(() => undefined);
    if (!entries) return;
    for await (const entry of entries) {
      if (probed >= PROBE_LIMIT) return;
      const child = path.join(directory, entry.name);
      const found = entry.isDirectory() ? await visit(child) : entry.isFile() ? await check(child) : undefined;
      if (found) return found;
    }
  };
  const stats = await lstat(entryPath).catch(() => undefined);
  const found = stats?.isDirectory() ? await visit(entryPath) : stats?.isFile() ? await check(entryPath) : undefined;
  return found ?? "可能正被其他程序使用，或所在位置（如 U 盘、网络文件夹）不支持回收站。";
}

/**
 * Moves an entry to the system bin. On Windows a virus scan or the search index may hold a just-saved file for a
 * moment, so a refusal is tried again a few times; when it persists, the teacher is told what to do about it.
 * Nothing is deleted in any other way: an entry the bin refuses stays where it is.
 */
export function systemTrash(trashItem: (path: string) => Promise<void>, {
  platform = process.platform, retryDelays = [150, 400, 800], delay = wait, explain = explainTrashFailure
}: {
  platform?: NodeJS.Platform;
  retryDelays?: readonly number[];
  delay?: (ms: number) => Promise<void>;
  explain?: (entryPath: string) => Promise<string>;
} = {}) {
  return async (entryPath: string) => {
    if (platform !== "win32") return trashItem(entryPath);
    for (let attempt = 0; ; attempt++) {
      try { return await trashItem(entryPath); }
      catch (error) {
        if (attempt < retryDelays.length) { await delay(retryDelays[attempt]); continue; }
        console.warn("[workspace:trash]", entryPath, error);
        throw new Error(await explain(entryPath));
      }
    }
  };
}
