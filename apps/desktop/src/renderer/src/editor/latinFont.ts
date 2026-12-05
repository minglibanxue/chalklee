import { useSyncExternalStore } from "react";
import type { JSONContent } from "@tiptap/core";
import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeDocument } from "@chalklee/format";
import { localFontFallback, quoteCssFontFamily } from "./toolbar";

/**
 * The default body faces for documents that keep the standard fonts. Stored per computer rather than
 * in files, so documents that never chose fonts follow them, old ones included. A document that set
 * its own fonts keeps them. “自动”, the default, sets letters and digits in the formulas' Computer Modern when the
 * document has formulas, so “共12小题” and “{2,4}” share one set of digits, and in Times otherwise.
 *
 * Besides the named faces, a choice may be the family name of a font this computer has, as the system names it.
 */
export type ChalkLeeLatinFont = "auto" | "times" | "computer-modern" | (string & {});
export type ChalkLeeChineseFont = "song" | "kaiti" | "fangsong" | "heiti" | "yahei" | (string & {});

export const LATIN_FONT_OPTIONS: readonly { value: ChalkLeeLatinFont; label: string; meta?: string }[] = [
  { value: "auto", label: "自动", meta: "有公式时与公式一致" },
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
const LATIN_FONT_FAMILIES: Record<string, string> = { auto: "Times New Roman", times: "Times New Roman", "computer-modern": COMPUTER_MODERN };
const CHINESE_FONT_FAMILIES: Record<string, readonly string[]> = {
  song: STANDARD_FONTS.slice(1),
  kaiti: ["Kaiti SC", "KaiTi", "STKaiti", "serif"],
  fangsong: ["STFangsong", "FangSong", "serif"],
  heiti: ["Heiti SC", "SimHei", "Noto Sans CJK SC", "sans-serif"],
  yahei: ["Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "sans-serif"]
};

/**
 * A document's own choice of Chinese face, saved with it. 宋体 is written with STSong among its faces, so that a
 * document that chose it keeps it where this computer's default is another face, and is not taken for one that
 * never chose.
 */
const OWN_SONG = ["Songti SC", "STSong", "SimSun", "Noto Serif SC", "serif"];
const sameList = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((item, index) => item === right[index]);

/**
 * The faces a document saves for its own Chinese face, keeping a Latin face it chose; or for none (`null`, 默认): then
 * it is on the standard fonts and follows this computer's defaults, Latin and Chinese.
 */
export function chalkLeeDocumentFontFamilies(fontFamilies: readonly string[], chinese: ChalkLeeChineseFont | null): string[] {
  if (chinese === null) return [...STANDARD_FONTS];
  const [head = STANDARD_FONTS[0]] = fontFamilies;
  return [head, ...(chinese === "song" ? OWN_SONG : chalkLeeChineseFamilies(chinese))];
}

/**
 * The Chinese face a document chose itself: a named one, the family it names first when it is none of them, or `null`
 * when it chose none and follows this computer's default.
 */
export function chalkLeeDocumentChineseFont(fontFamilies: readonly string[]): ChalkLeeChineseFont | null {
  const tail = fontFamilies.slice(1);
  if (sameList(tail, STANDARD_FONTS.slice(1))) return null;
  if (sameList(tail, OWN_SONG)) return "song";
  return Object.entries(CHINESE_FONT_FAMILIES).find(([, families]) => sameList(tail, families))?.[0] ?? tail[0] ?? fontFamilies[0] ?? null;
}

/** What a Chinese face is called: its name among the app's, else its family name. */
export const chalkLeeChineseFontLabel = (value: ChalkLeeChineseFont) => CHINESE_FONT_OPTIONS.find(option => option.value === value)?.label ?? value;

/** The Latin face a choice prints in. */
export function chalkLeeLatinFamily(value: ChalkLeeLatinFont): string {
  return LATIN_FONT_FAMILIES[value] ?? quoteCssFontFamily(value);
}

/** The Chinese faces a choice prints in; a face from this computer keeps a generic family behind it. */
export function chalkLeeChineseFamilies(value: ChalkLeeChineseFont): string[] {
  return [...(CHINESE_FONT_FAMILIES[value] ?? [quoteCssFontFamily(value), localFontFallback(value)])];
}

const latinListeners = new Set<() => void>();
const chineseListeners = new Set<() => void>();
let currentLatin = storedLatin();
let currentChinese = storedChinese();

function storedLatin(): ChalkLeeLatinFont {
  try { return storedFont(localStorage.getItem(LATIN_STORAGE_KEY), "auto"); }
  catch { return "auto"; }
}

function storedChinese(): ChalkLeeChineseFont {
  try { return storedFont(localStorage.getItem(CHINESE_STORAGE_KEY), "song"); }
  catch { return "song"; }
}

/** A named face or a family name; anything else is the standard face. */
function storedFont(value: string | null, fallback: string): string {
  const name = value?.trim();
  return name && name.length <= 80 ? name : fallback;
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

/** Whether the content holds a formula, which decides the Latin face under “自动”. */
export function chalkLeeContentHasMath(content: JSONContent | null | undefined): boolean {
  if (!content) return false;
  if (content.type === "mathInline" || content.type === "blockMath") return true;
  return Boolean(content.content?.some(chalkLeeContentHasMath));
}

/**
 * The fonts a text is shown in: the standard ones take the chosen default faces, a document's own stay as they are.
 * A document that chose only its Chinese face (正文's 中文字体) keeps it and takes the default Latin face; one whose
 * fonts start with another Latin face chose all of them. `math` says whether the text has formulas, for “自动”.
 */
export function chalkLeeShownFontFamilies(fontFamilies: string[], latin: ChalkLeeLatinFont, chinese: ChalkLeeChineseFont = "song", math = false): string[] {
  const face = latin === "auto" ? math ? "computer-modern" : "times" : latin;
  const [head, ...tail] = fontFamilies;
  if (head !== STANDARD_FONTS[0]) return fontFamilies;
  const shown = [chalkLeeLatinFamily(face), ...(sameList(tail, STANDARD_FONTS.slice(1)) ? chalkLeeChineseFamilies(chinese) : tail)];
  return sameList(shown, fontFamilies) ? fontFamilies : shown;
}

/** The document as shown: its body fonts with the chosen default faces. Only for display; never saved. */
export function chalkLeeShownDocument(document: ChalkLeeDocument, latin: ChalkLeeLatinFont, chinese: ChalkLeeChineseFont = "song"): ChalkLeeDocument {
  const body = document.appearance.body;
  const fontFamilies = chalkLeeShownFontFamilies(body.fontFamilies, latin, chinese, latin === "auto" && chalkLeeContentHasMath(document.content));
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
