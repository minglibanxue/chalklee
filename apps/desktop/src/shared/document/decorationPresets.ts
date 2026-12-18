import { CHALKLEE_PAGE_DECORATION_LIMIT, chalkLeePageDecorationArea, type ChalkLeePageAppearance, type ChalkLeePageDecoration } from "@chalklee/format";
import type { ChalkLeeColorRole, ChalkLeePalette } from "./palettes";

/**
 * 内置装饰: patterns ChalkLee draws along the page's edges and in its corners, in the document's two colours. Each is a
 * drawing over the whole sheet, under the text, header and footer; several go together. Like the teacher's pictures
 * they belong to the look, and a palette changes their colours with the rest.
 */
type Colours = { p: ChalkLeeColorRole; s: ChalkLeeColorRole };
type Draw = (width: number, height: number, colours: Colours) => string;

const r = (value: number) => Math.round(value * 10) / 10;

/** An L in each corner, a second finer one inside it, and a small square where they turn. */
const corners: Draw = (W, H, { p, s }) => {
  const inset = 16, arm = Math.min(W, H) * .1, gap = 4;
  return [[inset, inset, 1, 1], [W - inset, inset, -1, 1], [inset, H - inset, 1, -1], [W - inset, H - inset, -1, -1]].map(([x, y, sx, sy]) =>
    `<path d="M${r(x)} ${r(y + sy * arm)}V${r(y)}H${r(x + sx * arm)}" fill="none" stroke="${p.strong}" stroke-width="1.2"/>`
    + `<path d="M${r(x + sx * gap)} ${r(y + sy * (arm - gap * 2))}V${r(y + sy * gap)}H${r(x + sx * (arm - gap * 2))}" fill="none" stroke="${p.line}" stroke-width=".6"/>`
    + `<rect x="${r(x + sx * gap * 2 - 1.6)}" y="${r(y + sy * gap * 2 - 1.6)}" width="3.2" height="3.2" fill="${s.strong}" transform="rotate(45 ${r(x + sx * gap * 2)} ${r(y + sy * gap * 2)})"/>`).join("");
};

/** A sprig curving round the top left and bottom right corners: a flower, leaves along the stem, a bud at each end. */
const flowers: Draw = (W, H, { p, s }) => {
  const leaves = [[7, 50, -62], [17, 31, -48], [31, 17, -42], [50, 7, -28]].map(([x, y, turn], index) =>
    `<ellipse cx="${x + (index % 2 ? 4 : -4)}" cy="${y + (index % 2 ? -4 : 4)}" rx="7.5" ry="3" fill="${p.line}" transform="rotate(${turn} ${x} ${y})"/>`).join("");
  const petals = Array.from({ length: 5 }, (_, index) => {
    const turn = index * Math.PI * 2 / 5;
    return `<circle cx="${r(14 + Math.cos(turn) * 5.5)}" cy="${r(14 + Math.sin(turn) * 5.5)}" r="4.6" fill="${s.line}"/>`;
  }).join("");
  const sprig = `<path d="M0 74C8 42 42 8 74 0" fill="none" stroke="${p.line}" stroke-width="1.2"/>${leaves}${petals}`
    + `<circle cx="14" cy="14" r="3" fill="${s.strong}"/><circle cx="74" cy="0" r="2.2" fill="${p.strong}"/><circle cx="0" cy="74" r="2.2" fill="${p.strong}"/>`;
  return `<g transform="translate(18 18)">${sprig}</g><g transform="translate(${r(W - 18)} ${r(H - 18)}) rotate(180)">${sprig}</g>`;
};

/** Two waves along the top edge and two along the bottom. */
const waves: Draw = (W, H, { p }) => {
  const wave = (y: number, shift: number, colour: string, width: number) => {
    const period = 24, amp = 2.5;
    let d = `M${-period + shift} ${y}Q${-period * .75 + shift} ${y - amp} ${-period / 2 + shift} ${y}`;
    for (let x = -period / 2 + shift; x < W + period; x += period / 2) d += `T${r(x + period / 2)} ${y}`;
    return `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}"/>`;
  };
  return wave(9, 0, p.strong, 1.2) + wave(15, 12, p.line, .8) + wave(r(H - 9), 0, p.strong, 1.2) + wave(r(H - 15), 12, p.line, .8);
};

