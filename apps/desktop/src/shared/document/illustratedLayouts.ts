import type { ChalkLeeBoxFrame, ChalkLeeBoxStyle, ChalkLeeCategoryNumbering, ChalkLeeHeaderFooter, ChalkLeePageNumberStyle } from "@chalklee/format";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeDesignWithSolutionPreset } from "./solutionPresets";
import type { ChalkLeeLayout } from "./layouts";

/*
 * 精装: six templates with drawings of their own. Each has one idea — orbits, a book's title slip, a stepped frame, a
 * branch, clouds, hanging flowers — that its page, title, sections and boxes all take up, and they keep to these rules:
 *  - what is drawn on the page stays in the margins, clear of the words and of the header's and footer's;
 *  - a box's ornaments have a size of their own and sit in its corners, so a long box looks as a short one does;
 *  - grounds are flat: a gradient is lost where a box goes on to the next page, and a blurred shadow prints as a grey block;
 *  - two colours, their tints, and the warning's.
 */
const BOX = "[data-chalklee-box]";
const LABEL = `${BOX} > [data-chalklee-frame-label]`;
const DECO = `${BOX} > [data-chalklee-frame-decoration]`;
const SANS = `font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; font-weight: 700;`;
const KAI = `font-family: "LXGW WenKai Lite", "Kaiti SC", "KaiTi", "STKaiti", serif;`;
/** A heavy 宋体 for titles, where the computer has one. */
const SONG = `font-family: "Songti SC", "Source Han Serif SC", "Noto Serif SC", "STZhongsong", "SimSun", serif; font-weight: 900;`;
/** The paper behind the words, to break a line running under them. */
const PAPER = "var(--chalklee-page-background, #ffffff)";

/** A colour from its full strength to its palest. */
interface Tones { strong: string; line: string; soft: string; faint: string }
const tones = (strong: string, line: string, soft: string, faint: string): Tones => ({ strong, line, soft, faint });
const WARN = tones("#c43038", "#e8a8ab", "#fceced", "#fef7f7");

const WIDTH = 595.3, HEIGHT = 841.9;
const MARGINS = { top: 72, right: 50, bottom: 64, left: 50 };
const r = (value: number) => Math.round(value * 100) / 100;
const page = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}">${body}</svg>`;
/** A small drawing for a rule's background, `width` by `height` in its own units. */
const picture = (width: number, height: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${height}'>${body}</svg>`)}")`;

const dot = (x: number, y: number, radius: number, fill: string) => `<circle cx='${r(x)}' cy='${r(y)}' r='${r(radius)}' fill='${fill}'/>`;
const stroke = (d: string, color: string, width: number, more = "") => `<path d='${d}' fill='none' stroke='${color}' stroke-width='${width}'${more}/>`;
/** A star of four points, its sides drawn in. */
const star = (x: number, y: number, size: number, fill: string) => {
  const waist = size * .16, at = (dx: number, dy: number) => `${r(x + dx)} ${r(y + dy)}`;
  return `<path d='M${at(0, -size)}Q${at(waist, -waist)} ${at(size, 0)}Q${at(waist, waist)} ${at(0, size)}Q${at(-waist, waist)} ${at(-size, 0)}Q${at(-waist, -waist)} ${at(0, -size)}Z' fill='${fill}'/>`;
};
const diamond = (x: number, y: number, size: number, fill: string) =>
  `<path d='M${r(x)} ${r(y - size)}L${r(x + size)} ${r(y)}L${r(x)} ${r(y + size)}L${r(x - size)} ${r(y)}Z' fill='${fill}'/>`;

/** What every one of them has besides its own headings: its two colours, quiet lines under the title, plain answers. */
const design = (primary: Tones, secondary: Tones, headings: string, extra = "") => chalkLeeDesignWithSolutionPreset([
  `:root { --design-primary: ${primary.strong}; --design-secondary: ${secondary.strong}; --design-soft: ${primary.soft}; line-height: 1.65 !important; }`,
  `[data-role="subtitle"] { text-align: center; color: #4b5563; font-size: 10pt; letter-spacing: .12em; margin-bottom: 5pt; }`,
  `[data-role="byline"] { text-align: center; color: #6b7280; font-size: 9.5pt; margin-bottom: 8pt; }`,
  `${BOX} strong { color: var(--chalklee-frame-accent, ${primary.strong}); }`,
  `[data-chalklee-region="analysis"] { ${KAI} font-size: .96em; }`,
  extra,
  `/* chalklee-headings: custom */`,
  headings,
  `/* end chalklee-headings */`
].filter(Boolean).join("\n"), CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === "plain")!);

const frame = (label: string, accentColor: string, extra: Partial<ChalkLeeBoxFrame> = {}): ChalkLeeBoxFrame =>
  ({ label, design: "line", labelPosition: "top-left", labelStyle: "plain", accentColor, ...extra });
