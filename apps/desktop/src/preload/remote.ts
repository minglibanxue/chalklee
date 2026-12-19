import { contextBridge, ipcRenderer } from "electron";
import { APPEARANCE_ARGUMENT, inheritWindowAppearance } from "../shared/windowAppearance";
import type { WindowControlsApi, WindowControlState } from "../shared/contracts";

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

const appearance = process.argv.find(value => value.startsWith(APPEARANCE_ARGUMENT));
if (appearance) inheritWindowAppearance(appearance, location.origin);

const controls = process.platform === "win32";
// Apply desktop spacing once the editor has initialized its remote connection.
if (process.platform === "darwin" || controls) {
  window.addEventListener("DOMContentLoaded", () => {
    document.documentElement.dataset.platform = controls ? "windows" : "macos";
  }, { once: true });
}

contextBridge.exposeInMainWorld("chalkLeeRemoteWindow", {
  windowControls: controls ? windowControls : undefined,
  paste: () => ipcRenderer.invoke("remote-window:paste") as Promise<boolean>
});
