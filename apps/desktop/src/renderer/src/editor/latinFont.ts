import { useSyncExternalStore } from "react";
import type { JSONContent } from "@tiptap/core";
import { CHALKLEE_LETTERS_AS_CHINESE, CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeDocument } from "@chalklee/format";
import {
  CHALKLEE_COMPUTER_MODERN, chalkLeeChineseFamilies, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies,
  chalkLeeChineseFaceLabel, chalkLeeContentHasMath, chalkLeeDocumentLatinFont, chalkLeeLatinFamily, chalkLeeShownFontFamilies,
  chalkLeeWordDefaultsDocument, type ChalkLeeChineseFont, type ChalkLeeLatinFont
} from "../../../shared/document/bodyFonts";

export { chalkLeeContentHasMath, chalkLeeChineseFamilies, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, chalkLeeDocumentLatinFont, chalkLeeLatinFamily, chalkLeeShownFontFamilies, type ChalkLeeChineseFont, type ChalkLeeLatinFont };

/**
 * The default body faces for documents that keep the standard fonts. Stored per computer rather than
 * in files, so documents that never chose fonts follow them, old ones included. A document that set
 * its own fonts keeps them. “自动”, the default, sets letters and digits in the formulas' Computer Modern when the
 * document has formulas, so “共12小题” and “{2,4}” share one set of digits, and in Times otherwise.
 *
 * Besides the named faces, a choice may be the family name of a font this computer has, as the system names it.
 */

export const LATIN_FONT_OPTIONS: readonly { value: ChalkLeeLatinFont; label: string; meta?: string }[] = [
  { value: "auto", label: "自动", meta: "有公式时与公式一致" },
  { value: "times", label: "Times New Roman" },
  { value: "computer-modern", label: "Computer Modern", meta: "与公式一致" }
];

/** Letters and digits in the Chinese face: a choice of a document or one of its styles, listed after 默认. */
export const LETTERS_AS_CHINESE_OPTION = { value: "chinese", label: "与中文字体相同" } as const;

export const CHINESE_FONT_OPTIONS: readonly { value: ChalkLeeChineseFont; label: string }[] = [
  { value: "song", label: "宋体" },
  { value: "kaiti", label: "楷体" },
  { value: "fangsong", label: "仿宋" },
  { value: "heiti", label: "黑体" },
  { value: "yahei", label: "微软雅黑" },
  { value: "wenkai", label: "霞鹜文楷" },
  { value: "heavy", label: "思源粗黑" }
];

const LATIN_STORAGE_KEY = "chalklee.document.latinFont";
const CHINESE_STORAGE_KEY = "chalklee.document.chineseFont";
const COMPUTER_MODERN = CHALKLEE_COMPUTER_MODERN;
const STANDARD_FONTS = CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies;
const STANDARD_LATIN = STANDARD_FONTS[0];
const unquoted = (name: string) => name.trim().replace(/^(['"])(.*)\1$/, "$2").replace(/\\(.)/g, "$1");

/** What a face is called: its name among the app's, else its family name. */
export const chalkLeeChineseFontLabel = (value: ChalkLeeChineseFont) => CHINESE_FONT_OPTIONS.find(option => option.value === value)?.label ?? chalkLeeChineseFaceLabel(value) ?? value;
export const chalkLeeLatinFontLabel = (value: ChalkLeeLatinFont) => [...LATIN_FONT_OPTIONS, LETTERS_AS_CHINESE_OPTION].find(option => option.value === value)?.label ?? value;

/** What the Latin face a text is shown in is called, from the fonts it is shown in: under “自动”, the one it came to. */
export function chalkLeeShownLatinLabel(shownFamilies: readonly string[]): string {
  const head = unquoted(shownFamilies[0] ?? STANDARD_LATIN);
  return chalkLeeLatinFontLabel(head === COMPUTER_MODERN ? "computer-modern" : head === STANDARD_LATIN ? "times" : head === CHALKLEE_LETTERS_AS_CHINESE ? "chinese" : head);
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


/** The document as shown: its body fonts with the chosen default faces. Only for display; never saved. */
export function chalkLeeShownDocument(document: ChalkLeeDocument, latin: ChalkLeeLatinFont, chinese: ChalkLeeChineseFont = "song", math?: boolean): ChalkLeeDocument {
  const body = document.appearance.body;
  // `math`, from the open editor, follows formulas typed or inserted since the document was opened.
  const fontFamilies = chalkLeeShownFontFamilies(body.fontFamilies, latin, chinese, latin === "auto" && (math ?? chalkLeeContentHasMath(document.content)));
  return fontFamilies === body.fontFamilies ? document : { ...document, appearance: { ...document.appearance, body: { ...body, fontFamilies } } };
}

/** The document as exported to Word with this computer's default faces (see `chalkLeeWordDefaultsDocument`). */
export function chalkLeeWordDocument(document: ChalkLeeDocument, chinese: ChalkLeeChineseFont = chalkLeeChineseFont(), latin: ChalkLeeLatinFont = chalkLeeLatinFont()): ChalkLeeDocument {
  return chalkLeeWordDefaultsDocument(document, latin, chinese);
}

