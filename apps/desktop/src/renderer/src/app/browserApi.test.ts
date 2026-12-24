import { afterEach, expect, it, vi } from "vitest";
import { installBrowserApi, REMOTE_DEVICE_KEY, REMOTE_REMOVED_KEY } from "./browserApi";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("drains pending event batches in order, then waits on the server for the next one", async () => {
  vi.useFakeTimers();
  const browser = new EventTarget();
  vi.stubGlobal("window", browser);
  vi.stubGlobal("location", { protocol: "http:", hash: "#token=test-token", pathname: "/", search: "" });
  vi.stubGlobal("history", { replaceState: vi.fn() });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  const fetch = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ instance: "i1", sequence: 10, more: true, events: [{ channel: "agent-editor:request", value: { id: "first" } }] }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ instance: "i1", sequence: 12, more: false, events: [{ channel: "agent-editor:request", value: { id: "second" } }] }) })
    .mockReturnValueOnce(new Promise(() => {}));
  vi.stubGlobal("fetch", fetch);
  installBrowserApi();
  const receive = vi.fn();
  window.chalkLee.onAgentEditorRequest(receive);
  await vi.advanceTimersByTimeAsync(1);
  expect(receive.mock.calls.map(call => call[0].id)).toEqual(["first", "second"]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(fetch.mock.calls.map(call => call[0])).toEqual(["/api/events?since=0&wait=1", "/api/events?since=10&wait=1&instance=i1", "/api/events?since=12&wait=1&instance=i1"]);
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
  expect(window.chalkLee.browser?.remote).toBe(true);
  await expect(window.chalkLee.restoreWorkspace()).rejects.toThrow("已被移除");
  expect(fetch.mock.calls.some(([, init]) => init?.headers?.Authorization === `Bearer ${"a".repeat(64)}`)).toBe(true);
  expect(local.has(REMOTE_DEVICE_KEY)).toBe(false);
  expect(session.get(REMOTE_REMOVED_KEY)).toBe("1");
  expect(reload).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event("pagehide"));
});

it("says when ChalkLee cannot be reached, and reads everything anew once it has started again", async () => {
  vi.useFakeTimers();
  const browser = new EventTarget();
  vi.stubGlobal("window", browser);
  vi.stubGlobal("location", { protocol: "http:", hash: "#token=test-token", pathname: "/", search: "" });
  vi.stubGlobal("history", { replaceState: vi.fn() });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  const down = () => Promise.reject(new TypeError("Failed to fetch"));
  const fetch = vi.fn(async (url: string, init?: { body?: string }) => {
    if (url.startsWith("/api/invoke")) {
      const { channel } = JSON.parse(init!.body!);
      return { ok: true, json: async () => ({ value: channel === "assistant:list" ? [{ id: "c1" }] : [] }) };
    }
    return { ok: true, json: async () => ({ instance: "i2", reset: true, sequence: 0, more: false, events: [] }) };
  });
  fetch.mockImplementationOnce(async () => ({ ok: true, json: async () => ({ instance: "i1", sequence: 5, more: false, events: [] }) }) as never)
    .mockImplementationOnce(down).mockImplementationOnce(down).mockImplementationOnce(down);
  vi.stubGlobal("fetch", fetch);
  installBrowserApi();
  const states: string[] = [];
  window.chalkLee.browser!.onConnectionChange(state => states.push(state));
  const workspace = vi.fn(), conversations = vi.fn();
  window.chalkLee.onWorkspaceChange(workspace);
  window.chalkLee.assistant!.onEvent(conversations);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(states).toEqual(["reconnecting", "connected"]);
  expect(workspace).toHaveBeenCalledWith(expect.objectContaining({ path: "" }));
  expect(conversations).toHaveBeenCalledWith({ type: "list", conversations: [{ id: "c1" }] });
  fetch.mockImplementation(() => new Promise(() => {}) as never);
  browser.dispatchEvent(new Event("pagehide"));
});

it("passes on only the requests of messages this page sent", async () => {
  vi.useFakeTimers();
  const browser = new EventTarget();
  vi.stubGlobal("window", browser);
  vi.stubGlobal("location", { protocol: "http:", hash: "#token=test-token", pathname: "/", search: "" });
  vi.stubGlobal("history", { replaceState: vi.fn() });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  let page = "";
  const fetch = vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
    page = init?.headers?.["X-ChalkLee-Page"] ?? page;
    if (fetch.mock.calls.length > 1) return new Promise(() => {});
    return { ok: true, json: async () => ({ instance: "i1", sequence: 2, more: false, events: [
      { channel: "assistant:ui-request", value: { page: "someone-else", request: { requestId: "r1", action: "context" } } },
      { channel: "assistant:ui-request", value: { page, request: { requestId: "r2", action: "context" } } }
    ] }) };
  });
  vi.stubGlobal("fetch", fetch);
  installBrowserApi();
  const requests = vi.fn();
  window.chalkLee.assistant!.onUiRequest(requests);
  await vi.advanceTimersByTimeAsync(1);
  expect(page).toMatch(/^[0-9a-f-]{36}$/);
  expect(requests.mock.calls.map(call => call[0].requestId)).toEqual(["r2"]);
  browser.dispatchEvent(new Event("pagehide"));
});

