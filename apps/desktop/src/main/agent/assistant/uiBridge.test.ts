import { describe, expect, it, vi } from "vitest";
import { AssistantUiBridge } from "./uiBridge";

describe("AssistantUiBridge", () => {
  it("holds requests until the page listens, as when an agent's call arrives just after it opened ChalkLee", async () => {
    const send = vi.fn(() => true);
    const bridge = new AssistantUiBridge(send, () => true);
    const reply = bridge.request({ action: "file-trash", path: "a.chalklee" } as never);
    expect(send).not.toHaveBeenCalled();
    bridge.ready();
    expect(send).toHaveBeenCalledTimes(1);
    const [request] = send.mock.calls[0] as unknown as [{ requestId: string }];
    bridge.reply({ requestId: request.requestId, value: "ok" });
    await expect(reply).resolves.toBe("ok");
    // Once listening, requests go straight to the page; a reload holds them again.
    bridge.request({ action: "file-trash", path: "b.chalklee" } as never).catch(() => undefined);
    expect(send).toHaveBeenCalledTimes(2);
    bridge.notReady();
    bridge.request({ action: "file-trash", path: "c.chalklee" } as never).catch(() => undefined);
    expect(send).toHaveBeenCalledTimes(2);
    bridge.close();
  });

  it("fails at once when there is no window to wait for", async () => {
    const bridge = new AssistantUiBridge(() => false, () => false);
    await expect(bridge.request({ action: "file-trash", path: "a.chalklee" } as never)).rejects.toThrow("请先打开 ChalkLee 窗口");
  });

  it("speaks of the browser page when that is what is gone or silent", async () => {
    vi.useFakeTimers();
    try {
      const messages = { gone: "发出这条消息的浏览器页面已关闭。", silent: "浏览器页面没有响应，请确认页面仍然打开后重试。" };
      let open = true;
      const bridge = new AssistantUiBridge(() => open, () => true, messages);
      bridge.ready();
      const silent = bridge.request({ action: "context" } as never, 1000);
      expect(bridge.idle).toBe(false);
      vi.advanceTimersByTime(1000);
      await expect(silent).rejects.toThrow(messages.silent);
      expect(bridge.idle).toBe(true);
      open = false;
      await expect(bridge.request({ action: "context" } as never)).rejects.toThrow(messages.gone);
    } finally { vi.useRealTimers(); }
  });
});
