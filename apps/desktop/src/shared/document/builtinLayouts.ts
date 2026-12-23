import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeBoxFrame, type ChalkLeeBoxStyle, type ChalkLeeCategoryNumbering, type ChalkLeeHeaderFooter, type ChalkLeePageDecoration, type ChalkLeeQuestionNumbering, type ChalkLeeRunningLineStyle, type ChalkLeeSpacing, type ChalkLeeStyleTable } from "@chalklee/format";
import { chalkLeeDecorationPresetDrawn } from "./decorationPresets";
import type { ChalkLeeColorRole } from "./palettes";
import { CHALKLEE_HEADING_PRESETS } from "./headingPresets";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeDesignWithSolutionPreset } from "./solutionPresets";
import type { ChalkLeeLayout } from "./layouts";

/**
 * The plain look, first among the built-in templates: no colours, boxes or header, the page count in the footer. It
 * is the absence of a template, so it is called 无 and a document in it keeps no template name; until 2026-12-05 it
 * was 标准, a name teachers took for a template of its own, or the default one.
 */
export const CHALKLEE_NO_LAYOUT = "无";
/**
 * What documents call the built-in templates that were named by their colour until 2026-12-17. Any template takes any
 * colours now (配色), so each goes by its shape, and a document in 天蓝 is in 胶囊.
 */
const RENAMED: Readonly<Record<string, string>> = { 黑白线框: "线框", 蓝绿: "简线", 深蓝: "色带", 橙色: "标签", 清新绿: "清新", 天蓝: "胶囊", 紫色: "页签" };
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
const pad = (top: number, right: number, bottom: number, left: number) => ({ top, right, bottom, left });
const solid = (color: string, widthPt = .75, style: "solid" | "dashed" | "dotted" = "solid") => ({ style, widthPt, color });
const frame = (accentColor: string, label = "", extra: Partial<ChalkLeeBoxFrame> = {}): ChalkLeeBoxFrame =>
  ({ label, design: "line", labelPosition: "top-left", labelStyle: "plain", accentColor, ...extra });
/** A title inside the box's top-left corner rather than on its top edge. */
const insideLabel = (top: string, left: string, extra = "") =>
  `${LABEL} { top: ${top}; left: ${left}; transform: none; padding: 0; background: transparent; ${extra} }`;
/** A filled pill title on the top edge with white text and a glyph before it. */
const pillLabel = (color: string, glyph = "") =>
  `${LABEL} { top: -.66em; left: 14pt; transform: none; padding: 1.5pt 10pt 2pt; background: ${color}; border: 1.25pt solid #ffffff; border-radius: 999pt; } ${LABEL} * { color: #ffffff !important; font-size: 9pt !important; font-weight: 700 !important; letter-spacing: .8pt !important; line-height: 1.5 !important; }`
  + (glyph ? ` ${LABEL}::before { content: "${glyph}"; display: inline-block; margin-right: 4pt; font-size: 7pt; vertical-align: .5pt; color: #ffffff; opacity: .85; }` : "");
const box = (style: ChalkLeeBoxStyle): ChalkLeeBoxStyle => ({ spaceBeforePt: 14, spaceAfterPt: 12, ...style });
/** A frame for a question (例题, 变式训练): kept whole on a page, close under the answer, which has room of its own. */
const framed = (style: ChalkLeeBoxStyle): ChalkLeeBoxStyle => ({ breakInside: "avoid", ...style, spaceBeforePt: 10, spaceAfterPt: 7, ...(style.paddingPt ? { paddingPt: { ...style.paddingPt, bottom: 7 } } : {}) });

const headings = (id: string) => {
  const preset = CHALKLEE_HEADING_PRESETS.find(item => item.id === id)!;
  return preset.css ? `/* chalklee-headings: ${preset.id} */\n${preset.css}\n/* end chalklee-headings */` : "";
};
/** Colours headings and boxes share, the heading look, and the touches every handout layout has. */
const solutions = (id: string) => chalkLeeDesignWithSolutionPreset("", CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === id)!);
const design = (palette: { primary: string; secondary: string; soft: string }, headingId: string, { lineHeight, extra = "", after = "", solutions: solutionId }: { lineHeight?: number; extra?: string; after?: string; solutions?: string } = {}) => [
  `:root { --design-primary: ${palette.primary}; --design-secondary: ${palette.secondary}; --design-soft: ${palette.soft};${lineHeight ? ` line-height: ${lineHeight} !important;` : ""} }`,
  `[data-role="subtitle"] { text-align: center; color: #4b5563; letter-spacing: .08em; margin-bottom: 4pt; }`,
  `[data-role="byline"] { text-align: center; color: #6b7280; font-size: 9.5pt; margin-bottom: 8pt; }`,
  // Bold words in a box take the box's own colour: red in 注意, the layout's colour elsewhere.
  `${BOX} strong { color: var(--chalklee-frame-accent, ${palette.primary}); }`,
  extra,
  headings(headingId),
  solutionId ? solutions(solutionId) : "",
  // Over the headings' look: what one template changes in a look it shares with others.
  after
].filter(Boolean).join("\n");

const running = (style: ChalkLeeRunningLineStyle, footer: "page" | "dash" = "page"): ChalkLeeHeaderFooter => ({
  header: { left: "{title}", style },
  footer: { center: footer === "dash" ? "— {page} —" : "第 {page} 页／共 {pages} 页", ...(style.color ? { style: { color: style.color } } : {}) }
});

// 线框: everything in black lines, for papers printed in black and white.
const ink = "#111111";
const plainBox = (label: string, extra: Partial<ChalkLeeBoxStyle> = {}) => box({
  border: solid(ink), borderRadiusPt: 3, paddingPt: pad(14, 14, 10, 14), frame: frame(ink, label), ...extra
});
const rulesBox = (color: string, label: string) => box({
  paddingPt: pad(24, 2, 10, 2), frame: frame(color, label),
  css: `${BOX} { border-top: 1.5pt solid ${color}; border-bottom: .75pt solid ${color}; } ${insideLabel("5pt", "2pt", "letter-spacing: .12em;")}`
});

// 素雅: light grey cards without borders, titles inside.
const grey = "#374151";
const quietBox = (label: string) => box({
  backgroundColor: "#f4f4f5", borderRadiusPt: 4, paddingPt: pad(25, 16, 11, 16), frame: frame(grey, label),
  css: insideLabel("8pt", "16pt", "font-size: 10pt; letter-spacing: .06em;")
});

