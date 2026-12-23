import type { ChalkLeeBoxStyle, ChalkLeeDocument, ChalkLeeHeaderFooter, ChalkLeePageDecoration, ChalkLeeQuestionNumbering, ChalkLeeStyleTable, ChalkLeeTableOfContentsStyle } from "@chalklee/format";
import { chalkLeeLabelKind } from "./layouts";

/**
 * 配色: the colours of a whole look, apart from its template. A template draws in two colours, its own and one beside
 * it, each in four strengths: filled shapes and words, lines, and two tints to write on. A palette gives the eight, so
 * any template — the app's, a teacher's, one ChalkLee AI designed — can take any palette, its shapes, sizes and
 * spacing as they were. What warns stays as it is: 注意 and red answers are red for what they say, not for the look.
 */
export interface ChalkLeeColorRole { strong: string; line: string; soft: string; faint: string }
export interface ChalkLeePalette {
  id: string;
  name: string;
  primary: ChalkLeeColorRole;
  secondary: ChalkLeeColorRole;
}

// Radix Colors, light: step 11 (12 for 藏青, 棕 and 墨, 10 for the bright 橙) fills shapes and writes words, 7 draws
// lines, 3 and 2 tint.
const role = (strong: string, line: string, soft: string, faint: string): ChalkLeeColorRole => ({ strong, line, soft, faint });
const blue = role("#0d74ce", "#8ec8f6", "#e6f4fe", "#f4faff");
const teal = role("#008573", "#83cdc1", "#e0f8f3", "#f3fbf9");
const cyan = role("#107d98", "#7dcedc", "#def7f9", "#f2fafb");
const orange = role("#cc4e00", "#f5ae73", "#ffefd6", "#fff7ed");
const bright = role("#ef5f00", "#f5ae73", "#ffefd6", "#fff7ed");
const violet = role("#6550b9", "#c2b5f5", "#f4f0fe", "#faf8ff");
const navy = role("#1f2d5c", "#abbdf9", "#edf2fe", "#f7f9ff");
const amber = role("#ab6400", "#e9c162", "#ffefd6", "#fff7ed");
const red = role("#ce2c31", "#f4a9aa", "#feebec", "#fff7f7");
const rose = role("#cb1d63", "#eaacc3", "#ffe9f0", "#fef7f9");

export const CHALKLEE_PALETTES: readonly ChalkLeePalette[] = [
  { id: "sky", name: "天蓝", primary: blue, secondary: teal },
  { id: "navy", name: "藏青", primary: navy, secondary: orange },
  { id: "indigo", name: "靛蓝", primary: role("#3a5bc7", "#abbdf9", "#edf2fe", "#f7f9ff"), secondary: role("#c2298a", "#e7acd0", "#fee9f5", "#fef7fb") },
  { id: "violet", name: "紫", primary: violet, secondary: cyan },
  { id: "rose", name: "玫红", primary: rose, secondary: violet },
  { id: "red", name: "朱红", primary: red, secondary: navy },
  { id: "orange", name: "橙", primary: bright, secondary: teal },
  { id: "brown", name: "棕", primary: role("#4f3422", "#dcbc9f", "#f6eee7", "#fcf9f6"), secondary: amber },
  { id: "green", name: "绿", primary: role("#2a7e3b", "#94ce9a", "#e9f6e9", "#f5fbf5"), secondary: bright },
  { id: "teal", name: "青", primary: teal, secondary: blue },
  { id: "lake", name: "湖蓝", primary: cyan, secondary: bright },
  // One ink, for a paper printed in black and white.
  { id: "ink", name: "墨", primary: role("#1c2024", "#b9bbc6", "#f0f0f3", "#f9f9fb"), secondary: role("#60646c", "#cdced6", "#e8e8ec", "#fcfcfd") }
];

