import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AboutInfo } from "../../../shared/settings/app";
import type { BackupPreview, BackupSummary } from "../../../shared/settings/backup";
import { AboutSettings } from "./AboutSettings";

let root: Root;
let localData: Map<string, string>;
const storage = {
  get length() { return localData.size; },
  key: (index: number) => [...localData.keys()][index] ?? null,
  getItem: (key: string) => localData.get(key) ?? null,
  setItem: (key: string, value: string) => { localData.set(key, value); },
  removeItem: (key: string) => { localData.delete(key); }
};

const info: AboutInfo = { name: "ChalkLee", version: "2.5.1", electron: "37", chrome: "138.0.0.0", node: "22", os: "Windows", arch: "x64", dataDirectory: "C:\\Users\\teacher\\AppData\\Roaming\\ChalkLee" } as AboutInfo;
const summary: BackupSummary = { exportedAt: "2026-12-27T08:00:00.000Z", appVersion: "2.5.1",
  counts: { layouts: 3, preferences: 1, ai: 1, keys: 1, memory: 2 }, aiKeys: 1, serviceKeys: 0 };
const preview: BackupPreview = { ticket: "ticket", protection: "sensitive", summary };
const exportSettingsBackup = vi.fn(async () => "我的备份.chalkbackup");
const chooseSettingsBackup = vi.fn(async (): Promise<BackupPreview | null> => preview);
const applySettingsBackup = vi.fn(async () => "cancelled");
const unlockSettingsBackup = vi.fn(async () => ({ ...preview, protection: "all" }));

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localData = new Map([["chalklee.appearance.mode", "dark"], ["other.app", "keep"], ["chalklee-remote-device", "pair-token"]]);
  vi.stubGlobal("localStorage", storage);
  root = createRoot(document.getElementById("root")!);
  exportSettingsBackup.mockClear(); chooseSettingsBackup.mockClear(); applySettingsBackup.mockClear(); unlockSettingsBackup.mockClear();
  Object.assign(window, { chalkLee: { exportSettingsBackup, chooseSettingsBackup, applySettingsBackup, unlockSettingsBackup, settingsBackupSummary: async () => summary } });
});

afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const row = () => document.body.querySelector<HTMLElement>('[data-setting-id="about-backup"]')!;
const rowButton = (label: string) => [...row().querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(label))!;
const dialog = () => document.body.querySelector<HTMLElement>(".settings-backup-dialog");
const dialogButton = (label: string) => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(label))!;

async function mount() {
  await act(async () => { root.render(<AboutSettings info={info} logoSrc="logo.svg" onLater={() => {}} />); });
}

const click = (button: HTMLButtonElement) => act(async () => { button.click(); });
const submit = () => act(async () => { dialog()!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
const passwords = () => dialog()!.querySelectorAll('input[type="password"]');

describe("设置备份", () => {
  it("exports the selected settings, excluding keys and memory by default", async () => {
    await mount();
    await click(rowButton("导出备份"));
    expect(passwords()).toHaveLength(0);
    await click(dialogButton("我的模板"));
    await submit();
    expect(exportSettingsBackup).toHaveBeenCalledWith({
      preferences: { "chalklee.appearance.mode": "dark" }, protection: "none", sections: ["preferences", "ai"], password: undefined
    });
    expect(row().textContent).toContain("我的备份.chalkbackup");
  });

  it("requires a password for keys or memory and can also protect the whole file", async () => {
    await mount();
    await click(rowButton("导出备份"));
    await click(dialogButton("API Key"));
    expect(passwords()).toHaveLength(2);
    await submit();
    expect(exportSettingsBackup).not.toHaveBeenCalled();
    expect(dialog()!.textContent).toContain("请输入备份密码");
    await click(dialogButton("加密整个备份"));
    await click(dialogButton("API Key"));
    expect(passwords()).toHaveLength(2);
    await click(dialogButton("取消"));
    expect(dialog()).toBeNull();
  });

  it("allows ordinary imports without asking for the password of protected sections", async () => {
    await mount();
    await click(rowButton("导入备份"));
    expect(passwords()).toHaveLength(0);
    await click(dialogButton("长期记忆"));
    expect(passwords()).toHaveLength(1);
    await click(dialogButton("长期记忆"));
    await submit();
    expect(applySettingsBackup).toHaveBeenCalledWith(expect.objectContaining({ ticket: "ticket", sections: ["layouts", "preferences", "ai"], password: undefined }));
    expect(localData.get("chalklee.appearance.mode")).toBe("dark");
  });

  it("hides a fully protected manifest and refuses to proceed without a password", async () => {
    chooseSettingsBackup.mockResolvedValueOnce({ protection: "all", ticket: "locked" });
    await mount();
    await click(rowButton("导入备份"));
    expect(dialog()!.textContent).not.toContain("我的模板");
    expect(passwords()).toHaveLength(1);
    await submit();
    expect(unlockSettingsBackup).not.toHaveBeenCalled();
    expect(applySettingsBackup).not.toHaveBeenCalled();
  });
});
