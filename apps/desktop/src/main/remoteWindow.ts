import { app, BrowserWindow, dialog, ipcMain, net, session, shell, type Session, type WebContents } from "electron";
import path from "node:path";
import { pairedRequest, type DesktopAi } from "./agent/desktopAi";
import type { RemoteAiAddress, RemoteAiAction } from "../shared/remoteAi";
import { appearanceArgument } from "../shared/windowAppearance";
import { SERVER_PAGE_MARK } from "./rendererAssets";
import { remoteRenderer, type RemoteMode } from "./remoteRenderer";
import { installWindowControls, workspaceWindowOptions } from "./workspaceWindow";
import { isRemoteAccessPage, remoteConnectionName } from "./remoteConnections";

/** A separate, persistent session keeps each paired device isolated from the local workspace. */
const PARTITION = "persist:remote-connections";
const windows = new Map<string, { window: BrowserWindow; mode: RemoteMode }>();
let configured: Session | undefined;

/** Told as well when the choice was made in another window. */
export function externalAiChanged() {
  for (const { window } of windows.values()) if (!window.isDestroyed()) window.webContents.send("remote-window:ai-changed");
}

export function registerRemoteAi(ai: DesktopAi, openSettings: () => void) {
  const watched = new WeakSet<WebContents>();
  function sender(event: Electron.IpcMainInvokeEvent) {
    const contents = event.sender;
    const entry = [...windows.entries()].find(([, item]) => item.window.webContents === contents);
    if (!entry || event.senderFrame !== contents.mainFrame || new URL(contents.getURL()).origin !== entry[0]) throw new Error("远程窗口不可用。");
    if (!watched.has(contents)) {
      const id = contents.id;
      watched.add(contents);
      contents.on("did-start-navigation", (_event, _url, samePage, main) => { if (main && !samePage) ai.leave(id); });
      contents.on("render-process-gone", () => ai.leave(id));
      contents.once("destroyed", () => ai.leave(id));
    }
    return entry[0];
  }
  ipcMain.handle("remote-window:ai", (event, address: RemoteAiAddress, action: RemoteAiAction, enabled: boolean) => {
    const origin = sender(event);
    const send = pairedRequest(origin, address, (url, options) => net.fetch(url instanceof URL ? url.href : url, { ...options, bypassCustomProtocolHandlers: true }));
    return ai.control(event.sender.id, origin, address, action, enabled, send);
  });
  ipcMain.handle("remote-window:ai-settings", event => { sender(event); openSettings(); });
}

function remoteSession() {
  const remote = session.fromPartition(PARTITION);
  if (configured === remote) return remote;
  const handle = remoteRenderer({
    rendererDirectory: path.join(__dirname, "../renderer"),
    devRendererUrl: app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
  }, origin => windows.get(origin)?.mode, request => remote.fetch(request, { bypassCustomProtocolHandlers: true }));
  remote.protocol.handle("http", handle);
  remote.protocol.handle("https", handle);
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
      if (!contents.isDestroyed() && state !== "interrupted" && /^https?:\/\/[^/]+\/api\/download\//.test(item.getURL())) {
        const name = path.basename(item.getSavePath()) || item.getFilename();
        contents.send("remote-window:download", { name, state });
      }
      if (state === "completed") { if (process.platform === "darwin") app.dock?.downloadFinished(item.getSavePath()); return; }
      if (state === "interrupted" && window && !window.isDestroyed()) {
        void dialog.showMessageBox(window, { type: "warning", message: `“${item.getFilename()}”没有下载完。`, detail: "可能是网络断开，或那台电脑上的文件正在改动，请重新下载。" });
      }
    });
  });
  ipcMain.handle("remote-window:paste", event => pasteForMenu(event.sender));
  return remote;
}

/**
 * The page asks to paste for its own 粘贴 menu item. Done only right after the teacher opened a menu with a right
 * click (or the menu key) and then clicked or pressed Enter in it, once per menu; any other time the page could read
 * what was copied on this computer by pasting into a field of its own.
 */
