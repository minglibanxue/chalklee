import { app, BrowserWindow, dialog, net, session, shell, type Session } from "electron";
import { isRemoteAccessPage, remoteConnectionName } from "./remoteConnections";

/**
 * Another computer's ChalkLee, opened in a window of its own: the page its remote access serves, paired once like any
 * device and kept paired in this session's storage. The page gets nothing of this computer's: no preload, sandboxed,
 * links elsewhere open in the system browser, and downloads are saved where the teacher picks.
 */
const PARTITION = "persist:remote-connections";
const windows = new Map<string, BrowserWindow>();
let configured: Session | undefined;

function remoteSession() {
  const remote = session.fromPartition(PARTITION);
  if (configured === remote) return remote;
  configured = remote;
  // Copying text is all the page asks for; nothing else of this computer is offered.
  const allowed = new Set(["clipboard-sanitized-write", "fullscreen"]);
  remote.setPermissionRequestHandler((_contents, permission, callback) => callback(allowed.has(permission)));
  remote.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));
  // Named in the other computer's list of devices as “Mac 上的 ChalkLee”.
  remote.setUserAgent(`${remote.getUserAgent()} ChalkLee-Desktop/${app.getVersion()}`);
  // Saved where the teacher picks, Electron's own dialog; the window shows how far it has got.
  remote.on("will-download", (_event, item, contents) => {
    const window = BrowserWindow.fromWebContents(contents);
    item.on("updated", () => {
      const total = item.getTotalBytes();
      if (window && !window.isDestroyed() && total) window.setProgressBar(item.getReceivedBytes() / total);
    });
    item.once("done", (_done, state) => {
      if (window && !window.isDestroyed()) window.setProgressBar(-1);
      if (state === "completed") { if (process.platform === "darwin") app.dock?.downloadFinished(item.getSavePath()); return; }
      if (state === "interrupted" && window && !window.isDestroyed()) {
        void dialog.showMessageBox(window, { type: "warning", message: `“${item.getFilename()}”没有下载完。`, detail: "可能是网络断开，或那台电脑上的文件正在改动，请重新下载。" });
      }
    });
  });
  return remote;
}

/** Throws, in words for the teacher, when the address is not another ChalkLee's remote access that answers now. */
export async function checkRemoteConnection(origin: string, timeoutMs = 6_000) {
  const name = remoteConnectionName(origin);
  let html: string;
  try {
    const response = await net.fetch(`${origin}/`, { signal: AbortSignal.timeout(timeoutMs), bypassCustomProtocolHandlers: true });
    html = response.ok ? await response.text() : "";
  } catch {
    throw new Error(`连接不上 ${name}。请确认那台电脑开着 ChalkLee 并打开了远程访问，且两台电脑在同一局域网或 Tailscale 网络中。`);
  }
  if (!isRemoteAccessPage(html)) throw new Error(`${name} 不是 ChalkLee 远程访问的地址，请照那台电脑“设置 > 远程访问”中显示的地址填写。`);
}

export function openRemoteWindow(origin: string, options: { backgroundColor: string; icon?: string }) {
  const open = windows.get(origin);
  if (open && !open.isDestroyed()) {
    if (open.isMinimized()) open.restore();
    open.show(); open.focus();
    return;
  }
  const window = new BrowserWindow({
    width: 1280, height: 860, minWidth: 720, minHeight: 520, show: false,
    title: `ChalkLee（${remoteConnectionName(origin)}）`, backgroundColor: options.backgroundColor,
    ...(options.icon ? { icon: options.icon } : {}),
    webPreferences: { session: remoteSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
  });
  windows.set(origin, window);
  window.on("closed", () => { if (windows.get(origin) === window) windows.delete(origin); });
  // The title says which computer this is; the page's own title is the same everywhere.
  window.on("page-title-updated", event => event.preventDefault());
  const external = (url: string) => { if (/^https?:\/\//i.test(url)) void shell.openExternal(url); };
  window.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: "deny" }; });
  const stayHome = (event: Electron.Event, url: string) => {
    let target: string;
    try { target = new URL(url).origin; } catch { target = ""; }
    if (target === origin) return;
    event.preventDefault();
    external(url);
  };
  window.webContents.on("will-navigate", stayHome);
  window.webContents.on("will-redirect", stayHome);
  window.webContents.on("will-attach-webview", event => event.preventDefault());
  // The page holds edits not yet saved on the other computer: asked here, as a browser asks before leaving such a page.
  window.webContents.on("will-prevent-unload", event => {
    const choice = dialog.showMessageBoxSync(window, {
      type: "warning", buttons: ["关闭", "取消"], defaultId: 1, cancelId: 1,
      message: "还有修改没有保存，仍要关闭吗？", detail: "关闭后，这些修改不会保存到那台电脑上。"
    });
    if (choice === 0) event.preventDefault();
  });
  window.once("ready-to-show", () => window.show());
  void window.loadURL(`${origin}/`).catch(() => undefined);
}

/** Whether a window belongs to another computer's ChalkLee, which has its own page and no part in this app's state. */
export const isRemoteWindow = (window: BrowserWindow | null | undefined) => Boolean(window && [...windows.values()].includes(window));
