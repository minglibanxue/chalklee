import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { AssistantMessageEvent } from "@earendil-works/pi-ai";
import type { ImportCredentials, ProviderStream } from "../conversion/model";
import type { AiPurpose } from "../settings/ai";
import type { CliTurnOptions } from "./cli/run";
import type { CliToolAnswer } from "./cli/runMcp";
import { localModelActions } from "../../shared/remoteAi";

export type ModelInfo = Pick<ImportCredentials, "model" | "api" | "provider" | "reasoningEffort" | "maxOutputTokens" | "contextWindow" | "structureModel"> & {
  cliProvider?: NonNullable<ImportCredentials["cli"]>["provider"];
};
export type Models = Partial<Record<AiPurpose, ModelInfo>>;
type StreamJob = { kind: "stream"; purpose: AiPurpose; context: Parameters<ProviderStream>[1]; json: boolean;
  reasoning?: ImportCredentials["reasoningEffort"]; maxTokens?: number; timeout?: number; structure: boolean; serviceThinking?: boolean };
type CliJob = { kind: "cli"; branch: CliTurnOptions["branch"]; systemPrompt: string };
type Job = StreamJob | CliJob;
export type Work = { id: string; job?: Job };
export type Answer = { events?: AssistantMessageEvent[]; finished?: boolean; message?: Parameters<CliTurnOptions["onMessage"]>[0]; done?: boolean; error?: string };
interface Waiting {
  receive(answer: Answer): void;
  fail(error: Error): void;
  cli?: CliTurnOptions;
}
const disconnected = () => new Error("本机模型连接已断开，请在远程窗口重新开启本机模型。");

/** A paired desktop collects only its requests. Nothing here opens an inbound port on that desktop. */
class Mailbox {
  readonly waiting = new Map<string, Waiting>();
  private queue: Work[] = [];
  private wake?: () => void;
  readonly connection = new AbortController();
  private closed = false;
  private timer?: NodeJS.Timeout;
  constructor(readonly root: string, readonly page: string, readonly models: Models, private remove: () => void) { this.touch(); }
  private touch() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.close(), 45_000);
    this.timer.unref();
  }
  close() {
    this.closed = true;
    this.connection.abort();
    clearTimeout(this.timer);
    this.remove();
    this.wake?.();
    for (const item of this.waiting.values()) item.fail(disconnected());
    this.queue = [];
  }
  async poll() {
    this.touch();
    if (!this.queue.length && !this.closed) await new Promise<void>(resolve => {
      this.wake?.();
      const timer = setTimeout(() => this.wake?.(), 15000);
      this.wake = () => { clearTimeout(timer); this.wake = undefined; resolve(); };
    });
    if (this.closed) throw disconnected();
    return this.queue.splice(0, 4);
  }
  ask(job: Job, signal: AbortSignal | undefined, receive: Waiting["receive"], cli?: CliTurnOptions) {
    return new Promise<void>((resolve, reject) => {
      if (this.closed) throw disconnected();
      signal?.throwIfAborted();
      const id = randomUUID();
      const finish = (error?: Error) => {
        if (!this.waiting.delete(id)) return;
        signal?.removeEventListener("abort", abort);
        if (error) reject(error); else resolve();
      };
      const abort = () => {
        this.queue.push({ id }); this.wake?.();
        finish(new Error("已停止。"));
      };
      signal?.addEventListener("abort", abort, { once: true });
      this.waiting.set(id, { cli, fail: finish, receive: answer => {
        if (answer.error) return finish(new Error(answer.error));
        try { receive(answer); } catch { return finish(new Error("本机模型的回答无效。")); }
        if (answer.done) finish();
      } });
      this.queue.push({ id, job });
      this.wake?.();
    });
  }
  credentials(purpose: AiPurpose): ImportCredentials {
    if (this.closed) throw disconnected();
    const info = this.models[purpose];
    if (!info?.model) throw new Error(purpose === "conversion" ? "请在本机主窗口选择转换模型。" : "请在本机主窗口选择对话模型。");
    // Never accept a URL, key, executable, or command line from a paired device.
    return {
      model: info.model, api: info.api, provider: info.provider, structureModel: info.structureModel,
      maxOutputTokens: info.maxOutputTokens, contextWindow: info.contextWindow, reasoningEffort: info.reasoningEffort,
      baseUrl: "https://desktop.invalid", apiKey: "chalklee-paired-desktop",
      ...(info.cliProvider ? { cli: { provider: info.cliProvider } } : {}),
      relay: {
        signal: this.connection.signal,
        stream: (credentials, json) => this.stream(purpose, credentials, json),
        turn: options => this.ask({ kind: "cli", branch: options.branch, systemPrompt: options.systemPrompt }, options.signal, answer => {
          if (answer.message) options.onMessage(answer.message, !!answer.finished);
        }, options)
      }
    };
  }
  private async stream(purpose: AiPurpose, credentials: ImportCredentials, json: boolean): Promise<ProviderStream> {
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    return (model, context, options) => {
      const stream = createAssistantMessageEventStream();
      let ended = false;
      void this.ask({ kind: "stream", purpose, context, json, reasoning: credentials.reasoningEffort,
        serviceThinking: credentials.serviceThinking, maxTokens: credentials.maxOutputTokens, timeout: credentials.answerTimeoutMs,
        structure: !!credentials.structureModel && credentials.model === credentials.structureModel
      }, options?.signal, answer => {
        for (const event of answer.events ?? []) {
          stream.push(event);
          if (event.type === "done" || event.type === "error") ended = true;
        }
        if (answer.done && !ended) throw disconnected();
      }).catch(error => {
        const reason = options?.signal?.aborted ? "aborted" : "error";
        stream.push({ type: "error", reason, error: {
          role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
          errorMessage: error.message, stopReason: reason, usage: { input: 0, output: 0, totalTokens: 0, cacheRead: 0, cacheWrite: 0,
            cost: { input: 0, output: 0, total: 0, cacheRead: 0, cacheWrite: 0 } }
        } });
      }).finally(() => stream.end());
      return stream;
    };
  }
}

export const modelSource = new AsyncLocalStorage<Mailbox | undefined>();
export class ModelRelays {
  private boxes = new Map<string, Mailbox>();
  async handle(root: string, page: string, channel: string, [key, first, second, third]: any[], invoke: (channel: string, args: unknown[]) => Promise<unknown>) {
    if (channel === "remote-ai:connect") {
      for (const box of this.boxes.values()) if (box.page === page && box.root === root) box.close();
      const id = randomUUID();
      this.boxes.set(id, new Mailbox(root, page, first, () => this.boxes.delete(id)));
      return id;
    }
    const box = this.boxes.get(key);
    if (!box || box.root !== root || box.page !== page) throw disconnected();
    switch (channel) {
      case "remote-ai:close": return box.close();
      case "remote-ai:poll": return box.poll();
      case "remote-ai:answer": return box.waiting.get(first)?.receive(second);
      case "remote-ai:run":
        if (!localModelActions.has(first) || !Array.isArray(second)) throw new Error("不支持这项操作。");
        return modelSource.run(box, () => invoke(first, second));
      case "remote-ai:call": {
        const cli = box.waiting.get(first)?.cli;
        if (!cli || cli.signal.aborted) throw disconnected();
        return modelSource.run(box, () => cli.callTool(second, third.args, third.id, cli.signal)) satisfies Promise<CliToolAnswer>;
      }
      default: throw disconnected();
    }
  }
}
