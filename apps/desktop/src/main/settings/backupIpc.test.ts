import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { registerBackupIpc, type FinishRestore } from "./backupIpc";
import { encodeBackup } from "./backup";

const host = vi.hoisted(() => ({
  directory: "", path: "", computer: "source", handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  decrypt: vi.fn((value: Buffer) => {
    const text = value.toString();
    if (!text.startsWith(host.computer + ":")) throw new Error("Wrong computer");
    return text.slice(host.computer.length + 1);
  })
}));
vi.mock("electron", () => ({
  app: { getPath: () => host.directory, getVersion: () => "1.0" },
  safeStorage: {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => "keychain",
    encryptString: (value: string) => Buffer.from(host.computer + ":" + value), decryptString: host.decrypt
  },
  dialog: { showSaveDialog: async () => ({ filePath: host.path }), showOpenDialog: async () => ({ filePaths: [host.path] }) },
  ipcMain: { handle: (name: string, fn: (event: unknown, ...args: unknown[]) => Promise<unknown>) => host.handlers.set(name, fn) }
}));

const sender = { mainFrame: {} };
const window = { webContents: sender } as unknown as BrowserWindow;
const invoke = (name: string, ...args: unknown[]) => host.handlers.get("settings:" + name)!({ sender, senderFrame: sender.mainFrame }, ...args);
const request = vi.fn(async (_finish: FinishRestore) => "cancelled" as const);

beforeEach(async () => {
  host.directory = await mkdtemp(path.join(tmpdir(), "chalklee-settings-ipc-"));
  host.path = path.join(host.directory, "settings.chalkbackup");
  host.computer = "source";
  host.decrypt.mockClear();
  request.mockClear();
  registerBackupIpc(() => window, request);
});
afterEach(async () => { await rm(host.directory, { recursive: true, force: true }); });

describe("desktop backup commands", () => {
  it("transfers a key between two keychains without exposing it in preview or saving before approval", async () => {
    const ai = path.join(host.directory, "ai-settings.json");
    const sealed = Buffer.from("source:example-key").toString("base64");
    await writeFile(ai, JSON.stringify({ version: 2, services: [{ id: "s", name: "样例", provider: "deepseek", encryptedApiKey: sealed,
      baseUrl: "https://example.test/v1", models: ["math"], api: "openai-completions", proxy: "direct" }] }));
    const summary = await invoke("backup-summary", {});
    expect(summary).toMatchObject({ counts: { keys: 1, ai: 1 } });
    expect(host.decrypt).not.toHaveBeenCalled();
    const input = { sections: ["ai", "keys"], password: "保护设置的密码2026", preferences: {} };
    await invoke("export-backup", { ...input, protection: "sensitive" });
    expect(await readFile(host.path, "utf8")).not.toContain(sealed);
    await rm(ai);
    host.computer = "destination";
    const preview = await invoke("choose-backup") as { ticket: string };
    expect(JSON.stringify(preview)).not.toMatch(/example-key|example.test/);
    await expect(invoke("apply-backup", { ...input, ticket: preview.ticket, password: "wrong" })).rejects.toThrow("密码");
    expect(request).not.toHaveBeenCalled();
    await expect(invoke("apply-backup", { ...input, ticket: preview.ticket })).resolves.toBe("cancelled");
    await expect(readFile(ai)).rejects.toMatchObject({ code: "ENOENT" });
    await request.mock.calls[0][0]();
    const restored = JSON.parse(await readFile(ai, "utf8"));
    expect(host.decrypt(Buffer.from(restored.services[0].encryptedApiKey, "base64"))).toBe("example-key");
  });

  it("lists unreadable categories and still exports and imports independent ones", async () => {
    const layouts = path.join(host.directory, "layouts.json");
    const invalid = { "chalklee.appearance.mode": "unsupported" };
    await writeFile(layouts, JSON.stringify({ version: 1, layouts: [{ name: "讲义" }] }));
    await writeFile(path.join(host.directory, "ocr-settings.json"), "{");
    expect(await invoke("backup-summary", invalid)).toMatchObject({
      counts: { layouts: 1, services: 0 }, unavailable: ["preferences", "services"]
    });
    const input = { sections: ["layouts"], preferences: invalid };
    await invoke("export-backup", { ...input, protection: "none" });
    await rm(layouts);
    const preview = await invoke("choose-backup") as { ticket: string };
    await invoke("apply-backup", { ...input, ticket: preview.ticket });
    await request.mock.calls[0][0]();
    expect(JSON.parse(await readFile(layouts, "utf8")).layouts).toEqual([{ name: "讲义" }]);
    await invoke("undo-backup", invalid);
    await request.mock.calls[1][0]();
    await expect(readFile(layouts)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(path.join(host.directory, "ocr-settings.json"), "utf8")).toBe("{");
  });

  it("refuses subframes and a file swapped after preview", async () => {
    await expect(host.handlers.get("settings:choose-backup")!({ sender, senderFrame: {} })).rejects.toThrow("桌面");
    await writeFile(host.path, await encodeBackup({ layouts: [{ name: "课堂" }] }, "1.0", "none"));
    const preview = await invoke("choose-backup") as { ticket: string };
    await writeFile(host.path, await encodeBackup({ layouts: [{ name: "其他" }] }, "1.0", "none"));
    await expect(invoke("apply-backup", { ticket: preview.ticket, sections: ["layouts"], preferences: {} })).rejects.toThrow("已更改");
    expect(request).not.toHaveBeenCalled();
  });
});
