import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeBoxFrame, type ChalkLeeBoxStyle, type ChalkLeeCategoryNumbering, type ChalkLeeHeaderFooter, type ChalkLeePageAppearance, type ChalkLeePageNumberStyle, type ChalkLeeQuestionNumbering, type ChalkLeeRunningLineStyle, type ChalkLeeSpacing, type ChalkLeeStyleTable } from "@chalklee/format";
import { chalkLeeDecorationPresetDrawn } from "./decorationPresets";
import { CHALKLEE_HEADING_PRESETS, chalkLeeSlantedStrokes } from "./headingPresets";
import { CHALKLEE_ILLUSTRATED_LAYOUTS } from "./illustratedLayouts";
import type { ChalkLeeLayout } from "./layouts";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeDesignWithSolutionPreset } from "./solutionPresets";

/**
 * The plain look, first among the built-in templates: no colours, boxes or header, the page count in the footer. It
 * is the absence of a template, so it is called 无 and a document in it keeps no template name; until 2026-12-05 it
 * was 标准, a name teachers took for a template of its own, or the default one.
 */
export const CHALKLEE_NO_LAYOUT = "无";

/** Five curated built-in template categories, all concise two-character labels. */
export const CHALKLEE_BUILTIN_LAYOUT_GROUPS = ["简约", "现代", "精装", "奇偶", "双栏"] as const;
export type ChalkLeeBuiltinLayoutGroup = (typeof CHALKLEE_BUILTIN_LAYOUT_GROUPS)[number];

/**
 * Legacy and retired built-in template names mapped to their current equivalents so existing documents resolve cleanly.
 */
const RENAMED: Readonly<Record<string, string>> = {
  黑白线框: "线框",
  蓝绿: "简线",
  深蓝: "色带",
  橙色: "胶囊",
  清新绿: "森屿",
  天蓝: "胶囊",
  紫色: "页签",
  标签: "胶囊",
  清新: "森屿",
  书卷: "青绿",
  匾额: "浮金",
  梯形: "斜标",
  描边: "紫藤",
  童趣: "晴空",
  紧凑: "双栏"
};
export const chalkLeeLayoutNameNow = (name: string): string => RENAMED[name] ?? name;
/**
 * Names a teacher's own template cannot take: 标准 is still what documents that took the plain look before call it, and
 * the names the built-in templates had.
 */
export const CHALKLEE_RESERVED_LAYOUT_NAMES: readonly string[] = [CHALKLEE_NO_LAYOUT, "标准"];
export const CHALKLEE_FORMER_LAYOUT_NAMES: readonly string[] = Object.keys(RENAMED);

// Box style CSS selectors: the box itself, its title and the decoration layer over it.
const BOX = "[data-chalklee-box]";
const LABEL = `${BOX} > [data-chalklee-frame-label]`;
const DECO = `${BOX} > [data-chalklee-frame-decoration]`;
const HEI = `font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; font-weight: 700;`;
const KAI = `font-family: "LXGW WenKai Lite", "Kaiti SC", "KaiTi", "STKaiti", serif;`;
/** Kaiti analysis text on lecture handouts, crisp and distinct from the serif stem. */
const KAI_ANALYSIS = `[data-chalklee-region="analysis"] { ${KAI} font-size: .96em; }`;
/** Under a title at the left edge, what goes with it is there too. */
const LEFT_TITLE = `[data-role="subtitle"], [data-role="byline"] { text-align: left; }`;
const pad = (top: number, right: number, bottom: number, left: number) => ({ top, right, bottom, left });
const solid = (color: string, widthPt = .65, style: "solid" | "dashed" | "dotted" = "solid") => ({ style, widthPt, color });
const frame = (accentColor: string, label = "", extra: Partial<ChalkLeeBoxFrame> = {}): ChalkLeeBoxFrame =>
  ({ label, design: "line", labelPosition: "top-left", labelStyle: "plain", accentColor, ...extra });
/** A title set cleanly inside the box's top-left corner rather than straddling its top edge. */
const insideLabel = (top: string, left: string, extra = "") =>
  `${LABEL} { top: ${top}; left: ${left}; transform: none; padding: 0; background: transparent; ${extra} }`;
const box = (style: ChalkLeeBoxStyle): ChalkLeeBoxStyle => ({ spaceBeforePt: 13, spaceAfterPt: 11, ...style });
/** A frame for a question (例题, 变式训练): kept whole on a page, close under the answer, which has room of its own. */
const framed = (style: ChalkLeeBoxStyle): ChalkLeeBoxStyle => ({ breakInside: "avoid", ...style, spaceBeforePt: 10, spaceAfterPt: 7, ...(style.paddingPt ? { paddingPt: { ...style.paddingPt, bottom: 7 } } : {}) });

const headings = (id: string) => {
  const preset = CHALKLEE_HEADING_PRESETS.find(item => item.id === id)!;
  return preset.css ? `/* chalklee-headings: ${preset.id} */\n${preset.css}\n/* end chalklee-headings */` : "";
};
const solutions = (id: string) => chalkLeeDesignWithSolutionPreset("", CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === id)!);
/** Colours headings and boxes share, the heading look, and the touches every handout layout has. */
const design = (
  palette: { primary: string; secondary: string; soft: string },
  headingId: string,
  { lineHeight, extra = "", after = "", solutions: solutionId, kaitiAnalysis = false }: { lineHeight?: number; extra?: string; after?: string; solutions?: string; kaitiAnalysis?: boolean } = {}
) => [
  `:root { --design-primary: ${palette.primary}; --design-secondary: ${palette.secondary}; --design-soft: ${palette.soft};${lineHeight ? ` line-height: ${lineHeight} !important;` : ""} }`,
  `[data-role="subtitle"] { text-align: center; color: #4b5563; letter-spacing: .08em; margin-bottom: 4pt; }`,
  `[data-role="byline"] { text-align: center; color: #6b7280; font-size: 9.5pt; margin-bottom: 8pt; }`,
  `${BOX} strong { color: var(--chalklee-frame-accent, ${palette.primary}); }`,
  kaitiAnalysis ? KAI_ANALYSIS : "",
  extra,
  headings(headingId),
  solutionId ? solutions(solutionId) : "",
  after
].filter(Boolean).join("\n");

