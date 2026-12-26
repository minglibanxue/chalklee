import {
  chalkLeeCoverLook, chalkLeeDesignNumberRules, chalkLeeQuestionNumberLook, chalkLeeRunningLook, chalkLeeTocLook,
  type ChalkLeeQuestionNumbering, type ChalkLeeCover, type ChalkLeeCoverStyle, type ChalkLeeTableOfContents, type ChalkLeeTableOfContentsStyle, type ChalkLeeHeaderFooter, type ChalkLeeRunningLine, type ChalkLeeRunningLineStyle
} from "@chalklee/format";

/** 黑白清楚: keeps its look in black-and-white print. 需彩印: its colour is part of the look. 省墨: light lines. */
type PresetTag = "黑白清楚" | "需彩印" | "省墨";

/** A header or footer look shipped with the app; header and footer share them, each rule facing the body. */
export interface ChalkLeeRunningPreset {
  id: string;
  name: string;
  tags: readonly PresetTag[];
  /** Every choice written out, so a preset looks the same whatever the document's shared settings say. */
  style: Required<Pick<ChalkLeeRunningLineStyle, "fontSizePt" | "color" | "fontWeight" | "letterSpacingEm">> & Pick<ChalkLeeRunningLineStyle, "rule">;
}

const running = (id: string, name: string, tags: readonly PresetTag[], style: Partial<ChalkLeeRunningPreset["style"]>): ChalkLeeRunningPreset =>
  ({ id, name, tags, style: { fontSizePt: 9, color: "#1f2937", fontWeight: "normal", letterSpacingEm: 0, ...style } });

// Only what page-margin boxes print without backgrounds: text and borders.
export const CHALKLEE_RUNNING_PRESETS: readonly ChalkLeeRunningPreset[] = [
  running("standard", "标准", ["黑白清楚"], {}),
  running("grey", "灰字", ["省墨"], { fontSizePt: 8.5, color: "#80838d" }),
  running("hairline", "细线", ["黑白清楚"], { rule: { style: "solid", widthPt: .5, color: "#374151" } }),
  running("large", "大字", ["黑白清楚"], { fontSizePt: 10.5, color: "#111111", rule: { style: "solid", widthPt: .75, color: "#111111" } }),
  running("bold", "粗线", ["黑白清楚"], { color: "#111111", fontWeight: "bold", rule: { style: "solid", widthPt: 1.25, color: "#111111" } }),
  running("double", "双线", ["黑白清楚"], { color: "#111111", rule: { style: "double", widthPt: .5, color: "#111111" } }),
  running("between", "上下线", ["黑白清楚"], { color: "#111111", rule: { style: "solid", widthPt: .75, color: "#111111", bothSides: true } }),
  running("dashed", "虚线", ["黑白清楚"], { rule: { style: "dashed", widthPt: .6, color: "#60646c" } }),
  running("airy", "疏朗", [], { fontSizePt: 8.5, color: "#60646c", letterSpacingEm: .22, rule: { style: "dotted", widthPt: .9, color: "#8b8d98" } }),
  running("blue", "蓝线", ["需彩印"], { color: "#0d74ce", fontWeight: "bold", rule: { style: "solid", widthPt: 1, color: "#0d74ce" } }),
  running("teal", "蓝绿", ["需彩印"], { color: "#0d9b8a", fontWeight: "bold", rule: { style: "solid", widthPt: 1, color: "#12a594" } }),
  running("red", "红线", ["需彩印"], { color: "#111111", rule: { style: "solid", widthPt: 1, color: "#dc3e42" } }),
  running("dots", "圆点线", ["需彩印"], { color: "#0d74ce", rule: { style: "dotted", widthPt: 1.5, color: "#0d74ce" } }),
  running("cinnabar", "朱红双线", ["需彩印"], { color: "#8b2c2c", letterSpacingEm: .3, rule: { style: "double", widthPt: .5, color: "#8b2c2c" } })
];

export function chalkLeeRunningPresetByName(name: string) {
  return CHALKLEE_RUNNING_PRESETS.find(preset => preset.name === name.trim());
}

/** The preset a header or footer looks like, judged by how it draws rather than how it is written. */
export function chalkLeeCurrentRunningPreset(headerFooter: ChalkLeeHeaderFooter, line: ChalkLeeRunningLine | undefined) {
  const look = JSON.stringify(chalkLeeRunningLook(headerFooter, line));
  return CHALKLEE_RUNNING_PRESETS.find(preset => JSON.stringify(chalkLeeRunningLook({}, { style: preset.style })) === look) ?? null;
}

