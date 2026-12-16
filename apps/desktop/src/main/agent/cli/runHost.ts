import type { ImageContent } from "@earendil-works/pi-ai";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { AiCliProviderId } from "../../../shared/settings/aiProviders";
import type { LocalAgentRun } from "../localServer";
import { version as desktopVersion } from "../../../../package.json";

/** Opens an MCP address for one run of a command-line tool, until disposed. */
export type OpenCliRun = (createMcp: () => McpServer) => LocalAgentRun;

let host: OpenCliRun | undefined;

/** Set once the local server is up, by the app; requests to a command-line tool open their runs through it. */
export function setCliRunHost(open: OpenCliRun | undefined) {
  host = open;
}

export function openCliRun(createMcp: () => McpServer) {
  if (!host) throw new Error("ChalkLee 本地服务尚未就绪，请稍后再试。");
  return host(createMcp);
}

/** Doubao cannot take image prompt blocks, but does accept pictures in an MCP result. Only this run can fetch them. */
export function cliAttachments(provider: AiCliProviderId, pictures: readonly ImageContent[]) {
  return provider === "doubao-cli" && pictures.length ? { name: "view_attachments", pictures, sent: false } : undefined;
}
export type CliAttachments = ReturnType<typeof cliAttachments>;

/** Both conversation and conversion runs serve their own tools. Fetching the input is not a step of either task. */
export function createCliMcp(
  tools: Tool[], attachments: CliAttachments,
  call: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<CallToolResult>
) {
  const server = new McpServer({ name: "chalklee", version: desktopVersion });
  server.server.registerCapabilities({ tools: { listChanged: false } });
  if (attachments) tools.unshift({
    name: attachments.name, description: "按编号获取本次消息附带的全部图片。无需参数。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  });
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.server.setRequestHandler(CallToolRequestSchema, (request, extra): Promise<CallToolResult> | CallToolResult => {
    const { name, arguments: args } = request.params;
    if (attachments && name === attachments.name) {
      attachments.sent = true;
      return { content: attachments.pictures.flatMap(({ data, mimeType }, index) => [
        { type: "text" as const, text: `[图片 ${index + 1}]` }, { type: "image" as const, data, mimeType }
      ]) };
    }
    if (!tools.some(tool => tool.name === name)) return { isError: true, content: [{ type: "text", text: "本次请求没有这个工具。" }] };
    return call(name, args ?? {}, extra.signal);
  });
  return server;
}
