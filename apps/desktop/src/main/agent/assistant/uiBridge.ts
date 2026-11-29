import { randomUUID } from "node:crypto";
import type { AssistantUiAction, AssistantUiReply, AssistantUiRequest } from "../../../shared/agent/assistant";

/** Requests the window performs for the assistant, so tabs, editors and the basket stay in step. */
export class AssistantUiBridge {
  private pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  private listening = false;
  /** Requests made while the page was still loading; a message sent before it subscribes would be lost. */
  private waiting: AssistantUiRequest[] = [];
  /** `available`: a window exists, so a request can wait for its page instead of failing at once. */
  constructor(private readonly send: (request: AssistantUiRequest) => boolean, private readonly available: () => boolean = () => true) {}

  /** The page subscribed to requests (as when an agent's call arrives just after it opened ChalkLee): deliver the waiting ones. */
  ready() {
    this.listening = true;
    const waiting = this.waiting;
    this.waiting = [];
    for (const request of waiting) if (this.pending.has(request.requestId)) this.deliver(request);
  }

  /** The page is loading again, has gone, or its window closed. */
  notReady() { this.listening = false; }

  request<T = unknown>(action: AssistantUiAction, timeoutMs = 60_000): Promise<T> {
    const request = { ...action, requestId: randomUUID() } as AssistantUiRequest;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.requestId);
        reject(new Error("ChalkLee 窗口没有响应，请确认窗口已打开后重试。"));
      }, timeoutMs);
      this.pending.set(request.requestId, { resolve: value => resolve(value as T), reject, timer });
      if (this.listening || !this.available()) this.deliver(request);
      else this.waiting.push(request);
    });
  }

  private deliver(request: AssistantUiRequest) {
    if (this.send(request)) return;
    const pending = this.pending.get(request.requestId);
    if (!pending) return;
    clearTimeout(pending.timer); this.pending.delete(request.requestId);
    pending.reject(new Error("请先打开 ChalkLee 窗口。"));
  }

  reply(reply: AssistantUiReply) {
    const pending = this.pending.get(reply.requestId);
    if (!pending) return;
    this.pending.delete(reply.requestId); clearTimeout(pending.timer);
    if (reply.error) pending.reject(new Error(reply.error)); else pending.resolve(reply.value);
  }

  close() {
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error("ChalkLee 已关闭。")); }
    this.pending.clear();
    this.waiting = [];
  }
}