/** The five boxes of a template: one for any knowledge, the three kinds that share its colours, and 注意 in the warning's. */
const boxes = (own: string, primary: Tones, secondary: Tones, draw: (label: string, colour: Tones, other: Tones) => ChalkLeeBoxStyle): Record<string, ChalkLeeBoxStyle> => ({
  [own]: draw("", primary, secondary),
  "box.goal": draw("学习目标", primary, secondary),
  "box.knowledge": draw("知识要点", primary, secondary),
  "box.note": draw("注意", WARN, WARN),
  "box.method": draw("方法总结", secondary, primary)
});
/** The section the page is in at the head, the document's name and the page number at the foot. */
const running = (color: string, badge: ChalkLeePageNumberStyle["look"], letterSpacingEm = .08): ChalkLeeHeaderFooter => ({
  header: { left: "{section}", style: { fontSizePt: 8.5, color, letterSpacingEm } },
  footer: { left: "{title}", right: "{page}", style: { fontSizePt: 8.5, color, pageNumber: { look: badge, color } } }
});
const numbered = (look: ChalkLeeCategoryNumbering["numberLook"], primary: Tones, secondary: Tones): ChalkLeeLayout["styles"] =>
  ({ version: 1, paragraphs: {}, categories: { 2: { numberLook: look, labelColor: primary.strong, color: primary.strong }, 3: { numberLook: look, labelColor: secondary.strong, color: secondary.strong } } });

// 星辉: orbits turning round a corner of the page, a star on the longest.
function buildStarlight(): ChalkLeeLayout {
  const P = tones("#1b467a", "#8db2d9", "#ebf2fa", "#f6f9fd"), G = tones("#c68829", "#e3c07d", "#fbf3e2", "#fdf8ee");
  // Round a corner: the distance from it and the angle, 90° down (or up) the side and 180° along the top (or foot).
  const system = (x: number, y: number, up: boolean, scale: number) => {
    const at = (radius: number, angle: number) => [x + (up ? -1 : 1) * Math.cos(angle * Math.PI / 180) * radius * scale, y + (up ? -1 : 1) * Math.sin(angle * Math.PI / 180) * radius * scale] as const;
    const orbit = (radius: number, color: string, width: number, more = "") => `<circle cx='${x}' cy='${y}' r='${r(radius * scale)}' fill='none' stroke='${color}' stroke-width='${width}'${more}/>`;
    return `<circle cx='${x}' cy='${y}' r='${r(78 * scale)}' fill='${P.soft}'/>` + orbit(32, G.line, .8) + orbit(50, P.line, .7) + orbit(66, P.strong, .6)
      + dot(x, y, 16 * scale, P.strong) + dot(...at(32, up ? 28 : 152), 2.1 * scale, G.strong) + dot(...at(50, up ? 62 : 118), 2.8 * scale, P.strong)
      + dot(...at(66, up ? 72 : 104), 1.5 * scale, P.line) + star(...at(66, up ? 30 : 152), 7.5 * scale, G.strong);
  };
  const mark = (color: string) => picture(20, 20, star(10, 10, 10, color));
  const box = (label: string, colour: Tones, other: Tones): ChalkLeeBoxStyle => ({
    spaceBeforePt: 13, spaceAfterPt: 11, backgroundColor: colour.faint, borderRadiusPt: 7, border: { style: "solid", widthPt: .5, color: colour.line },
    paddingPt: { top: 28, right: 16, bottom: 12, left: 16 }, frame: frame(label, colour.strong),
    css: [
      `${DECO} { inset: 0; border-radius: 6.5pt; background: ${picture(60, 60, `<circle cx='60' cy='0' r='28' fill='none' stroke='${other.line}' stroke-width='1.2'/><circle cx='60' cy='0' r='44' fill='none' stroke='${colour.line}' stroke-width='1.2'/>${dot(29, 31, 3, other.strong)}`)} right top / 30pt 30pt no-repeat; }`,
      `${LABEL} { top: 9pt; left: 16pt; transform: none; padding: 0 0 0 13pt; background: transparent; ${SANS} font-size: 9.5pt; letter-spacing: .08em; }`,
      `${LABEL}::before { content: ""; position: absolute; left: 0; top: 50%; width: 9pt; height: 9pt; margin-top: -4.5pt; background: ${mark(colour.strong)} center / contain no-repeat; }`
    ].join("\n")
  });
  return {
    name: "星辉",
    design: { css: design(P, G, [
      `h1 { ${SONG} font-size: 24pt; line-height: 1.4; letter-spacing: .1em; text-align: center; color: ${P.strong}; margin: 2pt 0 9pt; }`,
      `h1::after { content: ""; display: block; width: 168pt; height: 11pt; margin: 6pt auto 0; background: ${picture(336, 22, stroke("M0 11H140M196 11H336", P.line, 1.2) + dot(148, 11, 2, P.strong) + dot(188, 11, 2, P.strong) + star(168, 11, 11, G.strong))} center / contain no-repeat; }`,
      `h2 { ${SONG} font-size: 14.5pt; line-height: 1.5; letter-spacing: .04em; color: ${P.strong}; padding-bottom: 5pt; background: ${mark(G.strong)} right bottom / 9pt 9pt no-repeat, linear-gradient(${P.line}, ${P.line}) left bottom 4.2pt / calc(100% - 13pt) .6pt no-repeat; margin: 18pt 0 8pt; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${P.strong}; padding-left: 13pt; background: ${mark(G.strong)} left center / 8pt 8pt no-repeat; margin: 12pt 0 4pt; }`,
      `h4 { ${SANS} font-size: 10.5pt; line-height: 1.5; color: ${G.strong}; margin: 8pt 0 3pt; }`
    ].join("\n")) },
    page: { printBackground: true, marginsPt: MARGINS },
    pageDecorations: [{ place: "page", svg: page(system(WIDTH, 0, false, 1) + system(0, HEIGHT, true, .62)) }],
    boxStyles: boxes("box.starlight", P, G, box),
    styles: numbered("duo", P, G),
    boxStyleRef: "box.starlight",
    headerFooter: running(P.strong, "circle"),
    questionNumbering: { color: P.strong },
    tableStyle: { look: "header", filled: true },
    tableOfContentsStyle: { accentColor: P.strong, leader: "line" }
  };
}