/** A band of the main colour along the top with a fine stripe of the second under it, and a thin one at the foot. */
const band: Draw = (W, H, { p, s }) =>
  `<rect x="0" y="0" width="${r(W)}" height="10" fill="${p.strong}"/><rect x="0" y="12" width="${r(W)}" height="2.5" fill="${s.strong}"/>`
  + `<rect x="0" y="${r(H - 6)}" width="${r(W)}" height="6" fill="${p.strong}"/>`;

/** A pale strip down the left edge, ruled at its inner side, with a row of dots and a tab near the top. */
const side: Draw = (W, H, { p, s }) => {
  const dots = Array.from({ length: Math.max(0, Math.floor((H - 130) / 24)) }, (_, index) => `<circle cx="8" cy="${r(120 + index * 24)}" r="1.6" fill="${p.line}"/>`).join("");
  return `<rect x="0" y="0" width="16" height="${r(H)}" fill="${p.soft}"/><path d="M16 0V${r(H)}" stroke="${p.line}" stroke-width=".8"/>`
    + `<rect x="0" y="48" width="16" height="40" fill="${s.strong}"/>${dots}`;
};

/** Dots growing smaller away from the top right and bottom left corners. */
const dots: Draw = (W, H, { p, s }) => {
  const out: string[] = [];
  for (let row = 0; row < 6; row++) for (let col = 0; col + row < 6; col++) {
    const size = r(3.4 * (1 - (row + col) / 6) + .6), fill = (row + col) % 2 ? s.line : p.line;
    out.push(`<circle cx="${r(W - 16 - col * 12)}" cy="${r(16 + row * 12)}" r="${size}" fill="${fill}"/>`, `<circle cx="${r(16 + col * 12)}" cy="${r(H - 16 - row * 12)}" r="${size}" fill="${fill}"/>`);
  }
  return out.join("");
};

/** A frame round the page near its edge, a finer line inside it. */
const frame: Draw = (W, H, { p }) =>
  `<rect x="14" y="14" width="${r(W - 28)}" height="${r(H - 28)}" rx="6" fill="none" stroke="${p.strong}" stroke-width="1.2"/>`
  + `<rect x="19" y="19" width="${r(W - 38)}" height="${r(H - 38)}" rx="3" fill="none" stroke="${p.line}" stroke-width=".6"/>`;

/** Corners folded in layers: three in the top right in the main colour, two in the bottom left in the second. */
const folds: Draw = (W, H, { p, s }) => [[96, p.soft], [60, p.line], [28, p.strong]].map(([size, fill]) =>
  `<path d="M${r(W - (size as number))} 0H${r(W)}V${size}Z" fill="${fill}"/>`).join("")
  + [[72, s.soft], [40, s.line]].map(([size, fill]) => `<path d="M0 ${r(H - (size as number))}V${r(H)}H${size}Z" fill="${fill}"/>`).join("");

/*
 * The ones below lie in the body, under the words: drawn in the palette's tints, so the words over them stay easy to
 * read, and a 深浅 lighter still where the teacher wants it.
 */

/** Smooth bands rising from the foot of the page, one over another, with a fine line along one of them. */
const flows: Draw = (W, H, { p, s }) => {
  const curve = (h: number, a: number, flip: number) => {
    const y = H - h;
    return `M0 ${r(y + a * .5 * flip)}C${r(W * .2)} ${r(y - a * flip)} ${r(W * .34)} ${r(y + a * flip)} ${r(W * .55)} ${r(y)}S${r(W * .86)} ${r(y - a * 1.1 * flip)} ${r(W)} ${r(y + a * .3 * flip)}`;
  };
  const band = (h: number, a: number, flip: number, fill: string, opacity = 1) =>
    `<path d="${curve(h, a, flip)}V${r(H)}H0Z" fill="${fill}"${opacity < 1 ? ` fill-opacity="${opacity}"` : ""}/>`;
  return band(104, 16, 1, s.soft) + band(72, 13, -1, p.soft) + band(34, 9, 1, p.line, .3)
    + `<path d="${curve(84, 13, -1)}" fill="none" stroke="${p.line}" stroke-width=".6"/>`;
};

