import type { ChalkLeeAppearance, ChalkLeeBoxStyle, ChalkLeeDocument, ChalkLeeHeaderFooter, ChalkLeePageDecoration, ChalkLeeQuestionNumbering, ChalkLeeStyleTable, ChalkLeeTableOfContentsStyle } from "@chalklee/format";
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

// Editorial print palettes: refined pigment ink tones tuned for white paper, with delicate hairlines and airy washes.
const role = (strong: string, line: string, soft: string, faint: string): ChalkLeeColorRole => ({ strong, line, soft, faint });
const blue = role("#1b6ec2", "#9cc5ec", "#ecf4fc", "#f6fafe");
const teal = role("#157c7c", "#96cbcb", "#e9f6f6", "#f5fbfb");
const lake = role("#1480a0", "#99cddb", "#eaf6f9", "#f5fbfc");
const navy = role("#1d3557", "#a0b6d4", "#edf1f7", "#f6f8fb");
const ember = role("#c46522", "#e5b996", "#fdf2e8", "#fef9f5");
const orange = role("#d96226", "#ebbda2", "#fcf1ea", "#fef8f5");
const indigo = role("#3250a0", "#adbce3", "#eef1fa", "#f7f8fd");
const plum = role("#9c406c", "#d8abc0", "#f9eff4", "#fdf7fa");
const violet = role("#5c4996", "#c0b5df", "#f2f0fa", "#f8f7fd");
const mist = role("#24768a", "#9cc8d2", "#ebf5f7", "#f5fafb");
const rose = role("#bf2664", "#e6a6c0", "#fceef4", "#fef7fa");
const twilight = role("#69468c", "#c3b0d7", "#f3eff8", "#faf8fc");
const red = role("#b53332", "#e0a8a7", "#fbeeed", "#fdf7f7");
const slateBlue = role("#2b486b", "#9eb8d4", "#edf2f7", "#f6f9fc");
const pine = role("#1c7a74", "#98cbc7", "#eaf5f4", "#f5fbfa");
const brown = role("#593a24", "#d4b89c", "#f6f0e9", "#fcf9f6");
const sageTeal = role("#2e6e65", "#9cc6bf", "#eaf5f3", "#f5faf9");
const green = role("#23704b", "#9fceba", "#ebf6f0", "#f5fbf8");
const apricot = role("#c76f28", "#e6be9a", "#fdf3e9", "#fef9f5");
const warnRed = role("#c43038", "#e8a8ab", "#fceeed", "#fef7f7");
const warnOrange = role("#cf5e22", "#eab99d", "#fcf1ea", "#fef8f5");
const warnAmber = role("#b06e14", "#e3c590", "#faf3e3", "#fdfbf5");

export const CHALKLEE_PALETTES: readonly ChalkLeePalette[] = [
  { id: "sky", name: "天蓝", primary: blue, secondary: teal },
  { id: "navy", name: "藏青", primary: navy, secondary: ember },
  { id: "indigo", name: "靛蓝", primary: indigo, secondary: plum },
  { id: "violet", name: "紫", primary: violet, secondary: mist },
  { id: "rose", name: "玫红", primary: rose, secondary: twilight },
  { id: "red", name: "朱红", primary: red, secondary: slateBlue },
  { id: "orange", name: "橙", primary: orange, secondary: pine },
  { id: "brown", name: "棕", primary: brown, secondary: sageTeal },
  { id: "green", name: "绿", primary: green, secondary: apricot },
  { id: "teal", name: "青", primary: teal, secondary: blue },
  { id: "lake", name: "湖蓝", primary: lake, secondary: ember },
  // One ink, for a paper printed in black and white.
  { id: "ink", name: "墨", primary: role("#1e2227", "#bec2ca", "#f2f2f4", "#f9f9fa"), secondary: role("#5a616d", "#cdd1d8", "#ededef", "#f8f8f9") }
];

const inkPalette = CHALKLEE_PALETTES[CHALKLEE_PALETTES.length - 1];
const curated = (id: string, name: string, primary: ChalkLeeColorRole, secondary: ChalkLeeColorRole): ChalkLeePalette => ({ id, name, primary, secondary });

