import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKUP_SECTIONS, type PreferencePatch, type Preferences } from "../../shared/settings/backup";
import { FILTER_ROWS_KEY, parseFilterRows } from "../../shared/questionBank/filterRows";
import { decodeBackup, digest, encodeBackup, readSettingsBackupFile, writeSettingsBackupFile } from "./backup";
import { collectBackup, files, selectBackup, type FileContents, type LocalSecrets } from "./backupData";
import { canUndoBackup, commitRestore, hasChanges, planImport, planUndo } from "./backupRestore";
import { findPresetProblem } from "../../shared/settings/findPresets";

let directory: string;
beforeEach(async () => { directory = await mkdtemp(path.join(tmpdir(), "chalklee-backup-")); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });
const file = (key: keyof typeof files) => path.join(directory, files[key]);
const service = { id: "original", name: "课堂", provider: "deepseek", api: "openai-completions", baseUrl: "https://api.example.test/v1", models: ["math"], encryptedApiKey: "old:first" };
const source: FileContents = {
  ai: JSON.stringify({ version: 2, services: [service,
    { name: "本机", provider: "codex", command: "/private/program", baseUrl: "", api: "openai-completions", models: ["default"] }
  ], history: "not-portable" }),
  ocr: JSON.stringify({ configs: [{ name: "识别", provider: "baidu-paddleocr-vl", encryptedApiKey: "old:ocr", encryptedSecretKey: "old:secret" }] }),
  search: JSON.stringify({ configs: [{ name: "搜索", provider: "deepseek", searchBaseUrl: "https://example.test/search", fetchBaseUrl: "https://example.test/fetch", encryptedApiKey: "old:search" }] }),
  layouts: JSON.stringify({ version: 1, layouts: [{ name: "我的讲义" }] }),
  parts: JSON.stringify({ version: 1, styles: [{ name: "练习", style: { for: "h2", css: "" } }] }),
  boxes: JSON.stringify({ version: 1, styles: [{ name: "例题", style: {} }] }),
  searches: JSON.stringify({ version: 1, presets: [{ query: "故选", regexp: false }] }),
  memory: JSON.stringify({ version: 1, items: ["只保存在加密区的偏好"] })
};
const prefs = { "chalklee.appearance.mode": "dark", "chalklee.session": "private", "chalklee-remote-device": "pair-token" };
const keys: LocalSecrets = { open: value => value.split(":")[1], seal: value => "new:" + value };
const collect = () => collectBackup(source, prefs, BACKUP_SECTIONS, keys.open);
const password = "测试用的备份密码";
const saved = async (key: keyof typeof files) => JSON.parse(await readFile(file(key), "utf8"));
const noop = async () => {};

