import { cleanSettingsBackupLocalStorage, isSettingsBackupLocalStorageKey } from "../../../shared/settings/backup";

type StorageLike = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

/** This window's whitelisted localStorage entries, as a settings backup carries them. */
export function collectSettingsLocalStorage(storage: StorageLike = localStorage): Record<string, string> {
  const entries: Record<string, unknown> = {};
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key && isSettingsBackupLocalStorageKey(key)) entries[key] = storage.getItem(key);
  }
  return cleanSettingsBackupLocalStorage(entries);
}

/**
 * Replaces this window's whitelisted entries with the backup's, throwing away the old ones. Entries the backup does
 * not whitelist (another app's data on the same origin) are left alone.
 */
export function applySettingsLocalStorage(entries: Readonly<Record<string, string>> | undefined, storage: StorageLike = localStorage): void {
  const current: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key && isSettingsBackupLocalStorageKey(key)) current.push(key);
  }
  for (const key of current) storage.removeItem(key);
  for (const [key, value] of Object.entries(cleanSettingsBackupLocalStorage(entries ?? {}))) storage.setItem(key, value);
}