import {
  chalkLeeBorderSides, chalkLeeCssDeclarations, chalkLeeDeclarationWithLatin, chalkLeeDrawnNumbering, chalkLeeParagraphLooks, chalkLeeQuestionNumberLook, chalkLeeQuestionStyleKeys, isChineseFontFamily, isLatinFontFamily,
  type ChalkLeeBoxStyle, type ChalkLeeDocument, type ChalkLeeParagraphLook, type ChalkLeeStyleTable
} from "@chalklee/format";
import { chalkLeeTint } from "./colorTint";

/** One side's rule, in Word's terms. */
export interface DocxBorder { style: "single" | "dashed" | "dotted" | "double"; widthPt: number; color: string; spacePt: number }

/**
 * A paragraph's look as Word can hold it: what the paper's CSS and 排版's style sheet come to once they are told in
 * a Word style. What Word has no way to draw (a slanted corner, a fading band) is left to its nearest plain shape.
 */
export interface DocxLook {
  fontFamilies?: string[];
  /** The list sets letters in its Chinese face too, as 微软雅黑 does. */
  chineseLetters?: boolean;
  sizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  letterSpacingPt?: number;
  align?: "left" | "center" | "right" | "justify";
  lineHeight?: number;
  beforePt?: number;
  afterPt?: number;
  firstLinePt?: number;
  leftPt?: number;
  rightPt?: number;
  /** The indents in characters of the words, over the same in points. */
  firstLineChars?: number;
  leftChars?: number;
  rightChars?: number;
  /** Behind the whole paragraph. */
  fill?: string;
  /** Behind the words only, as a tag. */
  wordsFill?: string;
  borders?: Partial<Record<"top" | "right" | "bottom" | "left", DocxBorder>>;
  pageBreakBefore?: boolean;
  keepNext?: boolean;
}