/**
 * The section the page is in at the head, the document's name at the foot beside the page number: the first page
 * does not say its title twice, and a loose sheet still tells where it is from.
 */
const running = (style: ChalkLeeRunningLineStyle, badge: ChalkLeePageNumberStyle["look"]): ChalkLeeHeaderFooter => ({
  header: { left: "{section}", style },
  footer: { left: "{title}", right: "{page}", style: { fontSizePt: 8.5, ...(style.color ? { color: style.color, pageNumber: { look: badge, color: style.color } } : { pageNumber: { look: badge } }) } }
});

/*
 * Frames, one for each template that has a shape of its own: the frame takes up what its headings are drawn with, and
 * says it once. A ground is flat, never a gradient or a shadow: those break where a box goes on to the next page, and
 * print as grey blocks.
 */
const LABEL_WORDS = `${LABEL} *`;

/** Between two rules, open at the sides: the drawing is all lines. */
const lineCard = (accent: string, line: string, label: string) => box({
  paddingPt: pad(25, 2, 9, 2), frame: frame(accent, label),
  css: `${BOX} { border-top: 1pt solid ${accent}; border-bottom: .5pt solid ${line}; } ${insideLabel("6pt", "2pt", `${HEI} font-size: 9.5pt; letter-spacing: .06em;`)}`
});

/** A round-cornered card with its title on a capsule across the top edge. */
const capsuleCard = (accent: string, line: string, tint: string, label: string) => box({
  border: solid(line, .65), borderRadiusPt: 9, backgroundColor: tint, paddingPt: pad(17, 15, 11, 15), spaceBeforePt: 16,
  frame: frame(accent, label, { labelStyle: "filled" }),
  css: `${LABEL} { left: 14pt; padding: 1.5pt 11pt; border-radius: 999pt; } ${LABEL_WORDS} { font-size: 9pt !important; letter-spacing: .08em !important; }`
});

/** A square-cornered cell, its title on a square block set into the corner. */
const squareCard = (accent: string, line: string, tint: string, label: string) => box({
  border: solid(line, .65), backgroundColor: tint, paddingPt: pad(26, 14, 11, 14), frame: frame(accent, label, { labelStyle: "filled" }),
  css: `${LABEL} { top: -.65pt; left: -.65pt; transform: none; padding: 1.75pt 10pt; border-radius: 0; } ${LABEL_WORDS} { font-size: 9pt !important; letter-spacing: .06em !important; }`
});

/** A panel under a pale band that holds its title, as the sections' bands. */
const bandCard = (accent: string, line: string, soft: string, label: string) => box({
  border: solid(line, .65), paddingPt: pad(28, 14, 11, 14), frame: frame(accent, label),
  css: `${LABEL} { top: 0; left: 0; right: 0; max-width: none; transform: none; padding: 2.75pt 14pt; background: ${soft}; ${HEI} font-size: 9.5pt; letter-spacing: .06em; }`
});

/** Under a rule its title hangs from as an index tab. */
const tabCard = (accent: string, tint: string, label: string) => box({
  backgroundColor: tint, paddingPt: pad(26, 14, 11, 14), frame: frame(accent, label, { labelStyle: "filled" }),
  css: `${BOX} { border-top: 1.25pt solid ${accent}; } ${LABEL} { top: 0; left: 12pt; transform: none; padding: 1.5pt 12pt 2pt; border-radius: 0 0 5pt 5pt; } ${LABEL_WORDS} { font-size: 9pt !important; letter-spacing: .06em !important; }`
});

/** A pale ground with a short heavy rule at its top left corner, as over the title. */
const swissCard = (accent: string, tint: string, label: string) => box({
  backgroundColor: tint, paddingPt: pad(27, 15, 11, 15), frame: frame(accent, label),
  css: `${DECO} { inset: 0; background: linear-gradient(${accent}, ${accent}) left top / 30pt 1.75pt no-repeat; } ${insideLabel("8.5pt", "15pt", `${HEI} font-size: 9.5pt; letter-spacing: .05em;`)}`
});

/** A plain pale card for narrow columns, its title a line of its own. */
const paleCard = (accent: string, tint: string, label: string) => box({
  backgroundColor: tint, borderRadiusPt: 3, paddingPt: pad(20, 9, 7, 9), spaceBeforePt: 9, spaceAfterPt: 8, frame: frame(accent, label),
  css: insideLabel("5pt", "9pt", `${HEI} font-size: 9pt; letter-spacing: .05em;`)
});

const marked = (color: string) => `color-mix(in srgb, ${color} 20%, #ffffff)`;
/** A note on a pale ground, its title gone over with a highlighter. */
const markerCard = (accent: string, tint: string, label: string) => box({
  backgroundColor: tint, borderRadiusPt: 2, paddingPt: pad(27, 14, 11, 14), frame: frame(accent, label),
  css: `${insideLabel("8pt", "13pt", `${HEI} font-size: 9.5pt; letter-spacing: .05em;`)} ${LABEL} > span { padding: 0 4pt 0 2pt; background: linear-gradient(rgba(255, 255, 255, 0) 58%, ${marked(accent)} 58%, ${marked(accent)} 92%, rgba(255, 255, 255, 0) 92%); }`
});