// 青绿: an old book. Its title on a slip in a thick and a thin rule, the boxes in the same, hills of plain arcs along the foot.
function buildCeladon(): ChalkLeeLayout {
  const P = tones("#1e6b5e", "#93c4b8", "#e9f5f2", "#f6fbf9"), G = tones("#b8842c", "#dec082", "#fbf4e4", "#fdf9ef");
  const hill = (x: number, top: number, radius: number, fill: string, line: string) =>
    `<circle cx='${x}' cy='${top + radius}' r='${radius}' fill='${fill}'/>` + [5, 10, 15].map(inner => `<circle cx='${x}' cy='${top + radius}' r='${radius - inner}' fill='none' stroke='${line}' stroke-width='.6'/>`).join("");
  const hills = [[64, 811, 96], [232, 816, 104], [398, 812, 98], [566, 813, 104]].map(([x, top, radius]) => hill(x, top, radius, P.soft, P.line)).join("")
    + [[-14, 822, 80], [146, 825, 84], [316, 826, 88], [482, 823, 84]].map(([x, top, radius]) => hill(x, top, radius, P.line, P.soft)).join("")
    + [[60, 832, 90], [236, 834, 96], [404, 833, 92], [574, 831, 90]].map(([x, top, radius]) => `<circle cx='${x}' cy='${top + radius}' r='${radius}' fill='${P.strong}'/>`).join("");
  const box = (label: string, colour: Tones): ChalkLeeBoxStyle => ({
    spaceBeforePt: 16, spaceAfterPt: 12, border: { style: "solid", widthPt: 1.4, color: colour.strong },
    paddingPt: { top: 17, right: 17, bottom: 12, left: 17 }, frame: frame(label, colour.strong),
    css: [
      `${DECO} { inset: 2.4pt; border: .45pt solid ${colour.strong}; }`,
      `${LABEL} { left: 15pt; padding: 0 8pt; background: ${PAPER}; ${KAI} font-weight: 700; font-size: 11.5pt; letter-spacing: .16em; }`
    ].join("\n")
  });
  return {
    name: "青绿",
    design: { css: design(P, G, [
      `h1 { display: table; ${KAI} font-weight: 700; font-size: 23pt; line-height: 1.4; letter-spacing: .16em; color: ${P.strong}; padding: 7pt 26pt 7pt 30pt; border: 1.6pt solid ${P.strong}; outline: .5pt solid ${P.strong}; outline-offset: -4.6pt; margin: 4pt auto 11pt; }`,
      `h2 { ${KAI} font-weight: 700; font-size: 15pt; line-height: 1.5; letter-spacing: .06em; color: ${P.strong}; padding-bottom: 3.5pt; border-bottom: .75pt solid ${P.line}; margin: 18pt 0 8pt; }`,
      `h2::before { display: inline-block; min-width: 1.5em; margin-right: .55em !important; box-sizing: border-box; padding: 0 .2em; color: #ffffff; background: ${G.strong}; border-radius: 1.5pt; text-align: center; font-size: .82em; line-height: 1.5em; letter-spacing: 0; }`,
      `h2 .chalklee-heading-number { display: inline-block; min-width: 1.5em; margin-right: .55em; box-sizing: border-box; padding: 0 .2em; color: #ffffff; background: ${G.strong}; border-radius: 1.5pt; text-align: center; font-size: .82em; line-height: 1.5em; letter-spacing: 0; }`,
      `h3 { ${KAI} font-weight: 700; font-size: 12.5pt; line-height: 1.5; letter-spacing: .03em; color: ${P.strong}; margin: 12pt 0 4pt; }`,
      `h4 { ${KAI} font-weight: 700; font-size: 11.5pt; line-height: 1.5; color: ${G.strong}; margin: 8pt 0 3pt; }`
    ].join("\n")) },
    page: { printBackground: true, marginsPt: MARGINS },
    pageDecorations: [{ place: "page", svg: page(`<rect width='${WIDTH}' height='7' fill='${P.strong}'/><rect y='9' width='${WIDTH}' height='1' fill='${G.strong}'/>${hills}`) }],
    boxStyles: boxes("box.celadon", P, G, box),
    styles: numbered("filled", P, G),
    boxStyleRef: "box.celadon",
    headerFooter: running(P.strong, "square", .12),
    questionNumbering: { color: P.strong },
    tableStyle: { look: "threeLine" },
    tableOfContentsStyle: { accentColor: P.strong, leader: "dots" }
  };
}