// Curated colour roles for themed collector-edition templates (精装), tuned for white-paper print harmony.
const gold = role("#b8842c", "#dec082", "#fcf5e6", "#fdfaf2");
const bronze = role("#b07b32", "#dcba84", "#fbf4e8", "#fefaf3");
const roseGold = role("#b86d58", "#e0b3a4", "#fbf1ee", "#fdf8f6");
const champagne = role("#b57d44", "#dfbe96", "#fcf4eb", "#fefaf5");

const TEMPLATE_CURATED_PALETTES: Readonly<Record<string, readonly ChalkLeePalette[]>> = {
  // 国风山水色组
  青绿: [
    curated("cinnabar-gold", "朱砂鎏金", role("#a8322c", "#dba09c", "#faeceb", "#fdf7f7"), gold),
    curated("qinghua-bronze", "青花古铜", role("#234c82", "#9bb4d6", "#ecf2f9", "#f6f9fd"), bronze),
    curated("pine-ochre", "松烟暖赭", role("#365947", "#a4beb0", "#eef5f1", "#f7faf8"), role("#a66a38", "#d9b492", "#faf2ea", "#fdf9f5")),
    curated("tea-gold", "宣纸茶褐", role("#6b4a30", "#c9b098", "#f6efe8", "#fcf9f5"), gold),
    inkPalette
  ],
  // 星象典藏色组
  星辉: [
    curated("amethyst-gold", "夜紫香槟", role("#4c3a7a", "#b4a8d2", "#f1eff8", "#f8f7fc"), gold),
    curated("emerald-gold", "星森鎏金", role("#1d5c4c", "#95bfb3", "#eaf4f1", "#f5faf8"), gold),
    curated("burgundy-gold", "酒红鎏金", role("#7d293e", "#d09aa8", "#f8edf0", "#fcf7f8"), gold),
    curated("espresso-gold", "古铜星图", role("#543c2c", "#c6b0a0", "#f5efeb", "#fbf8f6"), bronze),
    inkPalette
  ],
  // Art Deco 装饰艺术色组
  浮金: [
    curated("emerald-deco", "翡翠鎏金", role("#1a6350", "#95c2b6", "#eaf5f2", "#f5faf8"), gold),
    curated("gatsby-navy", "午夜香槟", role("#1f3a60", "#9db0cc", "#edf1f7", "#f6f8fb"), gold),
    curated("velvet-deco", "丝绒酒红", role("#8f2840", "#d498a6", "#f9edf0", "#fdf7f8"), navy),
    curated("bronze-deco", "可可古铜", role("#7a4c28", "#cfa98a", "#f7efe8", "#fcf8f5"), slateBlue),
    inkPalette
  ],
  // 博物植物手账色组
  森屿: [
    curated("sakura-moss", "山樱苔绿", role("#b84b6b", "#e0a9b9", "#faeff2", "#fdf7f9"), role("#447056", "#a4c2b0", "#edf5f0", "#f7faf8")),
    curated("lavender-sage", "薰衣鼠尾", role("#655296", "#bfb5d9", "#f2f0f9", "#f9f8fd"), role("#3a7a62", "#9cc5b5", "#ebf5f1", "#f6faf8")),
    curated("autumn-maple", "秋枫银杏", role("#b8522e", "#e2ad96", "#fbf0eb", "#fdf8f6"), role("#bd8524", "#e0c286", "#fcf5e6", "#fdfaf3")),
    curated("mint-apricot", "晴湖薄荷", role("#1e7a78", "#96c9c8", "#e9f6f6", "#f5fbfb"), apricot),
    inkPalette
  ],
  // 日系绘本水彩色组
  晴空: [
    curated("peach-sky", "蜜桃晴空", role("#cc5272", "#e8adc0", "#fceff3", "#fef7fa"), blue),
    curated("mint-sun", "薄荷暖橙", role("#1d827a", "#96ccc7", "#e9f6f5", "#f5fbfa"), role("#d67c28", "#ebc096", "#fdf3ea", "#fef9f4")),
    curated("taro-lemon", "香芋暖黄", role("#6b54a8", "#c2b6e0", "#f3f0fa", "#f9f8fd"), role("#c9891c", "#e6c684", "#fcf5e5", "#fefaf2")),
    curated("coral-leaf", "暖橘青叶", role("#d4642a", "#ebb99d", "#fcf1ea", "#fef8f5"), green),
    inkPalette
  ],
  // 复古学院色组
  紫藤: [
    curated("rose-champagne", "玫瑰茶粉", role("#a84468", "#dba6b9", "#faeff3", "#fdf7f9"), champagne),
    curated("ivy-bronze", "常春藤绿", role("#2b6652", "#9dc2b5", "#ecf5f2", "#f6faf8"), roseGold),
    curated("claret-gold", "英伦酒红", role("#872b42", "#d29aa8", "#f9edf0", "#fdf7f8"), gold),
    curated("cornflower-rose", "矢车菊蓝", role("#36599c", "#a6b8db", "#eef2fa", "#f7f9fd"), roseGold),
    inkPalette
  ]
};