/** Between double rules, as a page's head, with two strokes on the slant before its title. */
const stripeCard = (accent: string, line: string, tint: string, label: string) => box({
  backgroundColor: tint, paddingPt: pad(26, 14, 11, 14), frame: frame(accent, label),
  css: `${BOX} { border-top: 2.25pt double ${accent}; border-bottom: .65pt solid ${line}; } ${insideLabel("7.5pt", "14pt", `${HEI} font-size: 9.5pt; letter-spacing: .05em;`)}`
    + ` ${LABEL} { padding-left: 14pt; } ${LABEL}::before { ${chalkLeeSlantedStrokes(accent, line, 7, 2.2, 1.8)} left: 0; top: 50%; margin-top: -3.5pt; }`
});

/** Academic corner-bracket card: fine dashed border, razor-sharp 1pt L-corners, sleek angled flag title. */
const corners = (color: string) => ["left top", "right top", "left bottom", "right bottom"]
  .flatMap(at => [`linear-gradient(${color}, ${color}) ${at} / 10pt 1.25pt no-repeat`, `linear-gradient(${color}, ${color}) ${at} / 1.25pt 10pt no-repeat`]).join(", ");
const cornerCard = (accent: string, line: string, tint: string, label: string) => box({
  border: solid(line, .6, "dashed"), backgroundColor: tint, paddingPt: pad(16, 15, 11, 15), spaceBeforePt: 16, frame: frame(accent, label, { labelStyle: "filled" }),
  css: `${DECO} { inset: -1pt; background: ${corners(accent)}; } ${LABEL} { left: 13pt; padding: 1.5pt 13pt 1.5pt 8pt; border-radius: 0; letter-spacing: .06em; clip-path: polygon(0 0, 100% 0, calc(100% - 6pt) 100%, 0 100%); } ${LABEL} * { font-size: 9pt !important; }`
});

/** Clean editorial horizontal rules box: top-heavy + bottom-fine hairlines, open sides. */
const rulesBox = (color: string, label: string) => box({
  paddingPt: pad(23, 3, 10, 3), frame: frame(color, label),
  css: `${BOX} { border-top: 1.25pt solid ${color}; border-bottom: .5pt solid ${color}; } ${insideLabel("5pt", "3pt", `${HEI} font-size: 9.5pt; letter-spacing: .08em;`)}`
});

/** Monochrome editorial card for exams and print-first handouts. */
const ink = "#1e2227", inkSoft = "#5a616d", inkLine = "#bec2ca", inkWash = "#f2f2f4", inkFaint = "#f9f9fa";
const examBox = (label: string, extra: Partial<ChalkLeeBoxStyle> = {}) => box({
  border: solid(ink, .65), borderRadiusPt: 2, paddingPt: pad(13, 14, 9, 14), spaceBeforePt: 12, spaceAfterPt: 10,
  frame: frame(ink, label), css: `${LABEL} { ${HEI} font-size: 9.5pt; letter-spacing: .06em; }`, ...extra
});
const plainBox = (label: string, extra: Partial<ChalkLeeBoxStyle> = {}) => box({
  border: solid(ink, .65), borderRadiusPt: 3, paddingPt: pad(14, 14, 10, 14),
  frame: frame(ink, label), css: `${LABEL} { ${HEI} font-size: 9.5pt; letter-spacing: .05em; }`, ...extra
});
const quietBox = (label: string) => box({
  backgroundColor: "#f7f7f8", borderRadiusPt: 3, paddingPt: pad(27, 17, 12, 17), frame: frame(inkSoft, label),
  css: insideLabel("9pt", "17pt", `${HEI} font-weight: 600; font-size: 9pt; letter-spacing: .14em;`)
});
const slimBox = (label: string) => box({
  backgroundColor: inkFaint, paddingPt: pad(19, 6, 6, 6), spaceBeforePt: 8, spaceAfterPt: 8, frame: frame(ink, label),
  css: `${BOX} { border-top: .75pt solid ${ink}; border-bottom: .5pt solid ${ink}; } ${insideLabel("4pt", "6pt", `${HEI} font-size: 9pt;`)}`
});
const tightBox = (label: string, widthPt = .5) => box({
  border: solid(ink, widthPt), paddingPt: pad(9, 9, 5, 9), spaceBeforePt: 9, spaceAfterPt: 6,
  frame: frame(ink, label), css: `${LABEL} { ${HEI} font-size: 9pt; padding-inline: 4pt; }`
});

// Editorial colour tokens, aligned with CHALKLEE_PALETTES in palettes.ts.
const sky = "#1b6ec2", skyLine = "#9cc5ec", skySoft = "#ecf4fc", skyFaint = "#f6fafe";
const teal = "#157c7c", tealLine = "#96cbcb", tealSoft = "#e9f6f6", tealFaint = "#f5fbfb";
const navy = "#1d3557", navyLine = "#a0b6d4", navySoft = "#edf1f7", navyFaint = "#f6f8fb";
const navyMid = "#2d64a8", navyMidLine = "#a4c2e5";
const ember = "#c46522", emberLine = "#e5b996", emberFaint = "#fef9f5";
const orange = "#d96226", orangeLine = "#ebbda2", orangeSoft = "#fcf1ea", orangeFaint = "#fef8f5";
const pine = "#1c7a74", pineLine = "#98cbc7", pineSoft = "#eaf5f4", pineFaint = "#f5fbfa";
const indigo = "#3250a0", indigoLine = "#adbce3", indigoSoft = "#eef1fa", indigoFaint = "#f7f8fd";
const plum = "#9c406c", plumFaint = "#fdf7fa";
const rose = "#bf2664", roseLine = "#e6a6c0", roseSoft = "#fceef4", roseFaint = "#fef7fa";
const twilight = "#69468c", twilightLine = "#c3b0d7", twilightSoft = "#f3eff8", twilightFaint = "#faf8fc";
const lake = "#1480a0", lakeLine = "#99cddb", lakeSoft = "#eaf6f9", lakeFaint = "#f5fbfc";
const emberSoft = "#fdf2e8";
const warnRed = "#c43038", warnRedLine = "#e8a8ab", warnRedFaint = "#fef7f7";
const warnOrg = "#cf5e22", warnOrgLine = "#eab99d", warnOrgSoft = "#fcefe6", warnOrgFaint = "#fef8f5";
const warnAmb = "#b06e14", warnAmbLine = "#e3c590", warnAmbFaint = "#fdfbf5";

