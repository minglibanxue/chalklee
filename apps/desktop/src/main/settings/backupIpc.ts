import { randomUUID } from "node:crypto";
import path from "node:path";
import { app, dialog, ipcMain, type BrowserWindow } from "electron";
import { BACKUP_SECTIONS, selectedKeys, type BackupExport, type BackupImport, type BackupPreview, type BackupSection, type PreferencePatch, type Preferences } from "../../shared/settings/backup";
import { decodeBackup, digest, encodeBackup, readSettingsBackupFile, selection, writeSettingsBackupFile } from "./backup";
import { collectBackup, filesFor, preferences, selectBackup, summarize, type LocalSecrets } from "./backupData";
import { canUndoBackup, commitRestore, hasChanges, planImport, planUndo, readBackupSources } from "./backupRestore";
import { openSecret, sealSecret } from "./secrets";

const secrets: LocalSecrets = {
  open: value => openSecret(value, "无法读取服务密钥，请先检查该服务或取消勾选密钥。"),
  seal: sealSecret
};
const filters = [{ name: "ChalkLee 备份", extensions: ["chalkbackup"] }];
type RestorePlan = Awaited<ReturnType<typeof planImport>>;
export type FinishRestore = () => Promise<void>;

function applyPreferences(window: BrowserWindow, patch: PreferencePatch, expected: PreferencePatch) {
  return new Promise<void>((resolve, reject) => {
    const reply = "settings:preferences-written:" + randomUUID();
    const done = (success: boolean) => {
      clearTimeout(timer);
      ipcMain.removeListener(reply, listener);
      if (success) resolve();
      else reject(new Error("无法写入界面偏好。"));
    };
    const listener = (event: Electron.IpcMainEvent, success: unknown) => {
      if (!window.isDestroyed() && event.sender === window.webContents) done(success === true);
    };
    const timer = setTimeout(() => done(false), 10000);
    ipcMain.on(reply, listener);
    try { window.webContents.send("settings:write-preferences", reply, patch, expected); } catch { done(false); }
  });
}

/** The picker owns the file path. Never accept a path, a decrypted key or a restart command from the page. */
export function registerBackupIpc(mainWindow: () => BrowserWindow | null, request: (finish: FinishRestore) => Promise<"cancelled">) {
  const directory = app.getPath("userData");
  let chosen: { file: string; ticket: string; hash: string } | undefined;
  const handle = <T extends unknown[]>(channel: string, run: (window: BrowserWindow, ...args: T) => Promise<unknown>) => {
    ipcMain.handle("settings:" + channel, async (event, ...args: T) => {
      const window = mainWindow();
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error("请在桌面应用中操作。");
      try { return await run(window, ...args); }
      catch (error) {
        // Schema diagnostics may quote a setting. Return only messages meant for the teacher.
        if (error instanceof Error && error.constructor === Error && /^[\u4e00-\u9fff]/.test(error.message)) throw error;
        throw new Error("无法处理设置，请检查文件内容和存储权限。");
      }
    });
  };
  const contents = async (ticket: string) => {
    const entry = chosen;
    if (!entry || entry.ticket !== ticket) throw new Error("请重新选择备份文件。");
    const text = await readSettingsBackupFile(entry.file);
    if (entry !== chosen || digest(text) !== entry.hash) throw new Error("备份文件已更改，请重新选择。");
    return text;
  };
  const schedule = (window: BrowserWindow, plan: RestorePlan) => {
    if (!hasChanges(plan)) return "unchanged";
    return request(() => commitRestore(plan, (patch, expected) => applyPreferences(window, patch, expected)));
  };
  handle("backup-summary", async (_, prefs: Preferences) => {
    const summary = summarize({}, app.getVersion(), new Date().toISOString());
    const unavailable: BackupSection[] = [];
    // A damaged or older settings file must not prevent independent categories from being backed up.
    for (const section of BACKUP_SECTIONS) {
      if (section === "keys") continue;
      try {
        const data = collectBackup(await readBackupSources(directory, filesFor([section])), prefs, [section, "keys"]);
        const group = summarize(data, summary.appVersion, summary.exportedAt);
        summary.counts[section] = group.counts[section];
        summary.aiKeys += group.aiKeys;
        summary.serviceKeys += group.serviceKeys;
      } catch { unavailable.push(section); }
    }
    summary.counts.keys = summary.aiKeys + summary.serviceKeys;
    if (unavailable.length) summary.unavailable = unavailable;
    return summary;
  });
  handle("export-backup", async (window, input: BackupExport) => {
    const sections = selection(input.sections);
    const now = new Date();
    const stamp = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
    const result = await dialog.showSaveDialog(window, {
      title: "导出备份", defaultPath: path.join(app.getPath("documents"), `ChalkLee 备份 ${stamp}.chalkbackup`), filters
    });
    if (result.canceled || !result.filePath) return null;
    const file = result.filePath.toLowerCase().endsWith(".chalkbackup") ? result.filePath : result.filePath + ".chalkbackup";
    const data = collectBackup(await readBackupSources(directory, filesFor(sections)), input.preferences, sections, secrets.open);
    if (sections.includes("keys") && !data.keys?.length) throw new Error("选中的服务没有可备份的密钥。");
    await writeSettingsBackupFile(file, await encodeBackup(data, app.getVersion(), input.protection, input.password));
    return file;
  });
  handle("choose-backup", async window => {
    chosen = undefined;
    const result = await dialog.showOpenDialog(window, { title: "选择备份", properties: ["openFile"], filters });
    const file = result.filePaths[0];
    if (result.canceled || !file) return null;
    const text = await readSettingsBackupFile(file);
    const { protection, summary } = await decodeBackup(text);
    chosen = { file, hash: digest(text), ticket: randomUUID() };
    return { ticket: chosen.ticket, protection, summary } satisfies BackupPreview;
  });
  handle("unlock-backup", async (_, ticket: string, password: string) => {
    const { protection, summary } = await decodeBackup(await contents(ticket), password);
    return { ticket, protection, summary } satisfies BackupPreview;
  });
  handle("apply-backup", async (window, input: BackupImport) => {
    const sections = selection(input.sections);
    const { data, summary } = await decodeBackup(await contents(input.ticket), input.password, sections);
    if (!data || !summary) throw new Error("请先输入备份密码。");
    if (sections.includes("keys") && !selectedKeys(summary, sections)) throw new Error("请选择密钥对应的服务配置。");
    const plan = await planImport(directory, sections.includes("preferences") ? preferences(input.preferences) : {}, selectBackup(data, sections), secrets);
    return schedule(window, plan);
  });
  handle("can-undo-backup", async () => canUndoBackup(directory));
  handle("undo-backup", async (window, prefs: Preferences) => schedule(window, await planUndo(directory, prefs)));
}
