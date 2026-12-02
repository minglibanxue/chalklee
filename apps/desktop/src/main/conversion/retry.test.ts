import { describe, expect, it, vi } from "vitest";
import { setTimeout as delay } from "node:timers/promises";
vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn(async (_ms, _value, options) => options?.signal?.throwIfAborted()) }));
import { isRateLimitFailure } from "../../shared/conversion/failure";
import { isTransientImportFailure, RequestPace, runImportWithRecovery } from "./retry";

const BURST = 'Error: 429: {"code":"Throttling.BurstRate","message":"Request rate increased too quickly. To ensure system stability, please adjust your client logic."}';

describe("a service that turns requests away for coming too fast", () => {
  const signal = new AbortController().signal;
  const waits = () => vi.mocked(delay).mock.calls.map(([ms]) => ms);

  it("is told apart from an empty balance, another hiccup and a page number", () => {
    for (const message of [BURST, "429 rate limit, retry later", "Too Many Requests", "请求过于频繁，请稍后再试。"]) expect(isRateLimitFailure(message)).toBe(true);
    for (const message of ['429: {"code":"insufficient_quota","message":"Allocated quota exceeded"}', "余额不足", "Request timed out.", "第 429 页内容识别未完成", "500 server error"]) expect(isRateLimitFailure(message)).toBe(false);
  });

  it("gets its requests one after another once it has turned a burst away, and at once while it takes them", async () => {
    vi.mocked(delay).mockClear();
    let now = 1000;
    const pace = new RequestPace(() => now);
    await pace.turn(signal); await pace.turn(signal);
    expect(waits()).toEqual([]);
    // Ten pages sent together come back together: that is one sign.
    for (let page = 0; page < 10; page++) { now += 50; pace.limited(); }
    await pace.turn(signal); await pace.turn(signal); await pace.turn(signal);
    expect(waits()).toEqual([3550, 4350, 5150]);
    now += 200000;
    await pace.turn(signal);
    expect(waits()).toHaveLength(3);
  });

  it("waits longer while it keeps turning them away, up to half a minute, and starts over after it has recovered", async () => {
    let now = 1000;
    const pace = new RequestPace(() => now), seen: unknown[] = [];
    for (let round = 0; round < 5; round++) {
      vi.mocked(delay).mockClear();
      pace.limited();
      await pace.turn(signal);
      seen.push(waits()[0]);
      now += Number(waits()[0]) + 3000;
    }
    expect(seen).toEqual([4000, 8000, 16000, 30000, 30000]);
    now += 200000;
    vi.mocked(delay).mockClear();
    pace.limited(); await pace.turn(signal);
    expect(waits()).toEqual([4000]);
  });

  it("sends a request again only a few times, from where it was, without holding up another service", async () => {
    const failed = { role: "assistant", stopReason: "error", errorMessage: BURST }, done = { role: "assistant", stopReason: "stop" };
    const tool = { role: "toolResult", content: [{ type: "image", data: "latest source" }] };
    const agentAt = (baseUrl: string, replies: object[]): any => {
      const agent: any = { state: { model: { baseUrl }, messages: [tool, failed] }, continue: vi.fn(async () => { agent.state.messages.push(replies.shift() ?? failed); }) };
      return agent;
    };
    const start = vi.fn(async () => {}), notify = vi.fn();
    const recovers = agentAt("https://burst.example", [failed, done]);
    await runImportWithRecovery(recovers, start, signal, notify);
    expect(recovers.continue).toHaveBeenCalledTimes(2);
    expect(recovers.state.messages).toEqual([tool, done]);
    expect(start).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(2); expect(notify).toHaveBeenCalledWith(false);

    const never = agentAt("https://burst.example", []);
    await runImportWithRecovery(never, start, signal);
    expect(never.continue).toHaveBeenCalledTimes(4);
    expect(never.state.messages).toEqual([tool, failed]);

    vi.mocked(delay).mockClear();
    const elsewhere: any = { state: { model: { baseUrl: "https://other.example" }, messages: [tool, done] }, continue: vi.fn() };
    await runImportWithRecovery(elsewhere, start, signal);
    expect(waits()).toEqual([]);
    const next: any = { state: { model: { baseUrl: "https://burst.example" }, messages: [tool, done] }, continue: vi.fn() };
    await runImportWithRecovery(next, start, signal);
    expect(waits()).toHaveLength(1);
  });

  it("can be stopped while it waits", async () => {
    const controller = new AbortController();
    const agent: any = { state: { model: { baseUrl: "https://stop.example" }, messages: [{ role: "user" }, { role: "assistant", stopReason: "error", errorMessage: BURST }] }, continue: vi.fn() };
    await expect(runImportWithRecovery(agent, async () => {}, controller.signal, () => controller.abort())).rejects.toThrow();
    expect(agent.continue).not.toHaveBeenCalled();
  });
});

