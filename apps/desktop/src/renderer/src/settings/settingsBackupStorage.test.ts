import { describe, expect, it } from "vitest";
import { applySettingsLocalStorage, collectSettingsLocalStorage } from "../../../shared/settings/backupStorage";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    get length() { return data.size; },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
    dump: () => Object.fromEntries(data)
  };
}

describe("设置备份的界面偏好", () => {
  it("collects only the whitelisted entries and never the device credential", () => {
    const storage = memoryStorage({ "chalklee.appearance.mode": "dark", "chalklee.math.favorites": "[]", "chalklee-remote-device": "pair-token", "other.app": "1" });
    expect(collectSettingsLocalStorage(storage)).toEqual({ "chalklee.appearance.mode": "dark", "chalklee.math.favorites": "[]" });
  });

  it("overlays only selected preferences, including on a partial import", () => {
    const storage = memoryStorage({ "chalklee.appearance.mode": "dark", "chalklee.appearance.color": "red", "chalklee.session": "session" });
    applySettingsLocalStorage({ "chalklee.appearance.mode": "light", "chalklee.session": "other", "chalklee-remote-device": "unknown" }, storage);
    expect(storage.dump()).toEqual({ "chalklee.appearance.mode": "light", "chalklee.appearance.color": "red", "chalklee.session": "session" });
  });

  it("reverts earlier changes when a later write fails", () => {
    const storage = memoryStorage({ "chalklee.appearance.mode": "dark" });
    const set = storage.setItem;
    storage.setItem = (key, value) => {
      if (key === "chalklee.appearance.color") throw new Error("quota");
      set(key, value);
    };
    expect(() => applySettingsLocalStorage({ "chalklee.appearance.mode": "light", "chalklee.appearance.color": "red" }, storage)).toThrow("quota");
    expect(storage.dump()).toEqual({ "chalklee.appearance.mode": "dark" });
  });
});
