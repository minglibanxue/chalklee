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
 * A document's own faces, chosen in 正文 and saved with it, Latin ones first and Chinese ones after, as the standard
 * fonts are. A part still as the standard one has (Times New Roman; 宋体 as the standard lists it) is none of the
 * document's own and follows this computer's default for it. A face chosen on purpose that the standard part also
 * names is written so as to differ, and keeps it where this computer's default is another: Times New Roman with
 * Times after it, 宋体 with STSong among its faces.
 */
const STANDARD_LATIN = STANDARD_FONTS[0];
const STANDARD_CHINESE = STANDARD_FONTS.slice(1);
const OWN_TIMES = [STANDARD_LATIN, "Times"];
const OWN_SONG = ["Songti SC", "STSong", "SimSun", "Noto Serif SC", "serif"];
const sameList = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((item, index) => item === right[index]);
const unquoted = (name: string) => name.trim().replace(/^(['"])(.*)\1$/, "$2").replace(/\\(.)/g, "$1");

function documentFontParts(fontFamilies: readonly string[]) {
  const ownTimes = fontFamilies[0] === STANDARD_LATIN && fontFamilies[1] === OWN_TIMES[1];
  const split = ownTimes ? 2 : 1;
  return { latin: fontFamilies.slice(0, split), chinese: fontFamilies.slice(split), latinFollows: fontFamilies[0] === STANDARD_LATIN && !ownTimes };
}

/**
 * The fonts a document saves with a face of its own for either part: `null` (默认) for the part to follow this
 * computer's default, a face for it to keep, left out to keep that part as it is.
 */
export function chalkLeeDocumentFontFamilies(fontFamilies: readonly string[], choice: { latin?: ChalkLeeLatinFont | null; chinese?: ChalkLeeChineseFont | null }): string[] {
  const parts = documentFontParts(fontFamilies.length ? fontFamilies : STANDARD_FONTS);
  const latin = choice.latin === undefined ? parts.latin
    : choice.latin === null || choice.latin === "auto" ? [STANDARD_LATIN]
    : choice.latin === "times" ? OWN_TIMES : [chalkLeeLatinFamily(choice.latin)];
  const chinese = choice.chinese === undefined ? parts.chinese
    : choice.chinese === null ? STANDARD_CHINESE : choice.chinese === "song" ? OWN_SONG : chalkLeeChineseFamilies(choice.chinese);
  return [...latin, ...chinese];
}

/** The Latin face a document chose itself, as the choices name it; `null` when it follows this computer's default. */
export function chalkLeeDocumentLatinFont(fontFamilies: readonly string[]): ChalkLeeLatinFont | null {
  const parts = documentFontParts(fontFamilies);
  if (parts.latinFollows) return null;
  if (parts.latin.length === 2) return "times";
  const head = unquoted(parts.latin[0] ?? "");
  return head === COMPUTER_MODERN ? "computer-modern" : head || null;
}

/**
 * The Chinese face a document chose itself: a named one, the family it names first when it is none of them, or `null`
 * when it chose none and follows this computer's default.
 */
export function chalkLeeDocumentChineseFont(fontFamilies: readonly string[]): ChalkLeeChineseFont | null {
  const tail = documentFontParts(fontFamilies).chinese;
  if (sameList(tail, STANDARD_CHINESE)) return null;
  if (sameList(tail, OWN_SONG)) return "song";
  const named = Object.entries(CHINESE_FONT_FAMILIES).find(([, families]) => sameList(tail, families))?.[0];
  return named ?? (tail[0] ? unquoted(tail[0]) : null);
}

/** What a face is called: its name among the app's, else its family name. */
export const chalkLeeChineseFontLabel = (value: ChalkLeeChineseFont) => CHINESE_FONT_OPTIONS.find(option => option.value === value)?.label ?? value;
export const chalkLeeLatinFontLabel = (value: ChalkLeeLatinFont) => LATIN_FONT_OPTIONS.find(option => option.value === value)?.label ?? value;

/** What the Latin face a text is shown in is called, from the fonts it is shown in: under “自动”, the one it came to. */
export function chalkLeeShownLatinLabel(shownFamilies: readonly string[]): string {
  const head = unquoted(shownFamilies[0] ?? STANDARD_LATIN);
  return chalkLeeLatinFontLabel(head === COMPUTER_MODERN ? "computer-modern" : head === STANDARD_LATIN ? "times" : head);
}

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
 * The fonts a text is shown in: each part, Latin and Chinese, that is still the standard one takes the chosen default
 * face; a face the document chose itself in 正文 stays. `math` says whether the text has formulas, for “自动”.
 */
export function chalkLeeShownFontFamilies(fontFamilies: string[], latin: ChalkLeeLatinFont, chinese: ChalkLeeChineseFont = "song", math = false): string[] {
  const face = latin === "auto" ? math ? "computer-modern" : "times" : latin;
  const parts = documentFontParts(fontFamilies);
  const shown = [...(parts.latinFollows ? [chalkLeeLatinFamily(face)] : parts.latin), ...(sameList(parts.chinese, STANDARD_CHINESE) ? chalkLeeChineseFamilies(chinese) : parts.chinese)];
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