/** Rings spreading from the bottom right corner, and a few smaller from the top left. */
const rings: Draw = (W, H, { p, s }) => {
  const set = (cx: number, cy: number, count: number, from: number) => Array.from({ length: count }, (_, index) =>
    `<circle cx="${r(cx)}" cy="${r(cy)}" r="${from + index * 22}" fill="none" stroke="${index % 2 ? s.line : p.line}" stroke-width=".8" stroke-opacity=".7"/>`).join("");
  return `<circle cx="${r(W - 24)}" cy="${r(H - 30)}" r="34" fill="${p.soft}"/>${set(W - 24, H - 30, 9, 48)}`
    + `<circle cx="6" cy="6" r="22" fill="${s.soft}"/>${set(6, 6, 4, 34)}`;
};

/** Round bubbles of several sizes, gathered in the bottom right corner and a few in the top left, mostly in the margins. */
const bubbles: Draw = (W, H, { p, s }) => ([
  [.92, .94, 46, 1], [.78, .975, 20, 0], [.975, .8, 24, 0], [.84, .87, 11, 1], [.71, .94, 7, 0], [.96, .7, 9, 0], [.9, .78, 5, 0],
  [.06, .06, 30, 1], [.17, .025, 11, 0], [.025, .17, 9, 0], [.12, .13, 5, 0]
] as const).map(([x, y, size, ring], index) => `<circle cx="${r(W * x)}" cy="${r(H * y)}" r="${size}" fill="${index % 3 === 1 ? s.soft : p.soft}"`
  + `${ring ? ` stroke="${p.line}" stroke-width=".8"` : ""}/>`).join("");

export const CHALKLEE_DECORATION_PRESETS: readonly { id: string; name: string; draw: Draw }[] = [
  { id: "corners", name: "角线", draw: corners },
  { id: "flowers", name: "花角", draw: flowers },
  { id: "waves", name: "波浪", draw: waves },
  { id: "band", name: "色带", draw: band },
  { id: "side", name: "侧条", draw: side },
  { id: "dots", name: "圆点", draw: dots },
  { id: "frame", name: "页框", draw: frame },
  { id: "folds", name: "折角", draw: folds },
  { id: "flows", name: "流线", draw: flows },
  { id: "rings", name: "圆环", draw: rings },
  { id: "bubbles", name: "气泡", draw: bubbles }
];

const PRESET = "chalklee-decoration";
const STRENGTHS = ["strong", "line", "soft", "faint"] as const;
const tagOf = (decoration: ChalkLeePageDecoration) => new RegExp(`^\\s*<svg\\b[^>]*\\sid="${PRESET}"[^>]*>`).exec(decoration.svg)?.[0] ?? null;

/** The built-in decoration a drawing is, by its id; none for anything else drawn on the page. */
export function chalkLeeDecorationPresetOf(decoration: ChalkLeePageDecoration): string | null {
  const id = /\sdata-preset="([a-z-]+)"/.exec(tagOf(decoration) ?? "")?.[1];
  return id && CHALKLEE_DECORATION_PRESETS.some(preset => preset.id === id) ? id : null;
}

/** A built-in decoration drawn on the page in a palette's colours and at a depth, which it keeps to be drawn again so. */
export function chalkLeeDecorationPresetDrawn(page: ChalkLeePageAppearance, id: string, palette: Pick<ChalkLeePalette, "primary" | "secondary">, opacity = 1): ChalkLeePageDecoration | null {
  const preset = CHALKLEE_DECORATION_PRESETS.find(item => item.id === id);
  if (!preset) return null;
  const { width, height } = chalkLeePageDecorationArea(page, "page");
  const colours = [...STRENGTHS.map(strength => palette.primary[strength]), ...STRENGTHS.map(strength => palette.secondary[strength])].join(",");
  const depth = Math.round(Math.min(1, Math.max(.1, opacity)) * 100) / 100;
  const drawn = preset.draw(width, height, { p: palette.primary, s: palette.secondary });
  return { place: "page", svg: `<svg id="${PRESET}" data-preset="${id}" data-colors="${colours}"${depth < 1 ? ` data-opacity="${depth}"` : ""} viewBox="0 0 ${r(width)} ${r(height)}">${depth < 1 ? `<g opacity="${depth}">${drawn}</g>` : drawn}</svg>` };
}

/**
 * A built-in decoration on a small page for its thumbnail, as a picture: drawn to a page about a third the size, so its
 * lines and corners read at that size, with grey bars for the words.
 */
