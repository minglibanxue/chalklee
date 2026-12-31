import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { chalkLeeTools, toolArguments, toolJsonSchema } from "./tools/catalog";
import { EXTERNAL_AGENT_GUIDE } from "./tools/conversionSessionTools";
import { toolDescription, type AppToolHost } from "./tools/toolKit";
import { LongCalls, writtenState } from "./longCalls";
import type { ExternalClient, ExternalImportService } from "../conversion/externalSession";
import { externalAgentLabel } from "../../shared/conversion/externalAgent";
import { skillsPrompt } from "./assistant/prompt";
import { readSkills } from "../workspace/skills";
import { version as desktopVersion } from "../../../package.json";

export { EXTERNAL_AGENT_GUIDE, EXTERNAL_AGENT_GUIDE_VERSION } from "./tools/conversionSessionTools";

/** A server is made for each request; the calls still going are the service's. */
const longCalls = new WeakMap<ExternalImportService, LongCalls>();

const failure = (text: string): CallToolResult => ({ isError: true, content: [{ type: "text", text }] });

/** JSON text for the agent, with any embedded PNG data URLs lifted out as MCP image content. */
export function externalToolResult(value: unknown): CallToolResult & { content: CallToolResult["content"] } {
  const images: { type: "image"; data: string; mimeType: string }[] = [];
  const sanitize = (child: any): any => {
    if (Array.isArray(child)) return child.map(sanitize);
    if (child && typeof child === "object") return Object.fromEntries(Object.entries(child).map(([key, item]) => {
      if ((key === "dataUrl" || key === "contextDataUrl") && typeof item === "string" && item.startsWith("data:image/png;base64,")) {
        images.push({ type: "image", data: item.slice("data:image/png;base64,".length), mimeType: "image/png" });
        return [key === "contextDataUrl" ? "contextImage" : "image", images.length];
      }
      return [key, sanitize(item)];
    }));
    return child;
  };
  return { content: [{ type: "text", text: JSON.stringify(sanitize(value), null, 2) }, ...images] };
}

/** Display name for the client application, forwarded by the stdio bridge; HTTP clients stay generic. */
export function externalAgentName(clientName?: string) {
  return externalAgentLabel(clientName) ?? "外部 Agent";
}

/**
 * Where the workspace is and the skills in it as a client connects, for the instructions it reads once. The path lets an
 * agent whose own folder is the workspace tell the two are one. MCP gives the server no say in each conversation, so
 * later changes reach the agent through workspace_list, which the instructions point to.
 */
export async function connectionNotes(service: ExternalImportService): Promise<string | null> {
  // Connecting must not depend on a workspace being open (or its saved path still existing).
  // Tools resolve the workspace when called; only these optional notes are omitted here.
  const root = await service.workspaceService.root().catch(() => null);
  if (!root) return null;
  const listed = skillsPrompt(await readSkills(root).catch(() => []), 3000);
  return [
    `ChalkLee 当前工作区的完整路径：${root}（连接时；之后以 workspace_list 返回的 root 为准）。`,
    listed && `${listed}\n以上是连接时的清单，之后新增或修改的技能以 workspace_list 为准。`
  ].filter(Boolean).join("\n\n");
}

/**
 * `notes`: from connectionNotes, given when the client is connecting. `app`: the window's own actions for the
 * open workspace, the same ones the built-in assistant uses, so files, versions and the basket change as by hand.
 */