/** A cover look shipped with the app; the cover's words stay the document's own. */
export interface ChalkLeeCoverPreset {
  id: string;
  name: string;
  tags: readonly PresetTag[];
  style: ChalkLeeCoverStyle;
}

// Drawings are laid out in percentages so they fit every paper size.
const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
/** Part of a drawing in units of its own, in a corner or along an edge of any sheet without being pulled out of shape. */
const part = (at: string, size: readonly [number, number], body: string, fit = "xMidYMid meet") =>
  `<svg ${at} viewBox="0 0 ${size[0]} ${size[1]}" preserveAspectRatio="${fit}">${body}</svg>`;
const wave = (y: number, color: string, width: number) =>
  `<path d="M0 ${y}Q25 ${y - 14} 50 ${y}T100 ${y}T150 ${y}T200 ${y}T250 ${y}T300 ${y}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
/** A corner of a lattice window. */
const lattice = '<path d="M4 120V4H120M16 96V16H96M16 40H40V16M4 64H28V28H64V4" fill="none" stroke="#8b2c2c" stroke-width="2"/>';
/** Pieces of coloured paper falling down the two sides, thinning towards the middle where the words are. */
const confetti = [[40, 60, 0], [110, 34, 1], [70, 130, 2], [180, 78, 3], [30, 210, 4], [130, 190, 0], [540, 44, 2], [470, 88, 4], [566, 140, 0], [500, 176, 1], [420, 36, 3], [300, 48, 0], [358, 96, 2], [240, 30, 4], [572, 238, 3],
  [44, 640, 1], [120, 700, 3], [60, 760, 0], [170, 790, 4], [552, 620, 4], [480, 690, 0], [560, 742, 1], [430, 782, 2], [330, 806, 3], [24, 560, 2], [576, 540, 2], [446, 706, 4]].map(([x, y, kind], index) => {
  const color = ["#f76b15", "#0090ff", "#ffc53d", "#30a46c", "#e93d82"][(index * 2 + kind) % 5], turn = (index * 47) % 180;
  return kind === 0 ? `<circle cx="${x}" cy="${y}" r="8" fill="${color}"/>`
    : kind === 1 ? `<rect x="${x - 10}" y="${y - 4}" width="20" height="8" rx="2" fill="${color}" transform="rotate(${turn} ${x} ${y})"/>`
      : kind === 2 ? `<path d="M${x} ${y - 10}L${x + 10} ${y + 8}H${x - 10}Z" fill="${color}" transform="rotate(${turn} ${x} ${y})"/>`
        : kind === 3 ? `<circle cx="${x}" cy="${y}" r="8" fill="none" stroke="${color}" stroke-width="3.5"/>`
          : `<path d="M${x - 14} ${y}q7 -9 14 0t14 0" fill="none" stroke="${color}" stroke-width="3.5" stroke-linecap="round" transform="rotate(${turn} ${x} ${y})"/>`;
}).join("");
const KAITI = ["Kaiti SC", "KaiTi", "STKaiti", "serif"];

export const CHALKLEE_COVER_PRESETS: readonly ChalkLeeCoverPreset[] = [
  { id: "standard", name: "标准", tags: ["黑白清楚"], style: {} },
  { id: "left", name: "左对齐", tags: ["黑白清楚"], style: {
    align: "left", titleTop: .3, titleSizePt: 36, svg: svg('<rect y="27%" width="23%" height="3" fill="#1c2024"/>')
  } },
  { id: "frame", name: "细框", tags: ["黑白清楚"], style: {
    svg: svg('<rect x="7%" y="5%" width="86%" height="90%" fill="none" stroke="#1c2024" stroke-width="1.25"/><rect x="8%" y="5.7%" width="84%" height="88.6%" fill="none" stroke="#1c2024" stroke-width=".4"/>')
  } },
  { id: "bar", name: "题线", tags: ["黑白清楚"], style: {
    titleTop: .36, svg: svg('<rect x="45%" y="31.5%" width="10%" height="3" fill="#1c2024"/>')
  } },
  { id: "rules", name: "上下线", tags: ["黑白清楚"], style: {
    svg: svg('<line x1="10%" y1="6%" x2="90%" y2="6%" stroke="#1c2024" stroke-width="1.5"/><line x1="10%" y1="6.6%" x2="90%" y2="6.6%" stroke="#1c2024" stroke-width=".5"/><line x1="10%" y1="93.4%" x2="90%" y2="93.4%" stroke="#1c2024" stroke-width=".5"/><line x1="10%" y1="94%" x2="90%" y2="94%" stroke="#1c2024" stroke-width="1.5"/>')
  } },
  { id: "grid", name: "方格", tags: ["省墨"], style: {
    titleTop: .4, titleSizePt: 34,
    svg: svg('<defs><pattern id="cover-grid" width="17" height="17" patternUnits="userSpaceOnUse"><path d="M17 0H0V17" fill="none" stroke="#b9bbc6" stroke-width=".5"/></pattern></defs><rect width="100%" height="33%" fill="url(#cover-grid)"/><rect y="33%" width="100%" height="1.5" fill="#1c2024"/>')
  } },
  { id: "plate", name: "标牌", tags: ["黑白清楚"], style: {
    titleTop: .32, svg: svg('<rect x="14%" y="26%" width="72%" height="23%" rx="6" fill="none" stroke="#1c2024" stroke-width="1.75"/><rect x="15.2%" y="26.9%" width="69.6%" height="21.2%" rx="3" fill="none" stroke="#1c2024" stroke-width=".5"/>')
  } },
  { id: "lattice", name: "窗格", tags: ["黑白清楚"], style: {
    titleColor: "#641723", color: "#7a4b3a", titleSizePt: 34, fontFamilies: KAITI,
    svg: svg('<rect x="6%" y="4.2%" width="88%" height="91.6%" fill="none" stroke="#8b2c2c" stroke-width=".75"/>'
      + part('x="6%" y="4.2%" width="18%" height="18%"', [124, 124], lattice, "xMinYMin meet")
      + part('x="76%" y="4.2%" width="18%" height="18%"', [124, 124], `<g transform="translate(124 0) scale(-1 1)">${lattice}</g>`, "xMaxYMin meet")
      + part('x="6%" y="77.8%" width="18%" height="18%"', [124, 124], `<g transform="translate(0 124) scale(1 -1)">${lattice}</g>`, "xMinYMax meet")
      + part('x="76%" y="77.8%" width="18%" height="18%"', [124, 124], `<g transform="translate(124 124) scale(-1 -1)">${lattice}</g>`, "xMaxYMax meet"))
  } },
  { id: "axes", name: "坐标", tags: ["省墨"], style: {
    titleTop: .2, titleColor: "#113264", color: "#60646c",
    svg: svg('<defs><pattern id="cover-axes" width="18" height="18" patternUnits="userSpaceOnUse"><path d="M18 0H0V18" fill="none" stroke="#e1f0ff" stroke-width=".75"/></pattern></defs><rect width="100%" height="100%" fill="url(#cover-axes)"/>'
      + part('x="12%" y="40%" width="76%" height="40%"', [400, 300], '<g fill="none" stroke="#0d74ce" stroke-width="1.5"><path d="M10 220H390M200 292V8"/><path d="M382 215L392 220L382 225M195 16L200 6L205 16" stroke-linejoin="round"/></g>'
        // A parabola and its tangent at one point.
        + '<path d="M90 30Q200 410 310 30" fill="none" stroke="#113264" stroke-width="2.5"/><path d="M215 241.6L335 34.3" stroke="#f76b15" stroke-width="2"/>'
        + '<circle cx="255" cy="172.5" r="4.5" fill="#f76b15"/>'))
  } },
  { id: "blue", name: "浅蓝", tags: ["需彩印"], style: {
    titleColor: "#113264", color: "#0d74ce",
    svg: svg('<rect width="100%" height="100%" fill="#e6f4fe"/><circle cx="100%" cy="100%" r="62%" fill="#d5efff"/><circle cx="100%" cy="100%" r="46%" fill="#c2e5ff"/><circle cx="100%" cy="100%" r="30%" fill="#acd8fc"/>')
  } },
  { id: "band", name: "横带", tags: ["需彩印"], style: {
    titleTop: .335, titleColor: "#1f2d5c", color: "#3a5bc7",
    svg: svg('<rect y="28%" width="100%" height="22%" fill="#edf2fe"/><rect y="28%" width="100%" height="4" fill="#3a5bc7"/><rect y="50%" width="100%" height="1" fill="#3a5bc7"/>')
  } },
  { id: "side", name: "侧带", tags: ["需彩印"], style: {
    align: "left", titleTop: .3, titleSizePt: 36, titleColor: "#0d3d38", color: "#008573",
    svg: svg('<rect width="5.5%" height="100%" fill="#008573"/><rect x="5.5%" width="1.25%" height="100%" fill="#83cdc1"/>')
  } },
  { id: "folds", name: "折角", tags: ["需彩印"], style: {
    titleColor: "#582d1d", color: "#cc4e00",
    svg: svg(part('x="40%" y="0" width="60%" height="34%"', [100, 80], '<path d="M100 0V80L0 0Z" fill="#ffefd6"/><path d="M100 0V54L32 0Z" fill="#ffd19a"/><path d="M100 0V28L65 0Z" fill="#f76b15"/>', "none")
      + part('x="0" y="74%" width="46%" height="26%"', [100, 80], '<path d="M0 80V0L100 80Z" fill="#ffefd6"/><path d="M0 80V30L62 80Z" fill="#ffd19a"/><path d="M0 80V58L27 80Z" fill="#f76b15"/>', "none"))
  } },
  { id: "waves", name: "水纹", tags: ["需彩印"], style: {
    titleColor: "#0d3c48", color: "#107d98",
    svg: svg('<rect width="100%" height="14%" fill="#def7f9"/>' + part('x="0" y="8%" width="100%" height="14%"', [300, 60], `<path d="M0 26Q25 12 50 26T100 26T150 26T200 26T250 26T300 26V0H0Z" fill="#def7f9"/>${[[26, "#107d98", 1], [33, "#3db9cf", .8], [40, "#7dcedc", .7], [47, "#9ddde7", .6]].map(([y, color, width]) => wave(y as number, color as string, width as number)).join("")}`, "none")
      + part('x="0" y="93%" width="100%" height="7%"', [300, 30], [[10, "#9ddde7", .6], [18, "#3db9cf", .8], [26, "#107d98", 1]].map(([y, color, width]) => wave(y as number, color as string, width as number)).join(""), "none"))
  } },
  { id: "confetti", name: "彩纸", tags: ["需彩印"], style: {
    titleColor: "#1c2024", color: "#60646c", titleSizePt: 34, svg: svg(part('width="100%" height="100%"', [595, 842], confetti, "xMidYMid slice"))
  } },
  { id: "dark", name: "深色", tags: ["需彩印"], style: {
    titleColor: "#ffffff", color: "#c2e5ff",
    svg: svg('<rect width="100%" height="100%" fill="#113264"/><g fill="none" stroke="#5eb1ef"><circle cx="100%" cy="0" r="24%" stroke-width="1" stroke-opacity=".55"/><circle cx="100%" cy="0" r="32%" stroke-width=".75" stroke-opacity=".4"/><circle cx="100%" cy="0" r="40%" stroke-width=".75" stroke-opacity=".25"/></g><rect x="45%" y="30.5%" width="10%" height="3" fill="#5eb1ef"/><line x1="10%" y1="78%" x2="90%" y2="78%" stroke="#5eb1ef" stroke-width=".75"/>')
  } }
];

export function chalkLeeCoverPresetByName(name: string) {
  return CHALKLEE_COVER_PRESETS.find(preset => preset.name === name.trim());
}

const coverLook = (style: ChalkLeeCoverStyle | undefined) => JSON.stringify({ ...chalkLeeCoverLook(style), svg: style?.svg ?? null });

export function chalkLeeCurrentCoverPreset(cover: ChalkLeeCover | null | undefined) {
  if (!cover) return null;
  const look = coverLook(cover.style);
  return CHALKLEE_COVER_PRESETS.find(preset => coverLook(preset.style) === look) ?? null;
}

export interface ChalkLeeTocPreset {
  id: string;
  name: string;
  tags: readonly PresetTag[];
  style: ChalkLeeTableOfContentsStyle;
}

export const CHALKLEE_TOC_PRESETS: readonly ChalkLeeTocPreset[] = [
  { id: "standard", name: "标准", tags: ["黑白清楚"], style: {} },
  { id: "line", name: "细线", tags: ["黑白清楚"], style: { leader: "line" } },
  { id: "plain", name: "无引线", tags: ["省墨"], style: { leader: "none" } },
  { id: "left", name: "左对齐", tags: ["黑白清楚"], style: { titleAlign: "left", leader: "line" } },
  { id: "light", name: "清淡", tags: ["省墨"], style: { firstLevelBold: false, color: "#60646c", accentColor: "#1c2024" } },
  { id: "kaiti", name: "楷体", tags: ["黑白清楚"], style: { accentColor: "#641723", fontFamilies: KAITI } },
  { id: "blue", name: "蓝色", tags: ["需彩印"], style: { accentColor: "#0d74ce" } },
  { id: "navy", name: "深蓝左齐", tags: ["需彩印"], style: { titleAlign: "left", leader: "none", color: "#60646c", accentColor: "#113264" } },
  { id: "orange", name: "橙色", tags: ["需彩印"], style: { leader: "line", accentColor: "#cc4e00" } }
];

export function chalkLeeTocPresetByName(name: string) {
  return CHALKLEE_TOC_PRESETS.find(preset => preset.name === name.trim());
}

const tocLook = (style: ChalkLeeTableOfContentsStyle | undefined) => JSON.stringify(chalkLeeTocLook(style));

export function chalkLeeCurrentTocPreset(toc: ChalkLeeTableOfContents | null | undefined) {
  if (!toc) return null;
  const look = tocLook(toc.style);
  return CHALKLEE_TOC_PRESETS.find(preset => tocLook(preset.style) === look) ?? null;
}

/** Question numbers shipped with the app, for the whole document; each pairs a question number with a subquestion one. */
export interface ChalkLeeQuestionNumberingPreset {
  id: string;
  name: string;
  tags: readonly PresetTag[];
  numbering: ChalkLeeQuestionNumbering;
}

export const CHALKLEE_QUESTION_NUMBERING_PRESETS: readonly ChalkLeeQuestionNumberingPreset[] = [
  { id: "standard", name: "标准", tags: ["黑白清楚"], numbering: {} },
  { id: "regular", name: "常规", tags: ["黑白清楚"], numbering: { fontWeight: "normal" } },
  { id: "comma", name: "顿号", tags: ["黑白清楚"], numbering: { style: "comma" } },
  { id: "paren", name: "括号", tags: ["黑白清楚"], numbering: { style: "paren", subStyle: "circle" } },
  { id: "circle", name: "圆圈", tags: ["黑白清楚"], numbering: { style: "circle", fontWeight: "normal" } },
  { id: "frame", name: "方框", tags: ["黑白清楚"], numbering: { style: "plain", frame: true } },
  { id: "blue", name: "蓝色", tags: ["需彩印"], numbering: { color: "#0d74ce" } },
  { id: "blue-circle", name: "蓝圈", tags: ["需彩印"], numbering: { style: "circle", color: "#0d74ce" } },
  { id: "blue-frame", name: "蓝框", tags: ["需彩印"], numbering: { style: "plain", frame: true, color: "#0d74ce" } }
];

export function chalkLeeQuestionNumberingPresetByName(name: string) {
  return CHALKLEE_QUESTION_NUMBERING_PRESETS.find(preset => preset.name === name.trim());
}

/** How the questions' own numbers are drawn; 小题号 is a choice of its own, whichever preset these are in. */
const numberingLook = (numbering: ChalkLeeQuestionNumbering | undefined) => JSON.stringify({ ...chalkLeeQuestionNumberLook(numbering), subStyle: undefined });

/**
 * A preset's numbering for a document numbered as `current`: the subquestions stay as the teacher set them, those the
 * preset in use brought going with it.
 */
export function chalkLeeQuestionNumberingWithPreset(preset: ChalkLeeQuestionNumberingPreset, current: ChalkLeeQuestionNumbering | undefined, css?: string): ChalkLeeQuestionNumbering {
  const { subStyle } = chalkLeeQuestionNumberLook(current), brought = chalkLeeQuestionNumberLook(chalkLeeCurrentQuestionNumberingPreset(current, css)?.numbering).subStyle;
  // The numbers' column and where subquestions start are the paper's, not a look's.
  const { slotPt, subIndent, subFontWeight, subColor } = current ?? {};
  return { ...preset.numbering, ...subStyle === brought ? {} : { subStyle }, ...slotPt !== undefined ? { slotPt } : {}, ...subIndent ? { subIndent } : {}, ...subFontWeight ? { subFontWeight } : {}, ...subColor ? { subColor } : {} };
}

/** The preset the numbers look like, judged by how they are drawn rather than how the setting is written. */
export function chalkLeeCurrentQuestionNumberingPreset(numbering: ChalkLeeQuestionNumbering | null | undefined, css?: string) {
  // Numbers ChalkLee AI decorated with the --design-number-* variables are none of the presets.
  if (css?.includes("--design-number-") && chalkLeeDesignNumberRules(css, 1).own) return null;
  const look = numberingLook(numbering ?? undefined);
  return CHALKLEE_QUESTION_NUMBERING_PRESETS.find(preset => numberingLook(preset.numbering) === look) ?? null;
}
