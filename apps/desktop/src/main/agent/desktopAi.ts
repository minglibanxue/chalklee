import { HOST_OUTDATED, UNSUPPORTED_REQUEST, type ExternalAiUse, type RemoteAiAction, type RemoteAiAddress, type RemoteAiState } from "../../shared/remoteAi";
import { remoteConnectionName } from "../remoteConnections";
import { decodeBrowserWire, encodeBrowserWire } from "../../shared/browserWire";
import { discardTransfer } from "./remoteFiles";
import type { createChalkLeeMcp } from "./mcp";
import type { RemoteToolReply, RemoteToolRequest } from "./remoteTools";

type Forward = NonNullable<NonNullable<Parameters<typeof createChalkLeeMcp>[1]>["forward"]>;
type Send = {
  (channel: "remote-ai:check", args: [], signal?: AbortSignal): Promise<string>;
  (channel: "remote-ai:tool", args: [RemoteToolRequest], signal?: AbortSignal): Promise<RemoteToolReply>;
};
interface Connection extends RemoteAiAddress {
  label: string;
  send: Send;
  controller: AbortController;
  temporary: Set<string>;
}

const unavailable = () => new Error("外部 AI 的远程工作区已断开。请在远程窗口的“外部 AI 连接”中重新选用，或在主窗口的“外部 AI 连接”中切回本地。");

/** The origin comes from the desktop's window registry, never from IPC data or an agent's arguments. */
export function pairedRequest(origin: string, { page, root, token }: RemoteAiAddress, request: typeof fetch): Send {
  return async (channel, args, signal) => {
    const response = await request(origin + "/api/invoke", { method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json", Origin: origin, Authorization: "Bearer " + token,
        "X-ChalkLee-Page": page, "X-ChalkLee-Workspace": encodeURIComponent(root) },
      body: JSON.stringify({ channel, args: encodeBrowserWire(args) })
    });
    const reply = await response.json();
    if (!response.ok || reply.error) throw new Error(reply.error === UNSUPPORTED_REQUEST ? HOST_OUTDATED : reply.error || "远程连接已断开。");
    return decodeBrowserWire(reply.value);
  };
}

export class DesktopAi {
  private connections = new Map<number, Connection>();
  // Keep a paused selection after disconnect. A later call must never silently run on the local folder.
  private target?: { label: string; connection?: Connection; waiting?: Connection };
  constructor(private enabled: () => boolean, private changed: () => void = () => {}) {}
  get label() { return this.target?.label; }
  get paused() { return Boolean(this.target && !this.target.connection); }
  local() {
    this.target = undefined;
    this.changed();
  }

  leave(window: number) {
    const connection = this.connections.get(window);
    if (!connection) return;
    this.connections.delete(window);
    if (this.target?.connection === connection || this.target?.waiting === connection) this.target = { label: this.target.label };
    connection.controller.abort();
    for (const folder of connection.temporary) void discardTransfer(folder).catch(() => {});
    this.changed();
  }

  private use(current: Connection | undefined): ExternalAiUse {
    if (!this.enabled()) return "off";
    if (!this.target) return "local";
    if (!this.target.connection) return "paused";
    return this.target.connection === current ? "here" : "other";
  }

  private lookup(window: number, address: RemoteAiAddress) {
    const current = this.connections.get(window);
    return current && current.root === address.root && current.page === address.page && current.token === address.token ? current : undefined;
  }

  async control(window: number, origin: string, address: RemoteAiAddress, action: RemoteAiAction, enabled: boolean, send: Send): Promise<RemoteAiState> {
    let current = this.lookup(window, address);
    if (action === "pause" && current && this.target?.connection === current) {
      this.target = { label: this.target.label, waiting: current };
      this.changed();
    }
    // The person chose this same page and folder before the network dropped; nothing else can be taken up this way.
    if (action === "resume" && current && this.target?.waiting === current) {
      const target = this.target;
      const checked = await current.send("remote-ai:check", [], AbortSignal.any([current.controller.signal, AbortSignal.timeout(8000)]));
      if (checked === address.root && this.target === target && this.lookup(window, address) === current) {
        this.target = { label: target.label, connection: current };
        this.changed();
      }
    }
    if (action === "leave" && current) {
      this.leave(window);
      current = undefined;
    }
    if (action === "external" && enabled) {
      if (!address.root || !address.page || !address.token) throw unavailable();
      if (!this.enabled()) throw new Error("请先在本机主窗口的“外部 AI 连接”中允许外部 AI 应用连接。");
      if (!current) {
        this.leave(window);
        current = { ...address, label: `${remoteConnectionName(origin)} 上的 ${address.root}`, send, controller: new AbortController(), temporary: new Set() };
        this.connections.set(window, current);
      }
      const checked = await current.send("remote-ai:check", [], AbortSignal.any([current.controller.signal, AbortSignal.timeout(8000)]));
      if (checked !== address.root || this.lookup(window, address) !== current || !this.enabled()) throw unavailable();
      this.target = { label: current.label, connection: current };
      this.changed();
    } else if (action === "external" && current && this.target?.connection === current) {
      this.local();
    }
    const use = this.use(current);
    return { external: use === "here", use };
  }

  /** Capture the destination before any asynchronous work for this MCP exchange. */
  route(): { notes: string; forward: Forward } | undefined {
    const target = this.target;
    if (!target) return;
    const connection = target.connection;
    return {
      notes: "当前选择了远程工作区。先用 workspace_list 确认位置，文件均通过 ChalkLee 工具操作。conversion_open 的原稿和底稿可在本机读取，交付后由远程电脑保存。",
      forward: async (name, args, agent, signal) => {
        if (!connection || !this.enabled() || target !== this.target || connection !== target.connection) throw unavailable();
        const [{ externalToolResult }, { forwardTool }] = await Promise.all([import("./mcp"), import("./remoteTools")]);
        const stop = AbortSignal.any([signal, connection.controller.signal]);
        const result = await forwardTool(request => {
          if (target !== this.target || !this.enabled()) throw unavailable();
          return connection.send("remote-ai:tool", [request], stop);
        }, name, args, agent, folder => {
          if (stop.aborted) void discardTransfer(folder).catch(() => {});
          else connection.temporary.add(folder);
        });
        stop.throwIfAborted();
        const reply = externalToolResult(result.value);
        for (const { data, mimeType } of result.images ?? []) reply.content.push({ type: "image", data, mimeType });
        return reply;
      }
    };
  }
}