type DecoPalette = { primary: { strong: string; line: string; soft: string; faint: string }; secondary: { strong: string; line: string; soft: string; faint: string } };
const FACING_PALETTES: Record<"orange" | "lake" | "rose", DecoPalette> = {
  orange: { primary: { strong: orange, line: orangeLine, soft: orangeSoft, faint: orangeFaint }, secondary: { strong: pine, line: pineLine, soft: pineSoft, faint: pineFaint } },
  lake: { primary: { strong: lake, line: lakeLine, soft: lakeSoft, faint: lakeFaint }, secondary: { strong: ember, line: emberLine, soft: emberSoft, faint: emberFaint } },
  rose: { primary: { strong: rose, line: roseLine, soft: roseSoft, faint: roseFaint }, secondary: { strong: twilight, line: twilightLine, soft: twilightSoft, faint: twilightFaint } }
};
const facingPage = (marginsPt: ChalkLeeSpacing): ChalkLeePageAppearance => ({ ...CHALKLEE_STANDARD_APPEARANCE.page, marginsPt, differentOddEven: true });
const facingDeco = (marginsPt: ChalkLeeSpacing, paletteId: keyof typeof FACING_PALETTES, presetId: string) =>
  chalkLeeDecorationPresetDrawn(facingPage(marginsPt), presetId, FACING_PALETTES[paletteId])!;

const numbers = (color: string, extra: ChalkLeeQuestionNumbering = {}): ChalkLeeQuestionNumbering => ({ color, ...extra });
/** How a template draws the numbers of 例 (二类) and 练习 (三类). */
const classNumbers = (example: ChalkLeeCategoryNumbering, practice: ChalkLeeCategoryNumbering): ChalkLeeStyleTable =>
  ({ version: 1, paragraphs: {}, categories: { 2: example, 3: practice } });

type GroupedLayout = { group: ChalkLeeBuiltinLayoutGroup; layout: ChalkLeeLayout };
const entry = (group: ChalkLeeBuiltinLayoutGroup, layout: ChalkLeeLayout): GroupedLayout => ({ group, layout });

const GRID_MARGINS = { top: 48, right: 116, bottom: 54, left: 60 };
const NOTE_MARGINS = { top: 54, right: 132, bottom: 56, left: 62 };
const TAB_MARGINS = { top: 68, right: 64, bottom: 58, left: 72 };

/**
 * Shipped with the app and organised into five two-character categories:
 * 简约 (print-first monochrome), 现代 (clean editorial handouts), 精装 (richly illustrated collector editions),
 * 奇偶 (facing-page book layouts with mirrored margins & outer functional columns), and 双栏 (two-column layouts).
 */
