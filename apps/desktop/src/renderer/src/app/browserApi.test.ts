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

it("uses the restored default workspace for desktop AI when the host did not list folders", async () => {
  const control = vi.fn(async () => ({ external: true }));
  vi.stubGlobal("window", Object.assign(new EventTarget(), { chalkLeeRemoteWindow: { ai: { control } } }));
  vi.stubGlobal("localStorage", { getItem: (key: string) => key === REMOTE_DEVICE_KEY ? "paired" : "/old" });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal("location", { protocol: "http:", hash: "" });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("document", { querySelector: () => ({ getAttribute: () => "remote" }) });
  const root = "/学校/当前";
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("/api/events")) return new Promise(() => {});
    const { channel } = JSON.parse(String(init.body));
    if (channel === "workspace:remote-list" || channel === "question-tagging:read") return { ok: false, json: async () => ({ error: "不支持的浏览器操作。" }) };
    const value = { listing: JSON.stringify({ root: { path: root, children: [] } }), separator: "/" };
    return { ok: true, json: async () => ({ value }) };
  });
  installBrowserApi();
  const api = window.chalkLee;
  await expect(api.setMcpEnabled(true)).rejects.toThrow("工作区");
  expect(control).not.toHaveBeenCalled();
  await api.restoreWorkspace();
  await api.setMcpEnabled(true);
  expect(control).toHaveBeenCalledWith(expect.objectContaining({ root }), "external", true);
  await expect(api.readQuestionTagging!()).rejects.toThrow("更新远程电脑上的 ChalkLee");
  window.dispatchEvent(new Event("pagehide"));
  expect(control).toHaveBeenCalledWith(expect.objectContaining({ root }), "leave");
});

it("stops external AI apps while the workspace is out of reach and takes the same one up again after", async () => {
  vi.useFakeTimers();
  try {
    const control = vi.fn(async (_address: unknown, _action: string) => ({ external: true, use: "here" }));
    vi.stubGlobal("window", Object.assign(new EventTarget(), { chalkLeeRemoteWindow: { ai: { control } } }));
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === REMOTE_DEVICE_KEY ? "paired" : null, setItem: vi.fn() });
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn() });
    vi.stubGlobal("location", { protocol: "http:", hash: "" });
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    vi.stubGlobal("document", { querySelector: () => ({ getAttribute: () => "remote" }) });
    let polls = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.startsWith("/api/events")) {
        if (++polls === 1) return { ok: false, status: 409 };
        if (polls > 2) return new Promise(() => {});
        return { ok: true, status: 200, json: async () => ({ instance: "a", sequence: 1, events: [] }) };
      }
      const { channel } = JSON.parse(String(init.body));
      return { ok: true, json: async () => ({ value: channel === "workspace:remote-list" ? [{ path: "/A" }] : [] }) };
    });
    installBrowserApi();
    await vi.advanceTimersByTimeAsync(100);
    expect(control.mock.calls.map(call => call[1])).toEqual(["pause"]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(control.mock.calls.map(call => call[1])).toEqual(["pause", "resume"]);
    expect(control).toHaveBeenLastCalledWith(expect.objectContaining({ root: "/A" }), "resume");
  } finally { vi.useRealTimers(); }
});

it("keeps ChalkLee AI settings, chat and conversions on the server when connecting a desktop's external apps", async () => {
  const browser = new EventTarget();
  const control = vi.fn(async () => ({ external: true }));
  vi.stubGlobal("window", Object.assign(browser, { chalkLeeRemoteWindow: { ai: { control } } }));
  vi.stubGlobal("localStorage", { getItem: (key: string) => key === REMOTE_DEVICE_KEY ? "paired" : null, setItem: vi.fn() });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal("location", { protocol: "http:", hash: "" });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("document", { querySelector: (selector: string) => ({ getAttribute: () => selector.includes("chalklee-server") ? "headless" : "remote" }) });
  const calls: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("/api/events")) return new Promise(() => {});
    const { channel, args } = JSON.parse(String(init.body));
    calls.push([(init.headers as Record<string, string>)["X-ChalkLee-Workspace"], channel, args]);
    const value = channel === "workspace:remote-list" ? [{ path: "/A" }, { path: "/B" }]
      : channel === "workspace:restore" ? { root: { path: "/B" } }
      : channel === "assistant:status" ? { configured: true, model: "host" }
      : channel === "ai:settings" ? { ready: true, model: "paper" } : [];
    return { ok: true, json: async () => ({ value }) };
  });
  installBrowserApi();
  const api = window.chalkLee;
  expect(await api.assistant!.status()).toMatchObject({ model: "host" });
  await api.setMcpEnabled(true);
  expect(await api.getAiSettings()).toMatchObject({ ready: true, model: "paper" });
  await api.selectAiModel("service", "chat");
  await api.setAssistantUsageLimit(true);
  await api.selectConversionModel("service", "paper");
  await api.selectRedrawModel(null);
  await api.assistant!.retry("id");
  await api.startConversion({ sourcePath: "/A/paper.pdf" });
  expect(calls).toEqual(expect.arrayContaining([
    ["%2FA", "ai:select-model", ["service", "chat"]],
    ["%2FA", "ai:set-assistant-usage-limit", [true]],
    ["%2FA", "ai:select-conversion-model", ["service", "paper"]],
    ["%2FA", "ai:select-redraw-model", [null]],
    ["%2FA", "assistant:retry", ["id"]],
    ["%2FA", "conversion:start", [{ sourcePath: "/A/paper.pdf" }]]
  ]));
  expect(control).toHaveBeenCalledTimes(1);
  expect(control).toHaveBeenCalledWith(expect.objectContaining({ root: "/A" }), "external", true);
  await api.openWorkspaceFolder("/B");
  expect(control).toHaveBeenCalledWith(expect.objectContaining({ root: "/A" }), "leave");
  expect(await api.assistant!.status()).toMatchObject({ model: "host" });
  expect(calls).toContainEqual(["%2FB", "assistant:status", []]);
  browser.dispatchEvent(new Event("pagehide"));
});