// Colour layouts: a title on the top edge, filled with the box's colour.
const filledBox = (accent: string, tint: string | undefined, label: string, extra: Partial<ChalkLeeBoxStyle> = {}) => box({
  ...(tint ? { backgroundColor: tint } : {}), border: solid(accent), borderRadiusPt: 5, paddingPt: pad(16, 16, 11, 16),
  frame: frame(accent, label, { labelStyle: "filled" }), ...extra
});
const bandBox = (accent: string, label: string, tint?: string) => box({
  ...(tint ? { backgroundColor: tint } : {}), border: solid(accent), borderRadiusPt: 4, paddingPt: pad(30, 16, 11, 16), frame: frame(accent, label, { design: "band" })
});
const pillBox = (accent: string, border: string, tint: string, label: string, glyph: string, dashed = false) => box({
  border: solid(border, dashed ? 1 : .75, dashed ? "dashed" : "solid"), borderRadiusPt: 8, backgroundColor: tint, paddingPt: pad(20, 16, 12, 16), spaceBeforePt: 16,
  frame: frame(accent, label), css: pillLabel(accent, glyph)
});
const tabBox = (accent: string, tint: string, label: string) => box({
  border: solid(accent), borderRadiusPt: 6, backgroundColor: tint, paddingPt: pad(12, 16, 11, 16), spaceBeforePt: 26, frame: frame(accent, label, { labelStyle: "filled" }),
  css: `${BOX} { border-top-left-radius: 0 !important; } ${LABEL} { top: -.75pt; left: -.75pt; transform: translateY(-100%); border-radius: 6pt 6pt 0 0; padding: 3pt 14pt 2pt; }`
});
const classicBox = (accent: string, label: string) => box({
  border: solid(accent), paddingPt: pad(20, 20, 14, 20), frame: frame(accent, label, { design: "double", labelPosition: "top-center" }),
  css: `${DECO} { opacity: 1; border-width: .5pt; } ${LABEL} { letter-spacing: .3em; padding-inline: 12pt; } ${LABEL}::before, ${LABEL}::after { content: "◆"; font-size: 6pt; vertical-align: 2pt; margin: 0 6pt; letter-spacing: 0; }`
});

// 胶囊: a workbook look. Section titles carry the tags, so boxes are light cards with small tags of the same kind;
// examples and practice are not framed but numbered in two parts (例 on the colour, 1 on white), their solutions in red
// below.
/** A small filled tag on the top edge with a dashed ring inside, like the section titles. */
const tagLabel = `${LABEL} { left: 12pt; padding: 1.5pt 9pt; border-radius: 3pt; outline: .75pt dashed rgba(255, 255, 255, .85); outline-offset: -2.5pt; }`;
const cardBox = (accent: string, border: string, tint: string, label: string) => box({
  border: solid(border), borderRadiusPt: 4, backgroundColor: tint, paddingPt: pad(16, 14, 10, 14), frame: frame(accent, label, { labelStyle: "filled" }), css: tagLabel
});
// 斜标: boxes held at their corners, their titles on slanted tags like the sections'; examples are numbered on a slanted
// tag, the number on the other colour.
const corners = (color: string) => ["left top", "right top", "left bottom", "right bottom"]
  .flatMap(at => [`linear-gradient(${color}, ${color}) ${at} / 13pt 1.75pt no-repeat`, `linear-gradient(${color}, ${color}) ${at} / 1.75pt 13pt no-repeat`]).join(", ");
const cornerBox = (accent: string, border: string, tint: string, label: string) => box({
  border: solid(border, .75, "dashed"), backgroundColor: tint, paddingPt: pad(17, 15, 11, 15), spaceBeforePt: 17, frame: frame(accent, label, { labelStyle: "filled" }),
  css: `${DECO} { inset: -1.5pt; background: ${corners(accent)}; } ${LABEL} { left: 14pt; padding: 1.5pt 14pt 1.5pt 8pt; border-radius: 0; letter-spacing: .06em; clip-path: polygon(0 0, 100% 0, calc(100% - 7pt) 100%, 0 100%); }`
});
// 端正: an exam paper in black. Boxes are plain lines with the title in the sans-serif bold.
const HEI = `font-family: "PingFang SC", "Microsoft YaHei", sans-serif; font-weight: 700;`;
const examBox = (label: string, extra: Partial<ChalkLeeBoxStyle> = {}) => box({
  border: solid(ink), paddingPt: pad(13, 13, 9, 13), spaceBeforePt: 13, spaceAfterPt: 10, frame: frame(ink, label), css: `${LABEL} { ${HEI} letter-spacing: .06em; }`, ...extra
});

