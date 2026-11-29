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
});
