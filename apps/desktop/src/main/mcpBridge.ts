import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { Client as McpClient } from "@modelcontextprotocol/sdk/client/index.js";
import type { CallToolResult, Prompt, Resource, Tool } from "@modelcontextprotocol/sdk/types.js";
import { version as desktopVersion } from "../../package.json";
import { bridgeHostApp, informativeClientName } from "./agent/mcpBridgeClient";
import { decodeConnectionPath, defaultBridgeDataDirectory } from "./agent/mcpConnectionFile";
import {
  BridgeLink, ChalkLeeNotRunning, bridgeLaunchTarget, errorCode, readBridgeCatalog, writeBridgeCatalog,
  type BridgeCatalog, type BridgeConnection
} from "./agent/mcpBridgeLink";
import { mcpLoopbackFetch } from "./agent/mcpLoopbackFetch";
import { LogFile, redactLogText } from "./diagnostics/log";
import { EXTERNAL_CONNECTION_HEARTBEAT_MS } from "../shared/conversion/tasks";

const argument = process.argv.indexOf("--connection");
const defaultDirectory = defaultBridgeDataDirectory();
const explicitConnection = argument >= 0 ? decodeConnectionPath(process.argv[argument + 1]) : undefined;
const connectionPath = explicitConnection || path.join(defaultDirectory, "agent-connection.json");
const catalogPath = path.join(path.dirname(connectionPath), "mcp-catalog.json");

let stage = "读取连接文件";
/** Every token read from the connection file; ChalkLee writes a new one on each launch. */
const tokens = new Set<string>();
const hideTokens = (text: string) => [...tokens].reduce((result, token) => result.replaceAll(token, "***"), text);
// Keep this separate from the desktop's log so the two processes do not
// share a file rotation. stdout belongs exclusively to MCP.
const logDirectory = process.platform === "darwin" ? path.join(os.homedir(), "Library", "Logs", "ChalkLee") : path.join(path.dirname(connectionPath), "logs");
const log = new LogFile({ directory: logDirectory, home: os.homedir(), basename: "mcp-bridge" });
const connectionId = randomUUID();
const record = (level: "info" | "warn" | "error", message: string) => {
  log.write(level, `[mcp-bridge:${connectionId.slice(0, 8)}] ${hideTokens(message)}`);
};
const messageOf = (error: unknown) => error instanceof Error ? error.message : "未知错误";
/** HTTP errors arrive as the server's JSON body; use its sentence instead of the transport wrapper. */
const serverSentence = (error: unknown) => messageOf(error).match(/"error"\s*:\s*"([^"]+)"/)?.[1];

async function readConnection(): Promise<BridgeConnection | null> {
  let text: string;
  try { text = await readFile(connectionPath, "utf8"); }
  catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
  let connection: { mcpUrl?: unknown; token?: unknown; pid?: unknown };
  // ChalkLee replaces the file whole, so a parse error means it is damaged. The parser's message can quote the token.
  try { connection = JSON.parse(text); } catch { throw new Error("连接文件格式错误"); }
  const token = typeof connection.token === "string" ? connection.token : "";
  if (token) tokens.add(token);
  const url = new URL(String(connection.mcpUrl));
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.pathname !== "/mcp" || url.username || url.password || url.search || url.hash) throw new Error("连接文件必须指向本机 ChalkLee MCP。");
  return { mcpUrl: url.href, token, ...(typeof connection.pid === "number" && Number.isInteger(connection.pid) ? { pid: connection.pid } : {}) };
}

const processAlive = (pid: number) => {
  try { process.kill(pid, 0); return true; }
  catch (error) { return errorCode(error) === "EPERM"; }
};

