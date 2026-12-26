import { CHALKLEE_PAGE_DECORATION_LIMIT, chalkLeePageDecorationArea, chalkLeeRunningGapPt, type ChalkLeePageAppearance, type ChalkLeePageDecoration, type ChalkLeeSpacing } from "@chalklee/format";
import { CHALKLEE_MIN_COLUMN_WIDTH_PT, chalkLeeColumnLayout } from "./columnLayout";
import type { ChalkLeeColorRole, ChalkLeePalette } from "./palettes";

/**
 * 内置装饰: patterns ChalkLee draws along the page's edges and in its corners, in the document's two colours. Each is a
 * drawing over the whole sheet, under the text, header and footer; several go together. Like the teacher's pictures
 * they belong to the look, and a palette changes their colours with the rest. Those in the corners keep to the margins,
 * clear of a header's words; the note columns fill the outer margin.
 */
type Colours = { p: ChalkLeeColorRole; s: ChalkLeeColorRole };
type Draw = (width: number, height: number, colours: Colours, margins: ChalkLeeSpacing) => string;

const r = (value: number) => Math.round(value * 10) / 10;

/** An L in each corner, a second finer one inside it, and a small square where they turn; its foot ends before a header's first words. */
const corners: Draw = (W, H, { p, s }) => {
  const inset = 16, arm = Math.min(W, H) * .1, foot = Math.min(arm, 36), gap = 4;
  return [[inset, inset, 1, 1], [W - inset, inset, -1, 1], [inset, H - inset, 1, -1], [W - inset, H - inset, -1, -1]].map(([x, y, sx, sy]) =>
    `<path d="M${r(x)} ${r(y + sy * arm)}V${r(y)}H${r(x + sx * foot)}" fill="none" stroke="${p.strong}" stroke-width="1.2"/>`
    + `<path d="M${r(x + sx * gap)} ${r(y + sy * (arm - gap * 2))}V${r(y + sy * gap)}H${r(x + sx * (foot - gap * 2))}" fill="none" stroke="${p.line}" stroke-width=".6"/>`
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
  return `<g transform="translate(7 7) scale(.7)">${sprig}</g><g transform="translate(${r(W - 18)} ${r(H - 18)}) rotate(180)">${sprig}</g>`;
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
    const size = r(3.4 * (1 - (row + col) / 6) + .6), fill = (row + col) % 2 ? s.line : p.line, near = size * .75;
    out.push(`<circle cx="${r(W - 11 - col * 8.5)}" cy="${r(11 + row * 8.5)}" r="${r(near)}" fill="${fill}"/>`, `<circle cx="${r(16 + col * 12)}" cy="${r(H - 16 - row * 12)}" r="${size}" fill="${fill}"/>`);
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

/** A branch of leaves hanging in the top right corner, a smaller one rising in the bottom left. */
const sprigs: Draw = (W, H, { p, s }) => {
  // Leaves in pairs along a bending stem, smaller towards its tip.
  const leaf = (x: number, y: number, turn: number, size: number, fill: string) =>
    `<path d="M0 0C${r(size * .3)} ${r(-size * .34)} ${r(size * .8)} ${r(-size * .3)} ${size} 0C${r(size * .8)} ${r(size * .3)} ${r(size * .3)} ${r(size * .34)} 0 0Z" fill="${fill}" transform="translate(${x} ${y}) rotate(${turn})"/>`;
  const stem = [[8, 10, 20], [19, 23, 19], [29, 38, 17], [37, 55, 15], [43, 73, 12]] as const;
  const branch = `<path d="M0 0C18 18 40 48 46 92" fill="none" stroke="${p.strong}" stroke-width=".9"/>`
    + stem.map(([x, y, size], index) => leaf(x, y, 8 + index * 8, size, index % 2 ? s.line : p.line) + leaf(x, y, 98 + index * 8, size, index % 2 ? p.line : p.soft)).join("")
    + leaf(46, 90, 82, 13, p.strong);
  return `<g transform="translate(${r(W - 2)} -4) scale(-1 1)">${branch}</g><g transform="translate(0 ${r(H + 4)}) scale(.85 -.85)">${branch}</g>`;
};

/** Figures from a geometry lesson in fine lines: a circle and its radius, a triangle and its height, a cube, an angle. */
const geometry: Draw = (W, H, { p, s }) => {
  const line = (d: string, colour: string, width = .9, dash = "") => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
  const circle = `<circle cx="0" cy="0" r="24" fill="${p.soft}" stroke="${p.strong}" stroke-width=".9"/>${line("M0 0L17 -17", p.strong)}<circle cx="0" cy="0" r="1.6" fill="${s.strong}"/>`;
  const triangle = `<path d="M0 34L16 0L46 34Z" fill="${s.soft}" stroke="${s.strong}" stroke-width=".9" stroke-linejoin="round"/>${line("M16 0V34", s.strong, .7, "2 2")}${line("M16 30H20V34", s.strong, .6)}`;
  const cube = line("M0 12H26V38H0ZM0 12L10 2H36L26 12M36 2V28L26 38", p.strong) + line("M10 2V28H36M10 28L0 38", p.line, .7, "2 2");
  const angle = line("M30 0L0 20H34", s.strong) + line("M12 12A14 14 0 0 1 14 20", s.line);
  return `<g transform="translate(${r(W - 27)} 30) scale(.85)">${circle}</g><g transform="translate(${r(W - 44)} 62) rotate(8) scale(.8)">${triangle}</g><g transform="translate(${r(W - 42)} 106)">${angle}</g>`
    + `<g transform="translate(14 ${r(H - 54)})">${cube}</g><g transform="translate(64 ${r(H - 46)}) rotate(-6)">${triangle}</g><g transform="translate(16 ${r(H - 88)})">${angle}</g>`;
};

/** A ruler down the left edge, its marks finer between every tenth. */
const ruler: Draw = (_W, H, { p, s }) => {
  const step = 72 / 25.4 * 2, count = Math.floor((H - 24) / step);
  const marks = Array.from({ length: count + 1 }, (_, index) => `M0 ${r(12 + index * step)}H${index % 10 === 0 ? 13 : index % 5 === 0 ? 9 : 5}`).join("");
  return `<rect x="0" y="0" width="18" height="${r(H)}" fill="${p.soft}"/><path d="M18 0V${r(H)}" stroke="${p.strong}" stroke-width=".8"/><path d="${marks}" stroke="${p.strong}" stroke-width=".6"/>`
    + Array.from({ length: Math.floor(count / 10) + 1 }, (_, index) => `<circle cx="22.5" cy="${r(12 + index * 10 * step)}" r="1.3" fill="${s.strong}"/>`).join("");
};

/** Four-pointed stars of several sizes gathered in two opposite corners, small dots among them. */
const stars: Draw = (W, H, { p, s }) => {
  const star = (x: number, y: number, size: number, fill: string) => {
    const n = r(size * .22);
    return `<path d="M${r(x)} ${r(y - size)}L${r(x + n)} ${r(y - n)}L${r(x + size)} ${r(y)}L${r(x + n)} ${r(y + n)}L${r(x)} ${r(y + size)}L${r(x - n)} ${r(y + n)}L${r(x - size)} ${r(y)}L${r(x - n)} ${r(y - n)}Z" fill="${fill}"/>`;
  };
  const set = ([[22, 24, 11, p.strong], [50, 16, 6, s.strong], [18, 56, 6, s.line], [74, 12, 4.5, p.line], [40, 44, 4, p.line], [30, 84, 3.5, p.strong], [100, 10, 3.5, s.line]] as const);
  const points = [[62, 8], [12, 78], [88, 16], [46, 30], [30, 62]] as const;
  return [1, -1].map(side => set.map(([x, y, size, fill]) => star(side > 0 ? W - x : x, side > 0 ? y : H - y, size, fill)).join("")
    + points.map(([x, y]) => `<circle cx="${r(side > 0 ? W - x : x)}" cy="${r(side > 0 ? y : H - y)}" r="1.2" fill="${p.line}"/>`).join("")).join("");
};

/** A bookmark hanging from the top edge at the right, and a fine line along the foot that ends in a square. */
const bookmark: Draw = (W, H, { p, s }) =>
  `<path d="M${r(W - 44)} 0H${r(W - 20)}V58L${r(W - 32)} 48L${r(W - 44)} 58Z" fill="${p.strong}"/><path d="M${r(W - 40.5)} 0V50M${r(W - 23.5)} 0V50" stroke="${p.line}" stroke-width=".6"/>`
  + `<path d="M28 ${r(H - 18)}H${r(W - 40)}" stroke="${p.line}" stroke-width=".8"/><rect x="${r(W - 38)}" y="${r(H - 23)}" width="10" height="10" fill="${s.strong}"/>`;

/** Clouds along the top and one at the foot, in outline and in a pale shade. */
const clouds: Draw = (W, H, { p, s }) => {
  const cloud = (x: number, y: number, scale: number, fill: string, line: string) =>
    `<path d="M10 30A10 10 0 0 1 11 10A15 15 0 0 1 39 7A12 12 0 0 1 59 15A8 8 0 0 1 58 30Z" fill="${fill}" stroke="${line}" stroke-width="${r(1 / scale)}" transform="translate(${r(x)} ${r(y)}) scale(${scale})"/>`;
  return cloud(W - 49, 10, .68, p.soft, p.strong) + cloud(W - 82, 4, .4, "#ffffff", p.line) + cloud(6, 12, .62, s.soft, s.line) + cloud(50, 4, .4, "#ffffff", p.line)
    + cloud(W * .36, 4, .36, p.soft, p.line) + cloud(W * .66, 5, .34, s.soft, s.line)
    + cloud(16, H - 48, .85, p.soft, p.line) + cloud(W - 66, H - 40, .65, s.soft, s.line);
};

/** Slanting stripes in the two colours along the top and bottom edges. */
const stripes: Draw = (W, H, { p, s }) => {
  const run = (y: number) => Array.from({ length: Math.ceil(W / 18) + 1 }, (_, index) =>
    `<path d="M${r(index * 18)} ${y}H${r(index * 18 + 9)}L${r(index * 18 + 3)} ${y + 8}H${r(index * 18 - 6)}Z" fill="${index % 2 ? s.strong : p.strong}"/>`).join("");
  return run(0) + run(r(H - 8));
};

/** Where a header's words end, as the paper sets them: at the foot of the top margin, a little above the body. */
const headerFoot = (m: ChalkLeeSpacing) => m.top - chalkLeeRunningGapPt(m.top);
/** The foot of a ground under the header's words: a little below them, clear of the body. */
const groundFoot = (m: ChalkLeeSpacing) => Math.min(headerFoot(m) + 9, m.top - 2);

/** A band of the main colour across the top of the page, from the paper's edge to just under the header's words, written in white on it. */
const headerBand: Draw = (W, _H, { p }, m) => {
  const foot = groundFoot(m);
  return foot > 6 ? `<rect x="0" y="0" width="${r(W)}" height="${r(foot)}" fill="${p.strong}"/>` : "";
};

/**
 * Two rules, a heavy one and a fine one, from edge to edge under the header's words, and on them a tab of the main colour
 * from a slanted start a third of the way across to the outer edge, cut twice by pale stripes: the header's middle words
 * on its first part, its outer ones on the second.
 */
const headerTab: Draw = (W, _H, { p }, m) => {
  const foot = headerFoot(m);
  if (foot < 20) return "";
  const top = foot - 17, base = foot - 1, right = W - m.right;
  const second = right - W * .12, end = Math.min(W - 8, right + W * .06);
  const stripes = (from: number) => [0, 10].map(at => `<path d="M${r(from + at + 4)} ${r(top)}H${r(from + at + 9)}L${r(from + at + 5)} ${r(base)}H${r(from + at)}Z" fill="#ffffff" fill-opacity=".9"/>`).join("");
  return `<path d="M${r(W * .37)} ${r(base)}L${r(W * .37 + 12)} ${r(top)}H${r(W)}V${r(base)}Z" fill="${p.strong}"/>${stripes(second - 22)}${stripes(end)}`
    + `<rect x="0" y="${r(base)}" width="${r(W)}" height="2.5" fill="${p.strong}"/><rect x="0" y="${r(base + 5)}" width="${r(W)}" height="1" fill="${p.strong}"/>`;
};

/*
 * The note columns fill the outer margin, the right one, which a book's even pages have on their left: room for a
 * student's notes beside what they read. The lines keep to the body's height, clear of the words beside it and of the
 * paper's edge; the squares run from under the header to the paper's foot and edge, as squared paper does.
 */
const noteArea = (W: number, H: number, m: ChalkLeeSpacing) => {
  const width = m.right * .74, height = H - m.top - m.bottom;
  return width >= 12 && height > 0 ? { x: W - m.right * .88, y: m.top, width, height } : null;
};

/** Ruled lines, a stronger one at the top beginning in the second colour. */
const noteLines: Draw = (W, H, { p, s }, m) => {
  const area = noteArea(W, H, m);
  if (!area) return "";
  const step = 20, left = r(area.x), right = r(area.x + area.width);
  const lines = Array.from({ length: Math.floor(area.height / step) }, (_, index) => `M${left} ${r(area.y + (index + 1) * step)}H${right}`).join("");
  return `<path d="M${left} ${r(area.y)}H${right}" stroke="${p.strong}" stroke-width="1.2"/><rect x="${left}" y="${r(area.y - 1.5)}" width="${r(Math.min(18, area.width / 3))}" height="3" fill="${s.strong}"/>`
    + `<path d="${lines}" stroke="${p.line}" stroke-width=".5"/>`;
};

/**
 * Squares of 2.5 mm, every other line a little heavier so the 5 mm ones show, from under the header's words to the
 * paper's foot and out to its edge: for working a sum or drawing a figure.
 */
const noteSquares: Draw = (W, H, { p }, m) => {
  const cell = 72 / 25.4 * 2.5, width = m.right * .84, top = groundFoot(m);
  const across = Math.floor(width / cell), down = Math.ceil((H - top) / cell);
  if (across < 2 || down < 2) return "";
  const left = W - across * cell;
  const line = (index: number, d: string) => ({ heavy: index % 2 === 0, d });
  const lines = [...Array.from({ length: across }, (_, index) => line(index, `M${r(left + index * cell)} ${r(top)}V${r(H)}`)),
    ...Array.from({ length: down }, (_, index) => line(index, `M${r(left)} ${r(top + index * cell)}H${r(W)}`))];
  const path = (heavy: boolean) => lines.filter(item => item.heavy === heavy).map(item => item.d).join("");
  return `<path d="${path(false)}" stroke="${p.line}" stroke-opacity=".55" stroke-width=".4"/><path d="${path(true)}" stroke="${p.line}" stroke-opacity=".8" stroke-width=".7"/>`;
};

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
  return band(82, 13, 1, s.soft) + band(58, 11, -1, p.soft) + band(28, 8, 1, p.line, .3)
    + `<path d="${curve(68, 11, -1)}" fill="none" stroke="${p.line}" stroke-width=".6"/>`;
};

/** Rings spreading from the bottom right corner, and a few smaller from the top left, keeping mostly to the margins. */
const rings: Draw = (W, H, { p, s }) => {
  const set = (cx: number, cy: number, count: number, from: number) => Array.from({ length: count }, (_, index) =>
    `<circle cx="${r(cx)}" cy="${r(cy)}" r="${from + index * 18}" fill="none" stroke="${index % 2 ? s.line : p.line}" stroke-width=".8" stroke-opacity=".7"/>`).join("");
  return `<circle cx="${r(W - 24)}" cy="${r(H - 30)}" r="26" fill="${p.soft}"/>${set(W - 24, H - 30, 4, 38)}`
    + `<circle cx="6" cy="6" r="18" fill="${s.soft}"/>${set(6, 6, 3, 30)}`;
};

/** Round bubbles of several sizes, gathered in the bottom right corner and a few in the top left, mostly in the margins. */
const bubbles: Draw = (W, H, { p, s }) => ([
  [.92, .94, 46, 1], [.78, .975, 20, 0], [.975, .8, 24, 0], [.84, .87, 11, 1], [.71, .94, 7, 0], [.96, .7, 9, 0], [.9, .78, 5, 0],
  [.06, .06, 30, 1], [.17, .025, 11, 0], [.025, .17, 9, 0], [.12, .13, 5, 0]
] as const).map(([x, y, size, ring], index) => `<circle cx="${r(W * x)}" cy="${r(H * y)}" r="${size}" fill="${index % 3 === 1 ? s.soft : p.soft}"`
  + `${ring ? ` stroke="${p.line}" stroke-width=".8"` : ""}/>`).join("");

/** Dots evenly over the whole page, like the paper of a dotted notebook. */
const dotGrid: Draw = (W, H, { p }) => {
  // On a thumbnail's small page the dots are fewer and larger, so they show at all.
  const small = W < 300, step = small ? 18 : 14.2, rows = Array.from({ length: Math.floor((H - 20) / step) }, (_, index) => `M${r((W % step) / 2 + step / 2)} ${r(14 + index * step)}H${r(W - 8)}`).join("");
  // Each row is one line of dashes with no length, which its round ends draw as dots.
  return `<path d="${rows}" fill="none" stroke="${p.line}" stroke-opacity=".75" stroke-width="${small ? 3.2 : 1.1}" stroke-linecap="round" stroke-dasharray="0 ${step}"/><path d="M0 0H${r(W)}" stroke="${p.strong}" stroke-width="4"/>`;
};

/**
 * Where on the sheet a built-in decoration draws: along the paper's edge at the top, foot, left or right (`T` `B` `L` `R`,
 * the strip a band or a frame keeps to), and inside the margins, in a corner (`tl` `tr` `bl` `br`), along the top or foot
 * between them (`t` `b`), down a side (`l` `r`), or in the body. Two that draw in one place would cover each other, so one
 * put where others are takes their place, and those in different places go together, as a header band with a note
 * column, or corner lines with a band along the edge. An even page that mirrors the odd turns them all round alike, so
 * two that keep apart on one page keep apart on every page. Dotted paper lies under the rest, the note columns alone
 * being written in where it is.
 */
type Edge = "T" | "B" | "L" | "R" | "tl" | "t" | "tr" | "l" | "r" | "bl" | "b" | "br" | "body";
const TOP_RIGHT_BOTTOM_LEFT: readonly Edge[] = ["T", "R", "tr", "B", "L", "bl"];
const TOP_LEFT_BOTTOM_RIGHT: readonly Edge[] = ["T", "L", "tl", "B", "R", "br"];
const GROUND = "dot-grid";

export const CHALKLEE_DECORATION_PRESETS: readonly { id: string; name: string; draw: Draw; edges: readonly Edge[] }[] = [
  { id: "corners", name: "角线", draw: corners, edges: ["tl", "tr", "bl", "br"] },
  { id: "frame", name: "页框", draw: frame, edges: ["T", "B", "L", "R", "tl", "tr", "bl", "br"] },
  { id: "folds", name: "折角", draw: folds, edges: TOP_RIGHT_BOTTOM_LEFT },
  { id: "side", name: "侧条", draw: side, edges: ["L"] },
  { id: "band", name: "色带", draw: band, edges: ["T", "B"] },
  { id: "header-band", name: "页眉色块", draw: headerBand, edges: ["T", "tl", "t", "tr"] },
  { id: "header-tab", name: "页眉斜条", draw: headerTab, edges: ["T", "tl", "t", "tr"] },
  { id: "bookmark", name: "书签", draw: bookmark, edges: ["T", "tr", "bl", "b", "br"] },
  { id: "ruler", name: "直尺", draw: ruler, edges: ["L"] },
  { id: "note-lines", name: "笔记栏", draw: noteLines, edges: ["r"] },
  { id: "note-squares", name: "方格栏", draw: noteSquares, edges: ["R", "r", "br"] },
  { id: "waves", name: "波浪", draw: waves, edges: ["T", "B"] },
  { id: "flows", name: "流线", draw: flows, edges: ["B", "bl", "b", "br", "body"] },
  { id: "stripes", name: "斜纹", draw: stripes, edges: ["T", "B"] },
  { id: "dot-grid", name: "点阵", draw: dotGrid, edges: ["r"] },
  { id: "dots", name: "圆点", draw: dots, edges: TOP_RIGHT_BOTTOM_LEFT },
  { id: "rings", name: "圆环", draw: rings, edges: [...TOP_LEFT_BOTTOM_RIGHT, "b", "r"] },
  { id: "bubbles", name: "气泡", draw: bubbles, edges: [...TOP_LEFT_BOTTOM_RIGHT, "b", "r"] },
  { id: "geometry", name: "几何", draw: geometry, edges: ["tr", "r", "bl", "b"] },
  { id: "flowers", name: "花角", draw: flowers, edges: TOP_LEFT_BOTTOM_RIGHT },
  { id: "sprigs", name: "叶枝", draw: sprigs, edges: TOP_RIGHT_BOTTOM_LEFT },
  { id: "stars", name: "星星", draw: stars, edges: TOP_RIGHT_BOTTOM_LEFT },
  { id: "clouds", name: "云朵", draw: clouds, edges: ["T", "tl", "t", "tr", "bl", "br"] }
];

const PRESET = "chalklee-decoration";
const STRENGTHS = ["strong", "line", "soft", "faint"] as const;
const tagOf = (decoration: ChalkLeePageDecoration) => new RegExp(`^\\s*<svg\\b[^>]*\\sid="${PRESET}"[^>]*>`).exec(decoration.svg)?.[0] ?? null;

/** The built-in decoration a drawing is, by its id; none for anything else drawn on the page. */
export function chalkLeeDecorationPresetOf(decoration: ChalkLeePageDecoration): string | null {
  const id = /\sdata-preset="([a-z-]+)"/.exec(tagOf(decoration) ?? "")?.[1];
  return id && CHALKLEE_DECORATION_PRESETS.some(preset => preset.id === id) ? id : null;
}

/** What a built-in decoration on the page is called; null for anything else drawn there. */
export const chalkLeeDecorationPresetName = (decoration: ChalkLeePageDecoration): string | null =>
  CHALKLEE_DECORATION_PRESETS.find(preset => preset.id === chalkLeeDecorationPresetOf(decoration))?.name ?? null;

/**
 * A built-in decoration as an even page of a book whose odd and even pages differ draws it: left and right the other way
 * round, as the facing page's. Having no words, it reads the same; anything else is drawn as written.
 */
export function chalkLeeDecorationPresetMirrored(decoration: ChalkLeePageDecoration): ChalkLeePageDecoration {
  const tag = chalkLeeDecorationPresetOf(decoration) ? tagOf(decoration) : null;
  const width = tag && /\sviewBox="0 0 ([\d.]+) [\d.]+"/.exec(tag)?.[1];
  if (!tag || !width || !decoration.svg.trimEnd().endsWith("</svg>")) return decoration;
  const at = decoration.svg.indexOf(tag) + tag.length, end = decoration.svg.lastIndexOf("</svg>");
  return { ...decoration, svg: `${decoration.svg.slice(0, at)}<g transform="matrix(-1 0 0 1 ${width} 0)">${decoration.svg.slice(at, end)}</g></svg>` };
}

/**
 * A built-in decoration drawn on the page in a palette's colours and at a depth, which it keeps to be drawn again so;
 * a note column also keeps the outer margin it widened, to give it back.
 */
export function chalkLeeDecorationPresetDrawn(page: ChalkLeePageAppearance, id: string, palette: Pick<ChalkLeePalette, "primary" | "secondary">, opacity = 1, margin?: number): ChalkLeePageDecoration | null {
  const preset = CHALKLEE_DECORATION_PRESETS.find(item => item.id === id);
  if (!preset) return null;
  const { width, height } = chalkLeePageDecorationArea(page, "page");
  const colours = [...STRENGTHS.map(strength => palette.primary[strength]), ...STRENGTHS.map(strength => palette.secondary[strength])].join(",");
  const depth = Math.round(Math.min(1, Math.max(.1, opacity)) * 100) / 100;
  const drawn = preset.draw(width, height, { p: palette.primary, s: palette.secondary }, page.marginsPt);
  const kept = margin === undefined ? "" : ` data-margin="${Math.round(margin * 1000) / 1000}"`;
  return { place: "page", svg: `<svg id="${PRESET}" data-preset="${id}" data-colors="${colours}"${depth < 1 ? ` data-opacity="${depth}"` : ""}${kept} viewBox="0 0 ${r(width)} ${r(height)}">${depth < 1 ? `<g opacity="${depth}">${drawn}</g>` : drawn}</svg>` };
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
  const margins = { top: r(H * .14), right: W * .2, bottom: r(H * .1), left: W * .2 };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect x=".5" y=".5" width="${W - 1}" height="${r(H - 1)}" fill="#ffffff" stroke="#e0e1e6"/>${words}<g opacity="${opacity}">${preset.draw(W, H, { p: palette.primary, s: palette.secondary }, margins)}</g></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const NOTE_COLUMNS: ReadonlySet<string> = new Set(["note-lines", "note-squares"]);
const edgesOf = (id: string | null) => CHALKLEE_DECORATION_PRESETS.find(preset => preset.id === id)?.edges ?? [];
/** Where among the decorations are built-in ones another would cover, drawn where it draws. */
const coveredBy = (decorations: readonly ChalkLeePageDecoration[], id: string) => {
  const edges = edgesOf(id);
  return decorations.flatMap((item, index) => {
    const other = chalkLeeDecorationPresetOf(item);
    return other && other !== id && edgesOf(other).some(edge => edges.includes(edge)) ? [index] : [];
  });
};

/** The built-in decorations adding this one would take off, drawn where it draws; none where it is drawn already. */
export function chalkLeeDecorationPresetsReplaced(decorations: readonly ChalkLeePageDecoration[] | undefined, id: string): string[] {
  const all = decorations ?? [];
  return all.some(item => chalkLeeDecorationPresetOf(item) === id) ? [] : coveredBy(all, id).map(index => chalkLeeDecorationPresetOf(all[index])!);
}
/** An outer margin of 40 mm, about 30 of them to write in. */
export const CHALKLEE_NOTE_MARGIN_PT = 113.4;
const withOuterMargin = (page: ChalkLeePageAppearance, right: number): ChalkLeePageAppearance => ({ ...page, marginsPt: { ...page.marginsPt, right } });

/**
 * The decorations with a built-in one taken off where it is drawn, or added where it is not, and the page as that
 * leaves it. Added, it takes the place of the built-in ones drawn where it draws, among the drawings and taken off as
 * they would be; a note column in another's place keeps its depth, its pages and the margin it widened. A note column
 * added widens a narrower outer margin to hold it while the body keeps its columns, and taken off gives that margin back
 * unless it has since been changed. What else is drawn is still drawn for the page as it was. Where the page has no room
 * for another drawing, nothing changes.
 */
export function chalkLeePageWithDecorationPreset(decorations: readonly ChalkLeePageDecoration[] | undefined, page: ChalkLeePageAppearance, id: string, palette: Pick<ChalkLeePalette, "primary" | "secondary">): { page: ChalkLeePageAppearance; decorations: ChalkLeePageDecoration[] } {
  const next = [...decorations ?? []];
  let room = page;
  const takeOff = (index: number) => {
    const margin = presetDrawn(next[index])?.margin;
    next.splice(index, 1);
    if (margin !== undefined && room.marginsPt.right === CHALKLEE_NOTE_MARGIN_PT) room = withOuterMargin(room, margin);
  };
  const at = next.findIndex(item => chalkLeeDecorationPresetOf(item) === id);
  if (at >= 0) {
    takeOff(at);
    return { page: room, decorations: next };
  }
  const covered = coveredBy(next, id);
  const other = NOTE_COLUMNS.has(id) ? covered.find(index => NOTE_COLUMNS.has(chalkLeeDecorationPresetOf(next[index]) ?? "")) : undefined;
  if (other !== undefined) {
    // In the other's place, at its depth and on its pages, keeping the margin it widened.
    const was = presetDrawn(next[other])!, drawn = chalkLeeDecorationPresetDrawn(page, id, palette, was.opacity, was.margin)!;
    next[other] = onPages(drawn, next[other].pages);
    for (const index of covered.filter(index => index !== other).reverse()) next.splice(index, 1);
    return { page, decorations: next };
  }
  if (!covered.length && next.length >= CHALKLEE_PAGE_DECORATION_LIMIT) return { page, decorations: next };
  for (const index of [...covered].reverse()) takeOff(index);
  const before = room;
  if (NOTE_COLUMNS.has(id) && room.marginsPt.right < CHALKLEE_NOTE_MARGIN_PT) {
    const wider = withOuterMargin(room, CHALKLEE_NOTE_MARGIN_PT), columns = chalkLeeColumnLayout(wider);
    if (columns.count === (room.columnCount ?? 1) && columns.widthPt >= CHALKLEE_MIN_COLUMN_WIDTH_PT) room = wider;
  }
  next.splice(covered[0] ?? (id === GROUND ? 0 : next.length), 0, chalkLeeDecorationPresetDrawn(room, id, palette, 1, room === before ? undefined : before.marginsPt.right)!);
  return { page: room, decorations: next };
}

/**
 * A built-in decoration on the page, the colours it was last drawn in (a palette may since have changed them), its
 * depth, and for a note column the outer margin it widened.
 */
function presetDrawn(decoration: ChalkLeePageDecoration): { id: string; palette: Pick<ChalkLeePalette, "primary" | "secondary">; opacity: number; margin?: number } | null {
  const id = chalkLeeDecorationPresetOf(decoration), tag = tagOf(decoration) ?? "";
  const colours = /\sdata-colors="([^"]*)"/.exec(tag)?.[1].split(",");
  if (!id || colours?.length !== 8 || !colours.every(colour => /^#[0-9a-f]{6}$/i.test(colour))) return null;
  const role = (from: number): ChalkLeeColorRole => ({ strong: colours[from], line: colours[from + 1], soft: colours[from + 2], faint: colours[from + 3] });
  const opacity = Number(/\sdata-opacity="([0-9.]+)"/.exec(tag)?.[1] ?? 1), margin = Number(/\sdata-margin="([0-9.]+)"/.exec(tag)?.[1]);
  return { id, palette: { primary: role(0), secondary: role(4) }, opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(.1, opacity)) : 1, ...Number.isFinite(margin) ? { margin } : {} };
}

type Pages = NonNullable<ChalkLeePageDecoration["pages"]>;
const onPages = (decoration: ChalkLeePageDecoration, pages: Pages | undefined): ChalkLeePageDecoration => pages && pages !== "all" ? { ...decoration, pages } : decoration;

/** How a built-in decoration on the page is set: its depth, its main colour and the pages it shows on; none for anything else drawn there. */
export function chalkLeeDecorationPresetSettings(decoration: ChalkLeePageDecoration): { opacity: number; pages: Pages; color: string } | null {
  const drawn = presetDrawn(decoration);
  return drawn ? { opacity: drawn.opacity, pages: decoration.pages ?? "all", color: drawn.palette.primary.strong } : null;
}

/** A built-in decoration on the page with its depth, its colours or the pages it shows on changed; none for anything else drawn there. */
export function chalkLeeDecorationPresetChanged(page: ChalkLeePageAppearance, decoration: ChalkLeePageDecoration,
  change: { opacity?: number; pages?: Pages; palette?: Pick<ChalkLeePalette, "primary" | "secondary"> }): ChalkLeePageDecoration | null {
  const drawn = presetDrawn(decoration);
  if (!drawn) return null;
  const next = chalkLeeDecorationPresetDrawn(page, drawn.id, change.palette ?? drawn.palette, change.opacity ?? drawn.opacity, drawn.margin)!;
  return onPages(next, change.pages ?? decoration.pages);
}

/** The thumbnail of a built-in decoration on the page, in its colours and depth; none for anything else drawn there. */
export function chalkLeeDecorationPresetSampleOf(decoration: ChalkLeePageDecoration, ratio: number): string | null {
  const drawn = presetDrawn(decoration);
  return drawn ? chalkLeeDecorationPresetSample(drawn.id, drawn.palette, ratio, drawn.opacity) : null;
}

/** The built-in decorations drawn again for the page as it is now, in the colours and depth they were last drawn in. */
export const chalkLeeDecorationPresetsRedrawn = (decorations: readonly ChalkLeePageDecoration[], page: ChalkLeePageAppearance) => decorations.map(decoration =>
  presetDrawn(decoration) ? chalkLeeDecorationPresetChanged(page, decoration, {})! : decoration);
