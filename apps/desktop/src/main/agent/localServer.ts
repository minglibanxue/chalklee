import { WORKSPACE_HEADER, WorkspaceUnavailable, type RemoteWorkspaces } from "./remoteWorkspaces";
import { rendererAsset, rendererTypes } from "../rendererAssets";
import { HTML_PAGE_SANDBOX_FLAGS } from "../../shared/document/kinds";
import { HTML_PAGE_SCHEME } from "../workspace/htmlPages";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { decodeBrowserWire, encodeBrowserWire } from "../../shared/browserWire";
import { FailureThrottle, plainAddress, remoteDeviceName, remoteHostAllowed, remoteSourceAllowed, type PairingCode, type RemoteDeviceStore } from "./remoteAccess";

export interface LocalAgentServerOptions {
  port?: number; token?: string; rendererDirectory: string;
  /** `connecting`: the client is initializing, the one time it reads the server's instructions. */
  createMcp(context: { clientName?: string; connectionId?: string; requestSignal?: AbortSignal; connecting?: boolean }): McpServer | Promise<McpServer>;
  connectionChanged?(id: string, connected: boolean): Promise<void>;
  /** `caller`: which page asked, so ChalkLee AI can act in the page its message came from. */
  invoke(channel: string, args: unknown[], caller: BrowserCaller): Promise<unknown>;
  /** Workspace HTML pages for the browser document view: `/pages/<host>/<path>` maps to the app's page address. */
  pages?: { resolve(url: string): Promise<string>; reportMiss?(url: string): void };
  /** Development runs have no built page: the editor shell comes from the renderer's development server instead. */
  devRendererUrl?: string;
  /** Other devices on the LAN or Tailscale, each paired once; see startRemote. */
  remote?: { workspaces?: RemoteWorkspaces; visiting?(root: string): void; devices: RemoteDeviceStore; pairing: PairingCode; paired?(): void };
  /** ChalkLee runs without a window: its paired devices may also call these settings channels. */
  server?: { settings: ReadonlySet<string> };
}

/** The browser page behind a request: each tab has its own id, sent with every request it makes. */
export interface BrowserCaller { page?: string; remote: boolean; root?: string }
/** A file a paired device saves as it arrives; opened when the device asks for it, so its size is current. */
export interface BrowserDownload { name: string; open(): Promise<{ size: number; stream: Readable }> }
/** How long a download link works: the page opens it at once, and a browser may ask again before saving. */
const DOWNLOAD_LINK_MS = 2 * 60_000;
export const BROWSER_PAGE_HEADER = "x-chalklee-page";
const pageId = (value: unknown) => typeof value === "string" && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value) ? value : undefined;
/** How long a request for events waits for one; the page asks again at once. */
const EVENT_WAIT_MS = 25_000;
/** A page counts as open while it waits for events, and for a while after its last request. */
const PAGE_GONE_MS = 40_000;
/**
 * Events that are whole snapshots keep only their latest copy, so a page that catches up gets the current state
 * without every step in between: conversion progress, and ChalkLee AI's conversations, messages and statuses.
 */
function snapshotKey(channel: string, value: unknown): string | undefined {
  if (channel === "conversion:changed" || channel === "question-bank:changed" || channel === "settings:remote-changed") return channel;
  if (channel !== "assistant:event") return undefined;
  const event = value as { type?: string; conversationId?: string; conversation?: { id?: string }; message?: { id?: string } };
  if (event.type === "list") return "assistant:list";
  if (event.type === "conversation") return `assistant:conversation:${event.conversation?.id}`;
  if (event.type === "message") return `assistant:message:${event.conversationId}:${event.message?.id}`;
  return `assistant:${event.type}:${event.conversationId}`;
}