const menuGestures = new WeakMap<WebContents, { opened: number; chosen: number }>();
const MENU_OPEN_MS = 60_000;
const MENU_CHOICE_MS = 1_500;

function watchMenuGestures(contents: WebContents) {
  const gesture = { opened: 0, chosen: 0 };
  menuGestures.set(contents, gesture);
  contents.on("input-event", (_event, input) => {
    const button = (input as Electron.MouseInputEvent).button;
    const key = (input as Electron.KeyboardInputEvent).keyCode;
    if (input.type === "mouseDown" && button === "right") gesture.opened = Date.now();
    else if (input.type === "keyDown" && (key === "ContextMenu" || key === "Apps" || key === "F10" && input.modifiers?.includes("shift"))) gesture.opened = Date.now();
    else if (input.type === "mouseUp" && button === "left" || input.type === "keyDown" && (key === "Enter" || key === "Return" || key === "Space")) gesture.chosen = Date.now();
  });
}

function pasteForMenu(contents: WebContents) {
  const gesture = menuGestures.get(contents);
  const now = Date.now();
  if (!gesture || !isRemoteWindow(BrowserWindow.fromWebContents(contents))) return false;
  if (now - gesture.opened > MENU_OPEN_MS || now - gesture.chosen > MENU_CHOICE_MS || gesture.chosen < gesture.opened) return false;
  gesture.opened = 0;
  contents.paste();
  return true;
}

/** Throws, in words for the teacher, when the address is not another ChalkLee's remote access that answers now. */
export async function checkRemoteConnection(origin: string, timeoutMs = 6_000): Promise<RemoteMode> {
  const name = remoteConnectionName(origin);
  let html: string;
  try {
    const response = await net.fetch(`${origin}/`, { signal: AbortSignal.timeout(timeoutMs), redirect: "error", bypassCustomProtocolHandlers: true });
    html = response.ok ? await response.text() : "";
  } catch {
    throw new Error(`连接不上 ${name}。请确认那台电脑开着 ChalkLee 并打开了远程访问，且两台电脑在同一局域网或 Tailscale 网络中。`);
  }
  if (!isRemoteAccessPage(html)) throw new Error(`${name} 不是 ChalkLee 远程访问的地址，请照那台电脑“设置 > 远程访问”中显示的地址填写。`);
  return html.includes(SERVER_PAGE_MARK) ? "headless" : "remote";
}

export function openRemoteWindow(origin: string, options: { size: Electron.Size; mode: RemoteMode; appearance: unknown }) {
  const open = windows.get(origin)?.window;
  if (open && !open.isDestroyed()) {
    if (open.isMinimized()) open.restore();
    open.show(); open.focus();
    return;
  }
  const window = new BrowserWindow({
    ...workspaceWindowOptions(options.size),
    title: `远程工作区（${remoteConnectionName(origin)}） - ChalkLee`,
    webPreferences: {
      additionalArguments: [appearanceArgument(origin, options.appearance)],
      session: remoteSession(), preload: path.join(__dirname, "../preload/remote.cjs"),
      sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false
    }
  });
  installWindowControls(window);
  watchMenuGestures(window.webContents);
  windows.set(origin, { window, mode: options.mode });
  window.on("closed", () => { if (windows.get(origin)?.window === window) windows.delete(origin); });
  // The title says which computer this is; the page's own title is the same everywhere.
  window.on("page-title-updated", event => event.preventDefault());
  const external = (url: string) => { if (/^https?:\/\//i.test(url)) void shell.openExternal(url); };
  window.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: "deny" }; });
  const stayHome = (event: Electron.Event, url: string) => {
    if (URL.canParse(url)) {
      const target = new URL(url);
      if (target.origin === origin && target.pathname === "/") return;
    }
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
  // The session handler serves the local entry and all editor assets at this origin.
  void window.loadURL(`${origin}/`).catch(() => undefined);
}

export const isRemoteWindow = (window: BrowserWindow | null | undefined) =>
  Boolean(window && [...windows.values()].some(entry => entry.window === window));