// 左齐: a pale card behind a heavy bar, its title inside from the left as everything in it.
const barBox = (accent: string, tint: string, label: string) => box({
  backgroundColor: tint, paddingPt: pad(26, 14, 10, 15), frame: frame(accent, label),
  css: `${BOX} { border-left: 3pt solid ${accent}; } ${insideLabel("8pt", "15pt", `${HEI} letter-spacing: .04em;`)}`
});
// 匾额: a title on a plaque in the middle of the top edge, a fine ring round it.
const plaqueBox = (accent: string, ring: string, label: string, tint?: string) => box({
  ...(tint ? { backgroundColor: tint } : {}), border: solid(accent), borderRadiusPt: 8, paddingPt: pad(21, 16, 12, 16), spaceBeforePt: 18,
  frame: frame(accent, label, { labelStyle: "filled", labelPosition: "top-center" }),
  css: `${LABEL} { padding: 2pt 18pt; border-radius: 999pt; letter-spacing: .1em; box-shadow: 0 0 0 1.5pt #ffffff, 0 0 0 2.25pt ${ring}; }`
});
// 梯形: a title hung from the middle of the top edge.
const hungBox = (accent: string, tint: string, label: string) => box({
  backgroundColor: tint, border: solid(accent), borderRadiusPt: 5, paddingPt: pad(28, 16, 11, 16), frame: frame(accent, label, { labelStyle: "filled", labelPosition: "top-center" }),
  css: `${LABEL} { top: 0; transform: translateX(-50%); padding: 2pt 24pt 2.5pt; border-radius: 0; letter-spacing: .08em; clip-path: polygon(0 0, 100% 0, calc(100% - 11pt) 100%, 11pt 100%); }`
});
// 描边: a firm outline with its shade set off to the lower right.
const shadowBox = (accent: string, shade: string, label: string) => box({
  backgroundColor: "#ffffff", border: solid(accent, 1.25), borderRadiusPt: 4, paddingPt: pad(17, 15, 11, 15), spaceBeforePt: 16, spaceAfterPt: 15, frame: frame(accent, label, { labelStyle: "filled" }),
  css: `${BOX} { box-shadow: 3pt 3pt 0 ${shade}; } ${LABEL} { left: 12pt; padding: 1.5pt 10pt; border-radius: 3pt; letter-spacing: .06em; }`
});
// 童趣: big round corners and a tilted tag, for younger children.
const playBox = (accent: string, border: string, tint: string, label: string, glyph: string) => box({
  backgroundColor: tint, border: solid(border, 1.25, "dashed"), borderRadiusPt: 14, paddingPt: pad(21, 18, 13, 18), spaceBeforePt: 19, frame: frame(accent, label),
  css: `${pillLabel(accent, glyph)} ${LABEL} { top: -.75em; transform: rotate(-2deg); padding: 2pt 12pt 2.5pt; } ${LABEL} * { font-size: 10.5pt !important; }`
});
// 作业单: titles at the head of the words between two lines.
const slimBox = (label: string) => box({
  paddingPt: pad(19, 2, 5, 2), spaceBeforePt: 7, spaceAfterPt: 7, frame: frame(ink, label),
  css: `${BOX} { border-top: .75pt solid ${ink}; border-bottom: .75pt solid ${ink}; } ${insideLabel("4pt", "2pt", HEI)}`
});

// 紧凑: a thin frame close round the words.
const tightBox = (label: string, widthPt = .5) => box({
  border: solid(ink, widthPt), paddingPt: pad(9, 9, 4, 9), spaceBeforePt: 9, spaceAfterPt: 6, frame: frame(ink, label), css: `${LABEL} { ${HEI} padding-inline: 4pt; }`
});

const blue = "#1d4f91", green = "#2e7d4f", orange = "#d9822b";
const indigo = "#1f2d5c", ember = "#cc4e00", alarm = "#ce2c31";
const sky = "#0d74ce", skyTeal = "#008573", skyRed = "#ce2c31";
const navy = "#1e3a6e", navyBlue = "#2f6db5", navyTeal = "#0f766e", navyWarm = "#c2410c";
const amber = "#e8710a", amberTeal = "#0e8a8a", amberRed = "#d9342b";
const leaf = "#2b8a5e", leafTeal = "#2c7a7b", leafWarm = "#c97a08";
const cinnabar = "#8b2c2c", bronze = "#9a6b2f";
const ruby = "#ca244d", slate = "#60646c";
const pine = "#1a5c4c", gold = "#9a6700";
const iris = "#3a5bc7", irisGreen = "#208368", irisWarm = "#cc4e00";
const plum = "#8e4098", plumBlue = "#0d74ce", plumRed = "#ce2c31";
const lagoon = "#0b7d94", coral = "#d9480f", sun = "#a86500";
const violet = "#5b4bb7", violetRose = "#c2255c", violetTeal = "#0f766e";
const numbers = (color: string, extra: ChalkLeeQuestionNumbering = {}): ChalkLeeQuestionNumbering => ({ color, ...extra });
/** How a template draws the numbers of 例 (二类) and 练习 (三类). */
const classNumbers = (example: ChalkLeeCategoryNumbering, practice: ChalkLeeCategoryNumbering): ChalkLeeStyleTable =>
  ({ version: 1, paragraphs: {}, categories: { 2: example, 3: practice } });

// 方格, 笔记, 斜条: a workbook's pages, a book printed on both sides. Each lesson's title on 环扣's capsule, its sections
// as tabs and its parts (例题精讲) as dashed tags on a heavy rule; 例 and 练 numbered in two parts, answers in the stem's
// brackets, 【解析】 in red before solutions in a script hand. What the page carries round the body — a band or a tab
// under the header, squares or lines down the outer margin, the page number in that margin — is built-in decorations
// and the header and footer, so it is drawn again for any paper and margins and faces the other way on even pages.
const tone = (strong: string, line: string, soft: string, faint: string): ChalkLeeColorRole => ({ strong, line, soft, faint });
const WENKAI = `"LXGW WenKai Lite", "Kaiti SC", "KaiTi", "STKaiti", serif`;
const YAHEI = `"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif`;
/** Decorations drawn for a book of A4 in these margins; a document takes them redrawn for its own paper. */
const bookDecorations = (marginsPt: ChalkLeeSpacing, ids: readonly string[], primary: ChalkLeeColorRole, secondary: ChalkLeeColorRole): ChalkLeePageDecoration[] =>
  ids.map(id => chalkLeeDecorationPresetDrawn({ ...CHALKLEE_STANDARD_APPEARANCE.page, marginsPt, differentOddEven: true }, id, { primary, secondary })!);
