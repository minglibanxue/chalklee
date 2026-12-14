import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/** Opens an MCP address for one run of a command-line tool, until disposed. */
export type OpenCliRun = (createMcp: () => McpServer) => { url: string; token: string; dispose(): void };

let host: OpenCliRun | undefined;

/** Set once the local server is up, by the app; requests to a command-line tool open their runs through it. */
export function setCliRunHost(open: OpenCliRun | undefined) {
  host = open;
}

export function openCliRun(createMcp: () => McpServer) {
  if (!host) throw new Error("ChalkLee 本地服务尚未就绪，请稍后再试。");
  return host(createMcp);
}
