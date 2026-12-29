import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createSettingsBackup, parseSettingsBackup, readSettingsBackupFile, restoreSettingsBackup, settingsBackupSummary, writeSettingsBackupFile } from "./backup";
import { SETTINGS_BACKUP_FORMAT } from "../../shared/settings/backup";

let directory = "";
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

async function workFolder() {
  directory = await mkdtemp(path.join(tmpdir(), "chalklee-settings-backup-"));
  return directory;
}

const now = new Date("2026-12-27T08:00:00.000Z");

describe("设置备份", () => {
  it("carries the whitelisted files present and only whitelisted localStorage entries", async () => {
    const dir = await workFolder();
    await writeFile(path.join(dir, "layouts.json"), JSON.stringify({ version: 1, layouts: [{ name: "讲义模板" }] }), "utf8");
    await writeFile(path.join(dir, "find-presets.json"), JSON.stringify({ version: 1, presets: [{ id: "p1", query: "故选", regexp: false, savedAt: now.toISOString() }] }), "utf8");
    await writeFile(path.join(dir, "conversion-tasks.json"), "[]", "utf8");
    await writeFile(path.join(dir, "agent-connection.json"), JSON.stringify({ token: "secret" }), "utf8");
    const backup = await createSettingsBackup(dir, {
      appVersion: "2.5.1", now,
      localStorage: { "chalklee.mathFavorites": "[\"x\"]", "chalklee-remote-device": "pair-token", "chalklee.theme": "dark", "other.app": "1", "chalklee.bad": 3 }
    });
    expect(Object.keys(backup.files).sort()).toEqual(["find-presets.json", "layouts.json"]);
    expect(backup.localStorage).toEqual({ "chalklee.mathFavorites": "[\"x\"]", "chalklee.theme": "dark" });
    expect(backup).toMatchObject({ format: SETTINGS_BACKUP_FORMAT, version: 1, appVersion: "2.5.1", exportedAt: now.toISOString() });
    expect(settingsBackupSummary(backup)).toEqual({ exportedAt: now.toISOString(), appVersion: "2.5.1", files: ["layouts.json", "find-presets.json"], localStorageCount: 2 });
  });

  it("writes, reads and checks a backup file, refusing what is not a usable backup", async () => {
    const dir = await workFolder();
    await writeFile(path.join(dir, "box-styles.json"), JSON.stringify({ version: 1, styles: [] }), "utf8");
    const file = path.join(dir, "ChalkLee-设置备份-2026-12-27.json");
    await writeSettingsBackupFile(file, await createSettingsBackup(dir, { appVersion: "2.5.1", now, localStorage: { "chalklee.theme": "dark" } }));
    const read = await readSettingsBackupFile(file);
    expect(read.files).toEqual({ "box-styles.json": { version: 1, styles: [] } });
    expect(read.localStorage).toEqual({ "chalklee.theme": "dark" });

    expect(() => parseSettingsBackup({ hello: "world" })).toThrow("不是 ChalkLee 的设置备份");
    expect(() => parseSettingsBackup({ format: SETTINGS_BACKUP_FORMAT, version: 9, files: {} })).toThrow("更新版本");
    expect(() => parseSettingsBackup({ format: SETTINGS_BACKUP_FORMAT, version: 1, files: { "layouts.json": { layout: [] } }, localStorage: {} })).toThrow("我的模板");
    expect(() => parseSettingsBackup({ format: SETTINGS_BACKUP_FORMAT, version: 1, files: { "remote-access.json": { enabled: "yes" } }, localStorage: {} })).toThrow("远程访问");
    const tolerant = parseSettingsBackup({ format: SETTINGS_BACKUP_FORMAT, version: 1, appVersion: "9", files: { "future.json": {}, "ocr-settings.json": { configs: [] } }, localStorage: { "chalklee-remote-device": "token", "chalklee.x": "1" } });
    expect(Object.keys(tolerant.files)).toEqual(["ocr-settings.json"]);
    expect(tolerant.localStorage).toEqual({ "chalklee.x": "1" });
    await writeFile(file, "{broken", "utf8");
    await expect(readSettingsBackupFile(file)).rejects.toThrow("不是有效的 JSON");
  });

  it("keeps a snapshot before restoring, overwrites listed files and leaves the rest alone", async () => {
    const dir = await workFolder();
    await writeFile(path.join(dir, "layouts.json"), JSON.stringify({ version: 1, layouts: [{ name: "旧模板" }] }), "utf8");
    await writeFile(path.join(dir, "box-styles.json"), JSON.stringify({ version: 1, styles: [{ name: "本地样式" }] }), "utf8");
    const backup = await createSettingsBackup(dir, { appVersion: "2.5.1", now, localStorage: { "chalklee.theme": "dark" } });
    backup.files["layouts.json"] = { version: 1, layouts: [{ name: "备份里的模板" }] };
    delete backup.files["box-styles.json"];
    backup.files["find-presets.json"] = { version: 1, presets: [] };

    const result = await restoreSettingsBackup(dir, backup, { appVersion: "2.5.1", now: new Date("2026-12-28T01:02:03.000Z"), localStorage: { "chalklee.theme": "light" } });
    expect(result.restored).toEqual(["layouts.json", "find-presets.json"]);
    expect(JSON.parse(await readFile(path.join(dir, "layouts.json"), "utf8")).layouts[0].name).toBe("备份里的模板");
    expect(JSON.parse(await readFile(path.join(dir, "box-styles.json"), "utf8")).styles[0].name).toBe("本地样式");
    expect(JSON.parse(await readFile(path.join(dir, "find-presets.json"), "utf8")).presets).toEqual([]);
    const snapshot = await readSettingsBackupFile(result.snapshotPath);
    expect(snapshot.files["layouts.json"]).toEqual({ version: 1, layouts: [{ name: "旧模板" }] });
    expect(snapshot.localStorage).toEqual({ "chalklee.theme": "light" });
    expect(snapshot.files["find-presets.json"]).toBeUndefined();
  });

  it("refuses to back up a damaged settings file instead of silently leaving it out, and still lets a good backup replace it", async () => {
    const dir = await workFolder();
    await writeFile(path.join(dir, "layouts.json"), "{broken", "utf8");
    await expect(createSettingsBackup(dir, { appVersion: "2.5.1", now })).rejects.toThrow("我的模板");

    const backup = parseSettingsBackup({ format: SETTINGS_BACKUP_FORMAT, version: 1, appVersion: "2.5.1", exportedAt: now.toISOString(), files: { "layouts.json": { version: 1, layouts: [{ name: "备份里的模板" }] } }, localStorage: {} });
    const result = await restoreSettingsBackup(dir, backup, { appVersion: "2.5.1", now });
    expect(result.restored).toEqual(["layouts.json"]);
    expect(JSON.parse(await readFile(path.join(dir, "layouts.json"), "utf8")).layouts[0].name).toBe("备份里的模板");
    // 导入前的快照里没有那份坏掉的文件，不影响它还留在原位之外的其他设置。
    expect((await readSettingsBackupFile(result.snapshotPath)).files).toEqual({});
  });
});