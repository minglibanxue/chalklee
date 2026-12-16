import { afterEach, expect, it, vi } from "vitest";
import { installBrowserApi, REMOTE_DEVICE_KEY, REMOTE_REMOVED_KEY } from "./browserApi";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("drains pending event batches in order before returning to normal polling", async () => {
  vi.useFakeTimers();
  const browser = new EventTarget();
  vi.stubGlobal("window", browser);
  vi.stubGlobal("location", { protocol: "http:", hash: "#token=test-token", pathname: "/", search: "" });
  vi.stubGlobal("history", { replaceState: vi.fn() });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  const fetch = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ sequence: 10, more: true, events: [{ channel: "agent-editor:request", value: { id: "first" } }] }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ sequence: 12, more: false, events: [{ channel: "agent-editor:request", value: { id: "second" } }] }) })
    .mockResolvedValue({ ok: true, json: async () => ({ sequence: 12, more: false, events: [] }) });
  vi.stubGlobal("fetch", fetch);
  installBrowserApi();
  const receive = vi.fn();
  window.chalkLee.onAgentEditorRequest(receive);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetch.mock.calls.map(call => call[0])).toEqual(["/api/events?since=0", "/api/events?since=10"]);
  expect(receive.mock.calls.map(call => call[0].id)).toEqual(["first", "second"]);
  await vi.advanceTimersByTimeAsync(750);
  expect(fetch.mock.calls.map(call => call[0])).toEqual(["/api/events?since=0", "/api/events?since=10", "/api/events?since=12"]);
  browser.dispatchEvent(new Event("pagehide"));
});

it("sends an unpaired device to pairing, and back there once ChalkLee removes it", async () => {
  const storage = (values: Map<string, string>) => ({ getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } });
  const local = new Map<string, string>(), session = new Map<string, string>();
  const reload = vi.fn();
  vi.stubGlobal("document", { querySelector: () => ({ getAttribute: () => "remote" }) });
  vi.stubGlobal("localStorage", storage(local));
  vi.stubGlobal("sessionStorage", storage(session));
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("location", { protocol: "http:", hash: "", pathname: "/", search: "", reload });
  vi.stubGlobal("navigator", { platform: "iPad" });
  expect(installBrowserApi()).toBe("remote-unpaired");
  expect(window.chalkLee).toBeUndefined();

  local.set(REMOTE_DEVICE_KEY, "a".repeat(64));
  const fetch = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: "这台设备尚未配对或已被移除。", unpaired: true }) });
  vi.stubGlobal("fetch", fetch);
  expect(installBrowserApi()).toBe("remote");
  expect(window.chalkLee.browser).toEqual({ remote: true });
  await expect(window.chalkLee.restoreWorkspace()).rejects.toThrow("已被移除");
  expect(fetch.mock.calls.some(([, init]) => init?.headers?.Authorization === `Bearer ${"a".repeat(64)}`)).toBe(true);
  expect(local.has(REMOTE_DEVICE_KEY)).toBe(false);
  expect(session.get(REMOTE_REMOVED_KEY)).toBe("1");
  expect(reload).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event("pagehide"));
});