/** 【解析】 in red and in brackets, before words in a script hand; each class's solutions in their own colour and ground. */
const solutionOf = (question: string) => `${question} > .chalklee-question-object-content > [data-node-view-content-react] > :is([data-chalklee-region="answer"], [data-chalklee-region="analysis"])`;
const SOLUTION = solutionOf(".chalklee-question-object");
const workbookSolutions = (example: { text: string; ground?: string }, practice: { text: string; ground?: string }, fontSize = "1em") => [
  `:root { --design-solution-color: #ff0000; --design-solution-divider: transparent; --design-solution-label-padding: 0; --design-solution-border: transparent; }`,
  `:is([data-chalklee-region="answer"], [data-chalklee-region="analysis"]) { padding-left: 3.9em; font-family: ${WENKAI}; font-size: ${fontSize}; }`,
  // Under the question, not under its words: the label starts where the number does.
  `${SOLUTION} { margin-left: 0; }`,
  `${SOLUTION}::before { left: 0; }`,
  `:is([data-chalklee-region="answer"], [data-chalklee-region="analysis"])::before { content: "【" attr(data-label) "】"; font-size: 1em; letter-spacing: 0; font-weight: 700; }`,
  `:is([data-chalklee-region="answer"], [data-chalklee-region="analysis"])[data-origin="ai"]:not(.hide-ai-marks *)::before { content: "【" attr(data-label) "（AI）】"; }`,
  `:is([data-chalklee-region="answer"], [data-chalklee-region="analysis"])[data-origin="ai"]:not(.hide-ai-marks *) { padding-left: 6.5em; }`,
  ...[[1, example], [2, example], [3, practice]].flatMap(([category, look]) => {
    const { text, ground } = look as { text: string; ground?: string };
    // A ground is the solution's own, across the column with the words set in from it.
    return [`[data-chalklee-category="${category}"] { --design-solution-text: ${text}; }`,
      ...ground ? [`${solutionOf(`.chalklee-question-object[data-chalklee-category="${category}"]`)} { background: ${ground}; border-radius: 0; padding: 4pt 6pt 4pt calc(3.9em + 6pt); }`,
        `${solutionOf(`.chalklee-question-object[data-chalklee-category="${category}"]`)}::before { left: 6pt; }`,
        `${solutionOf(`.chalklee-question-object[data-chalklee-category="${category}"]`)}[data-origin="ai"]:not(.hide-ai-marks *) { padding-left: calc(6.5em + 6pt); }`] : []];
  })
].join("\n");
/** A dashed tag's mark before it: a magnifier over the examples, a pen over the practice after it. */
const mask = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'>${svg}</svg>`)}")`;
const MAGNIFIER = mask("<circle cx='14' cy='9.5' r='6.5'/><path d='M9.4 14.1 3.5 20'/>");
const PEN = mask("<path d='M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z'/><path d='M14 6l3 3'/>");
const tagMarks = (color: string) => [
  `h3 { padding-left: 30pt; }`,
  `h3 > .chalklee-heading-text::before { content: ""; position: absolute; left: 0; bottom: 5pt; width: 24pt; height: 24pt; background: ${color}; -webkit-mask: ${MAGNIFIER} center / contain no-repeat; mask: ${MAGNIFIER} center / contain no-repeat; }`,
  `h3:has(+ :is(.node-question, .node-questionGroup) [data-chalklee-category="3"]) > .chalklee-heading-text::before { -webkit-mask-image: ${PEN}; mask-image: ${PEN}; }`
].join("\n");
const workbookBoxes = (accent: string, border: string, tint: string, warn: string) => ({
  "box.workbook": box({ border: solid(accent, 1), borderRadiusPt: 8, backgroundColor: tint, paddingPt: pad(10, 14, 9, 14), frame: frame(accent, "", { labelStyle: "filled" }), css: tagLabel }),
  "box.goal": cardBox(accent, border, tint, "学习目标"),
  "box.knowledge": box({ border: solid(accent, 1), borderRadiusPt: 8, backgroundColor: tint, paddingPt: pad(16, 14, 10, 14), frame: frame(accent, "知识要点", { labelStyle: "filled" }), css: tagLabel }),
  "box.note": cardBox(warn, "#f4a9aa", "#fff7f7", "注意"),
  "box.method": cardBox(accent, border, tint, "方法总结")
});
/** 例 and 练 in white on the colour, the number in the text's colour on white, neither of them bold. */
const workbookClasses = (color: string) => classNumbers({ numberLook: "duo", color: WORKBOOK_NUMBER, labelColor: color },
  { numberLook: "duo", color: WORKBOOK_NUMBER, labelColor: color, label: "练" });
const WORKBOOK_NUMBER = "#202020";
const workbookNumberWeight = `:is([data-chalklee-category="2"], [data-chalklee-category="3"]) { --design-number-weight: 400; }`;

const squaredOrange = tone("#ed9043", "#f6b98a", "#fde3cc", "#fff5ec"), squaredViolet = tone("#7030a0", "#c4a5dd", "#f1e8f8", "#faf6fc");
const squaredMargins = { top: 48, right: 116, bottom: 54, left: 65 };
const ruledTeal = tone("#22a2c3", "#90d1e1", "#dbeef3", "#f1f9fb"), ruledOrange = tone("#e8803a", "#f5bf98", "#fdeada", "#fff6ee");
const ruledMargins = { top: 56, right: 141, bottom: 57, left: 70 };
const slantedRose = tone("#ff0080", "#ff80bf", "#ffe3f1", "#fff3f9"), slantedBrown = tone("#b97034", "#e2bd9c", "#f8ebdf", "#fcf6f0");
const slantedLight = slantedRose.line;
const slantedMargins = { top: 72, right: 71, bottom: 60, left: 80 };

/**
 * Shipped with the app and named by how they look, so any paper can take any of them. Boxes and framed questions
 * take the style whose title means the same (注意, 易错提醒 → 注意); see `chalkLeeLabelKind`.
 * Exam-like layouts keep the body's line spacing; handout layouts open it up a little.
 */
