import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron";

/** A workspace gets the same space for the paper and its sidebars wherever the files live. */
export function workspaceWindowOptions(size?: Electron.Size): BrowserWindowConstructorOptions {
  return {
    width: size?.width ?? 1460, height: size?.height ?? 920, minWidth: 1040, minHeight: 680,
    backgroundColor: "#FCFCFC", show: false,
    ...(process.platform === "darwin" ? { titleBarStyle: "hidden", trafficLightPosition: { x: 14, y: 14 } }
      : process.platform === "win32" ? { titleBarStyle: "hidden" } : {})
  };
}

/** The caption buttons can only act on the window containing them. Close still checks unsaved changes. */
export function installWindowControls(window: BrowserWindow) {
  if (process.platform !== "win32") return;
  const contents = window.webContents;
  const state = () => ({ maximized: window.isMaximized(), fullScreen: window.isFullScreen() });
  const reportState = () => { if (!window.isDestroyed()) contents.send("window:state", state()); };
  window.on("maximize", reportState);
  window.on("unmaximize", reportState);
  window.on("enter-full-screen", reportState);
  window.on("leave-full-screen", reportState);
  contents.ipc.handle("window:state", state);
  contents.ipc.on("window:control", (event, action: unknown) => {
    if (event.senderFrame !== contents.mainFrame) return;
    if (action === "minimize") window.minimize();
    else if (action === "maximize") {
      if (window.isFullScreen()) window.setFullScreen(false);
      else if (window.isMaximized()) window.unmaximize();
      else window.maximize();
    } else if (action === "close") window.close();
  });
}
