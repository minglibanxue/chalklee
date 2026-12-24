import path from "node:path";
import type { ExternalImportService } from "../conversion/externalSession";
import { chalkLeeTools, toolArguments } from "./tools/catalog";
import type { AppToolHost, ToolOutput } from "./tools/toolKit";
import { discardTransfer, packTransfer, unpackTransfer, type Transfer } from "./remoteFiles";

// Only operations scoped to the selected folder. Adding a desktop tool does not publish it to paired devices.
const offered = new Set([
  "workspace_list", "workspace_search", "workspace_create_folder", "document_create", "document_outline",
  "document_questions", "question_update", "content_insert", "content_update", "content_delete", "content_move",
  "document_style_read", "document_style_update", "document_preview", "document_ocr", "html_update", "document_export",
  "document_show", "document_import", "file_move", "file_copy", "file_merge", "file_split", "file_trash", "file_organize",
  "question_search", "question_basket", "question_tags", "question_insert", "document_versions", "conversion_tasks",
  "conversion_guide", "conversion_open", "conversion_deliver", "figure_redraw"
]);

export interface RemoteToolRequest { name: string; args: Record<string, unknown>; agent: string; transfer?: Transfer }
interface Start { folder: string; document: string; plan?: string; source?: string }
interface Opened { source: string; start?: Start; sessionId: string }
export interface RemoteToolReply extends ToolOutput { original?: Transfer; draft?: Transfer }

export async function remoteTool(service: ExternalImportService, root: string, app: AppToolHost, request: RemoteToolRequest): Promise<RemoteToolReply> {
  const { name, agent, transfer } = request;
  const tool = chalkLeeTools("mcp").find(item => item.name === name);
  if (!tool || !offered.has(name)) throw new Error("远程工作区不支持这项操作。");
  const args = toolArguments(tool, request.args);
  if (name === "document_show" && args.browser) throw new Error("请在远程窗口打开文档。");
  // Path arguments referring to the agent's machine can never name a file on the host.
  if (name === "conversion_open") delete args.startIn;
  let staged: Awaited<ReturnType<typeof unpackTransfer>> | undefined;
  if (name === "conversion_deliver" || name === "document_import") {
    if (!transfer || (name === "document_import") !== (transfer.kind === "source")) throw new Error("请先传送本机文件。");
    staged = await unpackTransfer(transfer);
    args[name === "conversion_deliver" ? "document" : "sourcePath"] = staged.file;
  }
  try {
    const actor = typeof agent === "string" && agent.length <= 100 ? agent : "外部 AI 应用";
    const reply = await service.withClient({ agent: actor }, () => tool.execute(args, {
      surface: "mcp", root, app, documents: service.workspaceService, external: { service, agent: actor, remote: true }
    }));
    if (name === "workspace_list") return { ...reply, value: { ...reply.value as object, remote: true, note: "这是远程工作区，只通过 ChalkLee 工具读写，路径相对于远程工作区。" } };
    if (name !== "conversion_open") return reply;
    const opened = reply.value as Opened;
    try {
      const source = await service.workspaceService.info(opened.source);
      return { ...reply, original: await packTransfer(source.path, true), draft: opened.start ? await packTransfer(opened.start.folder) : undefined };
    } catch (error) {
      await service.stopSession(root, opened.sessionId);
      throw error;
    }
  } finally { if (staged) await discardTransfer(staged.folder); }
}

export async function forwardTool(call: (request: RemoteToolRequest) => Promise<RemoteToolReply>,
  name: string, args: Record<string, unknown>, agent: string, keep: (folder: string) => void) {
  const request: RemoteToolRequest = { name, args: { ...args }, agent };
  if (name === "conversion_deliver" || name === "document_import") {
    const key = name === "conversion_deliver" ? "document" : "sourcePath";
    request.transfer = await packTransfer(String(args[key]), name === "document_import");
    request.args[key] = "upload";
  }
  if (name === "conversion_open") delete request.args.startIn;
  const { value, images, original, draft } = await call(request);
  if (name === "conversion_open") {
    const opened = value as Opened;
    if (original?.kind !== "source" || opened.start && draft?.kind !== "folder") throw new Error("未收到原稿或底稿。");
    const parent = typeof args.startIn === "string" ? args.startIn : undefined;
    const source = await unpackTransfer(original, parent);
    keep(source.folder);
    opened.source = source.file;
    if (opened.start && draft) {
      const { folder } = await unpackTransfer(draft, parent);
      keep(folder);
      opened.start.folder = folder;
      opened.start.document = path.join(folder, "document.json");
      if (opened.start.plan) {
        opened.start.plan = path.join(folder, "plan.json");
        opened.start.source = path.join(folder, "source.txt");
      }
    }
  }
  return { value, images };
}
