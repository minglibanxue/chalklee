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
    if (enabled && !navigator.userActivation.isActive) return Promise.reject(new Error("请在设置中开启本机 AI。"));
    return ipcRenderer.invoke("remote-window:ai", address, action, enabled);
  },
  model: (address, channel, args) => ipcRenderer.invoke("remote-window:model", address, channel, args)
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