const HEX = /#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/gi;
const RGB = /rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(,\s*[\d.]+%?\s*)?\)/gi;
/** How answers and analyses are marked is chosen for itself (红字): it takes the look's colours by name, or has its own. */
const SOLUTIONS = /(\/\* chalklee-solutions(?:-class-\d+)?: [\s\S]*?\/\* end chalklee-solutions(?:-class-\d+)? \*\/)/;
const full = (hex: string) => (hex.length === 4 ? `#${[...hex.slice(1)].map(digit => digit + digit).join("")}` : hex).toLowerCase();
const channels = (hex: string) => [1, 3, 5].map(at => parseInt(full(hex).slice(at, at + 2), 16));
const hexOf = (values: readonly number[]) => `#${values.map(value => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0")).join("")}`;
const mixed = (hex: string, other: string, share: number) => {
  const from = channels(hex), to = channels(other);
  return hexOf(from.map((value, at) => value * share + to[at] * (1 - share)));
};

/** Lightness, colourfulness and hue as the eye reads them (OKLCH). */
export function chalkLeeColorOf(hex: string): { light: number; chroma: number; hue: number } {
  const [r, g, b] = channels(hex).map(value => { const c = value / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, c = .0259040371 * l + .7827717662 * m - .808675766 * s;
  return { light: .2104542553 * l + .793617785 * m - .0040720468 * s, chroma: Math.hypot(a, c), hue: (Math.atan2(c, a) * 180 / Math.PI + 360) % 360 };
}

/** A grey, or ink: what every palette leaves as it is. The lightest tints have little colour, and still are one. */
const isNeutral = ({ light, chroma }: ReturnType<typeof chalkLeeColorOf>) => chroma < (light > .9 ? .004 : .04);
const strengthOf = (light: number): keyof ChalkLeeColorRole => light < .72 ? "strong" : light < .9 ? "line" : light < .97 ? "soft" : "faint";
const apart = (left: number, right: number) => Math.min(Math.abs(left - right), 360 - Math.abs(left - right));
/** Hues this near are one colour to the eye: navy and sky, not sky and teal. */
const SAME_HUE = 35;

const CUSTOM = /^(#[0-9a-f]{6})(?:-(#[0-9a-f]{6}))?$/i;

/** The colours a teacher chose for a palette of their own, read from its id: the second null where it follows the first. */
export function chalkLeeCustomPaletteColours(id: string | null | undefined): { primary: string; secondary: string | null } | null {
  const match = CUSTOM.exec(id ?? "");
  return match ? { primary: full(match[1]), secondary: match[2] ? full(match[2]) : null } : null;
}

/**
 * A palette of the teacher's own, such as a school's colours: one colour, the second a deeper shade of it, or two
 * (`#8a1538-#cc4e00`) for the looks drawn in two. Read back from its id.
 */
export function chalkLeeCustomPalette(colors: string): ChalkLeePalette | null {
  const chosen = chalkLeeCustomPaletteColours(colors);
  if (!chosen) return null;
  // White words are written on both, so a pale one is deepened until they can be read.
  const readable = (color: string) => {
    let strong = color;
    for (let step = 0; step < 12 && chalkLeeColorOf(strong).light > .66; step++) strong = mixed(strong, "#000000", .93);
    return strong;
  };
  const strong = readable(chosen.primary);
  const second = chosen.secondary ? readable(chosen.secondary) : mixed(strong, "#000000", .7);
  const shades = (base: string, offset: number): ChalkLeeColorRole => role(base, mixed(base, "#ffffff", .5 - offset), mixed(base, "#ffffff", .12 - offset / 4), mixed(base, "#ffffff", .05 - offset / 4));
  return { id: chosen.secondary ? `${chosen.primary}-${chosen.secondary}` : chosen.primary, name: "自选", primary: shades(strong, 0), secondary: shades(second, chosen.secondary ? 0 : .04) };
}

/** A palette by the name a teacher says ("藏青", "藏青色") or a colour of their own ("#8a1538"). */
export function chalkLeePaletteNamed(name: string): ChalkLeePalette | null {
  const said = name.trim();
  const colours = said.match(/#[0-9a-f]{6}(?![0-9a-f])/gi) ?? [];
  // One colour of their own, or two: "#8a1538 和 #cc4e00".
  const own = colours.length && colours.length <= 2 && !said.replace(/#[0-9a-f]{6}/gi, "").replace(/[\s,，、和与\-]/g, "") ? chalkLeeCustomPalette(colours.join("-")) : null;
  return CHALKLEE_PALETTES.find(palette => palette.name === said || palette.name === said.replace(/色$/, "")) ?? own;
}

export const chalkLeePaletteById = (id: string | null | undefined): ChalkLeePalette | null =>
  id ? CHALKLEE_PALETTES.find(palette => palette.id === id) ?? chalkLeeCustomPalette(id) : null;

const MARK = /\/\* chalklee-palette: ([#\w-]+) \*\/\n?/;

/** The palette a look was given, written in its CSS; null for the colours its template came with. */
export const chalkLeePaletteOf = (css: string | undefined): ChalkLeePalette | null => chalkLeePaletteById(MARK.exec(css ?? "")?.[1]);

/** What of a look has colours. */
export interface ChalkLeeColouredLook {
  design?: { name?: string; css: string };
  boxStyles?: Record<string, ChalkLeeBoxStyle>;
  headerFooter?: ChalkLeeHeaderFooter;
  questionNumbering?: ChalkLeeQuestionNumbering;
  styles?: ChalkLeeStyleTable;
  pageDecorations?: ChalkLeePageDecoration[];
  /** How its contents page is drawn: a template's, or that of the document's contents page. */
  tableOfContentsStyle?: ChalkLeeTableOfContentsStyle;
}

/** `lift`: how much lighter it is than the look's own strong colour, where a look fills shapes in two shades of one. */
type Slot = { which: "primary" | "secondary"; strength: keyof ChalkLeeColorRole; lift?: number };
const STRENGTHS: readonly (keyof ChalkLeeColorRole)[] = ["strong", "line", "soft", "faint"];

/** The two colours a look is drawn in, and which of them, how strong, each of its colours is. */
interface LookColours { primary: string; secondary: string | null; exact: Map<string, Slot>; palette: ChalkLeePalette | null }

function coloursOf(look: ChalkLeeColouredLook): LookColours | null {
  const css = look.design?.css ?? "";
  const declared = (name: string) => { const found = new RegExp(`--design-${name}:\\s*(#[0-9a-f]{3,6})\\b`, "i").exec(css)?.[1]; return found ? full(found) : null; };
  const palette = chalkLeePaletteOf(css);
  const exact = new Map<string, Slot>();
  const primary = declared("primary") ?? palette?.primary.strong ?? mostUsed(look);
  if (!primary) return null;
  const named = declared("secondary") ?? palette?.secondary.strong ?? null, soft = declared("soft");
  const secondary = !palette && named && oneHue(named, primary) ? colourBeside(look, primary) ?? named : named;
  // What the look says of itself comes last, over what its palette would: a palette's own colours are told apart exactly.
  if (palette) for (const which of ["secondary", "primary"] as const) for (const strength of STRENGTHS) exact.set(palette[which][strength], { which, strength });
  if (soft) exact.set(soft, { which: "primary", strength: "soft" });
  if (secondary) exact.set(secondary, { which: "secondary", strength: "strong" });
  exact.set(primary, { which: "primary", strength: "strong" });
  return { primary, secondary, exact, palette };
}

const oneHue = (left: string, right: string) => {
  const [a, b] = [left, right].map(chalkLeeColorOf);
  return !isNeutral(a) && !isNeutral(b) && apart(a.hue, b.hue) <= SAME_HUE;
};

/** The second colour of a look that names two shades of one: what its boxes and kinds of question are drawn in beside it. */
function colourBeside(look: ChalkLeeColouredLook, primary: string): string | null {
  const counts = new Map<string, number>();
  for (const found of JSON.stringify([Object.values(look.boxStyles ?? {}).filter(style => !isWarning(style)), look.styles?.categories]).match(HEX) ?? []) {
    const hex = full(found), color = chalkLeeColorOf(hex);
    if (!isNeutral(color) && strengthOf(color.light) === "strong" && !oneHue(hex, primary)) counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0] ?? null;
}

/** The colour a look without named ones uses most for words and shapes, as one written by hand or by ChalkLee AI. */
function mostUsed(look: ChalkLeeColouredLook): string | null {
  const counts = new Map<string, number>();
  for (const found of JSON.stringify([look.design?.css, look.boxStyles, look.headerFooter, look.questionNumbering]).match(HEX) ?? []) {
    const hex = full(found), color = chalkLeeColorOf(hex);
    if (isNeutral(color) || strengthOf(color.light) !== "strong") continue;
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0] ?? null;
}

/**
 * Where a colour belongs in the look. Told by name first, then by its hue: one near the look's own is its, one near the
 * colour beside it that one's. Any other is left, or (`all`, for a box's own colours) counts as the one beside it.
 */
function slotOf(hex: string, colours: LookColours, all: boolean): Slot | null {
  const known = colours.exact.get(hex);
  if (known) return known;
  const color = chalkLeeColorOf(hex);
  if (isNeutral(color)) return null;
  const strength = strengthOf(color.light);
  const near = (other: string | null) => { const of = other ? chalkLeeColorOf(other) : null; return of && !isNeutral(of) ? apart(of.hue, color.hue) : Infinity; };
  const first = near(colours.primary), second = near(colours.secondary);
  // A tint is so pale that its hue strays; and of two blues the look's own takes what either could.
  const reach = color.light > .9 ? SAME_HUE * 1.6 : SAME_HUE;
  if (first <= reach && first <= second + 12) {
    const lift = strength === "strong" ? color.light - chalkLeeColorOf(colours.primary).light : 0;
    return { which: "primary", strength, ...lift > .1 ? { lift } : {} };
  }
  if (second <= reach || all) return { which: "secondary", strength };
  return null;
}

type Paint = (slot: Slot) => string | undefined;

/** A palette's colour for a slot; a lighter shade of a strong one only as far as white words can still be read on it. */
const paletteColour = (palette: ChalkLeePalette, { which, strength, lift }: Slot) => {
  let color = palette[which][strength];
  const light = lift ? Math.min(chalkLeeColorOf(color).light + lift, .64) : 0;
  for (let step = 0; step < 20 && chalkLeeColorOf(color).light < light; step++) color = mixed(color, "#ffffff", .95);
  return color;
};

/** Every colour in a value — CSS, a drawing, a style's fields — painted anew. */
function painted<T>(value: T, colours: LookColours, paint: Paint, all = false, only?: ReadonlySet<string>): T {
  const other = (hex: string) => {
    const slot = only && !only.has(hex) ? null : slotOf(hex, colours, all);
    return slot ? paint(slot) : undefined;
  };
  const write = (text: string) => text.split(SOLUTIONS).map((part, index) => index % 2 ? part : part
    // An address such as url(#shape) is no colour.
    .replace(HEX, (found, at: number) => /url\(["']?$/.test(part.slice(Math.max(0, at - 6), at)) ? found : other(full(found)) ?? found)
    .replace(RGB, (found, r: string, g: string, b: string, alpha?: string) => {
      const next = other(hexOf([r, g, b].map(Number)));
      return next ? `${alpha ? "rgba" : "rgb"}(${channels(next).join(", ")}${alpha ?? ""})` : found;
    })).join("");
  const visit = (item: unknown): unknown => typeof item === "string" ? write(item)
    : Array.isArray(item) ? item.map(visit)
      : item && typeof item === "object" ? Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, ["label", "name", "kind", "appliesTo"].includes(key) ? inner : visit(inner)])) : item;
  return visit(value) as T;
}

/** 注意, 易错 in a warm colour: red or orange there says to look out. One drawn in the look's own colours goes with them. */
function isWarning(style: ChalkLeeBoxStyle): boolean {
  if (chalkLeeLabelKind(style.frame?.label) !== "note") return false;
  const accent = [style.frame?.accentColor, style.border?.color].find(value => value && /^#[0-9a-f]{6}$/i.test(value));
  const color = accent ? chalkLeeColorOf(accent) : null;
  return Boolean(color && !isNeutral(color) && (color.hue < 95 || color.hue > 350));
}

/** The colours a warning can be in, the first that fits chosen. */
const WARNINGS: readonly ChalkLeeColorRole[] = [red, orange, amber, rose];
/** How unlike two colours are, apart from how light: red and orange are .06, red and amber .12. */
const unlike = (left: string, right: string) => {
  const [a, b] = [left, right].map(hex => { const { chroma, hue } = chalkLeeColorOf(hex), at = hue * Math.PI / 180; return [chroma * Math.cos(at), chroma * Math.sin(at)]; });
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
};

/** 注意 in a look's new colours: as it is, unless it would look like everything else there, as red among red. */
function warningBeside(style: ChalkLeeBoxStyle, primary: string, secondary: string): ChalkLeeBoxStyle {
  const own = chalkLeeMainColour(style);
  const apartBy = (color: string) => Math.min(unlike(color, primary), unlike(color, secondary));
  if (!own || apartBy(own) >= .09) return style;
  const other = WARNINGS.find(item => apartBy(item.strong) >= .09) ?? [...WARNINGS].sort((left, right) => apartBy(right.strong) - apartBy(left.strong))[0];
  return painted(style, { primary: own, secondary: null, exact: new Map([[own, { which: "primary", strength: "strong" }]]), palette: null }, ({ strength }) => other[strength], true);
}

const hexesIn = (...values: unknown[]) => new Set((JSON.stringify(values).match(HEX) ?? []).map(full));

function paintLook(look: ChalkLeeColouredLook, colours: LookColours, paint: Paint): ChalkLeeColouredLook {
  const { design, boxStyles, headerFooter, questionNumbering, styles, pageDecorations, tableOfContentsStyle } = look;
  // A colour a teacher picked for one kind of paragraph is theirs, unless it is one of the look's own.
  const own = hexesIn(design?.css, boxStyles, [...colours.exact.keys()]);
  const [first, second] = (["primary", "secondary"] as const).map(which => paint({ which, strength: "strong" })!);
  const asDrawn = first === colours.primary && second === colours.secondary;
  // A grey second colour is one for frames and numbers; the same grey in running words and titles is only grey.
  const plain = !colours.palette && colours.secondary && isNeutral(chalkLeeColorOf(colours.secondary)) && colours.secondary !== colours.primary
    ? { ...colours, exact: new Map([...colours.exact].filter(([hex]) => hex !== colours.secondary)) } : colours;
  return {
    ...(design ? { design: { ...design, css: painted(design.css, plain, paint).replace(/(--design-secondary:\s*)#[0-9a-f]{3,6}\b/i, `$1${second}`) } } : {}),
    ...(boxStyles ? { boxStyles: Object.fromEntries(Object.entries(boxStyles).map(([name, style]) =>
      [name, isWarning(style) ? asDrawn ? style : warningBeside(style, first, second) : painted(style, colours, paint, true)])) } : {}),
    ...(headerFooter ? { headerFooter: painted(headerFooter, plain, paint, true) } : {}),
    ...(questionNumbering ? { questionNumbering: painted(questionNumbering, colours, paint, true) } : {}),
    ...(styles ? { styles: painted(styles, colours, paint, false, own) } : {}),
    ...(pageDecorations ? { pageDecorations: painted(pageDecorations, colours, paint) } : {}),
    ...(tableOfContentsStyle ? { tableOfContentsStyle: painted(tableOfContentsStyle, plain, paint, true) } : {})
  };
}

const paletteMarked = (css: string, palette: ChalkLeePalette | null) => {
  const plain = css.replace(MARK, "");
  return palette ? `/* chalklee-palette: ${palette.id} */\n${plain}` : plain;
};

/** The colour one kind's look is drawn in most, as a frame or a line: what its 颜色 shows. Null for black and greys. */
export function chalkLeeMainColour(value: unknown): string | null {
  const counts = new Map<string, number>();
  for (const found of JSON.stringify(value ?? null).match(HEX) ?? []) {
    const hex = full(found), color = chalkLeeColorOf(hex);
    if (isNeutral(color)) continue;
    // Strong colours count first: a pale fill is a tint of the colour, not the colour.
    counts.set(hex, (counts.get(hex) ?? 0) + (strengthOf(color.light) === "strong" ? 100 : 1));
  }
  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0] ?? null;
}

/**
 * One kind's look in a colour of the teacher's own, as 配色 does the whole look: its main colour and the tints of it
 * take the new one; black, greys and colours of another hue stay.
 */
export function chalkLeeInColour<T>(value: T, color: string): T {
  const main = chalkLeeMainColour(value), palette = chalkLeeCustomPalette(color);
  if (!main || !palette) return value;
  const colours: LookColours = { primary: main, secondary: null, exact: new Map([[main, { which: "primary", strength: "strong" }]]), palette: null };
  return painted(value, colours, ({ strength }) => palette.primary[strength]);
}

/**
 * The palette a document is drawn in, for a look shipped in colours of its own put in it: the one chosen, or the
 * document's own two colours; null for a document drawn without colours.
 */
export function chalkLeeDocumentPalette(css: string | undefined): ChalkLeePalette | null {
  return chalkLeePaletteOf(css) ?? (css && chalkLeeLookSwatch({ design: { css } }) ? chalkLeeLookPalette(css) : null);
}

/**
 * A look shipped in colours of its own, as a preset frame, in a document's palette, as the rest of the document is:
 * its main colour and the tints of it take the palette's first colour; black, greys and other hues stay.
 */
export function chalkLeeShippedInPalette<T>(value: T, palette: ChalkLeePalette | null): T {
  const main = palette ? chalkLeeMainColour(value) : null;
  if (!main || !palette) return value;
  const colours: LookColours = { primary: main, secondary: null, exact: new Map([[main, { which: "primary", strength: "strong" }]]), palette: null };
  return painted(value, colours, slot => paletteColour(palette, slot));
}

/** The layout's colour variables for a colour of the teacher's own, to set on one kind alone: its own and a deeper shade, and a tint. */
export function chalkLeeColourVariables(color: string): string | null {
  const palette = chalkLeeCustomPalette(color);
  return palette ? `--design-primary: ${palette.primary.strong}; --design-secondary: ${palette.secondary.strong}; --design-soft: ${palette.primary.soft};` : null;
}

/** Whether a look has colours a palette can change: the plain look has none. */
export const chalkLeeLookHasColours = (look: ChalkLeeColouredLook): boolean => Boolean(look.design?.css.trim()) && coloursOf(look) !== null;

/** The two colours a look shows, for its swatch. */
export function chalkLeeLookSwatch(look: ChalkLeeColouredLook): { primary: string; secondary: string } | null {
  const colours = coloursOf(look);
  return colours ? { primary: colours.primary, secondary: colours.secondary ?? colours.primary } : null;
}

/**
 * The palette a look is drawn in, for something new drawn in it: the one it was given, or one made of its own two
 * colours. A look without colours takes the first palette.
 */
export function chalkLeeLookPalette(css: string | undefined): ChalkLeePalette {
  const given = chalkLeePaletteOf(css);
  if (given) return given;
  const swatch = chalkLeeLookSwatch({ design: { css: css ?? "" } });
  return (swatch && chalkLeeCustomPalette(swatch.secondary === swatch.primary ? swatch.primary : `${swatch.primary}-${swatch.secondary}`)) || CHALKLEE_PALETTES[0];
}

/** A look drawn in a palette; its own shapes, words and sizes stay. */
export function chalkLeeLookInPalette(look: ChalkLeeColouredLook, palette: ChalkLeePalette): ChalkLeeColouredLook {
  const colours = coloursOf(look);
  if (!colours || !look.design) return look;
  const next = paintLook(look, colours, slot => paletteColour(palette, slot));
  return { ...next, design: { ...next.design!, css: paletteMarked(next.design!.css, palette) } };
}

/** A template in a document's palette: as it is when the document has none, or the one the template was saved in. */
export function chalkLeeTemplateInPalette<T extends ChalkLeeColouredLook>(template: T, palette: ChalkLeePalette | null): T {
  return !palette || chalkLeePaletteOf(template.design?.css)?.id === palette.id ? template : { ...template, ...chalkLeeLookInPalette(template, palette) };
}

/** The colours a template came with, as a palette: for each strength the one it uses most. */
function nativePalette(template: ChalkLeeColouredLook): ChalkLeePalette | null {
  const colours = coloursOf(template);
  if (!colours) return null;
  const used = new Map<string, Map<string, number>>();
  const { boxStyles, ...rest } = template;
  const plainBoxes = Object.values(boxStyles ?? {}).filter(style => !isWarning(style));
  for (const [value, all] of [[rest, false], [plainBoxes, true]] as const) {
    for (const found of JSON.stringify(value).match(HEX) ?? []) {
      const hex = full(found), slot = slotOf(hex, colours, all);
      if (!slot) continue;
      const counts = used.get(`${slot.which}.${slot.strength}`) ?? new Map<string, number>();
      counts.set(hex, (counts.get(hex) ?? 0) + 1);
      used.set(`${slot.which}.${slot.strength}`, counts);
    }
  }
  const shades = (which: "primary" | "secondary", strong: string): ChalkLeeColorRole => {
    const most = (strength: keyof ChalkLeeColorRole, share: number) => [...used.get(`${which}.${strength}`) ?? []].sort((a, b) => b[1] - a[1])[0]?.[0] ?? mixed(strong, "#ffffff", share);
    return { strong, line: most("line", .5), soft: most("soft", .12), faint: most("faint", .05) };
  };
  return { id: "native", name: "原色", primary: shades("primary", colours.primary), secondary: shades("secondary", colours.secondary ?? colours.primary) };
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/**
 * A document's look in another palette, or in its template's own colours (`null`). What still is as the template drew it
 * is drawn from the template again, so going from one palette to another and back never drifts; what the teacher
 * changed since keeps its change and takes the colours.
 */
export function chalkLeeLookRecoloured(look: ChalkLeeColouredLook, palette: ChalkLeePalette | null, template?: ChalkLeeColouredLook): ChalkLeeColouredLook {
  if (!look.design) return look;
  const from = template?.design ? chalkLeeTemplateInPalette(template, chalkLeePaletteOf(look.design.css)) : undefined;
  const to = template?.design ? chalkLeeTemplateInPalette(template, palette) : undefined;
  const mark = to ? chalkLeePaletteOf(to.design!.css) : palette;
  const target = palette ?? (template ? chalkLeePaletteOf(template.design?.css) ?? nativePalette(template) : null);
  const moved = target ? chalkLeeLookInPalette(look, target) : look;
  const pick = <T>(mine: T, was: unknown, then: unknown, otherwise: T): T => was !== undefined && then !== undefined && same(mine, was) ? then as T : otherwise;
  const css = pick(look.design.css, from?.design?.css, to?.design?.css, moved.design!.css);
  return {
    ...moved,
    design: { ...look.design, css: paletteMarked(css, mark) },
    ...(look.boxStyles ? { boxStyles: Object.fromEntries(Object.entries(look.boxStyles).map(([name, style]) =>
      [name, pick(style, from?.boxStyles?.[name], to?.boxStyles?.[name], moved.boxStyles![name])])) } : {}),
    ...(look.headerFooter ? { headerFooter: pick(look.headerFooter, from?.headerFooter, to?.headerFooter, moved.headerFooter!) } : {}),
    ...(look.questionNumbering ? { questionNumbering: pick(look.questionNumbering, from?.questionNumbering, to?.questionNumbering, moved.questionNumbering!) } : {}),
    ...(look.pageDecorations ? { pageDecorations: pick(look.pageDecorations, from?.pageDecorations, to?.pageDecorations, moved.pageDecorations!) } : {}),
    ...(look.tableOfContentsStyle ? { tableOfContentsStyle: pick(look.tableOfContentsStyle, from?.tableOfContentsStyle, to?.tableOfContentsStyle, moved.tableOfContentsStyle!) } : {})
  };
}

/** The document in other colours, or in the template's own (`null`); words, sizes and frames stay. */
export function chalkLeeDocumentInPalette(document: ChalkLeeDocument, palette: ChalkLeePalette | null, template?: ChalkLeeColouredLook): ChalkLeeDocument {
  const { design, boxStyles, headerFooter, questionNumbering, styles, pageDecorations, tableOfContents } = document.appearance;
  const { tableOfContentsStyle, ...look } = chalkLeeLookRecoloured({
    ...(design ? { design } : {}), ...(boxStyles ? { boxStyles } : {}), ...(headerFooter ? { headerFooter } : {}),
    ...(questionNumbering ? { questionNumbering } : {}), ...(styles ? { styles } : {}), ...(pageDecorations ? { pageDecorations } : {}),
    ...(tableOfContents?.style ? { tableOfContentsStyle: tableOfContents.style } : {})
  }, palette, template);
  return { ...document, appearance: { ...document.appearance, ...look, ...(tableOfContents && tableOfContentsStyle ? { tableOfContents: { ...tableOfContents, style: tableOfContentsStyle } } : {}) } };
}
