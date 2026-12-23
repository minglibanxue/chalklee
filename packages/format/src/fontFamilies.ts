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

/**
 * In place of a Latin face, sets letters and digits in the list's Chinese face: `[this, "Kaiti SC", "serif"]`, or in
 * the Chinese face around a list naming no other. No computer has a face of this name, so CSS goes on to the face after
 * it; written out where CSS is not what reads the list, as in Word export.
 */
export const CHALKLEE_LETTERS_AS_CHINESE = "ChalkLee Same As Chinese";

/** Whether a face stands for the Chinese one, for letters (`CHALKLEE_LETTERS_AS_CHINESE`). */
export const isLettersAsChinese = (name: string) => unquoted(name) === CHALKLEE_LETTERS_AS_CHINESE;

/**
 * Chinese faces whose letters are drawn to go with Latin text, which keep them where a template's CSS names them, as a
 * designer chose a sans-serif heading. A face the teacher picks for Chinese text sets Chinese text only, these too.
 */
const MATCHED_LATIN = /pingfang|yahei|雅黑|苹方|hiragino|noto (?:sans|serif) (?:cjk|sc|tc)|source han|思源|dengxian|等线|lxgw|霞鹜|harmonyos|鸿蒙|alibaba|阿里|misans/i;
/** Chinese faces named in Latin letters. */
const CHINESE_LATIN_NAME = /^(?:songti|kaiti|heiti|fangsong|simsun|nsimsun|simhei|simkai|simfang|st(?:song|kaiti|fangsong|heiti|xihei|zhongsong|xingkai|caiyun|hupo|liti|xinwei|baoli|yuanti)|fz|lisu|youyuan|yuanti|baoli|libian|wawati|weibei|xingkai|hannotate|hanzipen|lantinghei|mingliu|pmingliu|microsoft jhenghei|kaiti_gb2312|fangsong_gb2312|sarasa|apple li|lihei|lisong|biaukai)/i;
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

