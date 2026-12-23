import { CHALKLEE_CHINESE_FONT_VARIABLE, CHALKLEE_LATIN_FONT_VARIABLE, CHALKLEE_LETTERS_AS_CHINESE, CHALKLEE_STANDARD_APPEARANCE, chalkLeeFamiliesWithLatin, chalkLeeFontFamilyWithLatin, chalkLeeRootFontFaces, isChineseFontFamily, isLatinFontFamily, type ChalkLeeDocument } from "@chalklee/format";

/** `chinese`: letters and digits in the Chinese face beside them, whichever it is. */
export type ChalkLeeLatinFont = "auto" | "times" | "computer-modern" | "chinese" | (string & {});
export type ChalkLeeChineseFont = "song" | "kaiti" | "fangsong" | "heiti" | "yahei" | "wenkai" | "heavy" | (string & {});

/**
 * Faces shipped with the app (styles/app/bundled-fonts.css), the same on every computer and in a PDF: a regular script
 * and a heavy sans-serif for display headings.
 */
export const CHALKLEE_BUNDLED_WENKAI = "LXGW WenKai Lite";
export const CHALKLEE_BUNDLED_HEAVY_SANS = "Noto Sans SC Black";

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
  "computer-modern": CHALKLEE_COMPUTER_MODERN,
  chinese: CHALKLEE_LETTERS_AS_CHINESE
};