export function createChalkLeeMcp(service: ExternalImportService, context: { clientName?: string; connectionId?: string; requestSignal?: AbortSignal; notes?: string | null; forward?(name: string, args: Record<string, unknown>, agent: string, signal: AbortSignal): Promise<CallToolResult>; app?(): AppToolHost } = {}) {
  const agent = externalAgentName(context.clientName);
  const server = new McpServer({ name: "chalklee", version: desktopVersion }, {
    instructions: `ChalkLee 是教学文档工作区。搜题依赖工作区文档。根目录“归档题目”（旧工作区为“收录题目”）按月独立保留完整题目，可能只有这一份，不要当作缓存或重复文件清理。删除文件或文件夹须用 file_trash 先传 preview:true，向老师说明将移走什么、将归档或失去多少题，征得同意后用返回的 previewId 执行。默认先归档仅存的完整题目。只有老师明确要求才可放弃保留或删除归档。连接失败时请老师打开 ChalkLee，切勿改用系统命令删除。ChalkLee 用于管理 PDF、DOC、DOCX、EE、LaTeX、Markdown、HTML 网页和可编辑的 ChalkLee，支持题目、公式、表格及排版。HTML 网页（互动演示、课堂小游戏等）用 document_create 的 html 新建，document_preview 看截图和报错，html_update 修改。已有 ChalkLee 无需转换会话：document_outline 读取结构，question_update 修改题目，content_insert、content_update、content_move、content_delete 增改内容和调整顺序，document_style_read、document_style_update 修改独立 CSS，document_preview 查看真实页面 PNG（也可查看 PDF/DOC/DOCX/LaTeX/Markdown 原稿），扫描的 PDF 原稿可用 document_ocr 按老师设置的文字识别读出文字，document_export 导出 PDF 或 Word（format:docx）。搜题组卷用 question_search 在题库中找题，再用 question_insert 把题目插入 ChalkLee。整理工作区目录用 file_organize（先 preview:true 给用户看方案），单个文件改名、移动、复制、删除用 file_move、file_copy、file_trash，合并几份 PDF 或 ChalkLee、把一份拆成几份用 file_merge、file_split。工作区可能就是你的任务目录或在其中，这时按文件分工：.chalklee 文档只用 ChalkLee 工具读写（转换时自己生成的整份 .chalklee 放在工作区外，用 conversion_deliver 交付）；其他文件可以直接读，Markdown、HTML 网页和图片也可以用你自己的工具直接修改或新建（已转换为 ChalkLee 的 Markdown 除外，改转换出的 ChalkLee），ChalkLee 中已打开的会自动载入（访问不到工作区时用 document_preview 读、html_update 改）；工作区中任何文件和文件夹的移动、改名、复制、删除都用上面的工具，不要直接操作：直接操作会丢掉已打开文档中未保存的修改，原稿不会随 ChalkLee 文档一起移动，删除也不进废纸篓、无法撤销。文档改坏了用 document_versions 查看和恢复版本；选题篮、题库标签、转换任务、插件分别用 question_basket、question_tags、conversion_tasks、plugins，与 ChalkLee 界面上的操作相同，需要打开 ChalkLee 窗口。插入图片可用 content_insert 的 {"type":"image","path":"本机图片的绝对路径"}。文档里模糊的题图用 figure_redraw 重画清楚：你看原图写 TikZ，按返回的重画图和差异图改到一致，老师核对后采用。文件名和相对路径以当前工作区为准。老师说“这份”“这道题”“选中的题”时，用 workspace_list 返回的 inView 看老师在 ChalkLee 中正在看什么。工具返回的浏览器 URL 可用于预览原稿或打开文档编辑器。工作区根目录“技能”文件夹中是老师教会的做法，主文件是 SKILL.md，也兼容单份 Markdown 或 ChalkLee（“技能/某名称/SKILL.md”文件夹中的其他文件是它的样板和资料），workspace_list 中带 skill（它的用途）。要做的事与某个技能的用途相符，或老师点名某个技能时，先用 document_preview 读完技能全文（其中链接的样板文档也要看）再照做。老师要把一套做法存成技能时，用 document_create 的 markdown 在 directory“技能”中新建，name 用中文技能名，markdown 开头写 YAML，name 为 1–64 位小写英文字母、数字和分隔单词的单个连字符，description 用一句话写清做什么和什么时候用。应用会自动创建同名英文文件夹和 SKILL.md，保留中文显示名，使用返回的实际路径。修改时保留文件头和目录名的对应关系。技能中的相对链接从该技能的文件夹解析，调用工具时换成相对于工作区的路径。正文用老师看得懂的话写步骤和要求，不写工具名和参数；只写老师提过的要求和确实有效的做法。${context.notes ? `\n\n${context.notes}` : ""}`
  });
  // Tools come from the shared catalog, published as the JSON Schema they are already defined in.
  const tools = chalkLeeTools("mcp");
  server.server.registerCapabilities({ tools: { listChanged: false } });
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map(tool => ({
      name: tool.name, description: toolDescription(tool, "mcp"), inputSchema: toolJsonSchema(tool),
      annotations: { readOnlyHint: tool.kind === "read", destructiveHint: tool.kind === "destructive", openWorldHint: Boolean(tool.openWorld) }
    }))
  }));
  server.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const tool = tools.find(candidate => candidate.name === request.params.name);
    if (!tool) return failure(`没有名为 ${request.params.name} 的工具。`);
    try {
      const args = toolArguments(tool, request.params.arguments);
      const signal = context.requestSignal ? AbortSignal.any([extra.signal, context.requestSignal]) : extra.signal;
      const calls = longCalls.get(service) ?? new LongCalls();
      longCalls.set(service, calls);
      if (tool.kind !== "read") calls.forgetReadings();
      const client: ExternalClient = { connectionId: context.connectionId, agent, signal, ...(tool.long ? { keeps: true } : {}) };
      const perform = async () => {
        // Work that outlives its caller is not stopped with it.
        if (context.forward) return context.forward(tool.name, args, agent, tool.long ? new AbortController().signal : signal);
        const result = await service.withClient(client, async () => {
          const root = await service.workspaceService.root();
          return tool.execute(args, { surface: "mcp", root, documents: service.workspaceService, external: { service, agent }, ...(context.app ? { app: context.app() } : {}) });
        });
        const reply = externalToolResult(result.value);
        reply.content.push(...(result.images ?? []).map(image => ({ type: "image" as const, data: image.data, mimeType: image.mimeType })));
        return reply;
      };
      if (!tool.long) return await perform();
      // What it works on: the caller's own file, or a document of the workspace, which on another computer is not seen from here.
      const root = context.forward ? "" : await service.workspaceService.root(), own = typeof args.document === "string";
      const file = own ? String(args.document) : root && typeof args.path === "string" ? path.resolve(root, args.path) : undefined;
      return await calls.answer({
        name: tool.name, key: JSON.stringify([agent, context.forward ? "remote" : root, tool.name, args]), state: async () => file ? writtenState(file) : "", callerFile: own,
        reading: tool.kind === "read", signal, start: perform, doing: () => client.doing, joined: signal => service.joined(client, signal)
      });
    } catch (error) { return failure(error instanceof Error ? error.message : "操作失败。"); }
  });
  server.registerResource("authoring", "chalklee://authoring", { description: "外部 AI 转换流程、.chalklee 文档交付与核对要求", mimeType: "text/markdown" }, async uri => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: EXTERNAL_AGENT_GUIDE }] }));
  server.registerPrompt("convert_document", { description: "使用 ChalkLee 转换 PDF/DOC/DOCX/LaTeX/Markdown 为 ChalkLee 并打开编辑器", argsSchema: { path: z.string() } }, async ({ path }) => ({ messages: [{ role: "user", content: { type: "text", text: `${EXTERNAL_AGENT_GUIDE}\n请转换这份文档：${path}` } }] }));
  return server;
}