/** The faces a font-family value names, variables the CSS declares read for what they hold. */
export function chalkLeeResolvedFontFaces(value: string, variables?: ChalkLeeCssVariables): string[] {
  return resolvedItems(value, variables).map(item => item.trim()).filter(Boolean);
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
 * The other way round, text the teacher set in a Latin face (Arial, from the toolbar) keeps the document's Chinese
 * face for the Chinese in it, as in Word, where a Latin face applies to letters; without it, Chinese would fall to
 * whatever face the generic family behind it is. The paper names that face in this variable.
 */
export const CHALKLEE_CHINESE_FONT_VARIABLE = "--chalklee-chinese-font";

const isGenericFamily = (item: string) => GENERIC.has(unquoted(item).toLowerCase());

/**
 * Faces the teacher chose, as Word applies them: a list naming no Latin face sets letters in `latin`, 微软雅黑 too, and
 * one naming no Chinese face sets Chinese text in `chinese`, before its generic family. For a span, a header, a cover.
 */
export function chalkLeeChosenFamilies(families: readonly string[], latin: readonly string[], chinese: readonly string[]): string[] {
  const items = families.map(item => item.trim()).filter(Boolean);
  const faces = items.filter(item => !isGenericFamily(item));
  if (faces.some(item => /^var\(/i.test(unquoted(item)))) return items;
  const hasLatin = faces.some(isLatinFontFamily), hasChinese = faces.some(isChineseFontFamily);
  if (!hasLatin && (hasChinese || lettersFallToChinese(items))) return [...latin, ...items];
  if (hasLatin && !hasChinese) return [...faces, ...chinese, ...items.filter(isGenericFamily)];
  return items;
}

/** A face as CSS: quoted where a word of its name is one CSS would not read as written (`Source Sans 3`, typed in the font box). */
function cssFace(item: string): string {
  const name = item.trim();
  if (/^['"]/.test(name) || /^var\(/i.test(name) || GENERIC.has(name.toLowerCase())) return name;
  return name.split(/\s+/).some(word => /^-?\d|^--/.test(word)) || /[^\p{L}\p{N}\s_-]/u.test(name) ? JSON.stringify(name) : name;
}

/** The same as a CSS value, with the paper's faces for each script (`CHALKLEE_LATIN_FONT_VARIABLE`, `CHALKLEE_CHINESE_FONT_VARIABLE`). */
export function chalkLeeSpanFontFamily(value: string): string {
  const items = familyItems(value).map(cssFace).filter(Boolean);
  if (items.some(item => /^var\(/i.test(unquoted(item)))) return value;
  const faces = items.filter(item => !isGenericFamily(item)), generic = items.filter(isGenericFamily);
  if (faces.some(isLatinFontFamily) && !faces.some(isChineseFontFamily)) return [...faces, `var(${CHALKLEE_CHINESE_FONT_VARIABLE}, ${generic.join(", ") || "serif"})`].join(", ");
  return chalkLeeChosenFamilies(items, [DOCUMENT_LATIN_FACE], []).join(", ");
}

const FONT_SIZE = /^[+-]?(?:\d*\.)?\d+(?:px|pt|pc|em|rem|ex|ch|%|in|cm|mm|q|vw|vh|vmin|vmax|lh|rlh)$|^(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)$/i;

/** The parts of a `font` shorthand: the words before its size, its size and line height, and where its faces start; null when it is not one. */
export function chalkLeeFontShorthandParts(value: string): { before: string[]; size: string; lineHeight: string | null; familyStart: number } | null {
  const nodes = valueParser(value).nodes;
  const size = nodes.findIndex(node => node.type === "word" && FONT_SIZE.test(node.value));
  if (size < 0) return null;
  let end = nodes[size].sourceEndIndex, lineHeight: string | null = null;
  const slash = nodes.slice(size + 1).findIndex(node => node.type !== "space");
  if (slash >= 0 && nodes[size + 1 + slash].type === "div" && nodes[size + 1 + slash].value === "/") {
    const line = nodes.slice(size + 2 + slash).find(node => node.type !== "space");
    if (line) { end = line.sourceEndIndex; lineHeight = line.value; }
  }
  if (!value.slice(end).trim()) return null;
  return { before: nodes.slice(0, size).filter(node => node.type === "word").map(node => node.value), size: nodes[size].value, lineHeight, familyStart: end };
}

/** The same for the `font` shorthand: the faces come after its size and line height. */
export function chalkLeeFontShorthandWithLatin(value: string, variables?: ChalkLeeCssVariables): string {
  const parts = chalkLeeFontShorthandParts(value);
  if (!parts) return value;
  const families = value.slice(parts.familyStart);
  const rewritten = chalkLeeCssFontFamily(families, variables);
  return rewritten === families ? value : `${value.slice(0, parts.familyStart)} ${rewritten}`;
}

/**
 * A declaration's value with the document's Latin face in front where it sets letters in a Chinese face, also when it
 * names the face through a variable the CSS declares (`--design-font: "Songti SC", serif`).
 */
export function chalkLeeDeclarationWithLatin(property: string, value: string, variables?: ChalkLeeCssVariables): string {
  const name = property.toLowerCase();
  return name === "font-family" ? chalkLeeCssFontFamily(value, variables) : name === "font" ? chalkLeeFontShorthandWithLatin(value, variables) : value;
}

/** A reference to one of the paper's own face variables, which a sheet never declares. */
const PAPER_FACE_REFERENCE = /var\(\s*--chalklee-(?:latin|chinese)-font\b[^()]*\)/gi;

/**
 * What a declaration of a document or box CSS sets each script in, for the paper's face variables: the Latin faces it
 * names before its first Chinese one, and from that Chinese face on, generic families included. A script it names no
 * face of its own for is left out, so the faces around it stay; so is one it names only through the paper's variables.
 */
export function chalkLeeDeclarationFaces(property: string, value: string, variables?: ChalkLeeCssVariables): { latin?: string; chinese?: string; important: boolean } {
  const name = property.toLowerCase(), important = /!\s*important\s*$/i.test(value);
  const plain = value.replace(/!\s*important\s*$/i, "").trim();
  const parts = name === "font" ? chalkLeeFontShorthandParts(plain) : null;
  const families = name === "font-family" ? plain : parts ? plain.slice(parts.familyStart) : null;
  if (!families) return { important };
  const items = resolvedItems(families.replace(PAPER_FACE_REFERENCE, ""), variables).map(item => item.trim()).filter(item => item && !/^var\(/i.test(item));
  const first = items.findIndex(isChineseFontFamily);
  const latin = (first < 0 ? items : items.slice(0, first)).filter(isLatinFontFamily);
  return { ...(latin.length ? { latin: latin.join(", ") } : {}), ...(first >= 0 ? { chinese: items.slice(first).join(", ") } : {}), important };
}

/**
 * The paper's face variables for what a document or box CSS rule sets the font in, as declarations to put beside it:
 * text inside that a teacher sets in one script's face keeps the rule's face for the other script, as it keeps the
 * document's elsewhere. As important as the font itself, so a :root font that takes effect sets them on the paper too.
 */
export function chalkLeeFaceVariableDeclarations(property: string, value: string, variables?: ChalkLeeCssVariables, importantDeclaration = false): { prop: string; value: string; important: boolean }[] {
  const faces = chalkLeeDeclarationFaces(property, value, variables), { latin, chinese } = faces;
  const important = importantDeclaration || faces.important;
  return [
    ...(latin ? [{ prop: CHALKLEE_LATIN_FONT_VARIABLE, value: latin, important }] : []),
    ...(chinese ? [{ prop: CHALKLEE_CHINESE_FONT_VARIABLE, value: chinese, important }] : [])
  ];
}

/**
 * A font-family value of a document or box CSS as the paper sets it: a list naming only Chinese faces gets the
 * document's Latin face in front (`chalkLeeFontFamilyWithLatin`); one naming only Latin faces sets Chinese text in the
 * document's Chinese face, as Word does, unless it ends in a family other than serif, such as sans-serif, a designer's
 * choice of Chinese faces too.
 */
export function chalkLeeCssFontFamily(value: string, variables?: ChalkLeeCssVariables): string {
  const withLatin = chalkLeeFontFamilyWithLatin(value, variables);
  if (withLatin !== value) return withLatin;
  const important = /!\s*important\s*$/i.exec(value)?.[0] ?? "";
  const plain = important ? value.slice(0, -important.length).trim() : value.trim();
  if (/var\(\s*--chalklee-(?:latin|chinese)-font\b/i.test(plain)) return value;
  const resolved = resolvedItems(plain, variables).map(item => item.trim()).filter(Boolean);
  if (resolved.some(item => /^var\(/i.test(item) || isChineseFontFamily(item)) || !resolved.some(isLatinFontFamily)) return value;
  const generic = resolved.filter(isGenericFamily);
  if (generic.some(item => unquoted(item).toLowerCase() !== "serif")) return value;
  const chinese = `var(${CHALKLEE_CHINESE_FONT_VARIABLE}, ${generic.join(", ") || "serif"})`;
  const items = familyItems(plain).map(item => item.trim()).filter(Boolean);
  // A generic family held in a variable cannot be put after the Chinese face, so a list with one stays as it is.
  if (items.some(item => /^var\(/i.test(item))) return generic.length ? value : `${plain}, ${chinese}${important ? ` ${important}` : ""}`;
  return `${[...items.filter(item => !isGenericFamily(item)), chinese].join(", ")}${important ? ` ${important}` : ""}`;
}

/** The variables a parsed sheet declares. */
export function chalkLeeCssVariables(sheet: { walkDecls: (callback: (decl: { prop: string; value: string }) => void) => void }): ChalkLeeCssVariables {
  const variables = new Map<string, string>();
  sheet.walkDecls(decl => { if (decl.prop.startsWith("--")) variables.set(decl.prop, decl.value); });
  return variables;
}
