import { BACKUP_PREFERENCES, type PreferencePatch, type Preferences } from "./backup";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function collectSettingsLocalStorage(storage: StorageLike = localStorage): Preferences {
  const result: Preferences = {};
  for (const key of BACKUP_PREFERENCES) {
    const value = storage.getItem(key);
    if (value !== null) result[key] = value;
  }
  return result;
}

/** Apply only the chosen preferences, rolling back the whole patch on a storage error. */
export function applySettingsLocalStorage(patch: PreferencePatch, storage: StorageLike = localStorage) {
  const before = collectSettingsLocalStorage(storage);
  const changed: string[] = [];
  const write = (key: string, value: string | null) => value === null ? storage.removeItem(key) : storage.setItem(key, value);
  try {
    for (const key of BACKUP_PREFERENCES) {
      if (!Object.hasOwn(patch, key)) continue;
      write(key, patch[key]);
      changed.push(key);
    }
  } catch (error) {
    for (const key of changed.reverse()) write(key, before[key] ?? null);
    throw error;
  }
}