const MINIMAL_PALETTE_IDS = ["navy", "green", "red", "brown", "indigo"] as const;
const MINIMAL_PALETTES: readonly ChalkLeePalette[] = MINIMAL_PALETTE_IDS.map(id => CHALKLEE_PALETTES.find(item => item.id === id)!);
const MINIMAL_TEMPLATES = new Set(["端正", "线框", "素雅", "作业单"]);

const ALL_CURATED_PALETTES: readonly ChalkLeePalette[] = [
  ...CHALKLEE_PALETTES,
  ...Object.values(TEMPLATE_CURATED_PALETTES).flat().filter(item => item.id !== "ink")
];

/** The curated palette swatches offered for a template: bespoke harmonious sets for themed/minimal looks, full editorial suite for modern layouts. */
export function chalkLeePalettesForTemplate(name?: string | null): readonly ChalkLeePalette[] {
  if (!name) return CHALKLEE_PALETTES;
  if (TEMPLATE_CURATED_PALETTES[name]) return TEMPLATE_CURATED_PALETTES[name];
  if (MINIMAL_TEMPLATES.has(name)) return MINIMAL_PALETTES;
  return CHALKLEE_PALETTES;
}

const HEX = /#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/gi;
const ENCODED_HEX = /%23([0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/gi;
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
export function chalkLeeCustomPalette(colors: string, { exact = false } = {}): ChalkLeePalette | null {
  const chosen = chalkLeeCustomPaletteColours(colors);
  if (!chosen) return null;
  // White words are written on both, so a pale one is deepened until they can be read; `exact` for shapes with no words
  // of their own, in just the colour chosen.
  const readable = (color: string) => {
    if (exact) return color;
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
  return ALL_CURATED_PALETTES.find(palette => palette.name === said || palette.name === said.replace(/色$/, "")) ?? own;
}

export const chalkLeePaletteById = (id: string | null | undefined): ChalkLeePalette | null =>
  id ? ALL_CURATED_PALETTES.find(palette => palette.id === id) ?? chalkLeeCustomPalette(id) : null;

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
  solutionLabels?: ChalkLeeAppearance["solutionLabels"];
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
    .replace(ENCODED_HEX, (found, digits: string, at: number) => /url(?:\(|%28)(?:["']|%22|%27)?$/i.test(part.slice(Math.max(0, at - 12), at)) ? found : (other(full(`#${digits}`))?.replace("#", "%23") ?? found))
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
const WARNINGS: readonly ChalkLeeColorRole[] = [warnRed, warnOrange, warnAmber, rose];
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
  const { design, boxStyles, headerFooter, questionNumbering, styles, pageDecorations, tableOfContentsStyle, solutionLabels } = look;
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
    ...(tableOfContentsStyle ? { tableOfContentsStyle: painted(tableOfContentsStyle, plain, paint, true) } : {}),
    ...(solutionLabels ? { solutionLabels: painted(solutionLabels, colours, paint, false, own) } : {})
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
    // Strong colours count first, then bright ones: a pale fill is a tint of the colour, not the colour.
    counts.set(hex, (counts.get(hex) ?? 0) + (strengthOf(color.light) === "strong" ? 100 : color.chroma >= .1 ? 10 : 1));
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
export function chalkLeeLookPalette(css: string | undefined, options?: { exact?: boolean }): ChalkLeePalette {
  const given = chalkLeePaletteOf(css);
  if (given) return given;
  const swatch = chalkLeeLookSwatch({ design: { css: css ?? "" } });
  return (swatch && chalkLeeCustomPalette(swatch.secondary === swatch.primary ? swatch.primary : `${swatch.primary}-${swatch.secondary}`, options)) || CHALKLEE_PALETTES[0];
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
