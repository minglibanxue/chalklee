import { readChalkLeeArchiveMetadata } from "@chalklee/format";
import type { ConversionTask } from "../../shared/conversion/tasks";
import { readWorkspaceDocument } from "../workspace/files";
import { sameWorkspaceDirectory } from "../../shared/workspace/paths";

/** History records a conversion, not whether its output still exists when the teacher clicks it. */
export async function conversionTaskDocument(task: ConversionTask, target: "source" | "result") {
  const candidates = target === "result" ? [task.result?.file, task.source, task.snapshot] : [task.source, task.snapshot];
  const tried = new Set<string>();
  for (const file of candidates) {
    if (!file || tried.has(file.path)) continue;
    tried.add(file.path);
    try {
      const bytes = await readWorkspaceDocument(task.workspaceRoot, file.path);
      if (file === task.result?.file) await readChalkLeeArchiveMetadata(bytes.data);
      return { ...file, size: bytes.size, modifiedAt: bytes.modifiedAt };
    } catch { /* A removed or unreadable result falls back to the original, including retained legacy sources. */ }
  }
  throw new Error(target === "result" ? "转换结果和原稿都已被删除、移走或无法读取。" : "原稿已被删除、移走或无法读取。");
}

/**
 * The ChalkLee a conversion that did not finish left behind, which deleting that conversion takes along. Only a document this
 * conversion made after its last finished run, still unfinished (it never stood in for the original): an earlier result,
 * pages already converted in parts, or a document the conversion was writing back into stay the teacher's.
 */
export async function unfinishedConversionDocument(task: ConversionTask): Promise<string | undefined> {
  const file = task.result?.file;
  if (!file || !sameWorkspaceDirectory(task.source.path, file.path)) return undefined;
  try {
    const { document } = await readChalkLeeArchiveMetadata((await readWorkspaceDocument(task.workspaceRoot, file.path)).data);
    const source = document.provenance?.sources.find(item => item.sha256?.toLowerCase() === task.sourceHash.toLowerCase());
    if (source?.coverage !== "partial") return undefined;
    const finished = task.attempts.filter(attempt => attempt.status === "completed" || attempt.status === "drafted").map(attempt => attempt.finishedAt);
    return Date.parse(document.metadata.createdAt) >= Math.max(task.createdAt, ...finished) ? file.path : undefined;
  } catch { return undefined; }
}
