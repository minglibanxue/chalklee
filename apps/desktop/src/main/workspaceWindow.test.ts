import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { afterEach, expect, it, vi } from "vitest";
import { installWindowControls, workspaceWindowOptions } from "./workspaceWindow";

afterEach(() => vi.unstubAllGlobals());

it("gives a connected workspace the desktop title bar and current window size", () => {
  vi.stubGlobal("process", { ...process, platform: "win32" });
  const size = { width: 1290, height: 830 };
  expect(workspaceWindowOptions(size).titleBarStyle).toBe("hidden");
  expect(workspaceWindowOptions(size)).toEqual({ ...workspaceWindowOptions(), ...size });
});

it("only lets the buttons in a window close or resize that window", () => {
  vi.stubGlobal("process", { ...process, platform: "win32" });
  function workspace() {
    const ipc = Object.assign(new EventEmitter(), { handle: vi.fn() });
    const mainFrame = {};
    const window = Object.assign(new EventEmitter(), {
      webContents: { ipc, mainFrame }, close: vi.fn(), maximize: vi.fn(),
      isMaximized: () => false, isFullScreen: () => false
    });
    installWindowControls(window as unknown as BrowserWindow);
    return window;
  }
  const local = workspace(), other = workspace();
  const { ipc, mainFrame } = other.webContents;
  ipc.emit("window:control", { senderFrame: {} }, "close");
  expect(other.close).not.toHaveBeenCalled();
  ipc.emit("window:control", { senderFrame: mainFrame }, "maximize");
  ipc.emit("window:control", { senderFrame: mainFrame }, "close");
  expect(other.maximize).toHaveBeenCalledOnce();
  expect(other.close).toHaveBeenCalledOnce();
  expect(local.maximize).not.toHaveBeenCalled();
  expect(local.close).not.toHaveBeenCalled();
});
