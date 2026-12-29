import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AboutInfo } from "../../../shared/settings/app";
import type { SettingsBackupApplyResult, SettingsBackupExportResult, SettingsBackupPreview } from "../../../shared/settings/backup";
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
const summary = { exportedAt: "2026-12-27T08:00:00.000Z", appVersion: "2.5.1", files: ["layouts.json", "find-presets.json"] as const, localStorageCount: 2 };
const preview: SettingsBackupPreview = { filePath: "D:\\备份\\ChalkLee-设置备份-2026-12-27.json", summary: { ...summary, files: [...summary.files] } };
const applyResult: SettingsBackupApplyResult = { restored: ["layouts.json", "find-presets.json"], snapshotPath: "C:\\backups\\settings-before-import.json", localStorage: { "chalklee.theme": "light" }, summary: preview.summary };

const exportSettingsBackup = vi.fn(async (_entries: Record<string, string>): Promise<SettingsBackupExportResult> => ({ canceled: false, filePath: "D:\\备份\\ChalkLee-设置备份-2026-12-27.json", summary: preview.summary }));
const chooseSettingsBackup = vi.fn(async (): Promise<SettingsBackupPreview | null> => preview);
const applySettingsBackup = vi.fn(async (_filePath: string, _entries: Record<string, string>) => applyResult);
const restartApp = vi.fn(async () => undefined);

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localData = new Map([["chalklee.theme", "dark"], ["other.app", "keep"], ["chalklee-remote-device", "pair-token"]]);
  vi.stubGlobal("localStorage", storage);
  root = createRoot(document.getElementById("root")!);
  exportSettingsBackup.mockClear(); chooseSettingsBackup.mockClear(); applySettingsBackup.mockClear(); restartApp.mockClear();
  Object.assign(window, { chalkLee: { exportSettingsBackup, chooseSettingsBackup, applySettingsBackup, restartApp } });
});

afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const row = () => document.body.querySelector<HTMLElement>('[data-setting-id="about-backup"]')!;
const rowButton = (label: string) => [...row().querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(label))!;
const dialog = () => document.body.querySelector<HTMLElement>(".settings-backup-dialog");
const dialogButton = (label: string) => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(label))!;

async function mount() {
  await act(async () => { root.render(<AboutSettings info={info} logoSrc="logo.svg" />); });
}

describe("设置 → 关于 → 备份与恢复", () => {
  it("exports the window's whitelisted preferences with the backup and shows where it went", async () => {
    await mount();
    await act(async () => { rowButton("导出备份").click(); });
    await act(async () => {});
    expect(exportSettingsBackup).toHaveBeenCalledWith({ "chalklee.theme": "dark" });
    expect(row().textContent).toContain("已导出到 D:\\备份\\ChalkLee-设置备份-2026-12-27.json");
    expect(row().textContent).toContain("我的模板、常用搜索");
  });

  it("asks before importing, then restores files, writes the window's preferences and restarts", async () => {
    await mount();
    await act(async () => { rowButton("导入备份").click(); });
    await act(async () => {});
    expect(chooseSettingsBackup).toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain("2026年12月27日");
    expect(dialog()!.textContent).toContain("我的模板、常用搜索");
    expect(dialog()!.textContent).toContain("2 项");
    expect(applySettingsBackup).not.toHaveBeenCalled();

    await act(async () => { dialogButton("导入并重启").click(); });
    await act(async () => {});
    expect(applySettingsBackup).toHaveBeenCalledWith(preview.filePath, { "chalklee.theme": "dark" });
    expect(localData.get("chalklee.theme")).toBe("light");
    expect(localData.get("other.app")).toBe("keep");
    expect(localData.get("chalklee-remote-device")).toBe("pair-token");
    expect(restartApp).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(row().textContent).toContain("正在重启");
  });

  it("does nothing when the confirmation is canceled, and says why when the chosen file is not a backup", async () => {
    await mount();
    await act(async () => { rowButton("导入备份").click(); });
    await act(async () => {});
    act(() => { dialogButton("取消").click(); });
    expect(dialog()).toBeNull();
    expect(applySettingsBackup).not.toHaveBeenCalled();

    chooseSettingsBackup.mockRejectedValueOnce(new Error("这不是 ChalkLee 的设置备份文件。"));
    await act(async () => { rowButton("导入备份").click(); });
    await act(async () => {});
    expect(dialog()).toBeNull();
    expect(row().querySelector(".settings-row-error")?.textContent).toBe("这不是 ChalkLee 的设置备份文件。");
  });

  it("keeps the chosen file on screen when applying fails, then reports the failure", async () => {
    applySettingsBackup.mockRejectedValueOnce(new Error("说明：备份中的“我的模板”（layouts.json）内容不完整或已损坏。"));
    await mount();
    await act(async () => { rowButton("导入备份").click(); });
    await act(async () => {});
    await act(async () => { dialogButton("导入并重启").click(); });
    await act(async () => {});
    expect(restartApp).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(row().querySelector(".settings-row-error")?.textContent).toContain("我的模板");
  });
});