import { CHALKLEE_STANDARD_APPEARANCE, isChineseFontFamily, isLatinFontFamily } from "@chalklee/format";

export type ChalkLeeLatinFont = "auto" | "times" | "computer-modern" | (string & {});
export type ChalkLeeChineseFont = "song" | "kaiti" | "fangsong" | "heiti" | "yahei" | (string & {});

/** Computer Modern Roman with its bold and text italic: the faces formulas use, shipped with the app. */
export const CHALKLEE_COMPUTER_MODERN = "KaTeX_Main";
const STANDARD_FONTS = CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies;
const STANDARD_LATIN = STANDARD_FONTS[0];
const STANDARD_CHINESE = STANDARD_FONTS.slice(1);
const OWN_TIMES = [STANDARD_LATIN, "Times"];
const OWN_SONG = ["Songti SC", "STSong", "SimSun", "Noto Serif SC", "serif"];

export const LATIN_FONT_FAMILIES: Record<string, string> = {
  auto: STANDARD_LATIN,
  times: STANDARD_LATIN,
  "computer-modern": CHALKLEE_COMPUTER_MODERN
};

export const CHINESE_FONT_FAMILIES: Record<string, readonly string[]> = {
  song: STANDARD_CHINESE,
  kaiti: ["Kaiti SC", "KaiTi", "STKaiti", "serif"],
  fangsong: ["STFangsong", "FangSong", "serif"],
  heiti: ["Heiti SC", "SimHei", "Noto Sans CJK SC", "sans-serif"],
  yahei: ["Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "sans-serif"]
};

const CHINESE_ALIASES: Record<string, ChalkLeeChineseFont | null> = {
  默认: null, default: null,
  宋体: "song", song: "song", simsun: "song", "songti sc": "song", stsong: "song",
  楷体: "kaiti", kaiti: "kaiti", "kaiti sc": "kaiti", stkaiti: "kaiti",
  仿宋: "fangsong", fangsong: "fangsong", stfangsong: "fangsong",
  黑体: "heiti", heiti: "heiti", simhei: "heiti", "heiti sc": "heiti",
  微软雅黑: "yahei", yahei: "yahei", "microsoft yahei": "yahei"
};

const LATIN_ALIASES: Record<string, ChalkLeeLatinFont | null> = {
  默认: null, default: null, 自动: null, auto: null,
  "times new roman": "times", times: "times",
  "computer modern": "computer-modern", "computer-modern": "computer-modern", cm: "computer-modern", katex_main: "computer-modern"
};

const sameList = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((item, index) => item === right[index]);
const unquoted = (name: string) => name.trim().replace(/^(['"])(.*)\1$/, "$2").replace(/\\(.)/g, "$1");

/** The generic family behind a local face, for the characters it lacks. */
export function localFontFallback(name: string): "serif" | "sans-serif" {
  return /serif|song|kai|fangsong|wenkai|宋|楷|仿/i.test(name) ? "serif" : "sans-serif";
}

export function quoteCssFontFamily(name: string): string {
  const cleaned = name.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
  if (/^[0-9]/.test(cleaned) || /[^A-Za-z0-9\s\u4e00-\u9fff_-]/.test(cleaned)) {
    return `"${cleaned.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return cleaned;
}

export function documentFontParts(fontFamilies: readonly string[]) {
  // A list naming Chinese faces only, or serif, as older documents may: its letters follow this computer's default,
  // and so does its Chinese when it names no Chinese face either.
  if (!fontFamilies.length || !isLatinFontFamily(fontFamilies[0])) {
    return { latin: [STANDARD_LATIN], chinese: fontFamilies.some(isChineseFontFamily) ? [...fontFamilies] : [...STANDARD_CHINESE], latinFollows: true };
  }
  const ownTimes = fontFamilies[0] === STANDARD_LATIN && fontFamilies[1] === OWN_TIMES[1];
  const split = ownTimes ? 2 : 1;
  return { latin: fontFamilies.slice(0, split), chinese: fontFamilies.slice(split), latinFollows: fontFamilies[0] === STANDARD_LATIN && !ownTimes };
}

/**
 * The faces that set the document's letters, for faces that name only a Chinese one (see `CHALKLEE_LATIN_FONT_VARIABLE`):
 * Times New Roman when its own list starts with a Chinese face or names only a generic family such as serif.
 */
export function chalkLeeLatinFaces(fontFamilies: readonly string[]): string[] {
  const latin = documentFontParts(fontFamilies).latin;
  return latin.length && latin.every(isLatinFontFamily) ? latin : [STANDARD_LATIN];
}

/** The same as CSS. */
export const chalkLeeLatinFaceCss = (fontFamilies: readonly string[]) => chalkLeeLatinFaces(fontFamilies).map(quoteCssFontFamily).join(", ");

/** The Latin face a choice prints in. */
export function chalkLeeLatinFamily(value: ChalkLeeLatinFont): string {
  return LATIN_FONT_FAMILIES[value] ?? quoteCssFontFamily(value);
}

/** The Chinese faces a choice prints in; a face from this computer keeps a generic family behind it. */
export function chalkLeeChineseFamilies(value: ChalkLeeChineseFont): string[] {
  return [...(CHINESE_FONT_FAMILIES[value] ?? [quoteCssFontFamily(value), localFontFallback(value)])];
}

/** Resolve a teacher's or model's Chinese font name (e.g. "楷体", "默认", "LXGW WenKai") to a body choice. */
export function parseChalkLeeChineseFontChoice(value: string | null): ChalkLeeChineseFont | null {
  if (value === null) return null;
  const trimmed = unquoted(value);
  if (!trimmed) return null;
  const key = trimmed.toLowerCase();
  return key in CHINESE_ALIASES ? CHINESE_ALIASES[key] : trimmed;
}

/** Resolve a teacher's or model's Latin font name (e.g. "Times New Roman", "默认", "Arial") to a body choice. */
export function parseChalkLeeLatinFontChoice(value: string | null): ChalkLeeLatinFont | null {
  if (value === null) return null;
  const trimmed = unquoted(value);
  if (!trimmed) return null;
  const key = trimmed.toLowerCase();
  return key in LATIN_ALIASES ? LATIN_ALIASES[key] : trimmed;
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
  return head === CHALKLEE_COMPUTER_MODERN ? "computer-modern" : head || null;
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
