import { aiModelLabel, aiProviderPreset } from "../../shared/settings/aiProviders";
import type { RemoteAiAction, RemoteAiAddress, RemoteAiState } from "../../shared/remoteAi";
import { decodeBrowserWire, encodeBrowserWire } from "../../shared/browserWire";
import { DesktopModels, type Choices, type Send } from "./desktopModels";
import { discardTransfer } from "./remoteFiles";
import type { createChalkLeeMcp } from "./mcp";

type Forward = NonNullable<NonNullable<Parameters<typeof createChalkLeeMcp>[1]>["forward"]>;
interface Connection extends RemoteAiAddress {
  label: string;
  send: Send;
  controller: AbortController;
  models?: DesktopModels;
  temporary: Set<string>;
}

function displayName(choice: Choices["assistant"]) {
  if (!choice?.cli) return choice?.model;
  const label = aiProviderPreset(choice.cli.provider).label;
  return choice.model === "default" ? label : label + " " + aiModelLabel(choice.cli.provider, choice.model);
}

const unavailable = () => new Error("外部 AI 的远程工作区已断开。请在远程窗口重新连接，或在主窗口的“外部 AI 连接”中切回本地。");

/** The origin comes from the desktop's window registry, never from IPC data or an agent's arguments. */
export function pairedRequest(origin: string, { page, root, token }: RemoteAiAddress, request: typeof fetch): Send {
  return async (channel, args, signal) => {
    const response = await request(origin + "/api/invoke", { method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json", Origin: origin, Authorization: "Bearer " + token,
        "X-ChalkLee-Page": page, "X-ChalkLee-Workspace": encodeURIComponent(root) },
      body: JSON.stringify({ channel, args: encodeBrowserWire(args) })
    });
    const reply = await response.json();
    if (!response.ok || reply.error) throw new Error(reply.error === "不支持的浏览器操作。" ? "请先更新远程电脑上的 ChalkLee。" : reply.error || "远程连接已断开。");
    return decodeBrowserWire(reply.value);
  };
}

export class DesktopAi {
  private connections = new Map<number, Connection>();
  // Keep a paused selection after disconnect. A later call must never silently run on the local folder.
  private target?: { label: string; connection?: Connection };
  constructor(private enabled: () => boolean, private choices: () => Promise<Choices>) {}
  get label() { return this.target && (this.target.connection ? this.target.label : "已暂停，" + this.target.label); }
  local() { this.target = undefined; }

  leave(window: number) {
    const connection = this.connections.get(window);
    if (!connection) return;
    this.connections.delete(window);
    if (this.target?.connection === connection) delete this.target.connection;
    connection.controller.abort();
    connection.models?.close();
    for (const folder of connection.temporary) void discardTransfer(folder).catch(() => {});
  }

  private lookup(window: number, address: RemoteAiAddress) {
    const current = this.connections.get(window);
    return current && current.root === address.root && current.page === address.page && current.token === address.token ? current : undefined;
  }

  async control(window: number, origin: string, address: RemoteAiAddress, action: RemoteAiAction, enabled: boolean, send: Send): Promise<RemoteAiState> {
    let current = this.lookup(window, address);
    if (action === "pause" && current) {
      if (this.target?.connection === current) delete this.target.connection;
      current.models?.close();
    }
    if (action === "leave" && current) { this.leave(window); current = undefined; }
    if (action === "models" || action === "external") {
      if (enabled) {
        if (!address.root || !address.page || !address.token) throw unavailable();
        if (!current) {
          this.leave(window);
          current = { ...address, label: origin + "  " + address.root, send, controller: new AbortController(), temporary: new Set() };
          this.connections.set(window, current);
        }
        const checked = await current.send("remote-ai:check", [], AbortSignal.any([current.controller.signal, AbortSignal.timeout(8000)]));
        if (checked !== address.root || this.lookup(window, address) !== current) throw unavailable();
      }
      if (action === "external") {
        if (enabled && current) {
          if (!this.enabled()) throw new Error("请先在本机主窗口的“外部 AI 连接”中允许外部 AI 应用连接。");
          this.target = { label: current.label, connection: current };
        } else if (current && this.target?.connection === current) this.local();
      } else if (current) {
        current.models?.close();
        current.models = undefined;
        if (enabled) {
          const models = new DesktopModels(current.send, await this.choices());
          if (this.lookup(window, address) !== current) { models.close(); throw unavailable(); }
          current.models = models;
        }
      }
    }
    return {
      external: !!current && this.target?.connection === current && this.enabled(), models: !!current?.models,
      assistant: displayName(current?.models?.choices.assistant), conversion: displayName(current?.models?.choices.conversion),
      disconnected: current?.models?.disconnected
    };
  }

  async model(window: number, address: RemoteAiAddress, channel: string, args: unknown[]) {
    const provider = this.lookup(window, address)?.models;
    if (!provider) throw new Error("请重新开启本机模型。");
    return provider.run(channel, args);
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
