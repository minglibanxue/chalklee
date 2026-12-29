import { describe, expect, it } from "vitest";
import { applySettingsLocalStorage, collectSettingsLocalStorage } from "./settingsBackupStorage";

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
    const storage = memoryStorage({ "chalklee.theme": "dark", "chalklee.mathFavorites": "[]", "chalklee-remote-device": "pair-token", "other.app": "1" });
    expect(collectSettingsLocalStorage(storage)).toEqual({ "chalklee.theme": "dark", "chalklee.mathFavorites": "[]" });
  });

  it("replaces the whitelisted entries on import and leaves other entries alone", () => {
    const storage = memoryStorage({ "chalklee.theme": "dark", "chalklee.stale": "old", "chalklee-remote-device": "pair-token", "other.app": "1" });
    applySettingsLocalStorage({ "chalklee.theme": "light", "chalklee.font": "宋体", "other.app": "x", "chalklee-remote-device": "evil" }, storage);
    expect(storage.dump()).toEqual({ "chalklee.theme": "light", "chalklee.font": "宋体", "other.app": "1", "chalklee-remote-device": "pair-token" });
  });

  it("clears the whitelisted entries when the backup carries none", () => {
    const storage = memoryStorage({ "chalklee.theme": "dark", "other.app": "1" });
    applySettingsLocalStorage(undefined, storage);
    expect(storage.dump()).toEqual({ "other.app": "1" });
  });
});