const browserChannels = new Set([
  "agent-editor:register", "agent-editor:unregister", "agent-editor:reply",
  "conversion:list", "conversion:start", "conversion:rules", "conversion:save-rules", "conversion:rule-preview", "conversion:rule-preview-end", "conversion:stop", "conversion:batch", "conversion:resume", "conversion:dismiss", "conversion:unfinished-document", "conversion:delete", "conversion:open", "conversion:copy-instruction",
  "conversion:proofread", "conversion:skip-proofread", "conversion:acknowledge-proofread", "conversion:acknowledge-unfinished", "conversion:review-follow-up", "conversion:reopen-follow-up",
  "ai:settings", "ai:test", "ai:cancel-import", "ai:import-history",
  "workspace:restore", "workspace:refresh", "workspace:create-skill", "workspace:reveal-entry", "workspace:set-conversion-needed", "workspace:set-answer-links", "workspace:copy-path", "workspace:favorites", "workspace:set-favorites",
  "workspace:file-clipboard", "workspace:set-file-clipboard", "workspace:clear-file-clipboard", "workspace:paste-entry", "workspace:duplicate-entry", "workspace:rename-entry", "workspace:trash-entry",
  "document:read", "document:read-image", "document:html-page-url", "document:write", "document:open-in-app", "document:create-chalklee", "workspace:create-directory", "chalklee:choose-image", "chalklee:export-pdf", "chalklee:export-docx", "chalklee:export-wsd", "chalklee:export-md",
  "question-bank:search", "question-bank:search-knowledge", "question-bank:knowledge-snapshot", "question-bank:dismiss-knowledge", "question-bank:edit-knowledge", "question-bank:undo-knowledge", "question-bank:overview", "question-bank:document-notes", "question-bank:snapshot", "question-bank:thumbnail", "question-bank:entry", "question-bank:whereabouts", "question-bank:archive-summary", "question-basket:read", "question-basket:write",
  "question-tags:read", "question-tags:write", "question-tagging:read", "question-tagging:update", "question-bank:removed", "question-bank:set-removed", "question-bank:update-question", "question-bank:set-questions-category", "question-bank:tag-questions", "question-bank:undo-question-edit",
  "question-bank:read-for-edit", "question-bank:update-content", "question-bank:undo-content-edit",
  "part-styles:list", "part-styles:save", "part-styles:rename", "part-styles:delete",
  "box-styles:list", "box-styles:save", "box-styles:rename", "box-styles:delete", "layouts:list", "layouts:save", "layouts:rename", "layouts:delete",
  "find-presets:list", "find-presets:save", "find-presets:delete",
  "chalklee:download",
  "assistant:status", "assistant:list", "assistant:open", "assistant:send", "assistant:abort", "assistant:retry", "assistant:undo-run", "assistant:redo-run", "assistant:approve", "assistant:delete", "assistant:ui-reply",
  "ai:services", "ai:select-model", "ai:set-reasoning",
  "document-versions:list", "document-versions:copy", "document-versions:restore",
  "whiteboard:read", "whiteboard:write", "whiteboard:save-blob", "whiteboard:read-blob",
  "workspace:transfer-entry", "workspace:merge-entries", "workspace:split-entry", "workspace:upload-entries", "workspace:download",
  "question-bank:collect", "question-bank:confirm-ai-solutions", "question-bank:orphans", "question-bank:keep-orphans", "question-bank:archive", "question-bank:archive-deleted", "question-bank:locate",
  "question-bank:last-copy", "question-bank:keep-replaced",
  "question-bank:knowledge-for-edit", "question-bank:update-knowledge-content", "question-bank:undo-knowledge-content"
]);
/**
 * Another device may not act on this computer's screen, dialogs or clipboard: it picks pictures and receives
 * exports itself (chalklee:download) and cannot open things in this computer's apps.
 */
