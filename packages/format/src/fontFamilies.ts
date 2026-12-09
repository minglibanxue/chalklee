import valueParser from "postcss-value-parser";

/**
 * Letters and digits in a ChalkLee document are set in its Latin face, whatever face its Chinese text is in. A font
 * list that names a Chinese face first would otherwise set them in that face's own Latin glyphs: on Windows 宋体,
 * 楷体, 仿宋 and 黑体 have narrow, evenly spaced ones, beside the formulas' Computer Modern. As in Word, where a
 * Chinese face applies to Chinese text and letters keep the Latin face, such a list gets the document's Latin face put
 * in front. The paper names that face in this variable; Times New Roman stands in where it does not.
 */
export const CHALKLEE_LATIN_FONT_VARIABLE = "--chalklee-latin-font";
const DOCUMENT_LATIN_FACE = `var(${CHALKLEE_LATIN_FONT_VARIABLE}, "Times New Roman")`;

/** Chinese faces whose letters are drawn to go with Latin text, which keep them. */
const MATCHED_LATIN = /pingfang|yahei|雅黑|苹方|hiragino|noto (?:sans|serif) (?:cjk|sc|tc)|source han|思源|dengxian|等线|lxgw|霞鹜|harmonyos|鸿蒙|alibaba|阿里|misans/i;
/** Chinese faces named in Latin letters. */
const CHINESE_LATIN_NAME = /^(?:songti|kaiti|heiti|fangsong|simsun|nsimsun|simhei|simkai|simfang|st(?:song|kaiti|fangsong|heiti|xihei|zhongsong|xingkai|caiyun|hupo|liti|xinwei|baoli|yuanti)|fz|lisu|youyuan|yuanti|baoli|libian|wawati|weibei|xingkai|hannotate|hanzipen|lantinghei|mingliu|pmingliu|microsoft jhenghei|kaiti_gb2312|fangsong_gb2312)/i;
const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "math", "emoji", "fangsong"]);

