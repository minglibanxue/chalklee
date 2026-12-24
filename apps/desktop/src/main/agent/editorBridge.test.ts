import { randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AgentEditorBridge } from "./editorBridge";
import { connectAgentEditor } from "../../renderer/src/workspace/agentEditor";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import type { AgentEditorRequest } from "../../shared/agent/editing";

describe("agent editor bridge", () => {
  it("recovers a missed read on the next heartbeat and ignores late notifications for the same request", async () => {
    vi.useFakeTimers();
    const bridge = new AgentEditorBridge(), file = "/paper.chalklee", owner = "desktop:1", id = randomUUID();
    const sent = vi.fn<(request: AgentEditorRequest) => void>();
    let notify!: (request: AgentEditorRequest) => void;
    const snapshot = { document: createEmptyChalkLeeDocument("老师未保存的补充"), modifiedAt: 1, dirty: true,
      assets: [{ id: "image", path: "assets/new.png", mediaType: "image/png", dataBase64: "AQID" }] };
    const handle = vi.fn(async (request: AgentEditorRequest) => {
      // A slow read can still be in flight at the following heartbeat.
      await new Promise(resolve => setTimeout(resolve, 5500));
      bridge.reply(owner, { ...request, snapshot: request.includeResources ? snapshot : undefined });
    });
    vi.stubGlobal("window", Object.assign(new EventTarget(), { chalkLee: {
      onAgentEditorRequest(listener: typeof notify) { notify = listener; return () => {}; },
      registerAgentEditor: async (editorId: string, path: string) => bridge.register(owner, editorId, path, sent),
      unregisterAgentEditor: async (editorId: string) => bridge.unregister(owner, editorId)
    } }));
    const stop = connectAgentEditor(id, file, handle, vi.fn());
    try {
      const reading = bridge.read(file, true);
      const original = sent.mock.calls[0][0];
      expect(handle).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(5000);
      expect(handle).toHaveBeenCalledExactlyOnceWith(original);
      notify(original);
      await vi.advanceTimersByTimeAsync(5500);
      expect(await reading).toEqual([snapshot]);
      notify(original);
      expect(handle).toHaveBeenCalledOnce();
      window.dispatchEvent(new Event("pagehide"));
      expect(bridge.paths()).toEqual([]);
    } finally { stop(); bridge.close(); vi.unstubAllGlobals(); vi.useRealTimers(); }
  });
  it("never replays edit operations or hands another editor the pending read", async () => {
    const bridge = new AgentEditorBridge(), owner = "browser:tab", id = randomUUID(), file = "/paper.chalklee";
    const send = vi.fn<(request: AgentEditorRequest) => void>();
    bridge.register(owner, id, file, send);
    const reading = bridge.read(file);
    const other = randomUUID();
    expect(bridge.register("desktop", other, file, vi.fn())).toBeUndefined();
    bridge.unregister("desktop", other);
    bridge.reply(owner, { ...send.mock.calls[0][0], snapshot: { document: createEmptyChalkLeeDocument("试卷"), modifiedAt: 1, dirty: false } });
    await reading;
    const preparing = bridge.prepare(file);
    expect(bridge.register(owner, id, file, send)).toBeUndefined();
    bridge.unregister(owner, id);
    await expect(preparing).rejects.toThrow("已关闭");
    bridge.close();
  });
  it("does not revive a closed tab or window when a registration finishes late", async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-editor-")));
    const file = path.join(root, "试卷.chalklee"), bridge = new AgentEditorBridge(), id = randomUUID();
    try {
      await writeFile(file, "");
      for (const close of [() => bridge.unregister("desktop", id), () => bridge.unregisterOwner("desktop")]) {
        await bridge.registerFile("desktop", id, file, root, vi.fn());
        expect(bridge.paths()).toEqual([file]);
        const heartbeat = bridge.registerFile("desktop", id, file, root, vi.fn());
        close();
        await heartbeat;
        expect(bridge.paths()).toEqual([]);
      }
      const old = vi.fn(), owner = "browser:tab";
      let resume!: (root: string) => void;
      const slow = bridge.registerFile(owner, id, file, new Promise(resolve => { resume = resolve; }), old);
      const document = createEmptyChalkLeeDocument("未保存的修改");
      await bridge.registerFile(owner, randomUUID(), file, root, request => {
        bridge.reply(owner, { ...request, snapshot: { document, modifiedAt: 1, dirty: true } });
      });
      resume(root);
      await slow;
      expect(await bridge.read(file)).toEqual([{ document, modifiedAt: 1, dirty: true }]);
      expect(old).not.toHaveBeenCalled();
    } finally { bridge.close(); await rm(root, { recursive: true, force: true }); }
  });
  it("ends pending requests on close and never transfers a prepared write to a replacement editor", async () => {
    const bridge = new AgentEditorBridge(), id = randomUUID(), file = "/paper.chalklee";
    const document = createEmptyChalkLeeDocument("试卷");
    const respond = (request: AgentEditorRequest) => bridge.reply("desktop", { ...request, snapshot: { document, modifiedAt: 1, dirty: true } });
    bridge.register("desktop", id, file, vi.fn());
    const reading = bridge.read(file);
    bridge.unregister("desktop", id);
    await expect(reading).rejects.toThrow("已关闭");
    bridge.register("desktop", id, file, respond);
    const prepared = await bridge.prepare(file);
    try {
      bridge.register("desktop", id, file, respond);
      prepared.assertLease();
      const replacement = vi.fn();
      bridge.register("desktop", randomUUID(), file, replacement);
      expect(() => prepared.assertLease()).toThrow("重新读取");
      await expect(prepared.save()).rejects.toThrow("重新读取");
      expect(replacement).not.toHaveBeenCalled();
    } finally { await prepared.release(); bridge.close(); }
  });
  it("continues an in-flight read with the same tab's new editor, including its unsaved resources", async () => {
    const bridge = new AgentEditorBridge(), file = "/paper.chalklee", owner = "browser:tab";
    const snapshot = { document: createEmptyChalkLeeDocument("草稿"), modifiedAt: 1, dirty: true,
      assets: [{ id: "image", path: "assets/new.png", mediaType: "image/png", dataBase64: "AQID" }] };
    bridge.register(owner, randomUUID(), file, vi.fn());
    const reading = bridge.read(file, true);
    bridge.register(owner, randomUUID(), file, request => {
      bridge.reply(owner, { ...request, snapshot: request.includeResources ? snapshot : undefined });
    });
    expect(await reading).toEqual([snapshot]);
    bridge.close();
  });
  it("still protects an unresponsive browser's edits when the desktop can answer", async () => {
    const bridge = new AgentEditorBridge(10), document = createEmptyChalkLeeDocument("试卷");
    const file = "/paper.chalklee", id = randomUUID();
    bridge.register("desktop", randomUUID(), file, request => {
      bridge.reply("desktop", { ...request, snapshot: { document, modifiedAt: 1, dirty: false } });
    });
    bridge.register("browser:tab", id, file, vi.fn());
    await expect(bridge.read(file)).rejects.toThrow("浏览器");
    await expect(bridge.prepare(file)).rejects.toThrow("未响应");
    bridge.unregister("browser:tab", id);
    expect(await bridge.read(file)).toHaveLength(1);
    bridge.close();
  });
  it("coordinates desktop/browser copies, saves the dirty copy, and releases both locks", async () => {
    const bridge = new AgentEditorBridge(), document = createEmptyChalkLeeDocument("试卷");
    const requests: Array<{ owner: string; action: AgentEditorRequest["action"] }> = [];
    for (const owner of ["desktop", "browser"]) {
      bridge.register(owner, randomUUID(), "/paper.chalklee", request => {
        requests.push({ owner, action: request.action });
        bridge.reply(owner, { editorId: request.editorId, requestId: request.requestId,
          ...(["read", "prepare"].includes(request.action) ? { snapshot: { document, modifiedAt: 1, dirty: owner === "browser" } } : {}) });
      });
    }
    expect(await bridge.read("/paper.chalklee")).toHaveLength(2);
    const prepared = await bridge.prepare("/paper.chalklee");
    await prepared.save();
    expect(requests.filter(request => request.action === "save")).toEqual([{ owner: "browser", action: "save" }]);
    expect(await prepared.commit(document, { modifiedAt: 2, size: 100 }, ["q1"])).toEqual([]);
    await prepared.release();
    expect(requests.filter(request => request.action === "release")).toHaveLength(2);
    bridge.close();
  });
  it("refuses spoofed replies and times out instead of falling back to disk", async () => {
    const bridge = new AgentEditorBridge(10);
    bridge.register("desktop", randomUUID(), "/paper.chalklee", request => {
      bridge.reply("different-owner", { editorId: request.editorId, requestId: request.requestId, snapshot: { document: createEmptyChalkLeeDocument("伪造"), modifiedAt: 1, dirty: false } });
    });
    await expect(bridge.read("/paper.chalklee")).rejects.toThrow("未响应");
    bridge.close();
  });
  it("releases prepared editors when another copy fails preparation", async () => {
    const bridge = new AgentEditorBridge(), actions = vi.fn();
    for (const owner of ["first", "failed"]) bridge.register(owner, randomUUID(), "/paper.chalklee", request => {
      actions(owner, request.action);
      bridge.reply(owner, { editorId: request.editorId, requestId: request.requestId,
        ...(request.action === "prepare" && owner === "failed" ? { error: "正在保存" } : { snapshot: { document: createEmptyChalkLeeDocument("试卷"), modifiedAt: 1, dirty: false } }) });
    });
    await expect(bridge.prepare("/paper.chalklee")).rejects.toThrow("正在保存");
    expect(actions).toHaveBeenCalledWith("first", "release");
    expect(actions).toHaveBeenCalledWith("failed", "release");
    bridge.close();
  });
  it("reports a saved document's failed editor sync explicitly", async () => {
    const bridge = new AgentEditorBridge(), document = createEmptyChalkLeeDocument("试卷");
    bridge.register("desktop", randomUUID(), "/paper.chalklee", request => {
      bridge.reply("desktop", { editorId: request.editorId, requestId: request.requestId, ...(request.action === "commit" ? { error: "编辑器已关闭" } : { snapshot: { document, modifiedAt: 1, dirty: false } }) });
    });
    const prepared = await bridge.prepare("/paper.chalklee");
    expect(await prepared.commit(document, { modifiedAt: 2, size: 100 }, ["q1"])).toEqual(["Error: 编辑器已关闭"]);
    await prepared.release(); bridge.close();
  });
  it("replaces a refreshed browser's editor while preserving a different browser tab", async () => {
    const bridge = new AgentEditorBridge(), document = createEmptyChalkLeeDocument("试卷");
    const old = vi.fn();
    bridge.register("browser-a", randomUUID(), "/paper.chalklee", old);
    for (const owner of ["browser-a", "browser-b"]) bridge.register(owner, randomUUID(), "/paper.chalklee", request => {
      bridge.reply(owner, { editorId: request.editorId, requestId: request.requestId, snapshot: { document, modifiedAt: 1, dirty: false } });
    });
    expect(await bridge.read("/paper.chalklee")).toHaveLength(2); expect(old).not.toHaveBeenCalled();
    bridge.unregisterOwner("browser-a"); expect(await bridge.read("/paper.chalklee")).toHaveLength(1);
    bridge.close();
  });
});
