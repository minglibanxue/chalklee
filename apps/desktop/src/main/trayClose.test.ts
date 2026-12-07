import { describe, expect, it, vi } from "vitest";
import { createTrayCloseGuard } from "./trayClose";

function guard(options: { tray?: boolean; quitting?: boolean; closeToTray?: boolean } = {}) {
  const state = { tray: options.tray ?? true, quitting: options.quitting ?? false, closeToTray: options.closeToTray ?? true };
  const host = {
    tray: vi.fn(() => state.tray),
    closeToTray: vi.fn(() => state.closeToTray),
    quitting: vi.fn(() => state.quitting),
    hide: vi.fn()
  };
  return { state, host, guard: createTrayCloseGuard(host) };
}

describe("closing into the tray", () => {
  it("hides the window instead of closing it", () => {
    const { host, guard: closing } = guard();
    expect(closing.close()).toBe(true);
    expect(host.hide).toHaveBeenCalledOnce();
  });

  it("closes for real while the app is quitting", () => {
    const { host, guard: closing } = guard({ quitting: true });
    expect(closing.close()).toBe(false);
    expect(host.hide).not.toHaveBeenCalled();
  });

  it("closes for real when no icon could bring the window back", () => {
    const { host, guard: closing } = guard({ tray: false });
    expect(closing.close()).toBe(false);
    expect(host.hide).not.toHaveBeenCalled();
  });

  it("closes for real when the teacher turned the tray habit off", () => {
    const { host, guard: closing } = guard({ closeToTray: false });
    expect(closing.close()).toBe(false);
    expect(host.hide).not.toHaveBeenCalled();
  });

  it("follows the setting as it changes while the window stays open", () => {
    const { state, host, guard: closing } = guard();
    expect(closing.close()).toBe(true);
    state.closeToTray = false;
    expect(closing.close()).toBe(false);
    expect(host.hide).toHaveBeenCalledOnce();
  });

  it("reads the state it is asked about, not the state at start", () => {
    const { state, host, guard: closing } = guard();
    state.tray = false;
    expect(closing.close()).toBe(false);
    state.tray = true;
    state.quitting = true;
    expect(closing.close()).toBe(false);
    state.quitting = false;
    expect(closing.close()).toBe(true);
    expect(host.hide).toHaveBeenCalledOnce();
  });
});
