import { randomUUID } from "node:crypto";
import path from "node:path";
import type { TagBackfillResult } from "../../shared/questionBank/taggingScope";
import { isTagGroup, tagsInGroup } from "../../shared/questionBank/tagTree";
import { questionPaperCourse } from "../../shared/questionBank/search";
import { saveTagEditLog, type TagEditLog } from "../agent/tools/questionTags";
import type { AgentWorkspaceService } from "../agent/workspace";
import type { ImportCredentials } from "../conversion/model";
import { suggestExistingQuestionTags, taggingVocabulary } from "../conversion/tagging";

/** Only papers that identify their subject are sent for classification. The editor revision guards each write. */
export async function backfillTags(root: string, course: string, ids: string[], papers: Array<{ file: string; ids: string[] }>,
  documents: AgentWorkspaceService, credentials: ImportCredentials, signal: AbortSignal): Promise<TagBackfillResult> {
  const targetGroups = async () => {
    const { shown } = await taggingVocabulary(root, course);
    return shown.find(group => group.name === course)?.children.filter(isTagGroup).filter(group => ids.includes(group.id)) ?? [];
  };
  const groups = await targetGroups();
  if (!groups.some(group => tagsInGroup(group).length)) throw new Error("请选择参与自动打标签的分类。");
  const log: TagEditLog = {
    kind: "backfill", id: "tagedit_" + randomUUID(), createdAt: Date.now(), by: "ChalkLee AI", lines: ["给已有题目补充" + course + "标签"],
    before: { groups: [], tags: [] }, after: null, documents: []
  };
  const result: TagBackfillResult = { tagged: 0, skippedPapers: 0, stopped: false };
  for (const paper of papers) {
    try {
      signal.throwIfAborted();
      const current = await documents.readCurrent(paper.file);
      const file = path.relative(root, current.path);
      const subject = questionPaperCourse(current.document, file);
      if (!subject) { result.skippedPapers++; continue; }
      if (subject.id !== course) continue;
      const matched = await suggestExistingQuestionTags(current.document, file, course, groups, new Set(paper.ids), credentials, signal);
      if (!matched?.size) continue;
      if (JSON.stringify(await targetGroups()) !== JSON.stringify(groups)) throw new Error("自动打标签的分类已更改，请重新开始。");
      signal.throwIfAborted();
      const saved = await documents.appendQuestionTags(current.path, current.revision, matched);
      if (!saved.changes.length) continue;
      log.documents.push({ path: file, changes: saved.changes });
      try {
        await saveTagEditLog(root, log);
      } catch {
        // The previous log still covers earlier papers. Do not leave a new edit outside that undo.
        const rollback = await documents.restoreTags(current.path, saved.changes);
        throw new Error(rollback.kept.length ? "撤销记录未能保存，之后改动过的标签已保留。" : "撤销记录未能保存，已恢复这份文档的标签。");
      }
      result.tagged += saved.changes.length;
      result.undoId = log.id;
    } catch (error) {
      if (signal.aborted) result.stopped = true;
      else result.problem = error instanceof Error ? error.message : "未能完成自动打标签";
      break;
    }
  }
  return result;
}
