import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { version as desktopVersion } from "../../package.json";
import { bridgeHostApp, informativeClientName } from "./agent/mcpBridgeClient";
import { defaultBridgeDataDirectory } from "./agent/mcpConnectionFile";
import { mcpLoopbackFetch } from "./agent/mcpLoopbackFetch";
import { LogFile, redactLogText } from "./diagnostics/log";
import { EXTERNAL_CONNECTION_HEARTBEAT_MS } from "../shared/conversion/tasks";

const argument = process.argv.indexOf("--connection");
const defaultDirectory = defaultBridgeDataDirectory();
const explicitConnection = argument >= 0 ? process.argv[argument + 1] : undefined;
const connectionPath = explicitConnection || path.join(defaultDirectory, "agent-connection.json");

let stage = "读取连接文件";
let token: string | undefined;
// Keep this separate from the desktop's log so the two processes do not
// share a file rotation. stdout belongs exclusively to MCP.
const logDirectory = process.platform === "darwin" ? path.join(os.homedir(), "Library", "Logs", "ChalkLee") : path.join(path.dirname(connectionPath), "logs");
const log = new LogFile({ directory: logDirectory, home: os.homedir(), basename: "mcp-bridge" });
const connectionId = randomUUID();
const record = (level: "info" | "warn" | "error", message: string) => {
  log.write(level, `[mcp-bridge:${connectionId.slice(0, 8)}] ${token ? message.replaceAll(token, "***") : message}`);
};
try {
  record("info", `桥接启动（ChalkLee ${desktopVersion}，${process.platform} ${process.arch}，PID ${process.pid}，${argument >= 0 ? "显式连接路径" : "默认连接路径"}${process.platform === "win32" ? process.env.APPDATA ? "，APPDATA 可用" : "，APPDATA 缺失" : ""}）`);
  if (argument >= 0 && !explicitConnection) throw new Error("--connection 需要连接文件路径。");
  const connection = JSON.parse(await readFile(connectionPath, "utf8"));
  token = typeof connection.token === "string" ? connection.token : undefined;
  stage = "校验连接文件";
  const url = new URL(connection.mcpUrl);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.pathname !== "/mcp" || url.username || url.password || url.search || url.hash) throw new Error("连接文件必须指向本机 ChalkLee MCP。");
  const localFetch = mcpLoopbackFetch(url.origin);
  // Load the SDK after the diagnostic log is available, so an installation
  // with an unavailable runtime component also leaves a startup error.
  stage = "加载 MCP 运行组件";
  record("info", "连接文件已读取，正在加载 MCP");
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
  const remote = new Client({ name: "chalklee-stdio-bridge", version: desktopVersion });
  stage = "连接本地服务";
  record("info", "正在初始化本地服务");
  await remote.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${connection.token}` } }, fetch: async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("X-ChalkLee-Connection", connectionId);
    const name = clientName || await hostApp;
    if (name) headers.set("X-ChalkLee-Client", encodeURIComponent(name));
    return localFetch(input, { ...init, headers });
  } }));
  record("info", "本地服务初始化完成，等待 STDIO 客户端");
  const server = new Server(remote.getServerVersion() ?? { name: "chalklee", version: desktopVersion }, { capabilities: { tools: {}, resources: {}, prompts: {} }, instructions: remote.getInstructions() });
  stage = "启动 STDIO";
  const requestOptions = { timeout: 180000, resetTimeoutOnProgress: true, maxTotalTimeout: 1800000 };
  let listed = false;
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    try {
      const result = await remote.listTools();
      if (!listed) { listed = true; record("info", `工具列表获取成功（${result.tools.length} 个工具）`); }
      return result;
    } catch (error) {
      record("warn", `工具列表获取失败：${error instanceof Error ? error.message : "未知错误"}`);
      throw error;
    }
  });
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => remote.callTool(request.params, undefined, { ...requestOptions, signal: extra.signal }));
  server.setRequestHandler(ListResourcesRequestSchema, async () => remote.listResources());
  server.setRequestHandler(ReadResourceRequestSchema, async request => remote.readResource(request.params));
  server.setRequestHandler(ListPromptsRequestSchema, async () => remote.listPrompts());
  server.setRequestHandler(GetPromptRequestSchema, async request => remote.getPrompt(request.params));
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let reporting = false, closed = false, initialized = false;
  const reportConnection = async (connected: boolean) => {
    try {
      const response = await localFetch(new URL("/mcp/connection", url), { method: "POST", signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${connection.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ id: connectionId, connected }) });
      await response.arrayBuffer();
    }
    catch { /* A missing bridge heartbeat expires in ChalkLee; keep MCP stdout clean. */ }
  };
  server.oninitialized = () => {
    initialized = true;
    record("info", "ChalkLee MCP STDIO 初始化完成");
    const client = server.getClientVersion(); clientName = informativeClientName(client?.title) || informativeClientName(client?.name);
    const tick = async () => { if (reporting || closed) return; reporting = true; try { await reportConnection(true); } finally { reporting = false; } };
    void tick(); heartbeat = setInterval(() => { void tick(); }, EXTERNAL_CONNECTION_HEARTBEAT_MS); heartbeat.unref();
  };
  server.onclose = () => {
    closed = true; clearInterval(heartbeat);
    if (!initialized) record("warn", "ChalkLee MCP STDIO 在初始化完成前关闭");
    else record("info", "ChalkLee MCP STDIO 已断开");
    void log.flush();
    void reportConnection(false).finally(() => remote.close());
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
  // JSON parse errors can quote the connection file itself, including its token.
  const raw = error instanceof SyntaxError && stage === "读取连接文件" ? "连接文件格式错误" : error instanceof Error ? error.message : "未知连接错误";
  // HTTP errors arrive as the server's JSON body; show its sentence instead of the transport wrapper.
  const reason = raw.match(/"error"\s*:\s*"([^"]+)"/)?.[1] ?? raw;
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  const detail = typeof cause === "string" && /^[A-Z0-9_]+$/.test(cause) ? `（${cause}）` : "";
  const message = `ChalkLee MCP 连接失败（${stage}）：${reason.replace(/。$/, "")}${detail}。`;
  const safeMessage = redactLogText(token ? message.replaceAll(token, "***") : message, os.homedir());
  // The client may hide stderr and only report "Connection closed".
  record("error", safeMessage);
  await log.flush();
  process.stderr.write(`${safeMessage}${reason.includes("已关闭") ? "" : "请确认 ChalkLee 正在运行，并使用设置中最新的连接配置。"}\n`);
  process.exitCode = 1;
}
