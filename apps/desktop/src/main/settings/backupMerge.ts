import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { partStyleGroup, samePartStyle, type PartStyle } from "../../shared/document/savedPartStyle";
import { MAX_FIND_PRESETS } from "../../shared/settings/findPresets";
import { BACKUP_SECTIONS, type Preferences } from "../../shared/settings/backup";
import { MAX_MEMORY_ITEMS } from "../agent/assistant/memory";
import { arrayKey, collectBackup, favorites, fileKeys, readLibrary, serviceGroups,
  type BackupData, type FileContents, type LocalSecrets, type StoredFile } from "./backupData";
import { MAX_SAVED_LAYOUTS, reserved } from "./layouts";
import { MAX_SAVED_BOX_STYLES } from "./boxStyles";

function freeName(name: string, names: string[], max: number, layout = false) {
  const used = new Set(names.map(value => value.toLowerCase()));
  for (let number = 0; ; number++) {
    const suffix = number ? ` 副本${number === 1 ? "" : number}` : "";
    const candidate = name.slice(0, max - suffix.length).trimEnd() + suffix;
    if (!used.has(candidate.toLowerCase()) && !(layout && reserved(candidate))) return candidate;
  }
}
function sameName(name: string, other: string, max: number) {
  if (name === other) return true;
  const suffix = / 副本\d*$/.exec(other)?.[0];
  return Boolean(suffix && name.slice(0, max - suffix.length).trimEnd() + suffix === other);
}
function ensureRoom(count: number, limit: number, label: string) {
  if (count >= limit) throw new Error(`导入后“${label}”将超过 ${limit} 条，请先整理或取消勾选。`);
}
const fresh = () => ({ id: randomUUID(), savedAt: new Date().toISOString() });

function mergeServices(group: typeof serviceGroups[number], data: BackupData, local: BackupData, entries: StoredFile[], secrets: LocalSecrets) {
  const incoming = data[group] ?? [];
  const current = [...local[group] ?? []];
  let changed = false;
  incoming.forEach((service, index) => {
    const keys = data.keys?.filter(item => item.group === group && item.index === index) ?? [];
    const { name, ...config } = service;
    // Match the entire configuration, including every endpoint. Never attach an existing key to an imported URL.
    const at = current.findIndex(({ name: other, ...rest }, i) => {
      if (!sameName(name, other, 60)) return false;
      if (!isDeepStrictEqual(config, rest)) return false;
      return keys.every(({ field, value }) => !entries[i][field] || secrets.open(String(entries[i][field])) === value);
    });
    if (at === -1) {
      const title = freeName(name, current.map(item => item.name), 60);
      entries.push({ ...service, name: title, id: randomUUID(), ...(group === "ai" ? { proxy: "direct" } : {}) });
      current.push({ ...service, name: title });
      changed = true;
    }
    const target = entries[at === -1 ? entries.length - 1 : at];
    for (const { field, value } of keys) {
      if (target[field]) continue;
      target[field] = secrets.seal(value);
      changed = true;
    }
  });
  return changed;
}

/** Build only the files that change. Existing records keep their original IDs, order, extra fields and sealed keys. */
export function mergeBackup(contents: FileContents, prefs: Preferences, data: BackupData, secrets: LocalSecrets) {
  const local = collectBackup(contents, prefs, BACKUP_SECTIONS);
  const changes: FileContents = {};
  for (const key of fileKeys) {
    if (!data[key]?.length) continue;
    const { file, entries } = readLibrary(key, contents[key] ?? null);
    const before = entries.length;
    let changed = false;
    if (key === "layouts") {
      const layouts = [...local.layouts ?? []];
      for (const { name, ...item } of data.layouts!) {
        if (layouts.some(({ name: other, ...rest }) => sameName(name, other, 40)
          && isDeepStrictEqual(rest, item))) continue;
        ensureRoom(layouts.length, MAX_SAVED_LAYOUTS, "我的模板");
        const next = { ...item, name: freeName(name, layouts.map(value => value.name), 40, true) };
        layouts.push(next);
        entries.push(next);
      }
    } else if (key === "boxes" || key === "parts") {
      const existing = [...local[key] ?? []];
      for (const item of data[key]!) {
        const group = key === "boxes" ? existing : existing.filter(entry =>
          partStyleGroup(entry.style as PartStyle) === partStyleGroup(item.style as PartStyle));
        if (group.some(entry => key === "boxes" ? isDeepStrictEqual(entry.style, item.style)
          : samePartStyle(entry.style as PartStyle, item.style as PartStyle))) continue;
        ensureRoom(group.length, MAX_SAVED_BOX_STYLES, "我的样式");
        const next = { ...item, name: freeName(item.name, group.map(value => value.name), 20) };
        existing.push(next);
        entries.push({ ...fresh(), ...next });
      }
    } else if (key === "searches") {
      const existing = [...local.searches ?? []];
      for (const item of data.searches!) {
        if (existing.some(entry => entry.query === item.query && entry.regexp === item.regexp)) continue;
        ensureRoom(entries.length, MAX_FIND_PRESETS, "常用搜索");
        entries.push({ ...fresh(), ...item });
        existing.push(item);
      }
    } else if (key === "memory") {
      for (const item of data.memory!) if (!entries.includes(item)) {
        ensureRoom(entries.length, MAX_MEMORY_ITEMS, "长期记忆");
        entries.push(item);
      }
    } else {
      changed = mergeServices(key, data, local, entries as StoredFile[], secrets);
    }
    if (changed || entries.length !== before) changes[key] = JSON.stringify({ ...file, [arrayKey(key)]: entries });
  }
  const preferences = { ...data.preferences };
  const math = "chalklee.math.favorites";
  if (preferences[math] && prefs[math]) {
    const combined = new Set([...favorites.parse(JSON.parse(prefs[math])), ...favorites.parse(JSON.parse(preferences[math]))]);
    ensureRoom(combined.size - 1, 30, "公式收藏");
    preferences[math] = JSON.stringify([...combined]);
  }
  for (const key of Object.keys(preferences)) if (preferences[key] === prefs[key]) delete preferences[key];
  return { changes, preferences };
}