export const CHINESE_FONT_FAMILIES: Record<string, readonly string[]> = {
  song: STANDARD_CHINESE,
  kaiti: ["Kaiti SC", "KaiTi", "STKaiti", "serif"],
  fangsong: ["STFangsong", "FangSong", "serif"],
  heiti: ["Heiti SC", "SimHei", "Noto Sans CJK SC", "sans-serif"],
  yahei: ["Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "sans-serif"],
  wenkai: [CHALKLEE_BUNDLED_WENKAI, "Kaiti SC", "KaiTi", "serif"],
  heavy: [CHALKLEE_BUNDLED_HEAVY_SANS, "Heiti SC", "SimHei", "sans-serif"]
};

const CHINESE_ALIASES: Record<string, ChalkLeeChineseFont | null> = {
  默认: null, default: null,
  宋体: "song", song: "song", simsun: "song", "songti sc": "song", stsong: "song",
  楷体: "kaiti", kaiti: "kaiti", "kaiti sc": "kaiti", stkaiti: "kaiti",
  仿宋: "fangsong", fangsong: "fangsong", stfangsong: "fangsong",
  黑体: "heiti", heiti: "heiti", simhei: "heiti", "heiti sc": "heiti",
  微软雅黑: "yahei", yahei: "yahei", "microsoft yahei": "yahei",
  霞鹜文楷: "wenkai", wenkai: "wenkai", "lxgw wenkai lite": "wenkai",
  思源粗黑: "heavy", heavy: "heavy", "noto sans sc black": "heavy"
};

const LATIN_ALIASES: Record<string, ChalkLeeLatinFont | null> = {
  默认: null, default: null, 自动: null, auto: null,
  "times new roman": "times", times: "times",
  "computer modern": "computer-modern", "computer-modern": "computer-modern", cm: "computer-modern", katex_main: "computer-modern",
  与中文字体相同: "chinese", [CHALKLEE_LETTERS_AS_CHINESE.toLowerCase()]: "chinese"
};

const sameList = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((item, index) => item === right[index]);
const unquoted = (name: string) => name.trim().replace(/^(['"])(.*)\1$/, "$2").replace(/\\(.)/g, "$1");

/** What Chinese faces are called in Chinese, by family name in lower case. */
const CHINESE_FACE_LABELS: Record<string, string> = {
  "songti sc": "宋体", simsun: "宋体", stsong: "宋体", "noto serif sc": "宋体", "noto serif cjk sc": "宋体",
  "heiti sc": "黑体", simhei: "黑体", stheiti: "黑体", stxihei: "黑体", "noto sans cjk sc": "黑体",
  "kaiti sc": "楷体", kaiti: "楷体", stkaiti: "楷体",
  stfangsong: "仿宋", fangsong: "仿宋",
  "microsoft yahei": "微软雅黑",
  "pingfang sc": "苹方",
  dengxian: "等线",
  fangsong_gb2312: "仿宋_GB2312",
  kaiti_gb2312: "楷体_GB2312",
  "fzxiaobiaosong-b05s": "方正小标宋简体",
  "hiragino sans gb": "冬青黑体",
  "lantinghei sc": "兰亭黑",
  "source han serif cn": "思源宋体", "source han serif sc": "思源宋体",
  "source han sans cn": "思源黑体", "source han sans sc": "思源黑体",
  "lxgw wenkai": "霞鹜文楷", "lxgw wenkai lite": "霞鹜文楷", "noto sans sc black": "思源粗黑",
  stzhongsong: "华文中宋", stxingkai: "华文行楷", "xingkai sc": "行楷", "yuanti sc": "圆体", lisu: "隶书", youyuan: "幼圆"
};

/** A Chinese face's name in Chinese, when it has one: 苹方 for PingFang SC. */
export function chalkLeeChineseFaceLabel(family: string): string | null {
  return CHINESE_FACE_LABELS[unquoted(family).toLowerCase()] ?? null;
}

/** Whether the content holds a formula, which decides the Latin face under “自动”. */
export function chalkLeeContentHasMath(content: { type?: string; content?: readonly unknown[] } | null | undefined): boolean {
  if (!content) return false;
  if (content.type === "mathInline" || content.type === "blockMath") return true;
  return Boolean(content.content?.some(child => chalkLeeContentHasMath(child as { type?: string; content?: readonly unknown[] })));
}

/** The generic family behind a local face, for the characters it lacks. */
export function localFontFallback(name: string): "serif" | "sans-serif" {
  return /serif|song|kai|fangsong|wenkai|宋|楷|仿/i.test(name) ? "serif" : "sans-serif";
}

/** A face name as CSS: quoted unless every word of it is an identifier CSS reads as written (not `Source Sans 3`). */
export function quoteCssFontFamily(name: string): string {
  const cleaned = name.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
  if (cleaned.split(/\s+/).some(word => /^-?[0-9]|^--/.test(word)) || /[^A-Za-z0-9\s\u4e00-\u9fff_-]/.test(cleaned)) {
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
  // The Latin faces are those before the first Chinese or generic one: Times New Roman alone follows this computer's
  // default, with Times after it (`OWN_TIMES`) or any other fallback it was chosen.
  const first = fontFamilies.findIndex(name => !isLatinFontFamily(name));
  const split = first < 0 ? fontFamilies.length : first;
  // A Chinese part naming no Chinese face, such as serif alone, chose none: it follows this computer's default.
  const chinese = fontFamilies.slice(split);
  return { latin: fontFamilies.slice(0, split), chinese: chinese.some(isChineseFontFamily) ? chinese : [...STANDARD_CHINESE], latinFollows: split === 1 && fontFamilies[0] === STANDARD_LATIN };
}

/**
 * The faces that set the document's letters, for faces that name only a Chinese one (see `CHALKLEE_LATIN_FONT_VARIABLE`):
 * Times New Roman when its own list starts with a Chinese face or names only a generic family such as serif.
 */
export function chalkLeeLatinFaces(fontFamilies: readonly string[]): string[] {
  const latin = documentFontParts(fontFamilies).latin;
  return latin.length && latin.every(isLatinFontFamily) ? latin : [STANDARD_LATIN];
}

/** The faces the paper sets body text in: those of a :root font in the document CSS that takes effect, else the body's. */
export function chalkLeePaperFontFamilies(fontFamilies: readonly string[], css: string | undefined): readonly string[] {
  const root = css ? chalkLeeRootFontFaces(css) : null;
  return root ? chalkLeeFamiliesWithLatin(root, chalkLeeLatinFaces(fontFamilies)) : fontFamilies;
}

/** The Chinese faces a body list sets Chinese text in. */
export const chalkLeeChineseFaces = (fontFamilies: readonly string[]) => documentFontParts(fontFamilies).chinese;

/** The same as CSS. */
export const chalkLeeLatinFaceCss = (fontFamilies: readonly string[]) => chalkLeeLatinFaces(fontFamilies).map(quoteCssFontFamily).join(", ");

/**
 * The fonts a page of this body text sets its text in, as CSS: the body list, and the faces letters and Chinese text
 * keep in faces named for the other script only (`CHALKLEE_LATIN_FONT_VARIABLE`, `CHALKLEE_CHINESE_FONT_VARIABLE`).
 * For the paper and everything drawn like it: thumbnails, question cards.
 */
export function chalkLeePaperFontStyle(fontFamilies: readonly string[]): Record<string, string> {
  const fontFamily = chalkLeeFontFamilyWithLatin(fontFamilies.map(quoteCssFontFamily).join(", "));
  const chinese = documentFontParts(fontFamilies).chinese;
  return {
    fontFamily,
    [CHALKLEE_LATIN_FONT_VARIABLE]: chalkLeeLatinFaceCss(fontFamilies),
    [CHALKLEE_CHINESE_FONT_VARIABLE]: (chinese.length ? chinese : STANDARD_CHINESE).map(quoteCssFontFamily).join(", ")
  };
}

const fontItems = (value: string) => value.split(",").map(item => item.trim()).filter(Boolean);
const isGenericFamily = (item: string) => !isLatinFontFamily(item) && !isChineseFontFamily(item);

/** What a face picked in the toolbar is for: Chinese text, letters and digits, or letters and digits in a Chinese face. */
export type ChalkLeeFontScript = "chinese" | "latin" | "letters";

/**
 * A span's fonts once the teacher picks `choice` in the toolbar: a face for Chinese text replaces the
 * Chinese part and one for letters the Latin part, each span keeping the other part it had. `script` is what the choice
 * is for; `null` (the document's font) for it takes that part off. `null` back when nothing of the span's own is left.
 * For "letters", a Chinese face picked for letters and digits alone, they are set in it, or in the document's Chinese
 * face for `null`; they stay in the span's Chinese face when that is changed later, until a Latin one is picked.
 */
export function chalkLeeChosenSpanFontFamily(current: string | null | undefined, choice: string | null, script: ChalkLeeFontScript): string | null {
  if (script === "letters") return [CHALKLEE_LETTERS_AS_CHINESE, ...fontItems(choice ?? "")].join(", ");
  const own = fontItems(current ?? "");
  const at = own.findIndex(isChineseFontFamily);
  const ownLatin = (at < 0 ? own : own.slice(0, at)).filter(isLatinFontFamily);
  const ownChinese = at < 0 ? [] : own.slice(at);
  const picked = choice === null ? [] : fontItems(choice);
  const chinese = script === "chinese";
  const latin = chinese ? ownLatin : picked.filter(item => !isGenericFamily(item));
  const rest = chinese ? picked : ownChinese;
  if (!latin.length && !rest.length) return null;
  // A part of its own alone keeps the generic family it came with, for the characters its faces lack.
  if (!rest.length) return choice ?? latin.join(", ");
  return [...latin, ...rest].join(", ");
}

/** The Latin face a choice prints in. */
export function chalkLeeLatinFamily(value: ChalkLeeLatinFont): string {
  return LATIN_FONT_FAMILIES[value] ?? quoteCssFontFamily(value);
}

/** The Chinese faces a choice prints in; a face from this computer keeps a generic family behind it. */
export function chalkLeeChineseFamilies(value: ChalkLeeChineseFont): string[] {
  return [...(CHINESE_FONT_FAMILIES[value] ?? [quoteCssFontFamily(value), localFontFallback(value)])];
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

/**
 * The document as exported to Word with this computer's default faces, for the parts it did not choose itself. The
 * reader's computer has no Computer Modern, so “自动” and it write Times New Roman (formulas are Cambria Math there); a
 * face of this computer's, such as Arial, goes as chosen, as it does on the paper.
 */
export function chalkLeeWordDefaultsDocument(document: ChalkLeeDocument, latin: ChalkLeeLatinFont = "auto", chinese: ChalkLeeChineseFont = "song"): ChalkLeeDocument {
  const body = document.appearance.body;
  const fontFamilies = chalkLeeShownFontFamilies(body.fontFamilies, latin === "auto" || latin === "computer-modern" ? "times" : latin, chinese);
  return fontFamilies === body.fontFamilies ? document : { ...document, appearance: { ...document.appearance, body: { ...body, fontFamilies } } };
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
  return head === CHALKLEE_COMPUTER_MODERN ? "computer-modern" : head === CHALKLEE_LETTERS_AS_CHINESE ? "chinese" : head || null;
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