export function chalkLeeDecorationPresetSample(id: string, palette: Pick<ChalkLeePalette, "primary" | "secondary">, ratio: number, opacity = 1): string | null {
  const preset = CHALKLEE_DECORATION_PRESETS.find(item => item.id === id);
  if (!preset) return null;
  const W = 200, H = r(W * ratio);
  const words = Array.from({ length: Math.floor((H * .66) / 11) }, (_, index) =>
    `<rect x="${r(W * .2)}" y="${r(H * .18 + index * 11)}" width="${r(W * (index % 4 === 3 ? .38 : .6))}" height="3.4" rx="1.7" fill="#e0e1e6"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect x=".5" y=".5" width="${W - 1}" height="${r(H - 1)}" fill="#ffffff" stroke="#e0e1e6"/>${words}<g opacity="${opacity}">${preset.draw(W, H, { p: palette.primary, s: palette.secondary })}</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** The decorations with a built-in one taken off where it is drawn, or added where it is not and there is room. */
export function chalkLeeWithDecorationPreset(decorations: readonly ChalkLeePageDecoration[] | undefined, page: ChalkLeePageAppearance, id: string, palette: Pick<ChalkLeePalette, "primary" | "secondary">): ChalkLeePageDecoration[] {
  const next = [...decorations ?? []];
  if (next.some(item => chalkLeeDecorationPresetOf(item) === id)) return next.filter(item => chalkLeeDecorationPresetOf(item) !== id);
  const drawn = next.length < CHALKLEE_PAGE_DECORATION_LIMIT ? chalkLeeDecorationPresetDrawn(page, id, palette) : null;
  return drawn ? [...next, drawn] : next;
}

/** A built-in decoration on the page, the colours it was last drawn in (a palette may since have changed them) and its depth. */
function presetDrawn(decoration: ChalkLeePageDecoration): { id: string; palette: Pick<ChalkLeePalette, "primary" | "secondary">; opacity: number } | null {
  const id = chalkLeeDecorationPresetOf(decoration), tag = tagOf(decoration) ?? "";
  const colours = /\sdata-colors="([^"]*)"/.exec(tag)?.[1].split(",");
  if (!id || colours?.length !== 8 || !colours.every(colour => /^#[0-9a-f]{6}$/i.test(colour))) return null;
  const role = (from: number): ChalkLeeColorRole => ({ strong: colours[from], line: colours[from + 1], soft: colours[from + 2], faint: colours[from + 3] });
  const opacity = Number(/\sdata-opacity="([0-9.]+)"/.exec(tag)?.[1] ?? 1);
  return { id, palette: { primary: role(0), secondary: role(4) }, opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(.1, opacity)) : 1 };
}

/** How a built-in decoration on the page is set: its depth and the pages it shows on; none for anything else drawn there. */
export function chalkLeeDecorationPresetSettings(decoration: ChalkLeePageDecoration): { opacity: number; pages: "all" | "first" } | null {
  const drawn = presetDrawn(decoration);
  return drawn ? { opacity: drawn.opacity, pages: decoration.pages === "first" ? "first" : "all" } : null;
}

/** A built-in decoration on the page with its depth or the pages it shows on changed; none for anything else drawn there. */
export function chalkLeeDecorationPresetChanged(page: ChalkLeePageAppearance, decoration: ChalkLeePageDecoration, change: { opacity?: number; pages?: "all" | "first" }): ChalkLeePageDecoration | null {
  const drawn = presetDrawn(decoration);
  if (!drawn) return null;
  const next = chalkLeeDecorationPresetDrawn(page, drawn.id, drawn.palette, change.opacity ?? drawn.opacity)!;
  return (change.pages ?? (decoration.pages === "first" ? "first" : "all")) === "first" ? { ...next, pages: "first" } : next;
}

/** The thumbnail of a built-in decoration on the page, in its colours and depth; none for anything else drawn there. */
export function chalkLeeDecorationPresetSampleOf(decoration: ChalkLeePageDecoration, ratio: number): string | null {
  const drawn = presetDrawn(decoration);
  return drawn ? chalkLeeDecorationPresetSample(drawn.id, drawn.palette, ratio, drawn.opacity) : null;
}

/** The built-in decorations drawn again for the page as it is now, in the colours and depth they were last drawn in. */
export const chalkLeeDecorationPresetsRedrawn = (decorations: readonly ChalkLeePageDecoration[], page: ChalkLeePageAppearance) => decorations.map(decoration =>
  presetDrawn(decoration) ? chalkLeeDecorationPresetChanged(page, decoration, {})! : decoration);
