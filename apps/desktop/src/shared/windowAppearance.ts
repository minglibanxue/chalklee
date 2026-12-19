/** The only display preferences a new workspace window can take from this computer.
 * Never copy a storage area: tabs, paths, device credentials and documents belong to their own origin. */
const keys = [
  "chalklee.appearance.mode", "chalklee.appearance.color",
  "chalklee.document.chineseFont", "chalklee.document.latinFont",
  "chalklee.sidebar-widths", "chalklee.typeset-width", "chalklee.first-run-tips"
] as const;
export type WindowAppearance = Partial<Record<typeof keys[number], string>>;

function pick(get: (key: typeof keys[number]) => unknown): WindowAppearance {
  const result: WindowAppearance = {};
  for (const key of keys) {
    const value = get(key);
    if (typeof value !== "string") continue;
    if (key === "chalklee.first-run-tips") {
      // Do not start the tour again in a new, empty workspace. Its step history stays on this computer.
      try { if (JSON.parse(value)?.on === false) result[key] = JSON.stringify({ on: false, seen: [] }); }
      catch { /* Ignore an unreadable progress record. */ }
    } else if (value.length <= 128) result[key] = value;
  }
  return result;
}

export function readWindowAppearance(): WindowAppearance {
  try { return pick(key => localStorage.getItem(key)); }
  catch { return {}; }
}

export const APPEARANCE_ARGUMENT = "--chalklee-appearance=";

export function appearanceArgument(origin: string, input: unknown): string {
  const values = pick(key => (input as WindowAppearance | null)?.[key]);
  return APPEARANCE_ARGUMENT + encodeURIComponent(JSON.stringify({ origin, values }));
}

/** Seed the view before the page reads its theme and fonts. Keep changes made in this window across
 * reloads and reconnects, until the corresponding preference changes in the main window. */
export function inheritWindowAppearance(argument: string, origin: string) {
  try {
    const data = JSON.parse(decodeURIComponent(argument.slice(APPEARANCE_ARGUMENT.length)));
    if (data.origin !== origin) return;
    const key = "chalklee.inherited-appearance";
    const previous = localStorage.getItem(key);
    const values = pick(k => data.values[k]);
    const saved = previous ? JSON.parse(previous) : {};
    for (const name of keys) {
      const value = values[name];
      if (value !== undefined && value !== saved?.[name]) localStorage.setItem(name, value);
    }
    localStorage.setItem(key, JSON.stringify(values));
  } catch { /* A window without preference storage uses the page's defaults. */ }
}