try {
  record("info", `桥接启动（ChalkLee ${desktopVersion}，${process.platform} ${process.arch}，PID ${process.pid}，${argument >= 0 ? "显式连接路径" : "默认连接路径"}${process.platform === "win32" ? process.env.APPDATA ? "，APPDATA 可用" : "，APPDATA 缺失" : ""}）`);
  if (argument >= 0 && !explicitConnection) throw new Error("--connection 需要连接文件路径。");
  record("info", await readConnection() ? "连接文件已读取，正在加载 MCP" : "还没有连接文件，正在加载 MCP");
  // Load the SDK after the diagnostic log is available, so an installation
  // with an unavailable runtime component also leaves a startup error.
  stage = "加载 MCP 运行组件";
  const [{ Client }, { StreamableHTTPClientTransport }, { Server }, { StdioServerTransport }, {
    CallToolRequestSchema, ListToolsRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema, ListPromptsRequestSchema, GetPromptRequestSchema
  }] = await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"), import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
    import("@modelcontextprotocol/sdk/server/index.js"), import("@modelcontextprotocol/sdk/server/stdio.js"), import("@modelcontextprotocol/sdk/types.js")
  ]);
  // The agent app (WorkBuddy, Codex…) identifies itself only to this bridge; forward it so ChalkLee can show who is converting.
  // Clients that report just the server name fall back to the app that launched the bridge.
  let clientName = "";
  const hostApp = bridgeHostApp();

  interface Remote { client: McpClient; url: URL; token: string; fetch: ReturnType<typeof mcpLoopbackFetch> }
  const open = async (connection: BridgeConnection): Promise<Remote> => {
    const url = new URL(connection.mcpUrl);
    const localFetch = mcpLoopbackFetch(url.origin);
    const client = new Client({ name: "chalklee-stdio-bridge", version: desktopVersion });
    try {
      await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${connection.token}` } }, fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("X-ChalkLee-Connection", connectionId);
        const name = clientName || await hostApp;
        if (name) headers.set("X-ChalkLee-Client", encodeURIComponent(name));
        return localFetch(input, { ...init, headers });
      } }));
    } catch (error) {
      await client.close().catch(() => undefined);
      throw error;
    }
    return { client, url, token: connection.token, fetch: localFetch };
  };
  const reportConnection = async (remote: Remote, connected: boolean) => {
    try {
      const response = await remote.fetch(new URL("/mcp/connection", remote.url), { method: "POST", signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${remote.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ id: connectionId, connected }) });
      await response.arrayBuffer();
    }
    catch { /* A missing bridge heartbeat expires in ChalkLee; keep MCP stdout clean. */ }
  };

  let catalog = await readBridgeCatalog(catalogPath);
  /** The tool list last given to the agent, to tell it when a restarted or updated ChalkLee offers different tools. */
  let servedTools: string | null = null;
  let initialized = false;
  const snapshot = async (remote: Remote): Promise<BridgeCatalog> => {
    const [tools, resources, prompts] = await Promise.all([remote.client.listTools(), remote.client.listResources(), remote.client.listPrompts()]);
    const next: BridgeCatalog = {
      version: remote.client.getServerVersion()?.version ?? desktopVersion, tools: tools.tools, resources: resources.resources, prompts: prompts.prompts,
      ...(remote.client.getInstructions() ? { instructions: remote.client.getInstructions() } : {})
    };
    if (JSON.stringify(next) !== JSON.stringify(catalog)) {
      catalog = next;
      await writeBridgeCatalog(catalogPath, next).catch(error => record("warn", `工具清单保存失败：${messageOf(error)}`));
    }
    return next;
  };
  /** The agent's lists come from ChalkLee when it is running, and from the last saved catalog otherwise; listing never opens ChalkLee. */
  const listed = async () => {
    try { return await snapshot(await link.remote(false)); }
    catch (error) {
      if (catalog) return catalog;
      throw error;
    }
  };

  // Started through an 8.3 name or the junction ChalkLee makes on Windows, the two paths can be spelled differently; compare where they lead.
  const resolved = (file: string) => {
    if (process.platform !== "win32" || !file) return file;
    try { return realpathSync.native(file); } catch { return file; }
  };
  const target = bridgeLaunchTarget({ execPath: resolved(process.execPath), script: resolved(process.argv[1] ?? ""), connectionPath, defaultDirectory });
  const link = new BridgeLink<Remote>({
    read: readConnection, open, close: remote => remote.client.close(), alive: processAlive,
    wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
    ...(target ? { launch: async () => {
      record("info", "ChalkLee 未运行，正在打开");
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const child = spawn(target.command, target.args, { detached: true, stdio: "ignore", env });
      await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
      child.unref();
    } } : {}),
    attached: remote => {
      record("info", "已连接 ChalkLee 本地服务");
      if (!initialized) return;
      void reportConnection(remote, true);
      void snapshot(remote).then(next => {
        const tools = JSON.stringify(next.tools);
        if (servedTools !== null && tools !== servedTools) void server.sendToolListChanged().catch(() => undefined);
      }, () => undefined);
    }
  });

  stage = "连接本地服务";
  record("info", "正在初始化本地服务");
  let instructions: string | undefined;
  let serverInfo = { name: "chalklee", version: desktopVersion };
  try {
    // Without a saved catalog there is nothing to offer the agent until ChalkLee answers, so open it now.
    const remote = await link.remote(!catalog);
    instructions = remote.client.getInstructions();
    serverInfo = remote.client.getServerVersion() ?? serverInfo;
    record("info", "本地服务初始化完成，等待 STDIO 客户端");
  } catch (error) {
    if (!catalog || !(error instanceof ChalkLeeNotRunning)) throw error;
    instructions = catalog.instructions;
    serverInfo = { name: "chalklee", version: catalog.version };
    record("info", "ChalkLee 未运行，先提供上次的工具清单，调用工具时再连接");
  }
  const server = new Server(serverInfo, { capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} }, instructions });
  stage = "启动 STDIO";
  const requestOptions = { timeout: 180000, resetTimeoutOnProgress: true, maxTotalTimeout: 1800000 };
  let toolsLogged = false;
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    try {
      const { tools } = await listed();
      servedTools = JSON.stringify(tools);
      if (!toolsLogged) { toolsLogged = true; record("info", `工具列表获取成功（${tools.length} 个工具）`); }
      return { tools: tools as Tool[] };
    } catch (error) {
      record("warn", `工具列表获取失败：${messageOf(error)}`);
      throw error;
    }
  });
  server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
    try { return await link.run(remote => remote.client.callTool(request.params, undefined, { ...requestOptions, signal: extra.signal })) as CallToolResult; }
    catch (error) {
      // Tell the agent in words it can pass on, instead of a protocol error it may only report as "tool failed".
      const sentence = error instanceof ChalkLeeNotRunning ? error.message : serverSentence(error);
      if (!sentence) throw error;
      record("warn", `工具调用未完成：${sentence}`);
      return { isError: true, content: [{ type: "text", text: sentence }] };
    }
  });
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: (await listed()).resources as Resource[] }));
  server.setRequestHandler(ReadResourceRequestSchema, async request => link.run(remote => remote.client.readResource(request.params)));
  server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: (await listed()).prompts as Prompt[] }));
  server.setRequestHandler(GetPromptRequestSchema, async request => link.run(remote => remote.client.getPrompt(request.params)));
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let reporting = false, closed = false;
  server.oninitialized = () => {
    initialized = true;
    record("info", "ChalkLee MCP STDIO 初始化完成");
    const client = server.getClientVersion(); clientName = informativeClientName(client?.title) || informativeClientName(client?.name);
    // Each beat also follows ChalkLee across restarts, without opening it.
    const tick = async () => {
      if (reporting || closed) return;
      reporting = true;
      try {
        const remote = await link.remote(false).catch(() => null);
        if (remote) await reportConnection(remote, true);
      } finally { reporting = false; }
    };
    void tick(); heartbeat = setInterval(() => { void tick(); }, EXTERNAL_CONNECTION_HEARTBEAT_MS); heartbeat.unref();
  };
  server.onclose = () => {
    closed = true; clearInterval(heartbeat);
    if (!initialized) record("warn", "ChalkLee MCP STDIO 在初始化完成前关闭");
    else record("info", "ChalkLee MCP STDIO 已断开");
    void log.flush();
    const remote = link.connected;
    void (remote ? reportConnection(remote, false) : Promise.resolve()).finally(() => link.close());
  };
  server.onerror = () => {
    // Do not record the raw protocol payload (it could contain document data).
    record("warn", initialized ? "ChalkLee MCP STDIO 收到协议错误" : "ChalkLee MCP STDIO 初始化阶段收到协议错误");
  };
  // The SDK's stdio transport does not handle EOF; without this the heartbeat could outlive its client.
  process.stdin.once("end", () => { void server.close(); });
  process.stdin.once("close", () => { if (!closed) void server.close(); });
  await server.connect(new StdioServerTransport());
} catch (error) {
  const reason = error instanceof ChalkLeeNotRunning ? error.brief : serverSentence(error) ?? messageOf(error);
  const cause = errorCode(error);
  const detail = typeof cause === "string" && /^[A-Z0-9_]+$/.test(cause) ? `（${cause}）` : "";
  const message = `ChalkLee MCP 连接失败（${stage}）：${reason.replace(/。$/, "")}${detail}。`;
  const safeMessage = redactLogText(hideTokens(message), os.homedir());
  // The client may hide stderr and only report "Connection closed".
  record("error", safeMessage);
  await log.flush();
  process.stderr.write(`${safeMessage}${reason.includes("已关闭") ? "" : "请确认 ChalkLee 正在运行，并使用设置中最新的连接配置。"}\n`);
  process.exitCode = 1;
}