it("binds remote edits and polling to the selected folder, switching only after a successful restore", async () => {
  const storage = new Map([[REMOTE_DEVICE_KEY, "a".repeat(64)]]);
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal("location", { protocol: "http:", hash: "" });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("document", { querySelector: () => ({ getAttribute: () => "remote" }) });
  const folders = [{ path: "/学校/甲", name: "甲" }, { path: "/学校/乙", name: "乙" }];
  const polls: string[] = [], writes: string[] = [];
  let fail = true;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const root = decodeURIComponent((init.headers as Record<string, string>)["X-ChalkLee-Workspace"]);
    if (url.startsWith("/api/events")) { polls.push(root); return new Promise(() => {}); }
    const { channel } = JSON.parse(String(init.body));
    if (channel === "workspace:restore" && root === folders[1].path && fail) return { ok: false, json: async () => ({ error: "工作区无法打开" }) };
    if (channel === "question-basket:write") writes.push(root);
    const value = channel === "workspace:remote-list" ? folders : channel === "workspace:restore" ? { root: { path: root } } : [];
    return { ok: true, json: async () => ({ value }) };
  });
  const start = () => { vi.stubGlobal("window", new EventTarget()); installBrowserApi(); };
  start();
  await expect(window.chalkLee.openWorkspaceFolder(folders[1].path)).rejects.toThrow("工作区无法打开");
  await window.chalkLee.writeQuestionBasket([]);
  fail = false;
  await window.chalkLee.openWorkspaceFolder(folders[1].path);
  await window.chalkLee.writeQuestionBasket([]);
  expect(polls).toEqual(folders.map(item => item.path));
  expect(writes).toEqual(polls);
  window.dispatchEvent(new Event("pagehide"));
  start();
  expect(await window.chalkLee.restoreWorkspace()).toMatchObject({ root: { path: folders[1].path } });
  window.dispatchEvent(new Event("pagehide"));
});

it("uses the selected desktop for AI calls until the page successfully changes workspace", async () => {
  const browser = new EventTarget();
  const model = vi.fn(async () => ({ conversationId: "from-desktop" }));
  const control = vi.fn(async () => ({ models: true, external: false, assistant: "chat", conversion: "paper" }));
  vi.stubGlobal("window", Object.assign(browser, { chalkLeeRemoteWindow: { ai: { model, control } } }));
  vi.stubGlobal("localStorage", { getItem: (key: string) => key === REMOTE_DEVICE_KEY ? "paired" : null, setItem: vi.fn() });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal("location", { protocol: "http:", hash: "" });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("document", { querySelector: () => ({ getAttribute: () => "remote" }) });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("/api/events")) return new Promise(() => {});
    const { channel } = JSON.parse(String(init.body));
    const value = channel === "workspace:remote-list" ? [{ path: "/A" }, { path: "/B" }]
      : channel === "workspace:restore" ? { root: { path: "/B" } }
      : channel === "assistant:status" ? { configured: true, model: "host" } : [];
    return { ok: true, json: async () => ({ value }) };
  });
  installBrowserApi();
  const api = window.chalkLee;
  expect(await api.assistant!.status()).toMatchObject({ model: "host" });
  await api.browser!.localAi!.change("models", true);
  expect(await api.getAiSettings()).toMatchObject({ ready: true, model: "paper" });
  await api.assistant!.retry("id");
  await api.startConversion({ sourcePath: "/A/paper.pdf" });
  expect(model.mock.calls).toEqual([
    [expect.objectContaining({ root: "/A" }), "assistant:retry", ["id"]],
    [expect.objectContaining({ root: "/A" }), "conversion:start", [{ sourcePath: "/A/paper.pdf" }]]
  ]);
  await api.openWorkspaceFolder("/B");
  expect(control).toHaveBeenCalledWith(expect.objectContaining({ root: "/A" }), "leave");
  expect(await api.assistant!.status()).toMatchObject({ model: "host" });
  browser.dispatchEvent(new Event("pagehide"));
});
