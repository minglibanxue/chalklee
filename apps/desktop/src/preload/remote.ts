import { contextBridge, ipcRenderer } from "electron";

/**
 * All a window showing another computer's ChalkLee gets from this one: pasting, as ⌘V or Ctrl+V does, when the
 * teacher picks 粘贴 in a menu. The page never reads the clipboard itself; see remoteWindow.ts.
 */
contextBridge.exposeInMainWorld("chalkLeeRemoteWindow", {
  paste: () => ipcRenderer.invoke("remote-window:paste") as Promise<boolean>
});