const LAYOUTS: readonly ChalkLeeLayout[] = [
  { name: CHALKLEE_NO_LAYOUT },
  {
    name: "端正",
    design: { css: design({ primary: ink, secondary: "#4b5563", soft: "#f3f4f6" }, "exam", { solutions: "mono", extra: `${BOX} strong { color: inherit; }` }) },
    boxStyles: {
      "box.exam": examBox(""),
      "box.goal": examBox("学习目标"),
      "box.knowledge": examBox("知识要点"),
      "box.note": examBox("注意事项", { border: solid(ink, 1.25) }),
      "box.method": examBox("方法总结", { border: solid(ink, .75, "dashed") }),
    },
    styles: classNumbers({ numberLook: "duo" }, { numberLook: "duo", color: "#4b5563" }),
    boxStyleRef: "box.exam",
    headerFooter: { footer: { center: "第 {page} 页（共 {pages} 页）", style: { fontSizePt: 9, color: ink } } },
    questionNumbering: numbers(ink)
  },
  {
    // 课后作业、周测: a line for 班级 and 姓名 at the head of every sheet, everything in black.
    name: "作业单",
    design: { css: design({ primary: ink, secondary: "#4b5563", soft: "#f3f4f6" }, "exam", { solutions: "mono", extra: `${BOX} strong { color: inherit; }` }) },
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
      header: { left: "班级____________　姓名____________　学号________", right: "得分________", style: { fontSizePt: 10.5, color: ink, rule: { style: "double", widthPt: .5, color: ink } } },
      footer: { center: "{title}　第 {page} 页／共 {pages} 页", style: { fontSizePt: 9, color: ink } }
    },
    questionNumbering: numbers(ink)
  },
  {
    // To save paper: smaller words, closer lines, titles without frames.
    name: "紧凑",
    design: { css: design({ primary: ink, secondary: "#374151", soft: "#f3f4f6" }, "slim", { solutions: "plain", extra: `${BOX} strong { color: inherit; }` }) },
    body: { fontSizePt: 9.5, lineHeight: 1.45 },
    boxStyles: {
      "box.slim": tightBox(""),
      "box.goal": tightBox("学习目标"),
      "box.knowledge": tightBox("知识要点"),
      "box.note": tightBox("注意", 1.25),
      "box.method": tightBox("方法总结")
    },
    boxStyleRef: "box.slim",
    headerFooter: { header: { left: "{title}", right: "{page}／{pages}", rule: true, style: { fontSizePt: 8.5, color: ink } }, footer: {}, color: ink },
    questionNumbering: numbers(ink)
  },
  {
    name: "斜标",
    design: { css: design({ primary: indigo, secondary: ember, soft: "#edf2fe" }, "slash", { lineHeight: 1.65 }) },
    page: { printBackground: true },
    boxStyles: {
      "box.corner": cornerBox(indigo, "#abbdf9", "#f7f9ff", ""),
      "box.goal": cornerBox(indigo, "#abbdf9", "#f7f9ff", "学习目标"),
      "box.knowledge": cornerBox(indigo, "#abbdf9", "#f7f9ff", "知识要点"),
      "box.note": cornerBox(alarm, "#f4a9aa", "#fff7f7", "注意"),
      "box.method": cornerBox(ember, "#f5ae73", "#fff7ed", "方法总结"),
    },
    styles: classNumbers({ numberLook: "slash" }, { numberLook: "slash", labelColor: ember, color: indigo }),
    boxStyleRef: "box.corner",
    headerFooter: {
      header: { left: "{title}", style: { color: indigo, fontWeight: "bold", rule: { style: "solid", widthPt: 1, color: indigo } } },
      footer: { center: "— {page} —", style: { color: indigo } }
    },
    questionNumbering: numbers(indigo),
    tableStyle: { look: "header" }
  },
  {
    name: "线框",
    design: { css: design({ primary: ink, secondary: ink, soft: "#f3f4f6" }, "double") },
    boxStyles: {
      "box.plain": plainBox(""),
      "box.goal": plainBox("学习目标"),
      "box.knowledge": plainBox("知识要点"),
      "box.note": plainBox("注意", { border: solid(ink, .75, "dashed") }),
      "box.method": rulesBox(ink, "方法总结"),
      "box.example": framed({ border: solid(ink), borderRadiusPt: 3, paddingPt: pad(15, 14, 10, 14), frame: frame(ink, "例题") }),
      "box.practice": framed({ border: solid(ink, .75, "dashed"), borderRadiusPt: 3, paddingPt: pad(15, 14, 10, 14), frame: frame(ink, "变式训练") })
    },
    boxStyleRef: "box.plain",
    headerFooter: { header: { left: "{title}", right: "第 {page} 页", rule: true }, footer: {}, color: ink },
    questionNumbering: numbers(ink)
  },
  {
    name: "素雅",
    design: { css: design({ primary: grey, secondary: "#6b7280", soft: "#f4f4f5" }, "centered", { extra: `${BOX} strong { color: inherit; }` }) },
    page: { printBackground: true },
    boxStyles: {
      "box.quiet": quietBox(""),
      "box.goal": quietBox("学习目标"),
      "box.knowledge": quietBox("知识要点"),
      "box.note": box({ border: solid("#9ca3af", .75, "dashed"), borderRadiusPt: 4, paddingPt: pad(25, 16, 11, 16), frame: frame(grey, "注意"), css: insideLabel("8pt", "16pt", "font-size: 10pt; letter-spacing: .06em;") }),
      "box.method": rulesBox(grey, "方法总结"),
      "box.example": framed({ border: solid("#9ca3af"), borderRadiusPt: 4, paddingPt: pad(15, 14, 10, 14), frame: frame(grey, "例题") }),
      "box.practice": framed({ border: solid("#9ca3af", .75, "dashed"), borderRadiusPt: 4, paddingPt: pad(15, 14, 10, 14), frame: frame(grey, "变式训练") })
    },
    styles: classNumbers({ numberLook: "filled", color: grey }, { numberLook: "outline", color: grey }),
    boxStyleRef: "box.quiet",
    headerFooter: { header: { center: "{title}", style: { fontSizePt: 9, color: "#6b7280", letterSpacingEm: .2 } }, footer: { center: "— {page} —", style: { fontSizePt: 9, color: "#6b7280" } } },
    questionNumbering: numbers(ink),
    tableStyle: { look: "threeLine" }
  },
  {
    name: "左齐",
    design: { css: design({ primary: ruby, secondary: slate, soft: "#feeaed" }, "left", { lineHeight: 1.65, solutions: "plain", extra: `[data-role="subtitle"], [data-role="byline"] { text-align: left; }` }) },
    page: { printBackground: true },
    boxStyles: {
      "box.bar": barBox(ruby, "#f9f9fb", ""),
      "box.goal": barBox(ruby, "#f9f9fb", "学习目标"),
      "box.knowledge": barBox(ruby, "#f9f9fb", "知识要点"),
      "box.note": barBox(irisWarm, "#fff7ed", "注意"),
      "box.method": barBox(slate, "#f9f9fb", "方法总结")
    },
    styles: classNumbers({ numberLook: "filled", color: ruby }, { numberLook: "outline", color: ruby }),
    boxStyleRef: "box.bar",
    headerFooter: { header: { right: "{title}", style: { fontSizePt: 9, color: slate, letterSpacingEm: .06 } }, footer: { right: "{page}", style: { fontSizePt: 10, color: ruby, fontWeight: "bold" } } },
    questionNumbering: numbers(ruby),
    tableStyle: { look: "threeLine" }
  },
  {
    name: "简线",
    design: { css: design({ primary: blue, secondary: green, soft: "#eef4fb" }, "underline", { lineHeight: 1.65 }) },
    page: { printBackground: true },
    boxStyles: {
      "box.handout": filledBox(blue, "#eef4fb", ""),
      "box.goal": filledBox(blue, "#eef4fb", "学习目标"),
      "box.knowledge": filledBox(blue, "#eef4fb", "知识要点"),
      "box.note": filledBox(orange, "#fff5e9", "注意"),
      "box.method": filledBox(green, "#eef8f1", "方法总结"),
      "box.example": framed(filledBox(blue, undefined, "例题")),
      "box.practice": framed(filledBox(green, undefined, "变式训练"))
    },
    styles: classNumbers({ numberLook: "filled", color: blue }, { numberLook: "filled", color: green }),
    boxStyleRef: "box.handout",
    headerFooter: { header: { left: "{title}", right: "第 {page} 页／共 {pages} 页", rule: true }, color: "#374151", ruleColor: "#4b5563" },
    questionNumbering: numbers(blue),
    tableStyle: { look: "header" }
  },
  {
    name: "匾额",
    design: { css: design({ primary: pine, secondary: gold, soft: "#eaf5f0" }, "flank", { lineHeight: 1.65 }) },
    page: { printBackground: true },
    boxStyles: {
      "box.plaque": plaqueBox(pine, "#8fc3b2", ""),
      "box.goal": plaqueBox(pine, "#8fc3b2", "学习目标"),
      "box.knowledge": plaqueBox(pine, "#8fc3b2", "知识要点"),
      "box.note": plaqueBox(alarm, "#f0a6a6", "注意"),
      "box.method": plaqueBox(gold, "#dcc188", "方法总结", "#fffbf1")
    },
    styles: classNumbers({ numberLook: "pill", color: pine }, { numberLook: "pill", color: gold }),
    boxStyleRef: "box.plaque",
    headerFooter: {
      header: { center: "{title}", style: { fontSizePt: 9.5, color: pine, letterSpacingEm: .2, rule: { style: "solid", widthPt: .75, color: pine } } },
      footer: { center: "— {page} —", style: { color: pine } }
    },
    questionNumbering: numbers(pine),
    tableStyle: { look: "threeLine" }
  },
  {
    name: "梯形",
    design: { css: design({ primary: iris, secondary: irisGreen, soft: "#edf2fe" }, "arrow", { lineHeight: 1.65, solutions: "tag" }) },
    page: { printBackground: true },
    boxStyles: {
      "box.hung": hungBox(iris, "#f8faff", ""),
      "box.goal": hungBox(iris, "#f8faff", "学习目标"),
      "box.knowledge": hungBox(iris, "#f8faff", "知识要点"),
      "box.note": hungBox(irisWarm, "#fff9f3", "注意"),
      "box.method": hungBox(irisGreen, "#f4fbf7", "方法总结")
    },
    styles: classNumbers({ numberLook: "duo", color: iris }, { numberLook: "duo", color: irisGreen }),
    boxStyleRef: "box.hung",
    headerFooter: running({ color: iris, fontWeight: "bold", rule: { style: "double", widthPt: .5, color: iris } }),
    questionNumbering: numbers(iris),
    tableStyle: { look: "header", filled: true }
  },
  {
    name: "色带",
    design: { css: design({ primary: navy, secondary: navyBlue, soft: "#edf2fa" }, "band", { lineHeight: 1.65 }) },
    page: { printBackground: true },
    boxStyles: {
      "box.navy": bandBox(navyBlue, "", "#f7f9fd"),
      "box.goal": bandBox(navyBlue, "学习目标", "#f7f9fd"),
      "box.knowledge": bandBox(navyBlue, "知识要点", "#f7f9fd"),
      "box.note": bandBox(navyWarm, "注意", "#fff8f3"),
      "box.method": bandBox(navyTeal, "方法总结", "#f3faf9"),
      "box.example": framed(filledBox(navy, undefined, "例题", { borderRadiusPt: 3 })),
      "box.practice": framed(filledBox(navyTeal, undefined, "变式训练", { borderRadiusPt: 3 }))
    },
    styles: classNumbers({ numberLook: "filled", color: navy }, { numberLook: "filled", color: navyTeal }),
    boxStyleRef: "box.navy",
    headerFooter: running({ color: navy, fontWeight: "bold" }),
    questionNumbering: numbers(navy, { style: "plain", frame: true }),
    tableStyle: { look: "header", filled: true }
  },
  {
    name: "描边",
    design: { css: design({ primary: plum, secondary: plumBlue, soft: "#fbebfb" }, "outline", { lineHeight: 1.65 }) },
    page: { printBackground: true },
    boxStyles: {
      "box.outline": shadowBox(plum, "#e3c6e7", ""),
      "box.goal": shadowBox(plum, "#e3c6e7", "学习目标"),
      "box.knowledge": shadowBox(plum, "#e3c6e7", "知识要点"),
      "box.note": shadowBox(plumRed, "#f5c2c2", "注意"),
      "box.method": shadowBox(plumBlue, "#bfdcf5", "方法总结")
    },
    styles: classNumbers({ numberLook: "outline", color: plum }, { numberLook: "outline", color: plumBlue }),
    boxStyleRef: "box.outline",
    headerFooter: running({ color: plum, fontWeight: "bold", rule: { style: "solid", widthPt: 1.25, color: plum } }),
    questionNumbering: numbers(plum),
    tableStyle: { look: "header" }
  },
  {
    name: "标签",
    design: { css: design({ primary: amber, secondary: amberTeal, soft: "#fff3e6" }, "tag", { lineHeight: 1.65 }) },
    page: { printBackground: true },
    boxStyles: {
      "box.amber": pillBox(amber, "#f3b37a", "#fffaf4", "", "✦", true),
      "box.goal": pillBox(amber, "#f3b37a", "#fffaf4", "学习目标", "✦", true),
      "box.knowledge": pillBox(amber, "#f3b37a", "#fffaf4", "知识要点", "✦", true),
      "box.note": pillBox(amberRed, "#efa39d", "#fff6f5", "注意", "!", true),
      "box.method": pillBox(amberTeal, "#8fd0cf", "#f2fafa", "方法总结", "✦", true),
      "box.example": framed(filledBox(amber, undefined, "例题", { borderRadiusPt: 8 })),
      "box.practice": framed(filledBox(amberTeal, undefined, "变式训练", { borderRadiusPt: 8 }))
    },
    styles: classNumbers({ numberLook: "pill", color: amber }, { numberLook: "pill", color: amberTeal }),
    boxStyleRef: "box.amber",
    headerFooter: running({ color: amber, fontWeight: "bold", rule: { style: "dotted", widthPt: 1.25, color: amber } }),
    questionNumbering: numbers(amber),
    tableStyle: { look: "stripes" }
  },
  {
    name: "清新",
    design: { css: design({ primary: leaf, secondary: leafTeal, soft: "#edf8f2" }, "round", { lineHeight: 1.65 }) },
    page: { printBackground: true },
    boxStyles: {
      "box.leaf": pillBox(leaf, "#a7d8bd", "#f3fbf6", "", "❀"),
      "box.goal": pillBox(leaf, "#a7d8bd", "#f3fbf6", "学习目标", "❀"),
      "box.knowledge": pillBox(leaf, "#a7d8bd", "#f3fbf6", "知识要点", "❀"),
      "box.note": pillBox(leafWarm, "#ebc98f", "#fffaf0", "注意", "!"),
      "box.method": pillBox(leafTeal, "#9fd3d3", "#f2fafa", "方法总结", "❀"),
      "box.example": framed(filledBox(leaf, undefined, "例题", { borderRadiusPt: 8 })),
      "box.practice": framed(filledBox(leafTeal, undefined, "变式训练", { borderRadiusPt: 8 }))
    },
    styles: classNumbers({ numberLook: "pill", color: leaf }, { numberLook: "pill", color: leafTeal }),
    boxStyleRef: "box.leaf",
    headerFooter: running({ color: leaf, rule: { style: "solid", widthPt: .75, color: "#7cc3a0" } }),
    questionNumbering: numbers(leaf),
    tableStyle: { look: "stripes" }
  },
  {
    name: "书卷",
    design: { css: design({ primary: cinnabar, secondary: bronze, soft: "#faf3e8" }, "kaiti", { lineHeight: 1.65 }) },
    boxStyles: {
      "box.scroll": classicBox(cinnabar, ""),
      "box.goal": classicBox(cinnabar, "学习目标"),
      "box.knowledge": classicBox(cinnabar, "知识要点"),
      "box.note": box({ border: solid(cinnabar, .75, "dashed"), borderRadiusPt: 2, paddingPt: pad(16, 16, 11, 16), frame: frame(cinnabar, "注意") }),
      "box.method": rulesBox(bronze, "方法总结"),
      "box.example": framed({ border: solid(cinnabar), paddingPt: pad(16, 16, 11, 16), frame: frame(cinnabar, "例题", { design: "double", labelPosition: "top-center" }) }),
      "box.practice": framed({ border: solid(bronze, .75, "dashed"), paddingPt: pad(15, 14, 10, 14), frame: frame(bronze, "变式训练") })
    },
    styles: classNumbers({ numberLook: "outline", color: cinnabar }, { numberLook: "outline", color: bronze }),
    boxStyleRef: "box.scroll",
    headerFooter: {
      header: { center: "{title}", style: { color: cinnabar, letterSpacingEm: .3, rule: { style: "double", widthPt: .5, color: cinnabar } } },
      footer: { center: "— {page} —", style: { color: cinnabar } }
    },
    questionNumbering: numbers(cinnabar),
    tableStyle: { look: "threeLine" }
  },
  {
    name: "胶囊",
    design: { css: design({ primary: sky, secondary: skyTeal, soft: "#e6f4fe" }, "capsule", { lineHeight: 1.65, solutions: "red" }) },
    page: { printBackground: true },
    boxStyles: {
      "box.sky": cardBox(sky, "#8ec8f6", "#eef6fd", ""),
      "box.goal": cardBox(sky, "#8ec8f6", "#eef6fd", "学习目标"),
      "box.knowledge": cardBox(sky, "#8ec8f6", "#eef6fd", "知识要点"),
      "box.note": cardBox(skyRed, "#f4a9aa", "#fff7f7", "注意"),
      "box.method": cardBox(skyTeal, "#83cdc1", "#f3fbf9", "方法总结"),
    },
    styles: classNumbers({ numberLook: "duo" }, { numberLook: "duo", color: skyTeal }),
    boxStyleRef: "box.sky",
    headerFooter: running({ color: sky, fontWeight: "bold", rule: { style: "solid", widthPt: 1.5, color: sky } }),
    questionNumbering: numbers(sky),
    tableStyle: { look: "header" }
  },
  {
    name: "页签",
    design: { css: design({ primary: violet, secondary: violetTeal, soft: "#f3f0ff" }, "soft", { lineHeight: 1.65 }) },
    page: { printBackground: true },
    boxStyles: {
      "box.violet": tabBox(violet, "#faf8ff", ""),
      "box.goal": tabBox(violet, "#faf8ff", "学习目标"),
      "box.knowledge": tabBox(violet, "#faf8ff", "知识要点"),
      "box.note": tabBox(violetRose, "#fff6f9", "注意"),
      "box.method": tabBox(violetTeal, "#f3faf9", "方法总结"),
      "box.example": framed(filledBox(violet, undefined, "例题", { borderRadiusPt: 6 })),
      "box.practice": framed(filledBox(violetTeal, undefined, "变式训练", { borderRadiusPt: 6 }))
    },
    styles: classNumbers({ numberLook: "filled", color: violet }, { numberLook: "filled", color: violetTeal }),
    boxStyleRef: "box.violet",
    headerFooter: running({ color: violet, rule: { style: "solid", widthPt: .75, color: "#b3a9e6" } }),
    questionNumbering: numbers(violet),
    tableStyle: { look: "header" }
  },
  {
    // For younger children: larger words on looser lines, round tags and dashed edges.
    name: "童趣",
    design: { css: design({ primary: lagoon, secondary: coral, soft: "#def7f9" }, "playful", { solutions: "tag" }) },
    page: { printBackground: true },
    body: { fontSizePt: 12, lineHeight: 1.75 },
    boxStyles: {
      "box.play": playBox(lagoon, "#7dcedc", "#f5fcfd", "", "★"),
      "box.goal": playBox(lagoon, "#7dcedc", "#f5fcfd", "学习目标", "★"),
      "box.knowledge": playBox(lagoon, "#7dcedc", "#f5fcfd", "知识要点", "★"),
      "box.note": playBox(coral, "#f5ae73", "#fffaf5", "注意", "!"),
      "box.method": playBox(sun, "#e9c162", "#fffdf2", "方法总结", "★")
    },
    styles: classNumbers({ numberLook: "pill", color: lagoon }, { numberLook: "pill", color: coral }),
    boxStyleRef: "box.play",
    headerFooter: running({ color: lagoon, fontWeight: "bold", rule: { style: "dotted", widthPt: 1.5, color: lagoon } }, "dash"),
    questionNumbering: numbers(lagoon),
    tableStyle: { look: "stripes" }
  },
  {
    // A band across the top with the header in white at the outer side, squared paper down the outer margin to the
    // edge, the page number on a disc there. The headings' words dark on the light colour.
    name: "方格",
    design: { css: design({ primary: squaredOrange.strong, secondary: squaredViolet.strong, soft: squaredOrange.soft }, "buckle", { lineHeight: 1.6, extra: [
      tagMarks(squaredOrange.strong), workbookNumberWeight,
      workbookSolutions({ text: "#b97034" }, { text: squaredViolet.strong }, ".9em")
    ].join("\n"), after: `h1, h2, h1::before, h1 .chalklee-heading-number { color: #1c2024; font-weight: 400; }` }) },
    page: { printBackground: true, marginsPt: squaredMargins, differentOddEven: true },
    boxStyles: workbookBoxes(squaredOrange.strong, squaredOrange.line, squaredOrange.faint, skyRed),
    styles: workbookClasses(squaredOrange.strong),
    boxStyleRef: "box.workbook",
    headerFooter: {
      header: { outer: "{title}", style: { fontSizePt: 12, color: "#ffffff", fontWeight: "bold" } },
      footer: { outer: "{page}", style: { fontSizePt: 12, color: "#1c2024", pageNumber: { look: "circle", color: squaredOrange.strong } } }
    },
    pageDecorations: bookDecorations(squaredMargins, ["header-band", "note-squares"], squaredOrange, squaredViolet),
    questionNumbering: numbers(squaredOrange.strong),
    answersInStem: { color: "#1c2024" },
    tableStyle: { look: "header" },
    tableOfContentsStyle: { titleLook: "blocks", leader: "dots" }
  },
  {
    // Lines to write on down a wide outer margin, the page number on a capsule under them; solutions on a ground of
    // their own, warm under 例题 and cool under 练习. Questions in the sans-serif.
    name: "笔记",
    design: { css: design({ primary: ruledTeal.strong, secondary: ruledOrange.strong, soft: ruledTeal.soft }, "buckle", { lineHeight: 1.6, extra: [
      `:is([data-chalklee-region="stem"], [data-chalklee-option]) p { font-family: ${YAHEI}; }`,
      workbookNumberWeight, workbookSolutions({ text: "#388194", ground: ruledOrange.soft }, { text: "#388194", ground: ruledTeal.soft })
    ].join("\n") }) },
    page: { printBackground: true, marginsPt: ruledMargins, differentOddEven: true },
    boxStyles: workbookBoxes(ruledTeal.strong, ruledTeal.line, ruledTeal.faint, skyRed),
    styles: workbookClasses(ruledTeal.strong),
    boxStyleRef: "box.workbook",
    headerFooter: {
      footer: { outer: "{page}", style: { fontSizePt: 11, color: ruledTeal.strong, pageNumber: { look: "pill", color: ruledTeal.strong } } }
    },
    pageDecorations: bookDecorations(ruledMargins, ["note-lines"], ruledTeal, ruledOrange),
    questionNumbering: numbers(ruledTeal.strong),
    answersInStem: { color: "#1c2024" },
    tableStyle: { look: "header" },
    tableOfContentsStyle: { titleLook: "blocks", firstLevelLook: "box", leader: "none" }
  },
  {
    // A tab across the outer half of the header, cut by pale stripes, over a heavy and a fine rule from edge to edge;
    // the page number ringed in the outer margin. Questions in the sans-serif.
    name: "斜条",
    design: { css: design({ primary: slantedRose.strong, secondary: slantedBrown.strong, soft: slantedRose.soft }, "buckle", { lineHeight: 1.6, extra: [
      `:is([data-chalklee-region="stem"], [data-chalklee-option]) p { font-family: ${YAHEI}; }`,
      workbookNumberWeight, workbookSolutions({ text: slantedBrown.strong }, { text: squaredViolet.strong })
    ].join("\n"), after: `h2::before, h2 .chalklee-heading-number { background: ${slantedLight}; }` }) },
    page: { printBackground: true, marginsPt: slantedMargins, differentOddEven: true },
    boxStyles: workbookBoxes(slantedRose.strong, slantedRose.line, slantedRose.soft, skyRed),
    styles: classNumbers({ numberLook: "duo", color: slantedRose.strong }, { numberLook: "duo", color: slantedLight, label: "练" }),
    boxStyleRef: "box.workbook",
    headerFooter: {
      // The tab's outer part is left for a lesson's short name, which the teacher writes there.
      header: { center: "{title}", style: { fontSizePt: 11, color: "#ffffff" } },
      footer: { outer: "{page}", style: { fontSizePt: 11, color: slantedRose.strong, pageNumber: { look: "halo", color: slantedRose.strong } } }
    },
    pageDecorations: bookDecorations(slantedMargins, ["header-tab"], slantedRose, slantedBrown),
    questionNumbering: numbers(slantedRose.strong),
    answersInStem: { color: "#1c2024" },
    tableStyle: { look: "header" },
    tableOfContentsStyle: { titleLook: "blocks", leader: "dots", firstLevelBold: false }
  }
];

/**
 * 例题 and 练习 are drawn in the template's 例题 and 练习 frames where it has them, numbered before their stems in its
 * own way. The template sets only the classes' frames and number looks: their numbering stays the document's, and the
 * paragraphs keep their own styles.
 */
export const CHALKLEE_BUILTIN_LAYOUTS: readonly ChalkLeeLayout[] = LAYOUTS.map(layout => layout.boxStyles?.["box.example"] ? {
  ...layout,
  styles: { version: 1, paragraphs: {}, categories: {
    2: { ...layout.styles?.categories?.[2], boxStyleRef: "box.example" },
    ...(layout.boxStyles["box.practice"] ? { 3: { ...layout.styles?.categories?.[3], boxStyleRef: "box.practice" } } : {})
  } }
} : layout);