const unquoted = (name: string) => name.trim().replace(/^(['"])(.*)\1$/s, "$2").trim();

/** Whether a face is a Chinese one: named in Chinese, or a known family named in Latin letters. */
export function isChineseFontFamily(name: string): boolean {
  const family = unquoted(name);
  return /\p{Script=Han}/u.test(family) || CHINESE_LATIN_NAME.test(family) || MATCHED_LATIN.test(family);
}

/** The faces of a font-family value as written, split at the commas between them. */
function familyItems(value: string): string[] {
  const items: string[] = [];
  let current = "", quote = "", depth = 0;
  for (const char of value) {
    if (quote) { if (char === quote) quote = ""; current += char; continue; }
    if (char === "\"" || char === "'") quote = char;
    else if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (char === "," && depth === 0) { items.push(current); current = ""; continue; }
    current += char;
  }
  items.push(current);
  return items;
}

/**
 * Whether letters in this list fall to a Chinese face's own glyphs: its first face is a Chinese one without matched
 * letters, or it names nothing but the generic serif, which is 宋体 for Chinese pages on Windows.
 */
function lettersFallToChinese(families: string[]): boolean {
  const first = unquoted(families[0] ?? "");
  if (!first || /^var\(|^(inherit|initial|unset|revert|revert-layer)$/i.test(first)) return false;
  if (GENERIC.has(first.toLowerCase())) return first.toLowerCase() === "serif" || first.toLowerCase() === "fangsong";
  return isChineseFontFamily(first) && !MATCHED_LATIN.test(first);
}

/** Whether a face sets letters in Latin glyphs of its own: not a Chinese face, a generic family or a variable. */
export function isLatinFontFamily(name: string): boolean {
  const family = unquoted(name);
  return !!family && !isChineseFontFamily(family) && !GENERIC.has(family.toLowerCase()) && !/^var\(|^(inherit|initial|unset|revert|revert-layer)$/i.test(family);
}

/** The CSS variables a sheet declares, by name; the last one declared wins, as in a single rule set. */
export type ChalkLeeCssVariables = ReadonlyMap<string, string>;

/** The faces of a value, with variables declared in the same CSS read for what they hold. */
function resolvedItems(value: string, variables?: ChalkLeeCssVariables): string[] {
  let resolved = value;
  // A variable the CSS does not declare reads as its fallback, if it gives one.
  for (let round = 0; round < 3 && /var\(/.test(resolved); round++) {
    resolved = resolved.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (whole, name: string, fallback?: string) => variables?.get(name) ?? fallback ?? whole);
  }
  return familyItems(resolved);
}

/** A list of faces with the Latin faces given in front, where letters would otherwise fall to the Chinese face. */
export function chalkLeeFamiliesWithLatin(families: readonly string[], latin: readonly string[]): string[] {
  return latin.length && lettersFallToChinese([...families]) ? [...latin, ...families] : [...families];
}

/** A font-family value with the document's Latin face in front, where letters would otherwise fall to the Chinese face. */
export function chalkLeeFontFamilyWithLatin(value: string, variables?: ChalkLeeCssVariables): string {
  return lettersFallToChinese(resolvedItems(value, variables)) ? `${DOCUMENT_LATIN_FACE}, ${value.trim()}` : value;
}

/**
 * The other way round, a span the teacher set in a Latin face (Arial, from the toolbar) keeps the document's Chinese
 * face for the Chinese text in it, as in Word, where a Latin face applies to letters; without it, Chinese would fall to
 * whatever face the generic family behind it is. The paper names that face in this variable.
 */
export const CHALKLEE_CHINESE_FONT_VARIABLE = "--chalklee-chinese-font";

/**
 * The fonts of a span the teacher set: letters in the document's Latin face where it names Chinese faces only, as any
 * list (see `chalkLeeFontFamilyWithLatin`), and Chinese text in the document's Chinese face where it names Latin faces
 * only. Only for spans: a template's CSS writing `Arial, sans-serif` means sans-serif Chinese.
 */
export function chalkLeeSpanFontFamily(value: string): string {
  const items = familyItems(value).map(item => item.trim()).filter(Boolean);
  const isGeneric = (item: string) => GENERIC.has(unquoted(item).toLowerCase());
  const faces = items.filter(item => !isGeneric(item));
  if (!faces.length || !faces.every(isLatinFontFamily)) return chalkLeeFontFamilyWithLatin(value);
  const generic = items.filter(isGeneric).join(", ") || "serif";
  return `${faces.join(", ")}, var(${CHALKLEE_CHINESE_FONT_VARIABLE}, ${generic})`;
}

const FONT_SIZE = /^[+-]?(?:\d*\.)?\d+(?:px|pt|pc|em|rem|ex|ch|%|in|cm|mm|q|vw|vh|vmin|vmax|lh|rlh)$|^(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)$/i;

/** The same for the `font` shorthand: the faces come after its size and line height. */
export function chalkLeeFontShorthandWithLatin(value: string, variables?: ChalkLeeCssVariables): string {
  const nodes = valueParser(value).nodes;
  const size = nodes.findIndex(node => node.type === "word" && FONT_SIZE.test(node.value));
  if (size < 0) return value;
  let end = nodes[size].sourceEndIndex;
  const slash = nodes.slice(size + 1).findIndex(node => node.type !== "space");
  if (slash >= 0 && nodes[size + 1 + slash].type === "div" && nodes[size + 1 + slash].value === "/") {
    const lineHeight = nodes.slice(size + 2 + slash).find(node => node.type !== "space");
    if (lineHeight) end = lineHeight.sourceEndIndex;
  }
  const families = value.slice(end);
  if (!families.trim()) return value;
  const rewritten = chalkLeeFontFamilyWithLatin(families, variables);
  return rewritten === families ? value : `${value.slice(0, end)} ${rewritten}`;
}

/**
 * A declaration's value with the document's Latin face in front where it sets letters in a Chinese face, also when it
 * names the face through a variable the CSS declares (`--design-font: "Songti SC", serif`).
 */
export function chalkLeeDeclarationWithLatin(property: string, value: string, variables?: ChalkLeeCssVariables): string {
  const name = property.toLowerCase();
  return name === "font-family" ? chalkLeeFontFamilyWithLatin(value, variables) : name === "font" ? chalkLeeFontShorthandWithLatin(value, variables) : value;
}

/** The variables a parsed sheet declares. */
export function chalkLeeCssVariables(sheet: { walkDecls: (callback: (decl: { prop: string; value: string }) => void) => void }): ChalkLeeCssVariables {
  const variables = new Map<string, string>();
  sheet.walkDecls(decl => { if (decl.prop.startsWith("--")) variables.set(decl.prop, decl.value); });
  return variables;
}