const GROUPED_LAYOUTS: readonly GroupedLayout[] = [
  // ---- 简约 ----
  entry("简约", { name: CHALKLEE_NO_LAYOUT }),
  entry("简约", {
    // Authoritative formal exam paper: deep carbon ink, clean sans-serif hierarchy, disciplined spacing.
    name: "端正",
    design: { css: design({ primary: ink, secondary: inkSoft, soft: inkWash }, "exam", { solutions: "mono", extra: `${BOX} strong { color: inherit; }` }) },
    boxStyles: {
      "box.exam": examBox(""),
      "box.goal": examBox("学习目标"),
      "box.knowledge": examBox("知识要点"),
      "box.note": examBox("注意事项", { border: solid(ink, 1) }),
      "box.method": examBox("方法总结", { border: solid(ink, .65, "dashed") })
    },
    styles: classNumbers({ numberLook: "duo" }, { numberLook: "duo", color: inkSoft }),
    boxStyleRef: "box.exam",
    headerFooter: { footer: { center: "第 {page} 页（共 {pages} 页）", style: { fontSizePt: 9, color: ink } } },
    questionNumbering: numbers(ink),
    tableStyle: { look: "threeLine" }
  }),
  entry("简约", {
    // Black-and-white print benchmark: crisp typographic double rules, fine frames, framed example & practice boxes.
    name: "线框",
    design: { css: design({ primary: ink, secondary: inkSoft, soft: inkWash }, "double", { solutions: "mono", extra: `${BOX} strong { color: inherit; }` }) },
    boxStyles: {
      "box.plain": plainBox(""),
      "box.goal": plainBox("学习目标"),
      "box.knowledge": plainBox("知识要点"),
      "box.note": plainBox("注意", { border: solid(ink, .65, "dashed") }),
      "box.method": rulesBox(ink, "方法总结"),
      "box.example": framed({ border: solid(ink, .65), borderRadiusPt: 3, paddingPt: pad(14, 14, 9, 14), frame: frame(ink, "例题") }),
      "box.practice": framed({ border: solid(ink, .65, "dashed"), borderRadiusPt: 3, paddingPt: pad(14, 14, 9, 14), frame: frame(ink, "变式训练") })
    },
    boxStyleRef: "box.plain",
    headerFooter: { header: { left: "{section}", right: "第 {page} 页", rule: true, style: { fontSizePt: 8.5, color: ink, rule: { style: "solid", widthPt: .5, color: ink } } }, footer: { center: "{title}", style: { fontSizePt: 8.5, color: inkSoft } }, color: ink },
    questionNumbering: numbers(ink),
    tableStyle: { look: "threeLine", ruled: true }
  }),
  entry("简约", {
    // Minimalist academic monochrome: airy centred typography, whisper-grey borderless cards, three-line tables.
    name: "素雅",
    design: { css: design({ primary: inkSoft, secondary: "#7c8390", soft: inkWash }, "centered", { solutions: "grey", extra: `${BOX} strong { color: inherit; }` }) },
    page: { printBackground: true },
    boxStyles: {
      "box.quiet": quietBox(""),
      "box.goal": quietBox("学习目标"),
      "box.knowledge": quietBox("知识要点"),
      "box.note": box({ border: solid(inkLine, .65, "dashed"), borderRadiusPt: 4, backgroundColor: inkFaint, paddingPt: pad(25, 16, 11, 16), frame: frame(inkSoft, "注意"), css: insideLabel("8pt", "16pt", `${HEI} font-size: 9.5pt; letter-spacing: .08em;`) }),
      "box.method": rulesBox(inkSoft, "方法总结")
    },
    styles: classNumbers({ numberLook: "filled", color: inkSoft }, { numberLook: "outline", color: inkSoft }),
    boxStyleRef: "box.quiet",
    headerFooter: { header: { center: "{section}", style: { fontSizePt: 8.5, color: "#6b7280", letterSpacingEm: .22 } }, footer: { center: "{title}　{page}", style: { fontSizePt: 8.5, color: "#6b7280", letterSpacingEm: .1 } } },
    questionNumbering: numbers(ink),
    tableStyle: { look: "threeLine" }
  }),
  entry("简约", {
    // Weekly homework / quiz sheet: refined 班级/姓名/学号/得分 header band, crisp monochrome rules.
    name: "作业单",
    design: { css: design({ primary: ink, secondary: inkSoft, soft: inkWash }, "exam", { solutions: "mono", extra: `${BOX} strong { color: inherit; }` }) },
    boxStyles: {
      "box.sheet": slimBox(""),
      "box.goal": slimBox("学习目标"),
      "box.knowledge": slimBox("知识要点"),
      "box.note": examBox("注意"),
      "box.method": slimBox("方法总结")
    },
    styles: classNumbers({ numberLook: "outline", color: ink }, { numberLook: "outline", color: ink }),
    boxStyleRef: "box.sheet",
    headerFooter: {
      header: { left: "班级____________　姓名____________　学号________", right: "得分________", style: { fontSizePt: 10, color: ink, rule: { style: "double", widthPt: .5, color: ink } } },
      footer: { center: "{title}　第 {page} 页／共 {pages} 页", style: { fontSizePt: 8.5, color: ink } }
    },
    questionNumbering: numbers(ink)
  }),

  // ---- 现代 ----
  entry("现代", {
    // Flagship sync handout: luminous cerulean + calm teal, ring-capsule banner, two-part badges, Kaiti analysis.
    name: "胶囊",
    design: { css: design({ primary: sky, secondary: teal, soft: skySoft }, "capsule", { lineHeight: 1.65, solutions: "plain", kaitiAnalysis: true }) },
    page: { printBackground: true },
    boxStyles: {
      "box.sky": capsuleCard(sky, skyLine, skyFaint, ""),
      "box.goal": capsuleCard(sky, skyLine, skyFaint, "学习目标"),
      "box.knowledge": capsuleCard(sky, skyLine, skyFaint, "知识要点"),
      "box.note": capsuleCard(warnRed, warnRedLine, warnRedFaint, "注意"),
      "box.method": capsuleCard(teal, tealLine, tealFaint, "方法总结")
    },
    styles: classNumbers({ numberLook: "duo", color: sky }, { numberLook: "duo", color: teal }),
    boxStyleRef: "box.sky",
    headerFooter: running({ fontSizePt: 8.5, color: sky, fontWeight: "bold", letterSpacingEm: .06, rule: { style: "solid", widthPt: .75, color: skyLine } }, "pill"),
    questionNumbering: numbers(sky),
    tableStyle: { look: "header" },
    tableOfContentsStyle: { titleLook: "blocks", leader: "line" }
  }),
  entry("现代", {
    // Academic review handout: oxford navy + burnished amber, razor-sharp slanted flags, delicate L-corner cards, ring page numbers.
    name: "斜标",
    design: { css: design({ primary: navy, secondary: ember, soft: navySoft }, "slash", { lineHeight: 1.65, solutions: "plain", kaitiAnalysis: true }) },
    page: { printBackground: true },
    boxStyles: {
      "box.corner": cornerCard(navy, navyLine, navyFaint, ""),
      "box.goal": cornerCard(navy, navyLine, navyFaint, "学习目标"),
      "box.knowledge": cornerCard(navy, navyLine, navyFaint, "知识要点"),
      "box.note": cornerCard(warnRed, warnRedLine, warnRedFaint, "注意"),
      "box.method": cornerCard(ember, emberLine, emberFaint, "方法总结")
    },
    styles: classNumbers({ numberLook: "slash" }, { numberLook: "slash", labelColor: ember, color: navy }),
    boxStyleRef: "box.corner",
    headerFooter: {
      header: { left: "{section}", style: { fontSizePt: 8.5, color: navy, fontWeight: "bold", letterSpacingEm: .06, rule: { style: "solid", widthPt: .75, color: navy } } },
      footer: { left: "{title}", right: "{page}", style: { fontSizePt: 8.5, color: navy, pageNumber: { look: "ring", color: navy } } }
    },
    questionNumbering: numbers(navy),
    tableStyle: { look: "header" },
    tableOfContentsStyle: { accentColor: navy, leader: "line" }
  }),
  entry("现代", {
    // Structured modern workbook: oxford navy + medium blue two-shade depth + pine secondary, buckle headings, top-bar index cards.
    name: "色带",
    design: { css: design({ primary: navy, secondary: navyMid, soft: navySoft }, "banner", { lineHeight: 1.65, solutions: "plain", extra: LEFT_TITLE, kaitiAnalysis: true }) },
    page: { printBackground: true },
    boxStyles: {
      "box.navy": bandCard(navyMid, navyMidLine, navySoft, ""),
      "box.goal": bandCard(navyMid, navyMidLine, navySoft, "学习目标"),
      "box.knowledge": bandCard(navyMid, navyMidLine, navySoft, "知识要点"),
      "box.note": bandCard(warnOrg, warnOrgLine, warnOrgSoft, "注意"),
      "box.method": bandCard(pine, pineLine, pineSoft, "方法总结")
    },
    styles: classNumbers({ numberLook: "duo", color: navy }, { numberLook: "duo", color: pine }),
    boxStyleRef: "box.navy",
    headerFooter: running({ fontSizePt: 8.5, color: navy, fontWeight: "bold", letterSpacingEm: .06, rule: { style: "solid", widthPt: .75, color: navyLine } }, "square"),
    questionNumbering: numbers(navy, { style: "plain", frame: true }),
    tableStyle: { look: "header", filled: true },
    tableOfContentsStyle: { titleLook: "blocks", accentColor: navy, leader: "line" }
  }),
  entry("现代", {
    // Airy literacy handout: cerulean + calm teal, two-weight underline headings, dashed-divider cards, crisp framed examples.
    name: "简线",
    design: { css: design({ primary: sky, secondary: teal, soft: skySoft }, "underline", { lineHeight: 1.65, solutions: "plain", kaitiAnalysis: true }) },
    page: { printBackground: true },
    boxStyles: {
      "box.handout": lineCard(sky, skyLine, ""),
      "box.goal": lineCard(sky, skyLine, "学习目标"),
      "box.knowledge": lineCard(sky, skyLine, "知识要点"),
      "box.note": lineCard(warnOrg, warnOrgLine, "注意"),
      "box.method": lineCard(teal, tealLine, "方法总结"),
      "box.example": framed(box({ border: solid(skyLine, .65), borderRadiusPt: 5, paddingPt: pad(14, 14, 9, 14), frame: frame(sky, "例题", { labelStyle: "filled" }) })),
      "box.practice": framed(box({ border: solid(tealLine, .65), borderRadiusPt: 5, paddingPt: pad(14, 14, 9, 14), frame: frame(teal, "变式训练", { labelStyle: "filled" }) }))
    },
    boxStyleRef: "box.handout",
    headerFooter: { header: { left: "{section}", right: "第 {page} 页／共 {pages} 页", rule: true }, footer: { center: "{title}", style: { fontSizePt: 8.5 } }, color: "#4b5563", ruleColor: skyLine },
    questionNumbering: numbers(sky),
    tableStyle: { look: "header" },
    tableOfContentsStyle: { accentColor: sky, leader: "line" }
  }),
  entry("现代", {
    // Clean index-tab handout: serene deep teal + cerulean blue, soft pill headings, crisp top-bar index cards.
    name: "页签",
    design: { css: design({ primary: teal, secondary: sky, soft: tealSoft }, "tag", { lineHeight: 1.65, solutions: "tint", kaitiAnalysis: true }) },
    page: { printBackground: true },
    boxStyles: {
      "box.violet": tabCard(teal, tealFaint, ""),
      "box.goal": tabCard(teal, tealFaint, "学习目标"),
      "box.knowledge": tabCard(teal, tealFaint, "知识要点"),
      "box.note": tabCard(warnRed, warnRedFaint, "注意"),
      "box.method": tabCard(sky, skyFaint, "方法总结")
    },
    styles: classNumbers({ numberLook: "filled", color: teal }, { numberLook: "filled", color: sky }),
    boxStyleRef: "box.violet",
    headerFooter: running({ fontSizePt: 8.5, color: teal, letterSpacingEm: .06, rule: { style: "solid", widthPt: .65, color: tealLine } }, "circle"),
    questionNumbering: numbers(teal),
    tableStyle: { look: "header" },
    tableOfContentsStyle: { accentColor: teal, leader: "line" }
  }),
  entry("现代", {
    // Editorial Swiss left-aligned handout: refined crimson-rose + twilight purple, crisp left-bar cards, three-line tables.
    name: "左齐",
    design: { css: design({ primary: rose, secondary: twilight, soft: roseSoft }, "left", { lineHeight: 1.65, solutions: "plain", extra: LEFT_TITLE, kaitiAnalysis: true }) },
    page: { printBackground: true },
    boxStyles: {
      "box.left": swissCard(rose, roseFaint, ""),
      "box.goal": swissCard(rose, roseFaint, "学习目标"),
      "box.knowledge": swissCard(rose, roseFaint, "知识要点"),
      "box.note": swissCard(warnAmb, warnAmbFaint, "注意"),
      "box.method": swissCard(twilight, twilightFaint, "方法总结")
    },
    styles: classNumbers({ numberLook: "filled", color: rose }, { numberLook: "outline", color: twilight }),
    boxStyleRef: "box.left",
    headerFooter: {
      header: { left: "{section}", style: { fontSizePt: 8.5, color: "#6b7280", letterSpacingEm: .06 } },
      footer: { left: "{title}", right: "{page}", style: { fontSizePt: 8.5, color: "#6b7280" } }
    },
    questionNumbering: numbers(rose),
    tableStyle: { look: "threeLine" },
    tableOfContentsStyle: { titleAlign: "left", accentColor: rose }
  }),

  // ---- 精装 ----
  ...CHALKLEE_ILLUSTRATED_LAYOUTS.map(layout => entry("精装", layout)),

  // ---- 奇偶 ----
  entry("奇偶", {
    // Facing-page squared workbook: full-bleed header band, outer 2.5mm calculation grid, mirrored odd/even margins & outer circle page numbers.
    name: "方格",
    design: { css: design({ primary: orange, secondary: pine, soft: orangeSoft }, "square", { lineHeight: 1.65, solutions: "plain", extra: LEFT_TITLE, kaitiAnalysis: true }) },
    page: { printBackground: true, differentOddEven: true, marginsPt: GRID_MARGINS },
    pageDecorations: [
      facingDeco(GRID_MARGINS, "orange", "note-squares")
    ],
    boxStyles: {
      "box.grid": squareCard(orange, orangeLine, orangeFaint, ""),
      "box.goal": squareCard(orange, orangeLine, orangeFaint, "学习目标"),
      "box.knowledge": squareCard(orange, orangeLine, orangeFaint, "知识要点"),
      "box.note": squareCard(warnRed, warnRedLine, warnRedFaint, "注意"),
      "box.method": squareCard(pine, pineLine, pineFaint, "方法总结")
    },
    styles: classNumbers({ numberLook: "duo", color: orange }, { label: "练", numberLook: "duo", color: pine }),
    boxStyleRef: "box.grid",
    headerFooter: {
      header: { right: "{section}", style: { fontSizePt: 8.5, color: orange, fontWeight: "bold", letterSpacingEm: .06 } },
      footer: { right: "{title}", outer: "{page}", style: { fontSizePt: 8.5, color: orange, pageNumber: { look: "square", color: orange } } }
    },
    questionNumbering: numbers(orange),
    tableStyle: { look: "header", filled: true },
    tableOfContentsStyle: { titleLook: "blocks", accentColor: orange, leader: "dots" }
  }),
  entry("奇偶", {
    // Facing-page ruled notebook: wide outer margin with mirrored note lines, outer pill page numbers, serene lake-blue + ember accents.
    name: "笔记",
    design: { css: design({ primary: lake, secondary: ember, soft: lakeSoft }, "marker", { lineHeight: 1.65, solutions: "plain", extra: LEFT_TITLE, kaitiAnalysis: true }) },
    page: { printBackground: true, differentOddEven: true, marginsPt: NOTE_MARGINS },
    pageDecorations: [
      facingDeco(NOTE_MARGINS, "lake", "note-lines")
    ],
    boxStyles: {
      "box.notes": markerCard(lake, lakeFaint, ""),
      "box.goal": markerCard(lake, lakeFaint, "学习目标"),
      "box.knowledge": markerCard(lake, lakeFaint, "知识要点"),
      "box.note": markerCard(warnRed, warnRedFaint, "注意"),
      "box.method": markerCard(ember, emberFaint, "方法总结")
    },
    styles: classNumbers({ numberLook: "filled", color: lake }, { label: "练", numberLook: "outline", color: lake }),
    boxStyleRef: "box.notes",
    headerFooter: {
      header: { right: "{section}", style: { fontSizePt: 8.5, color: lake, fontWeight: "bold", letterSpacingEm: .06 } },
      footer: { right: "{title}", outer: "{page}", style: { fontSizePt: 8.5, color: lake, pageNumber: { look: "pill", color: lake } } }
    },
    questionNumbering: numbers(lake),
    tableStyle: { look: "header" },
    tableOfContentsStyle: { titleLook: "blocks", firstLevelLook: "box", accentColor: lake, leader: "none" }
  }),
  entry("奇偶", {
    // Facing-page slanted-tab book: mirrored slanted running header tab with double rules, outer double-ring halo page numbers.
    name: "斜条",
    design: { css: design({ primary: rose, secondary: twilight, soft: roseSoft }, "stripe", { lineHeight: 1.65, solutions: "plain", kaitiAnalysis: true }) },
    page: { printBackground: true, differentOddEven: true, marginsPt: TAB_MARGINS },
    pageDecorations: [
      facingDeco(TAB_MARGINS, "rose", "header-tab")
    ],
    boxStyles: {
      "box.tab": stripeCard(rose, roseLine, roseFaint, ""),
      "box.goal": stripeCard(rose, roseLine, roseFaint, "学习目标"),
      "box.knowledge": stripeCard(rose, roseLine, roseFaint, "知识要点"),
      "box.note": stripeCard(warnAmb, warnAmbLine, warnAmbFaint, "注意"),
      "box.method": stripeCard(twilight, twilightLine, twilightFaint, "方法总结")
    },
    styles: classNumbers({ numberLook: "slash", labelColor: rose, color: rose }, { label: "练", numberLook: "slash", labelColor: twilight, color: twilight }),
    boxStyleRef: "box.tab",
    headerFooter: {
      header: { center: "{section}", style: { fontSizePt: 10, color: "#ffffff", fontWeight: "bold", letterSpacingEm: .08 } },
      footer: { right: "{title}", outer: "{page}", style: { fontSizePt: 8.5, color: rose, pageNumber: { look: "halo", color: rose } } }
    },
    questionNumbering: numbers(rose),
    tableStyle: { look: "header", filled: true },
    tableOfContentsStyle: { titleLook: "blocks", accentColor: rose, firstLevelBold: false, leader: "dots" }
  }),

  // ---- 双栏 ----
  entry("双栏", {
    // High-density A4 two-column practice & quiz sheet: crisp solid column rule, tight margins, monochrome print clarity.
    name: "双栏",
    design: { css: design({ primary: ink, secondary: inkSoft, soft: inkWash }, "slim", { solutions: "plain", extra: `${BOX} strong { color: inherit; }` }) },
    page: { columnCount: 2, titleAcrossColumns: true, columnGapPt: 20, columnRule: { style: "solid", widthPt: .5, color: inkLine }, marginsPt: { top: 44, right: 36, bottom: 44, left: 36 } },
    body: { fontSizePt: 9.5, lineHeight: 1.48 },
    boxStyles: {
      "box.cols": tightBox(""),
      "box.goal": tightBox("学习目标"),
      "box.knowledge": tightBox("知识要点"),
      "box.note": tightBox("注意", 1),
      "box.method": tightBox("方法总结")
    },
    boxStyleRef: "box.cols",
    headerFooter: { header: { left: "{section}", right: "{page}／{pages}", rule: true, style: { fontSizePt: 8.5, color: ink, rule: { style: "solid", widthPt: .5, color: ink } } }, footer: { center: "{title}", style: { fontSizePt: 8.5, color: inkSoft } }, color: ink },
    questionNumbering: numbers(ink),
    tableStyle: { look: "threeLine" }
  }),
  entry("双栏", {
    // Modern A4 two-column study & practice sheet: indigo + plum, dashed column divider, slim bar headings & compact cards.
    name: "讲练",
    design: { css: design({ primary: indigo, secondary: plum, soft: indigoSoft }, "round", { lineHeight: 1.54, solutions: "plain", kaitiAnalysis: true }) },
    page: { printBackground: true, columnCount: 2, titleAcrossColumns: true, columnGapPt: 20, columnRule: { style: "dashed", widthPt: .6, color: indigoLine }, marginsPt: { top: 46, right: 38, bottom: 46, left: 38 } },
    body: { fontSizePt: 9.5, lineHeight: 1.52 },
    boxStyles: {
      "box.study": paleCard(indigo, indigoFaint, ""),
      "box.goal": paleCard(indigo, indigoFaint, "学习目标"),
      "box.knowledge": paleCard(indigo, indigoFaint, "知识要点"),
      "box.note": paleCard(warnOrg, warnOrgFaint, "注意"),
      "box.method": paleCard(plum, plumFaint, "方法总结")
    },
    styles: classNumbers({ numberLook: "duo", color: indigo }, { label: "练", numberLook: "duo", color: plum }),
    boxStyleRef: "box.study",
    headerFooter: running({ fontSizePt: 8.5, color: indigo, fontWeight: "bold", letterSpacingEm: .06, rule: { style: "solid", widthPt: .65, color: indigoLine } }, "pill"),
    questionNumbering: numbers(indigo),
    tableStyle: { look: "header" },
    tableOfContentsStyle: { accentColor: indigo, leader: "line" }
  }),
  entry("双栏", {
    // Classic A3 landscape two-column formal exam broadsheet with dashed centre fold rule and exam student header.
    name: "大卷",
    design: { css: design({ primary: ink, secondary: inkSoft, soft: inkWash }, "exam", { solutions: "mono", extra: `${BOX} strong { color: inherit; }` }) },
    page: { size: "A3", orientation: "landscape", columnCount: 2, columnGapPt: 34, columnRule: { style: "dashed", widthPt: .6, color: inkLine }, marginsPt: { top: 50, right: 48, bottom: 48, left: 48 } },
    body: { fontSizePt: 10.5, lineHeight: 1.58 },
    boxStyles: {
      "box.broadsheet": examBox(""),
      "box.goal": examBox("学习目标"),
      "box.knowledge": examBox("知识要点"),
      "box.note": examBox("注意事项", { border: solid(ink, 1) }),
      "box.method": examBox("方法总结", { border: solid(ink, .65, "dashed") })
    },
    styles: classNumbers({ numberLook: "duo" }, { numberLook: "duo", color: inkSoft }),
    boxStyleRef: "box.broadsheet",
    headerFooter: {
      header: { left: "班级____________　姓名____________　考号____________", right: "得分________", style: { fontSizePt: 10, color: ink, rule: { style: "double", widthPt: .5, color: ink } } },
      footer: { center: "{title}　第 {page} 页（共 {pages} 页）", style: { fontSizePt: 9, color: ink } }
    },
    questionNumbering: numbers(ink),
    tableStyle: { look: "threeLine" }
  })
];

const GROUP_OF = new Map<string, ChalkLeeBuiltinLayoutGroup>(GROUPED_LAYOUTS.map(item => [item.layout.name, item.group]));
/** Which of the five built-in categories a template belongs to. */
export const chalkLeeBuiltinLayoutGroup = (name: string): ChalkLeeBuiltinLayoutGroup => GROUP_OF.get(name) ?? "简约";

/**
 * 例题 and 练习 are drawn in the template's 例题 and 练习 frames where it has them, numbered before their stems in its
 * own way. The template sets only the classes' frames and number looks: their numbering stays the document's, and the
 * paragraphs keep their own styles.
 */
export const CHALKLEE_BUILTIN_LAYOUTS: readonly ChalkLeeLayout[] = GROUPED_LAYOUTS.map(({ layout }) => layout.boxStyles?.["box.example"] ? {
  ...layout,
  styles: { version: 1, paragraphs: {}, categories: {
    2: { ...layout.styles?.categories?.[2], boxStyleRef: "box.example" },
    ...(layout.boxStyles["box.practice"] ? { 3: { ...layout.styles?.categories?.[3], boxStyleRef: "box.practice" } } : {})
  } }
} : layout);
