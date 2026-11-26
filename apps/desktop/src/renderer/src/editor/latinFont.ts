import { useSyncExternalStore } from "react";
import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeDocument } from "@chalklee/format";

/**
 * The default body faces for documents that keep the standard fonts. Stored per computer rather than
 * in files, so documents that never chose fonts follow them, old ones included. A document that set
 * its own fonts keeps them.
 */
export type ChalkLeeLatinFont = "times" | "computer-modern";
export type ChalkLeeChineseFont = "song" | "kaiti" | "fangsong" | "heiti" | "yahei";

export const LATIN_FONT_OPTIONS: readonly { value: ChalkLeeLatinFont; label: string; meta?: string }[] = [
  { value: "times", label: "Times New Roman" },
  { value: "computer-modern", label: "Computer Modern", meta: "与公式一致" }
];

export const CHINESE_FONT_OPTIONS: readonly { value: ChalkLeeChineseFont; label: string }[] = [
  { value: "song", label: "宋体" },
  { value: "kaiti", label: "楷体" },
  { value: "fangsong", label: "仿宋" },
  { value: "heiti", label: "黑体" },
  { value: "yahei", label: "微软雅黑" }
];

const LATIN_STORAGE_KEY = "chalklee.document.latinFont";
const CHINESE_STORAGE_KEY = "chalklee.document.chineseFont";
/** Computer Modern Roman with its bold and text italic: the faces formulas use, shipped with the app. */
const COMPUTER_MODERN = "KaTeX_Main";
const STANDARD_FONTS = CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies;
const CHINESE_FONT_FAMILIES: Record<ChalkLeeChineseFont, readonly string[]> = {
  song: STANDARD_FONTS.slice(1),
  kaiti: ["Kaiti SC", "KaiTi", "STKaiti", "serif"],
  fangsong: ["STFangsong", "FangSong", "serif"],
  heiti: ["Heiti SC", "SimHei", "Noto Sans CJK SC", "sans-serif"],
  yahei: ["Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "sans-serif"]
};

const latinListeners = new Set<() => void>();
const chineseListeners = new Set<() => void>();
let currentLatin = storedLatin();
let currentChinese = storedChinese();

function storedLatin(): ChalkLeeLatinFont {
  try { return localStorage.getItem(LATIN_STORAGE_KEY) === "computer-modern" ? "computer-modern" : "times"; }
  catch { return "times"; }
}

function storedChinese(): ChalkLeeChineseFont {
  try {
    const value = localStorage.getItem(CHINESE_STORAGE_KEY);
    return value && value in CHINESE_FONT_FAMILIES ? value as ChalkLeeChineseFont : "song";
  } catch { return "song"; }
}

function changedLatin(value: ChalkLeeLatinFont) {
  if (value === currentLatin) return;
  currentLatin = value;
  latinListeners.forEach(listener => listener());
}

function changedChinese(value: ChalkLeeChineseFont) {
  if (value === currentChinese) return;
  currentChinese = value;
  chineseListeners.forEach(listener => listener());
}

// Print and preview windows read the choices when they open; the main window hears changes made elsewhere.
if (typeof window !== "undefined") window.addEventListener("storage", event => {
  if (event.key === LATIN_STORAGE_KEY) changedLatin(storedLatin());
  else if (event.key === CHINESE_STORAGE_KEY) changedChinese(storedChinese());
});

export function chalkLeeLatinFont(): ChalkLeeLatinFont {
  return currentLatin;
}

export function setChalkLeeLatinFont(value: ChalkLeeLatinFont) {
  try { localStorage.setItem(LATIN_STORAGE_KEY, value); } catch { /* Kept for this session only. */ }
  changedLatin(value);
}

export function useChalkLeeLatinFont(): ChalkLeeLatinFont {
  return useSyncExternalStore(listener => { latinListeners.add(listener); return () => latinListeners.delete(listener); }, chalkLeeLatinFont);
}

export function chalkLeeChineseFont(): ChalkLeeChineseFont {
  return currentChinese;
}

export function setChalkLeeChineseFont(value: ChalkLeeChineseFont) {
  try { localStorage.setItem(CHINESE_STORAGE_KEY, value); } catch { /* Kept for this session only. */ }
  changedChinese(value);
}

export function useChalkLeeChineseFont(): ChalkLeeChineseFont {
  return useSyncExternalStore(listener => { chineseListeners.add(listener); return () => chineseListeners.delete(listener); }, chalkLeeChineseFont);
}

/** The fonts a text is shown in: the standard ones take the chosen default faces, a document's own stay as they are. */
export function chalkLeeShownFontFamilies(fontFamilies: string[], latin: ChalkLeeLatinFont, chinese: ChalkLeeChineseFont = "song"): string[] {
  if ((latin === "times" && chinese === "song") || fontFamilies.join("\n") !== STANDARD_FONTS.join("\n")) return fontFamilies;
  return [latin === "computer-modern" ? COMPUTER_MODERN : "Times New Roman", ...CHINESE_FONT_FAMILIES[chinese]];
}

/** The document as shown: its body fonts with the chosen default faces. Only for display; never saved. */
export function chalkLeeShownDocument(document: ChalkLeeDocument, latin: ChalkLeeLatinFont, chinese: ChalkLeeChineseFont = "song"): ChalkLeeDocument {
  const body = document.appearance.body;
  const fontFamilies = chalkLeeShownFontFamilies(body.fontFamilies, latin, chinese);
  return fontFamilies === body.fontFamilies ? document : { ...document, appearance: { ...document.appearance, body: { ...body, fontFamilies } } };
}

/** The document as exported to Word: applies the default Chinese face while keeping Times New Roman for Latin. */
export function chalkLeeWordDocument(document: ChalkLeeDocument, chinese: ChalkLeeChineseFont = chalkLeeChineseFont()): ChalkLeeDocument {
  return chalkLeeShownDocument(document, "times", chinese);
}

/** Words inside a formula (`\text{cm}`) take Computer Modern with the text around them; otherwise they stay in Times. */
export function chalkLeeFormulaTextFont(fontFamilies: string[]): string | undefined {
  return fontFamilies[0] === COMPUTER_MODERN ? COMPUTER_MODERN : undefined;
}