const remoteBrowserChannels = new Set([
  "remote-ai:check", "remote-ai:tool", "remote-ai:instruction",
  ...[...browserChannels].filter(channel => ![
  "document:open-in-app", "workspace:reveal-entry", "workspace:copy-path", "conversion:copy-instruction",
  "chalklee:choose-image", "chalklee:export-pdf", "chalklee:export-docx", "chalklee:export-wsd", "chalklee:export-md"
].includes(channel))]);
/** Types a workspace page's own files are served with; a page's declared charset still applies to its HTML. */
const pageContentTypes: Record<string, string> = { ...rendererTypes, ".html": "text/html", ".htm": "text/html", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
  ".ico": "image/x-icon", ".bmp": "image/bmp", ".txt": "text/plain", ".csv": "text/csv", ".xml": "application/xml", ".otf": "font/otf", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
  ".m4a": "audio/mp4", ".aac": "audio/aac", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".vtt": "text/vtt", ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json" };

export async function readLocalJson(request: IncomingMessage, limit = 150 * 1024 * 1024) {
  const chunks: Buffer[] = []; let length = 0;
  for await (const chunk of request) { length += chunk.length; if (length > limit) throw new Error("请求内容过大。"); chunks.push(Buffer.from(chunk)); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** The stdio bridge forwards the MCP clientInfo of the agent app, which stateless HTTP requests otherwise lose. */
export const CLIENT_NAME_HEADER = "x-chalklee-client";
export const CONNECTION_ID_HEADER = "x-chalklee-connection";
const connectionId = (value: unknown): value is string => typeof value === "string" && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value);
function decodeClientName(value: string | string[] | undefined) {
  if (typeof value !== "string" || value.length > 300) return undefined;
  try { return decodeURIComponent(value); } catch { return undefined; }
}

/** One ChalkLee AI run's own MCP address, for a command-line tool to call the assistant's tools. */
export interface LocalAgentRun {
  url: string;
  token: string;
  /** A relay whose process cannot reach loopback can use this run's own local IPC endpoint. */
  listenOnPipe?(socketPath: string): Promise<void>;
  dispose(): void;
}

export class LocalAgentServer {
  readonly token: string;
  private server = createServer((request, response) => { void this.handle(request, response); });
  private remoteServer?: ReturnType<typeof createServer>;
  private remoteThrottle = new FailureThrottle();
  private mcpConnections = new Set<McpServer>();
  private externalRequests = new Map<string, AbortController>();
  private runs = new Map<string, { token: string; createMcp(): McpServer | Promise<McpServer>; connections: Set<McpServer>; dispose(): void }>();
  private sequence = 0;
  private events: { sequence: number; channel: string; json: string; bytes: number; key?: string; page?: string; root?: string }[] = [];
  /** Changes with every start, so a page still open from an earlier run knows to read everything again. */
  private readonly instance = randomBytes(8).toString("hex");
  private eventWaiters = new Set<() => void>();
  private pages = new Map<string, { seen: number; waiting: number }>();
  private downloads = new Map<string, { download: BrowserDownload; expires: number; page?: string }>();
  private mcpEnabled = true;
  private closed = false;
  origin = "";
  /** What a paired device may ask for: on a server without a window, its settings as well. */
  private readonly remoteChannels: ReadonlySet<string>;
  constructor(private readonly options: LocalAgentServerOptions) {
    this.token = options.token ?? randomBytes(32).toString("hex");
    this.remoteChannels = options.server ? new Set([...remoteBrowserChannels, ...options.server.settings]) : remoteBrowserChannels;
  }
  async start() {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.options.port ?? 5274, "127.0.0.1", () => { this.server.off("error", reject); resolve(); });
    });
    const address = this.server.address();
    if (!address || typeof address === "string") throw new Error("本地 Agent 服务未启动。");
    this.origin = `http://127.0.0.1:${address.port}`;
    return { origin: this.origin, mcpUrl: `${this.origin}/mcp`, token: this.token };
  }
  get listening() { return this.server.listening; }
  /**
   * A link a paired device opens to save a file as it streams, without holding it in the page: the page cannot
   * send its credential with a download, so the link itself is the credential, long, random and short-lived.
   */
  offerDownload(download: BrowserDownload, page?: string) {
    const now = Date.now();
    for (const [id, offered] of this.downloads) if (offered.expires < now) this.downloads.delete(id);
    const id = randomBytes(24).toString("hex");
    this.downloads.set(id, { download, page, expires: now + DOWNLOAD_LINK_MS });
    return `/api/download/${id}`;
  }
  get remoteListening() { return Boolean(this.remoteServer?.listening); }
  get remotePort() { const address = this.remoteServer?.address(); return address && typeof address === "object" ? address.port : undefined; }
  /**
   * Opens the browser editor to paired devices on the LAN and Tailscale, on all of this computer's addresses.
   * Agent MCP never listens here.
   */
  async startRemote(port: number) {
    if (!this.options.remote) throw new Error("远程访问不可用。");
    if (this.remoteServer?.listening) return;
    const server = createServer((request, response) => { void this.handleRemote(request, response); });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, () => { server.off("error", reject); resolve(); });
    });
    this.remoteServer = server;
  }
  async stopRemote() {
    const server = this.remoteServer;
    this.remoteServer = undefined;
    if (!server) return;
    server.closeAllConnections();
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  }
  /** Ends what a removed device has open; its next request is refused anyway. */
  disconnectRemote() { this.remoteServer?.closeAllConnections(); }
  get mcpAvailable() { return this.mcpEnabled; }
  /** The browser editor keeps working; only agent MCP access is switched. */
  async setMcpEnabled(enabled: boolean) {
    this.mcpEnabled = enabled;
    if (enabled) return;
    const closing = [...this.mcpConnections].map(server => server.close());
    this.mcpConnections.clear();
    await Promise.allSettled(closing);
  }
  editorUrl(file?: string) {
    const url = new URL(this.origin || "http://127.0.0.1:5274");
    if (file) {
      url.searchParams.set("file", file);
      url.searchParams.set("view", "document");
    }
    url.hash = new URLSearchParams({ token: this.token }).toString();
    return url.href;
  }
  /**
   * Opens an MCP address for one ChalkLee AI run until disposed. It is the assistant's own tool surface, so the
   * switch for external apps does not close it; only the run's token opens it.
   */
  registerRun(createMcp: () => McpServer | Promise<McpServer>): LocalAgentRun {
    if (!this.origin) throw new Error("本地服务尚未启动，请稍后再试。");
    const id = randomBytes(16).toString("hex"), token = randomBytes(32).toString("hex");
    const route = `/mcp/runs/${id}`;
    let pipe: ReturnType<typeof createServer> | undefined;
    const dispose = () => {
      if (this.runs.get(id) !== run) return;
      this.runs.delete(id);
      pipe?.close();
      pipe?.closeAllConnections();
      for (const server of run.connections) void server.close();
      run.connections.clear();
    };
    const run = { token, createMcp, connections: new Set<McpServer>(), dispose };
    this.runs.set(id, run);
    return {
      url: this.origin + route, token, dispose,
      listenOnPipe: async socketPath => {
        if (pipe || this.runs.get(id) !== run) throw new Error("无法打开本次对话的工具连接。");
        // Keep the existing host, token and lifetime checks. Never serve other runs or the browser editor here.
        const listener = pipe = createServer((request, response) => {
          if (request.url !== route) return this.json(response, 404, { error: "接口不存在。" });
          void this.handle(request, response);
        });
        await new Promise<void>((resolve, reject) => {
          listener.once("error", reject);
          listener.listen(socketPath, () => {
            listener.off("error", reject);
            resolve();
          });
        });
      }
    };
  }
  publish(channel: string, value: unknown, page?: string, root?: string) {
    const sequence = this.sequence + 1;
    const json = JSON.stringify({ sequence, channel, value: encodeBrowserWire(value) });
    // Snapshots replace their earlier copy. Replaying every conversion progress tick
    // retains the same large history hundreds of times and can exceed V8's
    // string limit when a browser connects. Commands and file changes keep order.
    const key = snapshotKey(channel, value);
    if (key) this.events = this.events.filter(event => event.key !== key || event.root !== root);
    this.events.push({ sequence, channel, page, root, json, bytes: Buffer.byteLength(json), ...(key ? { key } : {}) });
    this.sequence = sequence;
    if (this.events.length > 500) this.events.shift();
    for (const wake of [...this.eventWaiters]) wake();
  }
  /** Whether a browser page is still open: waiting for events now, or asked for them a moment ago. */
  pageOpen(page: string) {
    const state = this.pages.get(page);
    return Boolean(state && (state.waiting > 0 || Date.now() - state.seen < PAGE_GONE_MS));
  }
  async close() {
    this.closed = true; this.events = [];
    for (const wake of [...this.eventWaiters]) wake();
    await this.stopRemote();
    for (const run of this.runs.values()) run.dispose();
    const closing = [...this.mcpConnections].map(server => server.close());
    this.mcpConnections.clear();
    this.server.closeAllConnections();
    await Promise.allSettled(closing);
    if (this.server.listening) await new Promise<void>(resolve => this.server.close(() => resolve()));
  }
  private seePage(page: string, waiting = 0) {
    const state = this.pages.get(page) ?? { seen: 0, waiting: 0 };
    state.seen = Date.now(); state.waiting = Math.max(0, state.waiting + waiting);
    this.pages.set(page, state);
    if (this.pages.size > 200) for (const [id, other] of this.pages) if (!other.waiting && Date.now() - other.seen > PAGE_GONE_MS) this.pages.delete(id);
  }
  private json(response: ServerResponse, status: number, value: unknown) {
    // Serialize before committing a successful status: a serialization error
    // must not become an empty HTTP 200 which clients retry forever.
    const json = JSON.stringify(value);
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); response.end(json);
  }
  private authorized(request: IncomingMessage, expected = Buffer.from(this.token)) {
    const actual = Buffer.from(bearerToken(request));
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
  /** One stateless MCP exchange; `available` is checked again once the SDK and tools have loaded. */
  private async serveMcp(request: IncomingMessage, response: ServerResponse, createMcp: (body: unknown, signal?: AbortSignal) => McpServer | Promise<McpServer>, connections: Set<McpServer>, available: () => boolean, closedMessage: string, connection?: string) {
    if (request.method !== "POST") { response.writeHead(405, { Allow: "POST" }); response.end(); return; }
    const body = await readLocalJson(request, 10 * 1024 * 1024);
    if (connections === this.mcpConnections && initializing(body)) {
      const label = connection ? `[chalklee-mcp:${connection.slice(0, 8)}]` : "[chalklee-mcp]";
      const started = Date.now();
      console.info(`${label} 收到外部连接初始化请求`);
      response.once("finish", () => {
        const log = response.statusCode >= 400 ? console.warn : console.info;
        log(`${label} 外部连接初始化响应：HTTP ${response.statusCode}（${Date.now() - started}ms）`);
      });
      response.once("close", () => {
        if (!response.writableFinished) console.warn(`${label} 外部连接初始化未完成，连接已断开`);
      });
    }
    // Stateless HTTP creates a server per exchange. Route cancellation to the original
    // request, scoped to this bridge, instead of losing it in a fresh MCP server.
    if (connection && body?.method === "notifications/cancelled") {
      this.externalRequests.get(`${connection}:${JSON.stringify(body.params?.requestId)}`)?.abort();
    }
    const key = connection && body?.method === "tools/call" && ["string", "number"].includes(typeof body.id) ? `${connection}:${JSON.stringify(body.id)}` : undefined;
    const controller = key ? new AbortController() : undefined;
    if (key && controller) {
      this.externalRequests.set(key, controller);
      response.once("close", () => {
        if (this.externalRequests.get(key) === controller) this.externalRequests.delete(key);
        if (!response.writableEnded) controller.abort();
      });
    }
    const { StreamableHTTPServerTransport } = await import("@modelcontextprotocol/sdk/server/streamableHttp.js");
    const unavailable = () => this.closed || !available() || response.destroyed;
    if (unavailable()) { if (!response.destroyed) this.json(response, 503, { error: closedMessage }); return; }
    const server = await createMcp(body, controller?.signal);
    // Loading the SDK or the tools may finish after the connection or the app closed.
    if (unavailable()) { await server.close(); if (!response.destroyed) this.json(response, 503, { error: closedMessage }); return; }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    connections.add(server);
    response.once("close", () => { connections.delete(server); void server.close(); });
    await server.connect(transport); await transport.handleRequest(request, response, body);
  }
  private async handle(request: IncomingMessage, response: ServerResponse) {
    securityHeaders(response);
    try {
      if (request.headers.host !== new URL(this.origin).host || request.headers.origin && request.headers.origin !== this.origin) {
        this.json(response, 403, { error: "仅允许本机 ChalkLee 来源。" }); return;
      }
      const url = new URL(request.url ?? "/", this.origin);
      if (url.pathname === "/health") { this.json(response, 200, { name: "chalklee", ready: true }); return; }
      const runId = /^\/mcp\/runs\/([\da-f]{32})$/.exec(url.pathname)?.[1];
      if (runId) {
        const run = this.runs.get(runId);
        if (!run || !this.authorized(request, Buffer.from(run.token))) { this.json(response, 401, { error: "这次 ChalkLee AI 运行已结束。" }); return; }
        await this.serveMcp(request, response, () => run.createMcp(), run.connections, () => this.runs.get(runId) === run, "这次 ChalkLee AI 运行已结束。"); return;
      }
      if (url.pathname === "/mcp" || url.pathname === "/mcp/connection" || url.pathname.startsWith("/api/")) {
        if (!this.authorized(request)) {
          if (url.pathname === "/mcp") console.warn("[chalklee-mcp] 外部连接凭据无效（HTTP 401）");
          this.json(response, 401, { error: "缺少有效的本地连接凭据。" }); return;
        }
      }
      if (url.pathname === "/mcp/connection") {
        if (!this.mcpEnabled) { this.json(response, 503, { error: "ChalkLee MCP 已关闭。" }); return; }
        if (request.method !== "POST") { response.writeHead(405, { Allow: "POST" }); response.end(); return; }
        const body = await readLocalJson(request, 1024);
        if (!connectionId(body?.id) || typeof body.connected !== "boolean") { this.json(response, 400, { error: "连接状态无效。" }); return; }
        await this.options.connectionChanged?.(body.id, body.connected);
        this.json(response, 200, { ok: true }); return;
      }
      if (url.pathname === "/mcp") {
        if (!this.mcpEnabled) {
          console.warn("[chalklee-mcp] 外部连接已关闭（HTTP 503）");
          this.json(response, 503, { error: "ChalkLee MCP 已关闭，请在 ChalkLee 设置的「外部 AI 连接」页面中开启。" }); return;
        }
        const clientName = decodeClientName(request.headers[CLIENT_NAME_HEADER]);
        const id = request.headers[CONNECTION_ID_HEADER];
        await this.serveMcp(request, response, (body, requestSignal) => this.options.createMcp({ clientName, ...(connectionId(id) ? { connectionId: id } : {}), requestSignal, connecting: initializing(body) }), this.mcpConnections, () => this.mcpEnabled, "ChalkLee MCP 已关闭。", connectionId(id) ? id : undefined); return;
      }
      await this.serveBrowser(request, response, url, browserChannels, false);
    } catch (error) {
      if (!response.headersSent) this.json(response, 400, { error: error instanceof Error ? error.message : "操作失败。" });
      else if (!response.writableEnded) response.end();
    }
  }
  /** The browser editor's own requests, the same for this computer's browser and a paired device. */
  private async serveBrowser(request: IncomingMessage, response: ServerResponse, url: URL, channels: ReadonlySet<string>, remote: boolean) {
    const workspaces = this.options.remote?.workspaces;
    const selected = () => remote && workspaces ? workspaces.resolve(request.headers[WORKSPACE_HEADER]) : workspaces?.current();
    if (url.pathname === "/api/invoke" && request.method === "POST") {
      const body = await readLocalJson(request);
      if (remote && workspaces && body.channel === "workspace:remote-list") {
        this.json(response, 200, { value: await workspaces.list() }); return;
      }
      if (!channels.has(body.channel) || !Array.isArray(body.args)) { this.json(response, 400, { error: remote && browserChannels.has(body.channel) ? "请在这台电脑的 ChalkLee 中操作。" : "不支持的浏览器操作。" }); return; }
      const page = pageId(request.headers[BROWSER_PAGE_HEADER]);
      if (page) this.seePage(page);
      const root = remote ? await selected() : undefined;
      if (body.channel.startsWith("remote-ai:") && (!remote || !page || !root || !request.headers[WORKSPACE_HEADER])) throw new WorkspaceUnavailable();
      const value = await this.options.invoke(body.channel, decodeBrowserWire(body.args), { ...(page ? { page } : {}), remote, ...(root ? { root } : {}) });
      this.json(response, 200, { value: encodeBrowserWire(value) }); return;
    }
    if (url.pathname === "/api/events" && request.method === "GET") {
      const page = pageId(request.headers[BROWSER_PAGE_HEADER]);
      const root = await selected();
      if (root && remote) this.options.remote?.visiting?.(root);
      const visible = (event: { page?: string; root?: string }) => (!event.page || event.page === page)
        && (!event.root || event.root === root && (!remote || workspaces?.includes(event.root)));
      const known = url.searchParams.get("instance");
      // ChalkLee restarted while the page stayed open: its count means nothing here, so it starts again from now.
      if (known && known !== this.instance) {
        if (page) this.seePage(page);
        // What the conversions and the question bank are like now; the page reads the rest anew.
        const state = this.events.filter(event => visible(event) && (event.key === "conversion:changed" || event.key === "question-bank:changed"));
        response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        response.end(`{"instance":"${this.instance}","reset":true,"sequence":${this.sequence},"more":false,"events":[${state.map(event => event.json).join(",")}]}`); return;
      }
      let since = Number(url.searchParams.get("since") ?? 0);
      if (!Number.isFinite(since) || since > this.sequence) since = this.sequence;
      if (page) this.seePage(page, 1);
      try {
        // Waits until something happens, so ChalkLee AI's reply reaches the page as it is written.
        if (url.searchParams.get("wait") === "1" && !this.events.some(event => event.sequence > since)) {
          await new Promise<void>(resolve => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const done = () => { clearTimeout(timer); this.eventWaiters.delete(wake); response.off("close", done); resolve(); };
            // A burst of events (a reply being written) goes out together.
            const wake = () => { this.eventWaiters.delete(wake); clearTimeout(timer); timer = setTimeout(done, 30); };
            timer = setTimeout(done, EVENT_WAIT_MS);
            this.eventWaiters.add(wake);
            response.once("close", done);
          });
          if (response.destroyed || this.closed) return;
        }
      } finally { if (page) this.seePage(page, -1); }
      if (remote && root && !workspaces?.includes(root)) throw new WorkspaceUnavailable();
      const pending = this.events.filter(event => event.sequence > since && visible(event));
      const batch: typeof pending = []; let bytes = 0;
      for (const event of pending) {
        // An individual document edit remains whole. Subsequent large edits
        // wait for the next poll rather than forming an unbounded response.
        if (batch.length && bytes + event.bytes > 4 * 1024 * 1024) break;
        batch.push(event); bytes += event.bytes;
      }
      const more = batch.length < pending.length;
      const sequence = more ? batch.at(-1)!.sequence : this.sequence;
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      response.end(`{"instance":"${this.instance}","sequence":${sequence},"more":${more},"events":[${batch.map(event => event.json).join(",")}]}`); return;
    }
    if (url.pathname.startsWith("/api/") || request.method !== "GET" && request.method !== "HEAD") { this.json(response, 404, { error: "接口不存在。" }); return; }
    if (url.pathname.startsWith("/pages/") && this.options.pages) {
      const address = `${HTML_PAGE_SCHEME}://${url.pathname.slice("/pages/".length)}`;
      const file = await this.options.pages.resolve(address).catch(() => null);
      if (!file) { this.options.pages.reportMiss?.(address); this.json(response, 404, { error: "资源不存在。" }); return; }
      const bytes = await readFile(file);
      response.writeHead(200, { "Content-Type": pageContentTypes[path.extname(file).toLowerCase()] ?? "application/octet-stream", "Content-Security-Policy": `sandbox ${HTML_PAGE_SANDBOX_FLAGS}` });
      response.end(request.method === "HEAD" ? undefined : bytes); return;
    }
    const mode = remote ? this.options.server ? "headless" : "remote" : "local";
    const asset = await rendererAsset(this.options, url, request.headers.accept ?? "*/*", mode);
    if (!asset) { this.json(response, 404, { error: "资源不存在。" }); return; }
    response.writeHead(asset.status, { "Content-Type": asset.type });
    response.end(request.method === "HEAD" ? undefined : asset.bytes);
  }
  /**
   * A paired device's requests. Only this computer's networks reach it, only under an address or Tailscale name,
   * and every request but pairing carries the device's own credential.
   */
  private async serveDownload(request: IncomingMessage, response: ServerResponse, ticket: string, source: string) {
    const offered = this.downloads.get(ticket);
    if (!offered || offered.expires < Date.now()) {
      this.downloads.delete(ticket);
      this.remoteThrottle.fail(source);
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("下载链接已失效，请重新下载。"); return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") { response.writeHead(405, { Allow: "GET, HEAD" }); response.end(); return; }
    // Only the requesting tab gets feedback. A browser can probe with HEAD or repeat the GET
    // before saving. Finishing the response confirms transmission, not a save on the device.
    const report = (state: "sent" | "interrupted") => {
      if (!offered.page || request.method !== "GET") return;
      this.publish("workspace:download-status", { state, name: offered.download.name }, offered.page);
      if (state === "sent") offered.page = undefined;
    };
    let body: { size: number; stream: Readable };
    try { body = await offered.download.open(); }
    catch (error) {
      report("interrupted");
      response.writeHead(409, { "Content-Type": "text/plain; charset=utf-8" });
      response.end(error instanceof Error ? error.message : "文件读取失败，请重新下载。"); return;
    }
    response.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": String(body.size), "Content-Disposition": attachment(offered.download.name) });
    if (request.method === "HEAD") { body.stream.destroy(); response.end(); return; }
    // A file changed or gone partway ends the response short, which the browser reports as a failed download.
    body.stream.on("error", () => response.destroy());
    let bytes = 0;
    body.stream.on("data", chunk => { bytes += Buffer.byteLength(chunk); });
    response.once("close", () => {
      body.stream.destroy();
      report(response.writableFinished && bytes === body.size ? "sent" : "interrupted");
    });
    body.stream.pipe(response);
  }

  private async handleRemote(request: IncomingMessage, response: ServerResponse) {
    securityHeaders(response);
    const remote = this.options.remote!;
    try {
      const source = plainAddress(request.socket.remoteAddress);
      // A Tailscale Funnel request comes from the public internet through the local proxy.
      if (!remoteSourceAllowed(source) || request.headers["tailscale-funnel-request"] !== undefined) {
        this.json(response, 403, { error: "远程访问只对同一局域网或 Tailscale 网络中的设备开放。" }); return;
      }
      const host = request.headers.host;
      if (!remoteHostAllowed(host) || request.headers.origin && !sameOrigin(request.headers.origin, host!)) {
        this.json(response, 403, { error: "请使用 ChalkLee 设置中显示的地址打开。" }); return;
      }
      const url = new URL(request.url ?? "/", `http://${host}`);
      if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) { this.json(response, 404, { error: "接口不存在。" }); return; }
      if (url.pathname.startsWith("/api/") && this.remoteThrottle.blocked(source)) { this.json(response, 429, { error: "尝试次数过多，请 10 分钟后再试。" }); return; }
      const ticket = /^\/api\/download\/([\da-f]{48})$/.exec(url.pathname)?.[1];
      if (ticket) { await this.serveDownload(request, response, ticket, source); return; }
      if (url.pathname === "/api/pair") {
        if (request.method !== "POST") { response.writeHead(405, { Allow: "POST" }); response.end(); return; }
        const body = await readLocalJson(request, 4096);
        if (typeof body?.code !== "string" || !remote.pairing.attempt(body.code.replace(/\s/g, ""))) {
          this.remoteThrottle.fail(source);
          this.json(response, 400, { error: this.options.server ? "配对码不正确或已过期，请使用服务器上显示的最新配对码，或在已配对设备的“设置 > 远程访问”中查看。"
            : "配对码不正确或已过期，请查看 ChalkLee 设置中“远程访问”的最新配对码。" }); return;
        }
        const { device, token } = await remote.devices.add(remoteDeviceName(body.name));
        remote.paired?.();
        this.json(response, 200, { token, name: device.name }); return;
      }
      if (url.pathname.startsWith("/api/")) {
        const device = remote.devices.authenticate(bearerToken(request));
        if (!device) { this.remoteThrottle.fail(source); this.json(response, 401, { error: "这台设备尚未配对或已被移除。", unpaired: true }); return; }
        if (url.pathname === "/api/device" && request.method === "GET") { this.json(response, 200, { name: device.name }); return; }
      }
      await this.serveBrowser(request, response, url, this.remoteChannels, true);
    } catch (error) {
      if (error instanceof WorkspaceUnavailable && !response.headersSent) {
        this.json(response, 409, { error: error.message, workspaceUnavailable: true }); return;
      }
      if (!response.headersSent) this.json(response, 400, { error: error instanceof Error ? error.message : "操作失败。" });
      else if (!response.writableEnded) response.end();
    }
  }
}

/** `filename*` carries the real name; the plain one is for browsers that read only ASCII. */
function attachment(name: string) {
  const plain = name.replace(/[^\x20-\x7e]|["\\%;]/g, "_");
  return `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

function securityHeaders(response: ServerResponse) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Content-Type-Options", "nosniff");
}
function bearerToken(request: IncomingMessage) {
  const bearer = request.headers.authorization;
  return typeof bearer === "string" && bearer.startsWith("Bearer ") ? bearer.slice(7) : "";
}
function sameOrigin(origin: string, host: string) {
  try { return new URL(origin).host === host; } catch { return false; }
}

/** Whether a JSON-RPC message (or batch) opens a connection. */
const initializing = (body: unknown) => (Array.isArray(body) ? body : [body]).some(message => (message as { method?: unknown } | null)?.method === "initialize");
