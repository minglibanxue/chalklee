import { describe, expect, it } from "vitest";
import { normalizeAssistantSendRequest } from "../../../shared/agent/assistant";
import { readWorkspaceEntryDrag, readWorkspaceFileDrag, writeWorkspaceEntryDrag } from "./drag";

describe("workspace attachments", () => {
  it("keeps a folder as one attachment in a mixed drag, but never as a document", () => {
    const data = new Map<string, string>();
    const transfer = { setData: (type: string, value: string) => { data.set(type, value); }, getData: (type: string) => data.get(type) ?? "" } as DataTransfer;
    const folder = { path: "/workspace/数学", name: "数学", kind: "directory" as const };
    const file = { path: "/workspace/试卷.pdf", name: "试卷.pdf", kind: "pdf" as const };
    writeWorkspaceEntryDrag(transfer, [folder, file]);
    expect(readWorkspaceFileDrag(transfer)).toEqual([file]);
    const { context } = normalizeAssistantSendRequest({
      text: "找同类题", context: { activeDocument: folder, openDocuments: [folder, file], attachedFiles: readWorkspaceEntryDrag(transfer) }
    });
    expect(context.attachedFiles).toEqual([folder, file]);
    expect(context.activeDocument).toBeNull();
    expect(context.openDocuments).toEqual([file]);
  });

  it.each(["pdf", "docx", "md", "markdown"] as const)("carries %s from the tree through assistant request validation", kind => {
    const data = new Map<string, string>();
    const transfer = { setData: (type: string, value: string) => { data.set(type, value); }, getData: (type: string) => data.get(type) ?? "" } as DataTransfer;
    const file = { path: `/workspace/paper.${kind}`, name: `paper.${kind}`, kind };
    writeWorkspaceEntryDrag(transfer, [file]);
    expect(readWorkspaceFileDrag(transfer)).toEqual([file]);
    const request = normalizeAssistantSendRequest({ text: "查看原稿", context: { activeDocument: file, openDocuments: [file], attachedFiles: readWorkspaceFileDrag(transfer) } });
    expect(request.context.activeDocument).toMatchObject(file);
    expect(request.context.openDocuments).toEqual([file]);
    expect(request.context.attachedFiles).toEqual([file]);
  });
});