// 浮金: the twenties. A frame stepped at its corners, a fan under the title, sections in the middle of a line, notched boxes.
function buildArtDeco(): ChalkLeeLayout {
  const P = tones("#cf5224", "#eab89a", "#fdf0e6", "#fff9f4"), N = tones("#20335c", "#a3b2d1", "#eef1f8", "#f7f9fc");
  const stepped = (inset: number, step: number) => {
    const l = inset, t = inset, right = r(WIDTH - inset), b = r(HEIGHT - inset), one = step, two = step * 2;
    return `M${l + two} ${t}H${r(right - two)}V${t + one}H${r(right - one)}V${t + two}H${right}V${r(b - two)}H${r(right - one)}V${r(b - one)}H${r(right - two)}V${b}H${l + two}V${r(b - one)}H${l + one}V${r(b - two)}H${l}V${t + two}H${l + one}V${t + one}H${l + two}Z`;
  };
  /** Rays from a corner of the frame, in the square its steps leave. */
  const fan = (x: number, y: number, sx: number, sy: number) => `<g transform='translate(${r(x)} ${r(y)}) scale(${sx} ${sy})'>`
    + [0, 22.5, 45, 67.5, 90].map(angle => { const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180); return stroke(`M${r(c * 5)} ${r(s * 5)}L${r(c * 13)} ${r(s * 13)}`, P.strong, .8); }).join("")
    + `<path d='M0 0H5A5 5 0 0 1 0 5Z' fill='${N.strong}'/></g>`;
  const rays = [0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180].map((angle, index) => {
    const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180), far = index % 2 ? 27 : 33;
    return stroke(`M${r(200 - c * 13)} ${r(36 - s * 13)}L${r(200 - c * far)} ${r(36 - s * far)}`, index % 2 ? N.strong : P.strong, 1.6);
  }).join("");
  const crest = picture(400, 38, rays + `<path d='M191 36A9 9 0 0 1 209 36Z' fill='${N.strong}'/>` + stroke("M0 36H156M244 36H400", P.strong, 1.6) + stroke("M44 31H156M244 31H356", P.line, 1.2));
  const jewel = (color: string) => picture(12, 12, diamond(6, 6, 6, color));
  const notch = (color: string, flip: string) => picture(24, 24, `<g transform='${flip}'><path d='M0 0H20.4A20.4 20.4 0 0 1 0 20.4Z' fill='#ffffff'/>${stroke("M20.4 1.9A20.5 20.5 0 0 1 1.9 20.4", color, 1.8)}</g>`);
  const box = (label: string, colour: Tones): ChalkLeeBoxStyle => ({
    spaceBeforePt: 17, spaceAfterPt: 12, border: { style: "solid", widthPt: .9, color: colour.strong }, backgroundColor: colour.faint,
    paddingPt: { top: 19, right: 18, bottom: 13, left: 18 }, frame: frame(label, colour.strong, { labelPosition: "top-center", labelStyle: "filled" }),
    css: [
      `${DECO} { inset: -1.4pt; background: ${notch(colour.strong, "translate(0 0)")} left top / 12pt 12pt no-repeat, ${notch(colour.strong, "translate(24 0) scale(-1 1)")} right top / 12pt 12pt no-repeat, ${notch(colour.strong, "translate(0 24) scale(1 -1)")} left bottom / 12pt 12pt no-repeat, ${notch(colour.strong, "translate(24 24) scale(-1 -1)")} right bottom / 12pt 12pt no-repeat; }`,
      `${LABEL} { padding: 2pt 20pt; border-radius: 0; clip-path: polygon(8pt 0, calc(100% - 8pt) 0, 100% 50%, calc(100% - 8pt) 100%, 8pt 100%, 0 50%); }`,
      `${LABEL} * { font-size: 9.2pt !important; letter-spacing: .16em !important; }`
    ].join("\n")
  });
  return {
    name: "浮金",
    design: { css: design(P, N, [
      `h1 { ${SANS} font-size: 21pt; line-height: 1.4; letter-spacing: .16em; text-align: center; color: ${P.strong}; margin: 2pt 0 10pt; }`,
      `h1::after { content: ""; display: block; width: 200pt; height: 19pt; margin: 4pt auto 0; background: ${crest} center / contain no-repeat; }`,
      `h2 { ${SANS} font-size: 13pt; line-height: 1.5; letter-spacing: .08em; text-align: center; color: ${P.strong}; background: linear-gradient(${P.line}, ${P.line}) center / 100% .75pt no-repeat; margin: 18pt 0 9pt; }`,
      `h2 > .chalklee-heading-text { display: inline-block; padding: 0 24pt; background: ${jewel(N.strong)} 9pt center / 6pt 6pt no-repeat, ${jewel(N.strong)} calc(100% - 9pt) center / 6pt 6pt no-repeat, ${PAPER}; }`,
      `h2::before { display: inline-block; margin-right: 0 !important; padding-left: 12pt; background: ${PAPER}; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${N.strong}; padding-left: 11pt; background: ${jewel(P.strong)} left center / 6pt 6pt no-repeat; margin: 12pt 0 4pt; }`,
      `h4 { ${SANS} font-size: 10.5pt; line-height: 1.5; color: ${P.strong}; margin: 8pt 0 3pt; }`
    ].join("\n")) },
    page: { printBackground: true, marginsPt: MARGINS },
    pageDecorations: [{ place: "page", svg: page(stroke(stepped(18, 13), P.strong, 1) + stroke(stepped(22, 13), P.line, .6)
      + fan(17, 17, 1, 1) + fan(WIDTH - 17, 17, -1, 1) + fan(17, HEIGHT - 17, 1, -1) + fan(WIDTH - 17, HEIGHT - 17, -1, -1)) }],
    boxStyles: boxes("box.artdeco", P, N, box),
    styles: numbered("slash", P, N),
    boxStyleRef: "box.artdeco",
    headerFooter: running(P.strong, "circle"),
    questionNumbering: { color: P.strong },
    tableStyle: { look: "header", filled: true },
    tableOfContentsStyle: { accentColor: P.strong, leader: "line" }
  };
}

