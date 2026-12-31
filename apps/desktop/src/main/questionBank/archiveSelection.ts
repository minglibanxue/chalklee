import { keptQuestionTags, type KeptQuestions, type QuestionSnapshot, type QuestionTarget } from "../../shared/questionBank/search";
import type { AgentWorkspaceService } from "../agent/workspace";
import type { QuestionBankService } from "./service";
import { ARCHIVE_MAX_QUESTIONS, ARCHIVE_TARGET_BYTES } from "./archiveVolumes";

/** Verify every copy before the caller can move any of the selected documents to the trash. */
export async function archiveSelection(
  bank: Pick<QuestionBankService, "orphans" | "entry" | "snapshot" | "update" | "flush">,
  documents: Pick<AgentWorkspaceService, "keepQuestions">, paths: string[], explicit: boolean, targets?: QuestionTarget[]
): Promise<KeptQuestions> {
  if (targets && (!Array.isArray(targets) || !targets.length || targets.some(t => !paths.includes(t?.path) || !t.questionId))) {
    throw new Error("请重新选择要归档的题目。");
  }
  const { questions, ready, existing = [], skipped, mixed, archiveOnly } =
    await bank.orphans(paths, true, explicit ? { targets } : undefined);
  if (!ready || mixed || archiveOnly) throw new Error("请分开处理归档和其他文档。");
  if (!questions.length) return { kept: 0, existing: existing.length, locations: existing, skipped };
  const locations: NonNullable<KeptQuestions["locations"]> = [];
  const pathsWritten = new Map<string, { path: string; relativePath: string; documentTitle: string }>();
  const incoming: { snapshot: QuestionSnapshot; tags: string[] }[] = [];
  async function writeBatch() {
    const volumes = await documents.keepQuestions(incoming, file => bank.update(file));
    await bank.flush();
    let index = 0;
    for (const { path, relativePath, documentTitle, questionIds } of volumes) {
      pathsWritten.set(path, { path, relativePath, documentTitle });
      for (const id of questionIds) {
        const source = questions[locations.length], original = incoming[index++]?.snapshot;
        if (!source || !original) throw new Error("归档数量不符，请检查归档文档。");
        const copy = await bank.snapshot(path, id, true);
        if (source.archiveKey !== (await bank.entry(path, id))?.archiveKey) {
          throw new Error("未能核对归档中的完整题目，请检查归档文档。");
        }
        if (original.assets.some(asset => !copy.assets.some(other => other.sha256 === asset.sha256))) {
          throw new Error("未能核对归档中的图片。");
        }
        locations.push({ ...copy.location, stem: source.stem });
      }
    }
    if (index !== incoming.length) throw new Error("归档数量不符，请检查归档文档。");
    incoming.length = 0;
  }

  // Don't retain the pictures of an entire folder. Stop at a paper boundary, or within a paper
  // already too large for one volume. Keep each group and all of its pictures in a single snapshot.
  let bytes = 0, paperCount = 0, paperBytes = 0;
  for (const [i, item] of questions.entries()) {
    const snapshot = await bank.snapshot(item.path, item.questionId, true);
    if (snapshot.contentHash !== item.contentHash) throw new Error("原题已经变动，请重新选择。");
    incoming.push({ snapshot, tags: keptQuestionTags(item.tags, item.years, item.grades) });
    const size = snapshot.assets.reduce((sum, asset) => sum + asset.data.byteLength, 0);
    bytes += size;
    paperBytes += size;
    paperCount++;
    const finishedPaper = item.path !== questions[i + 1]?.path;
    if ((incoming.length >= 2 * ARCHIVE_MAX_QUESTIONS || bytes >= 2 * ARCHIVE_TARGET_BYTES) &&
        (finishedPaper || paperCount >= ARCHIVE_MAX_QUESTIONS || paperBytes >= ARCHIVE_TARGET_BYTES)) {
      await writeBatch();
      bytes = paperCount = paperBytes = 0;
    } else if (finishedPaper) {
      paperCount = paperBytes = 0;
    }
  }
  if (incoming.length) await writeBatch();
  if (locations.length !== questions.length) throw new Error("归档数量不符，请检查归档文档。");
  if (!explicit) {
    const remaining = await bank.orphans(paths, true);
    if (!remaining.ready || remaining.questions.length) throw new Error("未能确认全部题目已完整保留，请检查归档文档。");
  }
  const volumes = [...pathsWritten.values()];
  return { kept: locations.length, existing: existing.length, skipped, locations,
    ...(volumes.length === 1 ? volumes[0] : { relativePaths: volumes.map(volume => volume.relativePath) }) };
}
