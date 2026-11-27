import { useCallback, useSyncExternalStore } from "react";

interface LocalFontData {
  readonly family: string;
}

type LocalFontWindow = Window & {
  queryLocalFonts?(): Promise<readonly LocalFontData[]>;
};

let cachedFamilies: readonly string[] = [];
let loaded = false;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function snapshot(): readonly string[] {
  return cachedFamilies;
}

/** Loads the computer's installed font families once inside Electron without prompting in plain browser mode. */
export function loadLocalFontFamilies(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (pending) return pending;
  if (typeof window === "undefined") return Promise.resolve();
  const host = window as LocalFontWindow;
  if (!window.chalkLee || window.chalkLee.platform === "browser" || typeof host.queryLocalFonts !== "function") {
    loaded = true;
    return Promise.resolve();
  }
  pending = host.queryLocalFonts()
    .then(fonts => {
      const unique = Array.from(new Set(fonts.map(font => font.family.trim()).filter(Boolean)));
      cachedFamilies = unique;
      loaded = true;
      notify();
    })
    .catch(() => {
      loaded = true;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

export function useLocalFontFamilies(): { families: readonly string[]; load(): void } {
  const families = useSyncExternalStore(subscribe, snapshot, snapshot);
  const load = useCallback(() => { void loadLocalFontFamilies(); }, []);
  return { families, load };
}
