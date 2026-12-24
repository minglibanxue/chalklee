import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { RemoteDeviceStore, PairingCode } from "./remoteAccess";
import { RemoteWorkspaces } from "./remoteWorkspaces";
import { LocalAgentServer } from "./localServer";
import { DesktopAi, pairedRequest } from "./desktopAi";
import { remoteTool, type RemoteToolRequest } from "./remoteTools";
import { ExternalImportService } from "../conversion/externalSession";
import type { AppToolHost } from "./tools/toolKit";
import { unpackTransfer } from "./remoteFiles";

describe("a desktop connected to a paired workspace", () => {
  it("asks to update a host that can open its folder but lacks remote AI, keeping the current destination", async () => {
    const desktop = new DesktopAi(() => true);
    const address = { token: "paired", page: randomUUID(), root: "/学校/资料" };
    const origin = "http://127.0.0.1:5275";
    await desktop.control(1, origin, address, "external", true, pairedRequest(origin, address, async () => Response.json({ value: address.root })));
    const other = { ...address, page: randomUUID(), root: "/学校/练习" };
    const send = pairedRequest(origin, other, async () => Response.json({ error: "不支持的浏览器操作。" }, { status: 400 }));
    await expect(desktop.control(2, origin, other, "external", true, send)).rejects.toThrow("更新远程电脑上的 ChalkLee");
    expect((await desktop.control(1, origin, address, "status", false, send)).external).toBe(true);
  });

  it("tells each window whose workspace is used and takes up the same one again after a dropped connection", async () => {
    let allowed = true;
    const changed = vi.fn();
    const desktop = new DesktopAi(() => allowed, changed);
    const origin = "http://192.168.1.16:5275";
    const first = { token: "paired", page: randomUUID(), root: "/学校/资料" }, second = { ...first, page: randomUUID(), root: "/学校/练习" };
    const send = (address: typeof first) => pairedRequest(origin, address, async () => Response.json({ value: address.root }));
    const control = (window: number, address: typeof first, action: "status" | "external" | "pause" | "resume" | "leave", enabled = false) =>
      desktop.control(window, origin, address, action, enabled, send(address)).then(state => state.use);
    expect(await control(1, first, "status")).toBe("local");
    // Nothing was stopped here, so nothing is taken up.
    expect(await control(1, first, "resume")).toBe("local");
    expect(await control(1, first, "external", true)).toBe("here");
    expect(desktop.label).toBe("192.168.1.16:5275 上的 /学校/资料");
    expect(await control(2, second, "status")).toBe("other");
    changed.mockClear();
    expect(await control(1, first, "pause")).toBe("paused");
    expect(desktop.paused).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(await control(2, second, "resume")).toBe("paused");
    expect(await control(1, first, "resume")).toBe("here");
    // A choice made meanwhile stands.
    await control(1, first, "pause");
    expect(await control(2, second, "external", true)).toBe("here");
    expect(await control(1, first, "resume")).toBe("other");
    // A closed window cannot be taken up again.
    await control(2, second, "pause");
    await control(2, second, "leave");
    expect(await control(2, second, "resume")).toBe("paused");
    desktop.local();
    expect(await control(1, first, "status")).toBe("local");
    allowed = false;
    expect(await control(1, first, "status")).toBe("off");
  });

  it("binds external edits to the chosen page, retains conflicts and never redirects a disconnected agent", async () => {
    const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "remote-ai-")));
    const local = await mkdtemp(path.join(parent, "local-")), remote = await mkdtemp(path.join(parent, "shared-"));
    const devices = new RemoteDeviceStore(path.join(parent, "devices.json"));
    const { token } = await devices.add("desktop");
    const page = randomUUID();
    let shared = true;
    const app = { ui: vi.fn(async () => null) } as unknown as AppToolHost;
    const service = new ExternalImportService({ workspace: async () => remote, editorUrl: () => "", changed: vi.fn(), worker: { prepare: vi.fn() } });
    const host = new LocalAgentServer({
      port: 0, rendererDirectory: parent, createMcp: () => { throw Error("no remote MCP"); },
      remote: { devices, pairing: new PairingCode(), workspaces: new RemoteWorkspaces(() => local, () => shared ? [remote] : []) },
      invoke: async (channel, args, caller) => {
        expect(caller).toMatchObject({ root: remote, page, remote: true });
        if (channel === "remote-ai:check") return caller.root;
        return remoteTool(service, remote, app, args[0] as RemoteToolRequest);
      }
    });
    const desktop = new DesktopAi(() => true);
    try {
      await host.startRemote(0);
      const origin = "http://127.0.0.1:" + host.remotePort, address = { token, page, root: remote };
      const send = pairedRequest(origin, address, fetch);
      const activate = () => desktop.control(1, origin, address, "external", true, send);
      expect(desktop.route()).toBeUndefined();
      await activate();
      const agent = desktop.route()!.forward;
      const call = async (name: string, args: Record<string, unknown>) => {
        const reply = await agent(name, args, "Codex", new AbortController().signal);
        if (reply.content[0].type !== "text") throw new Error("Expected a tool result");
        return JSON.parse(reply.content[0].text);
      };
      await writeFile(path.join(local, "练习.md"), "本地");
      const created = await call("document_create", { name: "练习", markdown: "远程" });
      expect(created.created).toBe("练习.md");
      expect(app.ui).toHaveBeenCalledWith({ action: "open", path: path.join(remote, "练习.md") });
      expect(await call("workspace_list", {})).toMatchObject({ remote: true, root: remote });
      await expect(call("document_create", { name: "练习", markdown: "覆盖" })).rejects.toThrow();
      expect(await readFile(path.join(remote, "练习.md"), "utf8")).toBe("远程");
      await expect(call("plugins", {})).rejects.toThrow("不支持");
      await expect(send("remote-ai:tool", [{ name: "document_import", agent: "Codex", args: { sourcePath: path.join(local, "练习.md") } }])).rejects.toThrow("传送");
      const imported = await call("document_import", { sourcePath: path.join(local, "练习.md") });
      expect(imported.name).not.toBe("练习.md");
      expect(await readFile(imported.path, "utf8")).toBe("本地");
      shared = false;
      await expect(call("workspace_list", {})).rejects.toThrow("无法访问");
      await desktop.control(1, origin, address, "pause", false, send);
      shared = true;
      await expect(call("workspace_list", {})).rejects.toThrow("断开");
      await activate();
      desktop.leave(1);
      await expect(desktop.route()!.forward("workspace_list", {}, "Codex", new AbortController().signal)).rejects.toThrow("断开");
      expect(desktop.route()).toBeDefined();
      desktop.local();
      expect(desktop.route()).toBeUndefined();
      expect(await readFile(path.join(local, "练习.md"), "utf8")).toBe("本地");
    } finally { desktop.leave(1); await host.close(); await service.close(); await rm(parent, { recursive: true, force: true }); }
  });
  it("rejects out-of-folder entries in conversion drafts", async () => {
    await expect(unpackTransfer({ kind: "folder", files: [{ name: "assets/../../paper.png", data: "YQ==" }] })).rejects.toThrow("无效");
  });
});