// 森屿: a plate from a flora. A branch over the corner, the title at the left, boxes with two round corners as a leaf has.
function buildBotanical(): ChalkLeeLayout {
  const P = tones("#23684b", "#9cc4ae", "#ebf5ee", "#f7fbf8"), A = tones("#bd6e33", "#e2b993", "#fcf2e8", "#fef9f4");
  const leaf = (x: number, y: number, turn: number, size: number, fill: string, rib: string) =>
    `<g transform='translate(${r(x)} ${r(y)}) rotate(${r(turn)}) scale(${r(size / 20)})'><path d='M0 0C4 -6.4 13 -6.6 20 0C13 4.8 5 5 0 0Z' fill='${fill}'/><path d='M0 0C6 -1.2 12 -1 17 -.2' fill='none' stroke='${rib}' stroke-width='.7'/></g>`;
  /** Leaves to each side in turn along a bending stem, smaller towards the tip, where it ends in a leaf. */
  const branch = (points: readonly [number, number][], count: number, from: number, to: number, spread = 42) => {
    const [a, b, c, d] = points, at = (t: number, k: 0 | 1) => (1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * b[k] + 3 * (1 - t) * t * t * c[k] + t ** 3 * d[k];
    const turn = (t: number) => Math.atan2(at(Math.min(1, t + .01), 1) - at(t - .01, 1), at(Math.min(1, t + .01), 0) - at(t - .01, 0)) * 180 / Math.PI;
    const fills = [[P.strong, P.line], [P.line, P.soft], [P.line, P.soft]] as const;
    return stroke(`M${a.join(" ")}C${b.join(" ")} ${c.join(" ")} ${d.join(" ")}`, P.strong, .9)
      + Array.from({ length: count }, (_, index) => {
        const t = .08 + index / count * .9, size = from + (to - from) * index / (count - 1), [fill, rib] = fills[index % 3];
        return leaf(at(t, 0), at(t, 1), turn(t) + (index % 2 ? spread : -spread), size, fill, rib);
      }).join("") + leaf(d[0], d[1], turn(.99), to, P.strong, P.line);
  };
  const berry = (x: number, y: number) => dot(x, y, 2.4, A.strong) + dot(x - .7, y - .7, .6, A.soft);
  const drawing = branch([[WIDTH + 6, 10], [WIDTH - 60, 6], [WIDTH - 110, 44], [WIDTH - 188, 26]], 13, 25, 11)
    + branch([[WIDTH - 10, -6], [WIDTH - 32, 50], [WIDTH - 8, 96], [WIDTH - 24, 156]], 10, 21, 10, 36)
    + branch([[12, HEIGHT + 6], [30, HEIGHT - 44], [8, HEIGHT - 84], [24, HEIGHT - 134]], 9, 20, 10, 36)
    + berry(WIDTH - 70, 43) + berry(WIDTH - 64, 48) + berry(WIDTH - 132, 14) + berry(WIDTH - 16, 74) + berry(16, HEIGHT - 66);
  const sprig = picture(76, 24, stroke("M2 14C24 8 46 18 70 10", P.strong, 1.4) + [[14, 11, -44], [24, 11.5, 42], [36, 13, -40], [47, 13.5, 38], [58, 12.6, -36]].map(([x, y, turn], index) => leaf(x, y, turn, 13 - index, index % 2 ? P.line : P.strong, index % 2 ? P.soft : P.line)).join("") + dot(73, 9, 2.6, A.strong));
  const mark = (colour: Tones) => picture(24, 24, `<g transform='translate(3 20) rotate(-42) scale(1.12)'><path d='M0 0C4 -6.4 13 -6.6 20 0C13 4.8 5 5 0 0Z' fill='${colour.strong}'/><path d='M0 0C6 -1.2 12 -1 17 -.2' fill='none' stroke='${colour.soft}' stroke-width='1'/></g>`);
  const box = (label: string, colour: Tones): ChalkLeeBoxStyle => ({
    spaceBeforePt: 13, spaceAfterPt: 11, backgroundColor: colour.soft, paddingPt: { top: 30, right: 17, bottom: 13, left: 17 }, frame: frame(label, colour.strong),
    css: [
      `${BOX} { border-radius: 16pt 2pt 16pt 2pt !important; }`,
      `${LABEL} { top: 9pt; left: 17pt; transform: none; padding: 0 0 0 15pt; background: transparent; ${KAI} font-weight: 700; font-size: 11.5pt; letter-spacing: .08em; }`,
      `${LABEL}::before { content: ""; position: absolute; left: 0; top: 50%; width: 11pt; height: 11pt; margin-top: -5.5pt; background: ${mark(colour)} center / contain no-repeat; }`
    ].join("\n")
  });
  return {
    name: "森屿",
    design: { css: design(P, A, [
      `h1 { ${KAI} font-weight: 700; font-size: 26pt; line-height: 1.35; letter-spacing: .08em; text-align: left; color: ${P.strong}; margin: 0 0 7pt; }`,
      `h1::after { content: ""; display: block; width: 57pt; height: 18pt; margin: 3pt 0 0; background: ${sprig} left center / contain no-repeat; }`,
      `h2 { ${KAI} font-weight: 700; font-size: 15pt; line-height: 1.5; letter-spacing: .04em; color: ${P.strong}; padding: 0 0 3.5pt 18pt; background: ${mark(P)} left 4pt / 14pt 14pt no-repeat; border-bottom: .6pt solid ${P.line}; margin: 18pt 0 8pt; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${A.strong}; margin: 12pt 0 4pt; }`,
      `h4 { ${SANS} font-size: 10.5pt; line-height: 1.5; color: ${P.strong}; margin: 8pt 0 3pt; }`
    ].join("\n"), `[data-role="subtitle"], [data-role="byline"] { text-align: left; }`) },
    page: { printBackground: true, marginsPt: MARGINS },
    pageDecorations: [{ place: "page", svg: page(drawing) }],
    boxStyles: boxes("box.botanical", P, A, box),
    styles: numbered("pill", P, A),
    boxStyleRef: "box.botanical",
    headerFooter: running(P.strong, "circle"),
    questionNumbering: { color: P.strong },
    tableStyle: { look: "header" },
    tableOfContentsStyle: { titleAlign: "left", accentColor: P.strong, leader: "dots" }
  };
}

// 晴空: for the younger ones. Clouds along the head and the foot, a paper plane between them, everything round.
function buildSkyDream(): ChalkLeeLayout {
  const P = tones("#2178c4", "#9bc7ed", "#ecf5fd", "#f7fbff"), Y = tones("#d5862a", "#efc88f", "#fdf4e6", "#fffaf2");
  /** A row of puffs of these widths in turn, `base` from the head or the foot: the sky above them, or the clouds themselves. */
  const puffs = (y: number, widths: readonly number[], shift: number, round: number) => {
    let d = "", x = -shift;
    for (let index = 0; x < WIDTH; index++) { const width = widths[index % widths.length]; d += `a${r(width * round)} ${r(width * round)} 0 0 1 ${width} 0`; x += width; }
    return [`M${-shift} `, `V${r(y)}${d}V`] as const;
  };
  const sky = (base: number, widths: readonly number[], shift: number, fill: string) => { const [from, along] = puffs(base, widths, shift, .68); return `<path d='${from}-90${along}-90Z' fill='${fill}'/>`; };
  const clouds = (base: number, widths: readonly number[], shift: number, fill: string) => { const [from, along] = puffs(HEIGHT - base, widths, shift, .54); return `<path d='${from}${HEIGHT + 40}${along}${HEIGHT + 40}Z' fill='${fill}'/>`; };
  const plane = `<g transform='translate(${WIDTH - 98} 34) rotate(-6)'><path d='M0 9L31 0L14 25L10 15Z' fill='${P.strong}'/><path d='M31 0L10 15L11.4 23L15.6 17.4Z' fill='${P.line}'/></g>`
    + stroke(`M${WIDTH - 106} 50C${WIDTH - 140} 66 ${WIDTH - 188} 66 ${WIDTH - 184} 54C${WIDTH - 180} 45 ${WIDTH - 206} 48 ${WIDTH - 236} 60`, P.line, 1.1, " stroke-dasharray='3.5 3.5' stroke-linecap='round'");
  const wave = picture(200, 14, stroke(`M4 7${Array.from({ length: 8 }, (_, index) => `q12 ${index % 2 ? 9 : -9} 24 0`).join("")}`, Y.strong, 4.4, " stroke-linecap='round'"));
  const box = (label: string, colour: Tones): ChalkLeeBoxStyle => ({
    spaceBeforePt: 17, spaceAfterPt: 12, border: { style: "solid", widthPt: 1.25, color: colour.line }, borderRadiusPt: 12, backgroundColor: colour.faint,
    paddingPt: { top: 19, right: 16, bottom: 12, left: 16 }, frame: frame(label, colour.strong, { labelStyle: "filled" }),
    css: `${LABEL} { left: 16pt; padding: 2.25pt 13pt; border-radius: 999pt; }\n${LABEL} * { font-size: 9.5pt !important; letter-spacing: .1em !important; }`
  });
  return {
    name: "晴空",
    design: { css: design(P, Y, [
      `h1 { ${SANS} font-size: 24pt; line-height: 1.4; letter-spacing: .1em; text-align: center; color: ${P.strong}; margin: 2pt 0 9pt; }`,
      `h1::after { content: ""; display: block; width: 100pt; height: 7pt; margin: 4pt auto 0; background: ${wave} center / contain no-repeat; }`,
      `h2 { display: table; ${SANS} font-size: 13pt; line-height: 1.6; letter-spacing: .05em; color: ${P.strong}; background: ${P.soft}; padding: 2.5pt 18pt 2.5pt 14pt; border-radius: 999pt; margin: 18pt 0 9pt; }`,
      `h2::before { display: inline-block; min-width: 1.6em; margin: 0 .5em 0 -10.5pt !important; color: #ffffff; background: ${Y.strong}; border-radius: 999pt; text-align: center; line-height: 1.6em; letter-spacing: 0; }`,
      `h2 .chalklee-heading-number { display: inline-block; min-width: 1.6em; margin: 0 .5em 0 -10.5pt; color: #ffffff; background: ${Y.strong}; border-radius: 999pt; text-align: center; line-height: 1.6em; letter-spacing: 0; }`,
      `h3 { ${SANS} font-size: 11.5pt; line-height: 1.5; color: ${P.strong}; padding-left: 12pt; background: ${picture(12, 12, dot(6, 6, 6, Y.strong))} left center / 6pt 6pt no-repeat; margin: 12pt 0 5pt; }`,
      `h4 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${Y.strong}; margin: 8pt 0 3pt; }`
    ].join("\n")) },
    page: { printBackground: true, marginsPt: MARGINS },
    pageDecorations: [{ place: "page", svg: page(sky(44, [88, 56, 112, 48, 76], 30, P.soft) + sky(24, [64, 96, 52, 80], 58, P.line)
      + clouds(3, [84, 52, 104, 44, 66], 30, P.line) + clouds(-7, [62, 96, 48, 78], 12, P.soft) + plane) }],
    boxStyles: boxes("box.sky", P, Y, box),
    styles: numbered("pill", P, Y),
    boxStyleRef: "box.sky",
    headerFooter: running(P.strong, "circle"),
    questionNumbering: { color: P.strong },
    tableStyle: { look: "stripes" },
    tableOfContentsStyle: { accentColor: P.strong, leader: "dots" }
  };
}

// 紫藤: flowers hanging over a page framed in two fine lines; titles trail a line of their own.
function buildWisteria(): ChalkLeeLayout {
  const P = tones("#5b4894", "#beb2de", "#f2effa", "#f9f8fd"), R = tones("#a8625c", "#dcb4ae", "#fbf0ee", "#fdf8f7");
  /** A cluster: florets in rows, fewer and smaller downwards, deepening to the buds at its tip. */
  const cluster = (x: number, y: number, length: number, width: number) => {
    const rows = Math.round(length / 4.4);
    return stroke(`M${r(x)} ${r(y)}V${r(y + length)}`, R.line, .6) + Array.from({ length: rows }, (_, row) => {
      const share = row / rows, half = width * (1 - share) ** .7 * Math.min(1, .55 + share * 3), count = half > 5.5 ? 3 : half > 2 ? 2 : 1, size = 3.3 - share * 1.9;
      return Array.from({ length: count }, (_, index) => {
        const side = count === 1 ? 0 : index / (count - 1) * 2 - 1, fill = share > .66 ? P.strong : (row + index) % 3 === 0 ? P.strong : P.line;
        return `<ellipse cx='${r(x + side * half + (row % 2 ? .8 : -.8))}' cy='${r(y + 3 + row * 4.4 + Math.abs(side) * -1.4)}' rx='${r(size)}' ry='${r(size * .78)}' fill='${fill}' transform='rotate(${r(side * 28)} ${r(x + side * half)} ${r(y + 3 + row * 4.4)})'/>`;
      }).join("");
    }).join("");
  };
  const blade = (x: number, y: number, turn: number, size: number) => `<path d='M0 0C5 -3.6 13 -3.4 20 0C13 3 5 3 0 0Z' fill='${R.line}' transform='translate(${r(x)} ${r(y)}) rotate(${turn}) scale(${size})'/>`;
  const rect = (inset: number, color: string, width: number) => `<rect x='${inset}' y='${inset}' width='${r(WIDTH - inset * 2)}' height='${r(HEIGHT - inset * 2)}' fill='none' stroke='${color}' stroke-width='${width}'/>`;
  const vine = stroke(`M${WIDTH + 4} 26C${WIDTH - 40} 4 ${WIDTH - 90} 30 ${WIDTH - 168} 14`, R.strong, 1)
    + blade(WIDTH - 156, 16, 196, .8) + blade(WIDTH - 140, 17, 150, .75) + blade(WIDTH - 104, 18, 160, .85) + blade(WIDTH - 66, 14, 205, .85) + blade(WIDTH - 40, 12, 150, .8) + blade(WIDTH - 160, 15, 164, .7)
    + cluster(WIDTH - 122, 18, 34, 7) + cluster(WIDTH - 84, 17, 44, 8) + cluster(WIDTH - 30, 15, 104, 9.5) + cluster(WIDTH - 12, 21, 66, 7.5);
  const floret = (petal: string, heart: string) => [0, 72, 144, 216, 288].map(angle => `<ellipse cx='10' cy='5.2' rx='3.6' ry='4.4' fill='${petal}' transform='rotate(${angle} 10 10)'/>`).join("") + dot(10, 10, 2.2, heart);
  const flower = picture(20, 20, floret(P.line, R.strong));
  const box = (label: string, colour: Tones, other: Tones): ChalkLeeBoxStyle => ({
    spaceBeforePt: 13, spaceAfterPt: 11, border: { style: "solid", widthPt: .75, color: colour.line }, borderRadiusPt: 3, backgroundColor: colour.faint,
    paddingPt: { top: 31, right: 17, bottom: 13, left: 17 }, frame: frame(label, colour.strong),
    css: [
      `${DECO} { inset: 2.4pt; border: .45pt solid ${other.line}; border-radius: 1.5pt; }`,
      `${LABEL} { top: 10pt; left: 17pt; right: 17pt; max-width: none; transform: none; padding: 0; background: linear-gradient(${colour.line}, ${colour.line}) center / 100% .5pt no-repeat; ${SONG} font-size: 10.5pt; letter-spacing: .1em; }`,
      `${LABEL} > span { padding-right: 9pt; background: ${colour.faint}; }`
    ].join("\n")
  });
  return {
    name: "紫藤",
    design: { css: design(P, R, [
      `h1 { ${SONG} font-size: 24pt; line-height: 1.4; letter-spacing: .14em; text-align: center; color: ${P.strong}; margin: 2pt 0 9pt; }`,
      `h1::after { content: ""; display: block; width: 150pt; height: 12pt; margin: 5pt auto 0; background: ${picture(300, 24, stroke("M0 12H128M172 12H300", P.line, 1.2) + stroke("M36 16H124M176 16H264", R.line, 1) + `<g transform='translate(138 0) scale(1.2)'>${floret(P.line, R.strong)}</g>`)} center / contain no-repeat; }`,
      `h2 { ${SONG} font-size: 14.5pt; line-height: 1.5; letter-spacing: .04em; color: ${P.strong}; background: ${flower} right center / 12pt 12pt no-repeat, linear-gradient(${P.line}, ${P.line}) left center / calc(100% - 17pt) .6pt no-repeat; margin: 18pt 0 8pt; }`,
      `h2 > .chalklee-heading-text { display: inline-block; max-width: calc(100% - 24pt); padding-right: 11pt; background: ${PAPER}; }`,
      `h2::before { display: inline-block; margin-right: 0 !important; padding-right: .5em; background: ${PAPER}; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${R.strong}; margin: 12pt 0 4pt; }`,
      `h4 { ${SANS} font-size: 10.5pt; line-height: 1.5; color: ${P.strong}; margin: 8pt 0 3pt; }`
    ].join("\n")) },
    page: { printBackground: true, marginsPt: MARGINS },
    pageDecorations: [{ place: "page", svg: page(rect(18, P.line, .9) + rect(21.5, R.line, .5) + vine) }],
    boxStyles: boxes("box.wisteria", P, R, box),
    styles: numbered("outline", P, R),
    boxStyleRef: "box.wisteria",
    headerFooter: running(P.strong, "circle"),
    questionNumbering: { color: P.strong },
    tableStyle: { look: "header" },
    tableOfContentsStyle: { accentColor: P.strong, leader: "line" }
  };
}

/** Templates with drawings of their own (精装), each in two colours, so a palette recolours it whole. */
export const CHALKLEE_ILLUSTRATED_LAYOUTS: readonly ChalkLeeLayout[] = [
  buildStarlight(), buildCeladon(), buildArtDeco(), buildBotanical(), buildSkyDream(), buildWisteria()
];
