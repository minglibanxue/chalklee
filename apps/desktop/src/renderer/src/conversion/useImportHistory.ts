import { useEffect, useState } from "react";
import type { ChalkLeeDocument } from "@chalklee/format";
import { associateQuestionNotices } from "../../../shared/conversion/questionReview";
import type { ImportHistory } from "../../../shared/conversion/types";
import type { WorkspaceFileNode } from "../../../shared/contracts";

/** One source for the document summary and outline badges, scoped to this file. */
export function useImportHistory(file: WorkspaceFileNode | null, paused = false, paper?: ChalkLeeDocument) {
  const [state, setState] = useState<{ path: string; id?: string; history: ImportHistory | null; error: string } | null>(null);
  useEffect(() => {
    if (file?.extension !== "chalklee" || paused) return;
    let current = true;
    const load = async () => {
      if (!paper || !window.chalkLee.readOpenPaperImportRecord) return window.chalkLee.readImportHistory(file.path);
      const history = await window.chalkLee.readOpenPaperImportRecord(file.path, {
        documentId: paper.id, modifiedAt: file.modifiedAt, size: file.size, identity: file.identity
      });
      if (!history || !current) return null;
      return { ...history, record: { ...history.record, warnings: associateQuestionNotices(history.record.warnings, paper) } };
    };
    void load().then(history => {
      if (current) setState({ path: file.path, id: paper?.id, history, error: "" });
    }).catch(cause => {
      if (current) setState({ path: file.path, id: paper?.id, history: null, error: cause instanceof Error ? cause.message : "转换记录读取失败，请重试。" });
    });
    return () => { current = false; };
  }, [file?.path, file?.extension, file?.modifiedAt, file?.size, file?.identity, paused, paper]);
  return file?.extension === "chalklee" && state?.path === file.path && state.id === paper?.id ? state : null;
}
