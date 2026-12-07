import { Menu, Tray, app, nativeImage } from "electron";
import path from "node:path";

/** The app's own icon, so the notification area shows the same mark as the taskbar and the desktop. */
const ICON = "icon-windows.png";

/**
 * Closing the window into the notification area is offered where closing would otherwise end the app. On macOS the
 * app already stays in the Dock with its window closed, so a menu bar icon would only repeat it.
 */
export const trayAvailable = process.platform !== "darwin";

export interface AppTrayActions {
  show(): void;
  quit(): void;
}

export interface AppTray {
  close(): void;
}

/** Beside the sources while developing, in resources inside a packaged app. */
function trayIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, ICON)
    : path.resolve(app.getAppPath(), "resources", ICON);
}

/** 16 px for ordinary screens and 32 px for high-resolution ones, drawn from the full-size icon. */
function trayImage(): Electron.NativeImage {
  const source = nativeImage.createFromPath(trayIconPath());
  if (source.isEmpty()) return source;
  const image = nativeImage.createEmpty();
  for (const scaleFactor of [1, 2]) {
    const size = 16 * scaleFactor;
    image.addRepresentation({ scaleFactor, buffer: source.resize({ width: size, height: size, quality: "best" }).toPNG() });
  }
  return image;
}

/**
 * The icon in the notification area. With the window hidden it is both the way back and the only way to quit, so it
 * carries those two actions and nothing else.
 */
export function createAppTray(actions: AppTrayActions): AppTray | null {
  const image = trayImage();
  // Without an icon the window would be impossible to get back: the caller keeps the old close behaviour instead.
  if (image.isEmpty()) return null;
  const tray = new Tray(image);
  tray.setToolTip("ChalkLee");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "显示主窗口", click: actions.show },
    { type: "separator" },
    { label: "退出 ChalkLee", click: actions.quit }
  ]));
  if (process.platform === "win32") {
    tray.on("click", actions.show);
    tray.on("double-click", actions.show);
  }
  return {
    close() {
      if (!tray.isDestroyed()) tray.destroy();
    }
  };
}