describe("request recovery", () => {
  it("does not retry exhausted quota as a transient 429", () => {
    expect(isTransientImportFailure('429: {"code":"insufficient_quota","message":"Allocated quota exceeded"}')).toBe(false);
    expect(isTransientImportFailure("429 rate limit, retry later")).toBe(true);
  });
  it("recognizes a provider stream truncation as a transient failure", () => {
    expect(isTransientImportFailure("Stream ended without finish_reason")).toBe(true);
    expect(isTransientImportFailure("invalid image dimensions")).toBe(false);
  });
  it("retries an HTTP 200 response body terminated by the socket exactly once", async () => {
    expect(isTransientImportFailure("terminated")).toBe(true);
    expect(isTransientImportFailure("TypeError: terminated")).toBe(true);
    expect(isTransientImportFailure("UND_ERR_SOCKET: other side closed")).toBe(true);
    expect(isTransientImportFailure("account terminated")).toBe(false);
    const message = { role: "assistant", stopReason: "error", errorMessage: "terminated" };
    const user = { role: "user", content: [{ type: "text", text: "current page" }] };
    const agent: any = { state: { messages: [user, message] }, continue: vi.fn(async () => { agent.state.messages.push(message); }) };
    await runImportWithRecovery(agent, async () => {}, new AbortController().signal);
    expect(agent.continue).toHaveBeenCalledTimes(1);
    expect(agent.state.messages).toEqual([user, message]);
  });
  it("optionally waits one minute for a quota window and stops if the repeated request still fails", async () => {
    const failed = { role: "assistant", stopReason: "error", errorMessage: "429 insufficient_quota Allocated quota exceeded" };
    const tool = { role: "toolResult", content: [{ type: "image", data: "latest source" }] };
    const agent: any = { state: { messages: [tool, failed] }, continue: vi.fn(async () => { agent.state.messages.push(failed); }) };
    const signal = new AbortController().signal;
    await runImportWithRecovery(agent, async () => {}, signal);
    expect(agent.continue).not.toHaveBeenCalled();
    const notify = vi.fn();
    await runImportWithRecovery(agent, async () => {}, signal, notify, true);
    expect(delay).toHaveBeenLastCalledWith(60000, undefined, { signal });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(agent.continue).toHaveBeenCalledTimes(1);
    expect(agent.state.messages[0]).toBe(tool);
    expect(agent.state.messages.at(-1)).toBe(failed);
  });
  it("allows cancellation during a quota wait", async () => {
    const controller = new AbortController();
    const agent: any = { state: { messages: [{ role: "user" }, { role: "assistant", stopReason: "error", errorMessage: "Allocated quota exceeded" }] }, continue: vi.fn() };
    await expect(runImportWithRecovery(agent, async () => {}, controller.signal, () => controller.abort(), true)).rejects.toThrow();
    expect(agent.continue).not.toHaveBeenCalled();
  });
  it("continues a timed-out request from its latest tool images without executing tools again", async () => {
    const tool = { role: "toolResult", content: [{ type: "image", data: "crop" }] };
    const agent: any = { state: { messages: [{ role: "user" }, tool, { role: "assistant", stopReason: "error", errorMessage: "Request timed out." }] }, continue: vi.fn(async () => {}) };
    const start = vi.fn(async () => {});
    await runImportWithRecovery(agent, start, new AbortController().signal);
    expect(start).toHaveBeenCalledTimes(1);
    expect(agent.continue).toHaveBeenCalledTimes(1);
    expect(agent.state.messages.at(-1)).toBe(tool);
  });
  it("never retries authentication errors or cancellation", async () => {
    const agent: any = { state: { messages: [{ role: "user" }, { role: "assistant", stopReason: "error", errorMessage: "401 Unauthorized" }] }, continue: vi.fn() };
    await runImportWithRecovery(agent, async () => {}, new AbortController().signal);
    expect(agent.continue).not.toHaveBeenCalled();
    const controller = new AbortController();
    await expect(runImportWithRecovery(agent, async () => { controller.abort(); }, controller.signal)).rejects.toThrow();
    expect(agent.continue).not.toHaveBeenCalled();
  });
});