describe("portable settings backups", () => {
  it("preserves chosen search rows and restores the former expanded or collapsed preference", async () => {
    for (const [stored, rows] of [
      ["true", ["grade", "type", "difficulty", "kind"]], ["false", []],
      ["[]", []], ['["year","region","archive"]', ["year", "region", "archive"]]
    ] as const) {
      const data = collectBackup({}, { [FILTER_ROWS_KEY]: stored }, ["preferences"]);
      const restored = await decodeBackup(await encodeBackup(data, "1.0", "none"));
      expect(parseFilterRows(restored.data!.preferences![FILTER_ROWS_KEY])).toEqual(rows);
    }
    expect(() => collectBackup({}, { [FILTER_ROWS_KEY]: '["unknown"]' }, ["preferences"])).toThrow();
  });

  it("exports only chosen categories and portable fields, without opening any local secret", async () => {
    const open = vi.fn();
    const data = collectBackup(source, prefs, ["ai", "preferences"], open);
    const text = await encodeBackup(data, "1.0", "none");
    expect(open).not.toHaveBeenCalled();
    expect(text).not.toMatch(/original|encryptedApiKey|old:first|pair-token|private|not-portable|我的讲义|只保存在/);
    expect((await decodeBackup(text)).data?.preferences).toEqual({ "chalklee.appearance.mode": "dark" });
    await expect(encodeBackup(collect(), "1.0", "none")).rejects.toThrow("密码");
    await expect(encodeBackup(collect(), "1.0", "sensitive")).rejects.toThrow("密码");
  });

  it("imports public sections without a password and binds protected keys to the original service settings", async () => {
    const text = await encodeBackup(collect(), "1.0", "sensitive", password);
    expect(text).not.toMatch(/只保存在|old:first|encryptedSecretKey|pair-token|private|测试用/);
    const preview = await decodeBackup(text);
    expect(preview.summary?.counts).toMatchObject({ layouts: 1, styles: 2, ai: 2, services: 2, keys: 4, memory: 1 });
    expect(preview.data?.keys).toBeUndefined();
    expect(preview.data?.memory).toBeUndefined();
    const plain = await decodeBackup(text, undefined, ["ai", "layouts"]);
    const plan = await planImport(directory, {}, selectBackup(plain.data!, ["ai", "layouts"]), keys);
    await commitRestore(plan, noop);
    expect((await saved("ai")).services[0].encryptedApiKey).toBeUndefined();
    expect((await saved("layouts")).layouts).toEqual([{ name: "我的讲义" }]);
    await expect(readFile(file("memory"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(decodeBackup(text, "wrong", ["memory"])).rejects.toThrow("密码");
    const { checksum, ...body } = JSON.parse(text);
    body.visible = body.visible.replace("api.example.test", "other.example.test");
    await expect(decodeBackup(JSON.stringify({ ...body, checksum: digest(JSON.stringify(body)) }), password, ["keys"])).rejects.toThrow("密码");
    const unlocked = await decodeBackup(text, password, BACKUP_SECTIONS);
    await commitRestore(await planImport(directory, {}, selectBackup(unlocked.data!, ["ai", "services", "keys", "memory"]), keys), noop);
    expect((await saved("ai")).services).toHaveLength(2);
    expect((await saved("ai")).services[0].encryptedApiKey).toBe("new:first");
    expect((await saved("ocr")).configs[0]).toMatchObject({ encryptedApiKey: "new:ocr", encryptedSecretKey: "new:secret" });
    expect((await saved("search")).configs[0].encryptedApiKey).toBe("new:search");
    expect((await saved("memory")).items).toEqual(["只保存在加密区的偏好"]);
  });

  it("reveals no preview for a fully protected backup until it is unlocked, and never overwrites an export", async () => {
    const text = await encodeBackup(collect(), "1.0", "all", password);
    expect(text).not.toMatch(/我的讲义|api.example|只保存在|exportedAt|appVersion/);
    expect(await decodeBackup(text)).toEqual({ protection: "all" });
    await expect(decodeBackup(text, "wrong")).rejects.toThrow("密码");
    const target = path.join(directory, "我的备份.chalkbackup");
    await writeSettingsBackupFile(target, text);
    await expect(writeSettingsBackupFile(target, "other")).rejects.toThrow("同名");
    const decoded = await decodeBackup(await readSettingsBackupFile(target), password);
    expect(decoded.data?.layouts?.[0].name).toBe("我的讲义");
    await expect(decodeBackup(text.slice(0, -20))).rejects.toThrow("损坏");
  });

  it("keeps both names on conflicts, deduplicates repeated imports and preserves existing service keys", async () => {
    await writeFile(file("layouts"), JSON.stringify({ version: 1, layouts: [{ name: "我的讲义", page: { size: "A4" } }, { name: "本机独有" }] }));
    await writeFile(file("ai"), JSON.stringify({ version: 2, services: [{ ...service, encryptedApiKey: "new:different", baseUrl: "https://other.test/v1" }] }));
    const data = collect();
    const current: Preferences = { "chalklee.appearance.color": "green" };
    const apply = async (patch: PreferencePatch) => { Object.assign(current, patch); };
    await commitRestore(await planImport(directory, current, data, keys), apply);
    expect((await saved("layouts")).layouts.map((item: { name: string }) => item.name)).toEqual(["我的讲义", "本机独有", "我的讲义 副本"]);
    expect((await saved("ai")).services[0].encryptedApiKey).toBe("new:different");
    expect((await saved("ai")).services[1].encryptedApiKey).toBe("new:first");
    expect(current).toEqual({ "chalklee.appearance.color": "green", "chalklee.appearance.mode": "dark" });
    expect(hasChanges(await planImport(directory, current, data, keys))).toBe(false);
    expect(findPresetProblem((await saved("searches")).presets[0])).toBeNull();
    expect((await saved("parts")).styles).toHaveLength(1);
    expect((await saved("boxes")).styles).toHaveLength(1);
  });

  it("restores original bytes and removes newly created files if preference storage fails", async () => {
    const original = JSON.stringify({ version: 1, layouts: [{ name: "本机独有" }] });
    await writeFile(file("layouts"), original);
    const plan = await planImport(directory, {}, collect(), keys);
    await expect(commitRestore(plan, async () => { throw new Error("quota"); })).rejects.toThrow("已恢复");
    expect(await readFile(file("layouts"), "utf8")).toBe(original);
    await expect(readFile(file("parts"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await canUndoBackup(directory)).toBe(false);
  });

  it("undoes one import and refuses to discard edits made after preview or import", async () => {
    const data = { layouts: [{ name: "示例" }], preferences: { "chalklee.appearance.mode": "dark" } };
    const plan = await planImport(directory, {}, data, keys);
    await writeFile(file("layouts"), source.layouts!);
    await expect(commitRestore(plan, noop)).rejects.toThrow("更改");
    await commitRestore(await planImport(directory, {}, data, keys), noop);
    expect(await canUndoBackup(directory)).toBe(true);
    await expect(planUndo(directory, {})).rejects.toThrow("无法直接撤销");
    const apply = vi.fn(noop);
    await commitRestore(await planUndo(directory, data.preferences), apply);
    expect(apply).toHaveBeenCalledWith({ "chalklee.appearance.mode": null }, data.preferences);
    expect(await readFile(file("layouts"), "utf8")).toBe(source.layouts);
    expect(await canUndoBackup(directory)).toBe(false);
  });

  it("recovers the changed files after an interrupted import without touching files that were never replaced", async () => {
    const original = source.layouts!;
    await writeFile(file("layouts"), original);
    const data = { layouts: [{ name: "示例" }], searches: [{ query: "新词", regexp: false }] };
    await commitRestore(await planImport(directory, {}, data, keys), noop);
    const folder = path.join(directory, "backups");
    await rename(path.join(folder, "settings-before-import.json"), path.join(folder, "settings-import-pending.json"));
    await rm(file("searches"));
    await expect(planImport(directory, {}, data, keys)).rejects.toThrow("上次导入中断");
    expect(await canUndoBackup(directory)).toBe(true);
    await commitRestore(await planUndo(directory, {}), noop);
    expect(await readFile(file("layouts"), "utf8")).toBe(original);
    expect(await canUndoBackup(directory)).toBe(false);
  });

  it("refuses invalid layouts, unknown formats and an unavailable destination keychain before writing", async () => {
    expect(() => collectBackup({ layouts: '{"version":1,"layouts":[{"name":""}]}' }, {}, ["layouts"])).toThrow();
    await expect(decodeBackup('{"format":"chalklee-settings","version":1,"files":{}}')).rejects.toThrow("损坏");
    await expect(planImport(directory, {}, collect(), { ...keys, seal: () => { throw new Error("locked"); } })).rejects.toThrow("locked");
    await expect(readFile(file("layouts"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});