/** A colour as Word writes it, six digits without `#`; null for none, a transparent one and a name Word may not know. */
export function docxColor(value: string | undefined): string | null {
  const text = value?.trim().toLowerCase() ?? "";
  const short = /^#([\da-f])([\da-f])([\da-f])$/.exec(text);
  if (short) return short.slice(1).map(digit => digit + digit).join("").toUpperCase();
  if (/^#[\da-f]{6}$/.test(text)) return text.slice(1).toUpperCase();
  if (text === "white") return "FFFFFF";
  if (text === "black") return "000000";
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/.exec(text);
  if (!rgb) return null;
  const alpha = rgb[4] === undefined ? 1 : Number(rgb[4]) / (rgb[5] ? 100 : 1);
  // See-through paint is what it looks like on white paper.
  return alpha < .03 ? null : rgb.slice(1, 4).map(part => Math.round(255 - (255 - Math.min(255, Number(part))) * alpha).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function lengthPt(value: string | undefined, emPt: number): number | undefined {
  const found = /^(-?\d*\.?\d+)(pt|px|em|rem|%)?$/.exec(value?.trim() ?? "");
  if (!found) return undefined;
  const number = Number(found[1]);
  if (!found[2]) return number === 0 ? 0 : undefined;
  return found[2] === "pt" ? number : found[2] === "px" ? number * .75 : found[2] === "%" ? number / 100 * emPt : number * emPt;
}

/** The colour a background paints a whole paragraph in: its own, or where a band starts; none for a drawing placed in it or a stroke. */
function backgroundFill(value: string | undefined): string | null {
  if (!value) return null;
  const plain = docxColor(value) ?? docxColor(value.split(/\s+/)[0]);
  if (plain) return plain;
  // Pictures over a colour: the colour is what the words stand on.
  let depth = 0, last = 0;
  for (let index = 0; index < value.length; index++) {
    if (value[index] === "(") depth++;
    else if (value[index] === ")") depth--;
    else if (value[index] === "," && depth === 0) last = index + 1;
  }
  const under = last ? docxColor(value.slice(last).trim()) : null;
  if (under) return under;
  if (!/^linear-gradient\(/i.test(value.trim()) || /no-repeat|url\(|\)\s*,\s*\w+-gradient/i.test(value)) return null;
  // One that starts see-through is a stroke under the words (荧光笔), no ground they stand on.
  const [first] = value.match(/#[\da-f]{3,8}\b|rgba?\([^)]*\)/gi) ?? [];
  return docxColor(first);
}

function borderOf(value: string | undefined, spacePt: number, emPt: number): DocxBorder | undefined {
  if (!value || /\bnone\b|\bhidden\b/.test(value)) return undefined;
  const style = /\b(solid|dashed|dotted|double)\b/.exec(value)?.[1], widthPt = value.split(/\s+/).map(part => lengthPt(part, emPt)).find(width => width !== undefined);
  const color = (value.match(/#[\da-f]{3,6}\b|rgba?\([^)]*\)/gi) ?? []).map(part => docxColor(part)).find(Boolean);
  return style && widthPt && color ? { style: style === "solid" ? "single" : style as DocxBorder["style"], widthPt, color, spacePt: Math.max(0, Math.min(31, Math.round(spacePt))) } : undefined;
}

/** What a CSS font-family list says to Word: the list, and whether its Chinese face draws the letters as well. */
function familiesOf(value: string | undefined): Pick<DocxLook, "fontFamilies" | "chineseLetters"> {
  if (!value) return {};
  const families = value.replace(/var\([^()]*\)/gi, "").split(",").map(family => family.trim().replace(/^(['"])(.*)\1$/, "$2")).filter(Boolean);
  if (!families.length) return {};
  return { fontFamilies: families, ...(families.some(isChineseFontFamily) && !families.some(isLatinFontFamily) && !value.includes("--chalklee-latin-font") && chalkLeeDeclarationWithLatin("font-family", value) === value ? { chineseLetters: true } : {}) };
}

const defined = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== null)) as T;

/** What 排版's style sheet sets for a kind of paragraph. */
export function docxTableLook(look: ChalkLeeParagraphLook): DocxLook {
  const border = look.border && look.border.style !== "none" && look.border.widthPt > 0 ? look.border : undefined;
  const side = (spacePt: number | undefined): DocxBorder | undefined => border && {
    style: border.style === "dashed" || border.style === "dotted" ? border.style : "single", widthPt: border.widthPt, color: docxColor(border.color) ?? "000000", spacePt: Math.max(0, Math.min(31, Math.round(spacePt ?? 1)))
  };
  const padding = look.paddingPt, sides = chalkLeeBorderSides(look);
  return defined<DocxLook>({
    ...(look.fontFamilies?.length ? { fontFamilies: look.fontFamilies } : {}),
    sizePt: look.fontSizePt, bold: look.fontWeight ? look.fontWeight === "bold" : undefined, italic: look.italic, underline: look.underline,
    color: docxColor(look.color) ?? undefined, align: look.textAlign, lineHeight: look.lineHeight, beforePt: look.spaceBeforePt, afterPt: look.spaceAfterPt,
    firstLinePt: look.firstLineIndentPt, leftPt: look.indentLeftPt, rightPt: look.indentRightPt,
    firstLineChars: look.firstLineIndentChars, leftChars: look.indentLeftChars, rightChars: look.indentRightChars, ...(look.fitWords && !border ? { wordsFill: docxColor(look.background) ?? undefined } : { fill: docxColor(look.background) ?? undefined }),
    borders: border ? Object.fromEntries(sides.map(name => [name, side(padding?.[name])])) : undefined,
    pageBreakBefore: look.pageBreakBefore, keepNext: look.keepWithNext
  });
}

/** The body's line height where the template sets the whole paper's. */
export function docxBodyLineHeight(css: string | undefined): number | undefined {
  const value = Number(chalkLeeCssDeclarations(css, [":root"]).get("line-height"));
  return value > 0 ? value : undefined;
}

const HEADING_WORDS = ".chalklee-heading-text";

/** Headings as the paper draws them until a template or 排版 says otherwise (`paper.css`). */
const PLAIN_HEADINGS: readonly DocxLook[] = [[16, 1.95], [12, 1.3], [12, 1.3], [10, 1.3], [10, 1.3], [10, 1.3]].map(([sizePt, lineHeight]) => ({ sizePt, lineHeight, bold: true }));

/** A heading level's look: the paper's own, the template's, then what 排版 sets on top of it. */
export function docxHeadingLook(css: string | undefined, table: ChalkLeeStyleTable | undefined, level: number, bodySizePt: number): DocxLook {
  const rule = chalkLeeCssDeclarations(css, [`h${level}`]), tag = chalkLeeCssDeclarations(css, [`h${level} > ${HEADING_WORDS}`, HEADING_WORDS]);
  const sizePt = lengthPt(tag.get("font-size"), bodySizePt) ?? lengthPt(rule.get("font-size"), bodySizePt), emPt = sizePt ?? PLAIN_HEADINGS[level - 1].sizePt!;
  const weight = tag.get("font-weight") ?? rule.get("font-weight"), align = rule.get("text-align"), decoration = rule.get("text-decoration") ?? rule.get("text-decoration-line");
  // A heading as wide as its words is a tag itself, standing where its margins put it.
  const narrow = /^(inline-)?(table|block|flex)$|^fit-content$/.test([rule.get("display"), rule.get("width")].find(value => value && value !== "block") ?? "");
  const own = /\btext\b/.test(rule.get("background-clip") ?? "") ? null : backgroundFill(rule.get("background")), words = backgroundFill(tag.get("background"));
  const border = (side: "top" | "right" | "bottom" | "left") => narrow ? undefined : borderOf(rule.get(`border-${side}`), lengthPt(rule.get(`padding-${side}`), emPt) ?? 0, emPt);
  const borders = defined({ top: border("top"), right: border("right"), bottom: border("bottom"), left: border("left") });
  const set = docxTableLook(chalkLeeParagraphLooks(table, [`h${level}`]));
  const template = defined<DocxLook>({
    ...familiesOf(tag.get("font-family") ?? rule.get("font-family")),
    sizePt, bold: weight ? !/^(normal|[1-4]00)$/.test(weight) : undefined, italic: (rule.get("font-style") ?? "") === "italic" || undefined, underline: /underline/.test(decoration ?? "") || undefined,
    color: docxColor(tag.get("color") ?? rule.get("color")) ?? undefined, letterSpacingPt: lengthPt(rule.get("letter-spacing"), emPt) || undefined,
    align: /^(left|center|right|justify)$/.test(align ?? "") ? align as DocxLook["align"]
      : narrow && rule.get("margin-left") === "auto" ? rule.get("margin-right") === "auto" ? "center" : "right" : undefined,
    lineHeight: Number(rule.get("line-height")) || undefined, beforePt: lengthPt(rule.get("margin-top"), emPt), afterPt: lengthPt(rule.get("margin-bottom"), emPt),
    fill: narrow ? undefined : own ?? undefined, wordsFill: words ?? (narrow ? own ?? undefined : undefined), borders: Object.keys(borders).length ? borders : undefined
  });
  // A fill set in 排版 is the tag's where the template draws one, as on the paper.
  const { fill, ...rest } = set;
  return { ...PLAIN_HEADINGS[level - 1], ...template, ...rest, ...(set.fontFamilies ? { chineseLetters: undefined } : {}), ...(fill ? template.wordsFill ? { wordsFill: fill } : { fill } : {}) };
}

const GREY = "60646C", KAI = ["Kaiti SC", "KaiTi"];
/** 特殊段落 as the application draws them until 排版 says otherwise; the paper's are in `paper.css`. */
const roleDefaults = (bodySizePt: number): Readonly<Record<string, DocxLook>> => ({
  subtitle: { align: "center", color: GREY, letterSpacingPt: bodySizePt * .08 },
  byline: { align: "center", color: GREY, sizePt: bodySizePt * .9 },
  lead: { fontFamilies: KAI },
  key: { bold: true },
  note: { color: GREY, sizePt: bodySizePt * .9 },
  quote: { fontFamilies: KAI, leftPt: bodySizePt * 2, rightPt: bodySizePt * 2 }
});

/** 正文 and 特殊段落: `body` or `role.<role>`. */
export function docxParagraphLook(table: ChalkLeeStyleTable | undefined, key: string, bodySizePt: number): DocxLook {
  const set = docxTableLook(chalkLeeParagraphLooks(table, [key]));
  const role = /^role\.(.+)$/.exec(key)?.[1];
  return { ...(role ? roleDefaults(bodySizePt)[role] : {}), ...set };
}

/** The indents of a look with those in characters in points too, which Word reads where it does not count characters. */
export function docxIndentsInPoints(look: DocxLook, bodySizePt: number): DocxLook {
  const size = look.sizePt ?? bodySizePt, points = (characters: number | undefined) => characters === undefined ? undefined : characters * size;
  return { ...look, ...defined<DocxLook>({ firstLinePt: points(look.firstLineChars), leftPt: points(look.leftChars), rightPt: points(look.rightChars) }) };
}

/** 正文 in a table's cell: its words as they are, with none of how running text is set in, framed or filled. */
export function docxCellLook(look: DocxLook): DocxLook {
  const { firstLinePt: _first, leftPt: _left, rightPt: _right, firstLineChars: _firstChars, leftChars: _leftChars, rightChars: _rightChars, fill: _fill, wordsFill: _wordsFill, borders: _borders, ...words } = look;
  return words;
}

/** A part of a question, in the class it is of. */
export function docxQuestionLook(table: ChalkLeeStyleTable | undefined, category: number, region: "stem" | "option" | "answer" | "analysis"): DocxLook {
  const own = chalkLeeQuestionStyleKeys(category, region);
  // What a class sets for the whole question lies under what it sets for the part.
  const look = chalkLeeParagraphLooks(table, own.length > 1 ? [own[0], `q.${category}`, own[1]] : own);
  // A class starts a page once. Only a break explicitly set on the part belongs in its paragraph style.
  if (own.length > 1) look.pageBreakBefore = chalkLeeParagraphLooks(table, own).pageBreakBefore;
  // A ground behind what is asked alone leaves the answer and the analysis on the paper, but for one of their own.
  if ((region === "answer" || region === "analysis") && !look.border && table?.categories?.[String(category)]?.groundScope === "asked") look.background = chalkLeeParagraphLooks(table, own).background;
  return docxTableLook(look);
}

/** Words on a tag, or plain words in a colour. */
export interface DocxWords {
  /** Its faces, as `w:rFonts`, and size, where it is set apart from the words around it. */
  fonts?: string;
  sizePt?: number; color?: string; fill?: string; border?: string }
/** What a rule says of words; a background it takes away (`transparent`) is `fill: undefined`, so it goes over another's. */
const wordsOf = (rule: Map<string, string>): DocxWords => ({
  ...defined<DocxWords>({ color: docxColor(rule.get("color")) ?? undefined, border: borderOf(rule.get("border-top"), 0, 10)?.color }),
  ...(rule.has("background") ? { fill: backgroundFill(rule.get("background")) ?? undefined } : {})
});

/** 答案 and 解析: the colour of their words, and how their labels are drawn, where the document's own CSS says. */
export function docxSolutionLook(css: string | undefined): { text?: string; answer: DocxWords; analysis: DocxWords } {
  const root = chalkLeeCssDeclarations(css, [":root"]);
  const read = (name: string) => docxColor(root.get(`--design-solution-${name}`)) ?? undefined;
  const accent = read("color") ?? docxColor(root.get("--design-primary")) ?? undefined, fill = read("label-background");
  const label = (color: string | undefined) => defined<DocxWords>({ color: read("label-text") ?? color, fill });
  return { ...(read("text") ? { text: read("text") } : {}), answer: label(accent), analysis: label(read("analysis-color") ?? accent) };
}

/**
 * A box's title as its style draws it: the words, and the number a badge sets apart. `bare` prints no 【】 round them,
 * and `beside` stands it to the left of the first line, as 例1 before its question.
 */
export function docxBoxTitleLook(style: ChalkLeeBoxStyle): { label: DocxWords; number: DocxWords; bare: boolean; beside: boolean; hidden: boolean } {
  const title = "[data-chalklee-box] > [data-chalklee-frame-label]";
  const read = (part: string) => wordsOf(chalkLeeCssDeclarations(style.css, [`${title}${part}`]));
  const rule = chalkLeeCssDeclarations(style.css, [title]), whole = wordsOf(rule), accent = docxColor(style.frame?.accentColor ?? style.border?.color) ?? undefined;
  const base: DocxWords = { ...(style.frame?.labelStyle === "filled" && accent ? { color: "FFFFFF", fill: accent } : accent ? { color: accent } : {}), ...whole, ...read(" *"), ...read(" > *") };
  // Words a style only a page can draw would leave in the tag's own colour are white on it.
  const legible = (look: DocxWords): DocxWords => look.fill && look.fill === look.color ? { ...look, color: "FFFFFF" } : look;
  return {
    label: legible({ ...base, ...read(" > .chalklee-question-frame-label-text") }), number: legible({ ...base, ...read(" > [data-chalklee-frame-number]") }),
    bare: chalkLeeCssDeclarations(style.css, [`${title} > [data-chalklee-frame-bracket]`]).get("display") === "none",
    // A look that prints no title (不加框), as the paper shows none.
    hidden: rule.get("display") === "none",
    beside: style.frame?.labelPosition === "left" || /^calc\(\s*100%/.test(rule.get("right") ?? "")
  };
}

/** The lines a box's style draws in its own CSS where it has no border of its own: 方法总结's above and below. */
export function docxBoxLines(style: ChalkLeeBoxStyle): Partial<Record<"top" | "left" | "bottom" | "right", DocxBorder>> {
  const rule = chalkLeeCssDeclarations(style.css, ["[data-chalklee-box]"]);
  return defined({ top: borderOf(rule.get("border-top"), 0, 10), left: borderOf(rule.get("border-left"), 0, 10), bottom: borderOf(rule.get("border-bottom"), 0, 10), right: borderOf(rule.get("border-right"), 0, 10) });
}

/**
 * A class's number drawn as one piece (色块, 双色, 斜标 …), as Word can: its words and its number each on a fill or in an
 * edge, in the class's colours or else the template's main and second ones. Null for a number written as words.
 */
export function docxNumberBadge(document: ChalkLeeDocument, category: unknown): { label: DocxWords; number: DocxWords } | null {
  const look = chalkLeeDrawnNumbering(document.appearance.styles, category);
  if (!look?.badge) return null;
  const root = chalkLeeCssDeclarations(document.appearance.design?.css, [":root"]);
  const paper = docxNumberColors(document, null).number;
  const primary = docxColor(root.get("--design-primary")) ?? paper ?? "113264";
  const secondary = docxColor(root.get("--design-secondary")) ?? primary;
  const number = docxColor(look.color ?? undefined) ?? (look.badge === "slash" ? secondary : primary);
  const words = docxColor(look.labelColor ?? undefined) ?? (look.badge === "slash" ? primary : number);
  switch (look.badge) {
    case "filled": case "pill": return { label: { color: "FFFFFF", fill: number }, number: { color: "FFFFFF", fill: number } };
    case "duo": return { label: { color: "FFFFFF", fill: words, border: words }, number: { color: number, border: words } };
    case "slash": return { label: { color: "FFFFFF", fill: words }, number: { color: "FFFFFF", fill: number } };
    case "outline": return { label: { color: words, border: number }, number: { color: number, border: number } };
  }
}

/** A part's number remains editable in Word. Use character shading and a border for designs on the paper. */
export function docxSubNumberWords(document: ChalkLeeDocument): DocxWords | null {
  const { questionNumbering: settings, design } = document.appearance;
  const look = settings?.subLook;
  const ink = settings?.subColor ?? chalkLeeQuestionNumberLook(settings).color;
  if (look === "outline") return { color: docxColor(ink)!, border: docxColor(ink)! };
  if (look === "rounded") return { color: docxColor(ink)!, fill: docxColor(chalkLeeTint(ink, .13))! };
  if (look === "disc") return { color: docxColor(ink)! };
  if (look === "text" || !design?.css.includes("data-chalklee-subquestions")) return null;
  const css = chalkLeeCssDeclarations(design.css, ["[data-chalklee-subquestions]"]);
  const words = wordsOf(new Map([...css].filter(([key]) => key.startsWith("--design-number-"))
    .map(([key, value]) => [key === "--design-number-border" ? "border-top" : key.slice("--design-number-".length), value.replace(/currentColor/gi, ink)])));
  if (!Object.keys(words).length) return null;
  return { ...words, color: docxColor(settings?.subColor) ?? words.color ?? docxColor(ink)! };
}

/** The colours a question's number is printed in, where the document or its class chose them; the paper's alone for null. */
export function docxNumberColors(document: ChalkLeeDocument, category: unknown): { label?: string; number?: string } {
  const all = document.appearance.questionNumbering?.color ? docxColor(chalkLeeQuestionNumberLook(document.appearance.questionNumbering).color) ?? undefined : undefined;
  const own = category === null ? null : chalkLeeDrawnNumbering(document.appearance.styles, category);
  const number = docxColor(own?.color ?? undefined) ?? all;
  return { label: docxColor(own?.labelColor ?? undefined) ?? number, number };
}
