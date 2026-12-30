import { assistantAttachmentRef, type AssistantAttachmentRef, type AssistantDocumentRef } from "../../../shared/agent/assistant";

/** File-only targets such as linking an answer sheet. */
export const WORKSPACE_FILE_DRAG_TYPE = "application/x-chalklee-workspace-file";

/** Files and folders dragged within the tree or into a conversation. */
export const WORKSPACE_ENTRY_DRAG_TYPE = "application/x-chalklee-workspace-entry";

export function writeWorkspaceEntryDrag(transfer: DataTransfer, entries: readonly AssistantAttachmentRef[]) {
  const refs = entries.map(({ path, name, kind }) => ({ path, name, kind }));
  transfer.setData(WORKSPACE_ENTRY_DRAG_TYPE, JSON.stringify(refs));
  const files = refs.filter(entry => entry.kind !== "directory");
  if (files.length) transfer.setData(WORKSPACE_FILE_DRAG_TYPE, JSON.stringify(files));
  transfer.effectAllowed = "copyMove";
}

export function readWorkspaceEntryDrag(transfer: DataTransfer): AssistantAttachmentRef[] {
  try {
    const value: unknown = JSON.parse(transfer.getData(WORKSPACE_ENTRY_DRAG_TYPE) || transfer.getData(WORKSPACE_FILE_DRAG_TYPE));
    return (Array.isArray(value) ? value : [value]).flatMap(item => assistantAttachmentRef(item) ?? []);
  } catch { return []; }
}

export function readWorkspaceFileDrag(transfer: DataTransfer): AssistantDocumentRef[] {
  return readWorkspaceEntryDrag(transfer).filter(entry => entry.kind !== "directory");
}
