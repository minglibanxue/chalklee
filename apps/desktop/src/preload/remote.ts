import { contextBridge, ipcRenderer } from "electron";
import { APPEARANCE_ARGUMENT, inheritWindowAppearance } from "../shared/windowAppearance";
import type { WindowControlsApi, WindowControlState, WorkspaceDownloadNotice } from "../shared/contracts";

// Sandboxed preloads must run independently, without requiring a common script.
const windowControls: WindowControlsApi = {
  act: action => ipcRenderer.send("window:control", action),
  state: () => ipcRenderer.invoke("window:state"),
  onState: listener => {
    const handler = (_event: Electron.IpcRendererEvent, state: WindowControlState) => listener(state);
    ipcRenderer.on("window:state", handler);
    return () => ipcRenderer.removeListener("window:state", handler);
  }
};

const ai: import("../shared/remoteAi").RemoteAiWindow = {
  control: (address, action, enabled) => {
    if (enabled && !navigator.userActivation.isActive) return Promise.reject(new Error("请在设置中连接本机外部 AI。"));
    return ipcRenderer.invoke("remote-window:ai", address, action, enabled);
  },
  // Brings this computer's own window forward, so only as the person asks for it.
  openSettings: () => navigator.userActivation.isActive ? ipcRenderer.invoke("remote-window:ai-settings")
    : Promise.reject(new Error("请在本机主窗口的设置中打开“外部 AI 连接”。")),
  onChange: listener => {
    const handler = () => listener();
    ipcRenderer.on("remote-window:ai-changed", handler);
    return () => ipcRenderer.removeListener("remote-window:ai-changed", handler);
  }
};

const appearance = process.argv.find(value => value.startsWith(APPEARANCE_ARGUMENT));
if (appearance) inheritWindowAppearance(appearance, location.origin);

const controls = process.platform === "win32";
// Apply desktop spacing once the editor has initialized its remote connection.
if (process.platform === "darwin" || controls) {
  window.addEventListener("DOMContentLoaded", () => {
    document.documentElement.dataset.platform = controls ? "windows" : "macos";
  }, { once: true });
}

// Only the saved name is reported to the editor. The local path stays in the main process.
contextBridge.exposeInMainWorld("chalkLeeRemoteWindow", {
  ai,
  windowControls: controls ? windowControls : undefined,
  onDownload: (listener: (notice: WorkspaceDownloadNotice) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, notice: WorkspaceDownloadNotice) => listener(notice);
    ipcRenderer.on("remote-window:download", handler);
    return () => ipcRenderer.removeListener("remote-window:download", handler);
  },
  paste: () => ipcRenderer.invoke("remote-window:paste") as Promise<boolean>
});
