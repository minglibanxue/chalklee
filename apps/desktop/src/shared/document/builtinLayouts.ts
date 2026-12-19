import type { ChalkLeeBoxFrame, ChalkLeeBoxStyle, ChalkLeeCategoryNumbering, ChalkLeeHeaderFooter, ChalkLeeQuestionNumbering, ChalkLeeRunningLineStyle, ChalkLeeStyleTable } from "@chalklee/format";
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
/** A box for a question (例题, 变式训练): kept whole on a page. */
const framed = (style: ChalkLeeBoxStyle): ChalkLeeBoxStyle => ({ spaceBeforePt: 14, spaceAfterPt: 10, breakInside: "avoid", ...style });

const headings = (id: string) => {
  const preset = CHALKLEE_HEADING_PRESETS.find(item => item.id === id)!;
  return preset.css ? `/* chalklee-headings: ${preset.id} */\n${preset.css}\n/* end chalklee-headings */` : "";
};
/** Colours headings and boxes share, the heading look, and the touches every handout layout has. */
const solutions = (id: string) => chalkLeeDesignWithSolutionPreset("", CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === id)!);
const design = (palette: { primary: string; secondary: string; soft: string }, headingId: string, { lineHeight, extra = "", solutions: solutionId }: { lineHeight?: number; extra?: string; solutions?: string } = {}) => [
  `:root { --design-primary: ${palette.primary}; --design-secondary: ${palette.secondary}; --design-soft: ${palette.soft};${lineHeight ? ` line-height: ${lineHeight} !important;` : ""} }`,
  `[data-role="subtitle"] { text-align: center; color: #4b5563; letter-spacing: .08em; margin-bottom: 4pt; }`,
  `[data-role="byline"] { text-align: center; color: #6b7280; font-size: 9.5pt; margin-bottom: 8pt; }`,
  // Bold words in a box take the box's own colour: red in 注意, the layout's colour elsewhere.
  `${BOX} strong { color: var(--chalklee-frame-accent, ${palette.primary}); }`,
  extra,
  headings(headingId),
  solutionId ? solutions(solutionId) : ""
].filter(Boolean).join("\n");

const running = (style: ChalkLeeRunningLineStyle, footer: "page" | "dash" = "page"): ChalkLeeHeaderFooter => ({
  header: { left: "{title}", style },
  footer: { center: footer === "dash" ? "— {page} —" : "第 {page} 页／共 {pages} 页" }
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

const blue = "#1d4f91", green = "#2e7d4f", orange = "#d9822b";
const indigo = "#1f2d5c", ember = "#cc4e00", alarm = "#ce2c31";
const sky = "#0d74ce", skyTeal = "#0d8a7c", skyRed = "#ce2c31";
const navy = "#1e3a6e", navyTeal = "#0f766e", navyWarm = "#c2410c";
const amber = "#e8710a", amberTeal = "#0e8a8a", amberRed = "#d9342b";
const leaf = "#2b8a5e", leafTeal = "#2c7a7b", leafWarm = "#c97a08";
const cinnabar = "#8b2c2c", bronze = "#9a6b2f";
const violet = "#5b4bb7", violetRose = "#c2255c", violetTeal = "#0f766e";
const numbers = (color: string, extra: ChalkLeeQuestionNumbering = {}): ChalkLeeQuestionNumbering => ({ color, ...extra });
/** How 例 (二类) and 练习 (三类) are numbered where a template draws their numbers rather than framing them. */
const classNumbers = (example: ChalkLeeCategoryNumbering, practice: ChalkLeeCategoryNumbering): ChalkLeeStyleTable =>
  ({ version: 1, paragraphs: {}, categories: { 2: example, 3: practice } });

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
    questionNumbering: numbers(indigo)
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
      "box.note": box({ border: solid("#6b7280", .75, "dashed"), borderRadiusPt: 4, paddingPt: pad(25, 16, 11, 16), frame: frame(grey, "注意"), css: insideLabel("8pt", "16pt", "font-size: 10pt; letter-spacing: .06em;") }),
      "box.method": rulesBox(grey, "方法总结"),
      "box.example": framed({ border: solid("#9ca3af"), borderRadiusPt: 4, paddingPt: pad(15, 14, 10, 14), frame: frame(grey, "例题") }),
      "box.practice": framed({ border: solid("#9ca3af", .75, "dashed"), borderRadiusPt: 4, paddingPt: pad(15, 14, 10, 14), frame: frame(grey, "变式训练") })
    },
    boxStyleRef: "box.quiet",
    headerFooter: { header: { center: "{title}", style: { fontSizePt: 9, color: "#6b7280", letterSpacingEm: .2 } }, footer: { center: "— {page} —", style: { fontSizePt: 9, color: "#6b7280" } } },
    questionNumbering: numbers(ink)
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
    boxStyleRef: "box.handout",
    headerFooter: { header: { left: "{title}", right: "第 {page} 页／共 {pages} 页", rule: true }, color: "#374151", ruleColor: "#4b5563" }
  },
  {
    name: "色带",
    design: { css: design({ primary: navy, secondary: "#2f6db5", soft: "#edf2fa" }, "band", { lineHeight: 1.65 }) },
    page: { printBackground: true },
    boxStyles: {
      "box.navy": bandBox(navy, "", "#f7f9fd"),
      "box.goal": bandBox(navy, "学习目标", "#f7f9fd"),
      "box.knowledge": bandBox(navy, "知识要点", "#f7f9fd"),
      "box.note": bandBox(navyWarm, "注意", "#fff8f3"),
      "box.method": bandBox(navyTeal, "方法总结", "#f3faf9"),
      "box.example": framed(filledBox(navy, undefined, "例题", { borderRadiusPt: 3 })),
      "box.practice": framed(filledBox(navyTeal, undefined, "变式训练", { borderRadiusPt: 3 }))
    },
    boxStyleRef: "box.navy",
    headerFooter: running({ color: navy, fontWeight: "bold", rule: { style: "solid", widthPt: 1, color: navy } }),
    questionNumbering: numbers(navy, { style: "plain", frame: true })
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
    boxStyleRef: "box.amber",
    headerFooter: running({ color: amber, fontWeight: "bold", rule: { style: "dotted", widthPt: 1.25, color: amber } }),
    questionNumbering: numbers(amber)
  },
  {
    name: "清新",
    design: { css: design({ primary: leaf, secondary: leafTeal, soft: "#edf8f2" }, "bar", { lineHeight: 1.65 }) },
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
    boxStyleRef: "box.leaf",
    headerFooter: running({ color: leaf, rule: { style: "solid", widthPt: .75, color: "#7cc3a0" } }),
    questionNumbering: numbers(leaf)
  },
  {
    name: "书卷",
    design: { css: design({ primary: cinnabar, secondary: bronze, soft: "#faf3e8" }, "accent", { lineHeight: 1.65 }) },
    boxStyles: {
      "box.scroll": classicBox(cinnabar, ""),
      "box.goal": classicBox(cinnabar, "学习目标"),
      "box.knowledge": classicBox(cinnabar, "知识要点"),
      "box.note": box({ border: solid(cinnabar, .75, "dashed"), borderRadiusPt: 2, paddingPt: pad(16, 16, 11, 16), frame: frame(cinnabar, "注意") }),
      "box.method": rulesBox(bronze, "方法总结"),
      "box.example": framed({ border: solid(cinnabar), paddingPt: pad(16, 16, 11, 16), frame: frame(cinnabar, "例题", { design: "double", labelPosition: "top-center" }) }),
      "box.practice": framed({ border: solid(bronze, .75, "dashed"), paddingPt: pad(15, 14, 10, 14), frame: frame(bronze, "变式训练") })
    },
    boxStyleRef: "box.scroll",
    headerFooter: {
      header: { center: "{title}", style: { color: cinnabar, letterSpacingEm: .3, rule: { style: "double", widthPt: .5, color: cinnabar } } },
      footer: { center: "— {page} —", style: { color: cinnabar } }
    },
    questionNumbering: numbers(cinnabar)
  },
  {
    name: "胶囊",
    design: { css: design({ primary: sky, secondary: "#0090ff", soft: "#e6f4fe" }, "capsule", { lineHeight: 1.65, solutions: "red" }) },
    page: { printBackground: true },
    boxStyles: {
      "box.sky": cardBox(sky, "#8ec8f6", "#eef6fd", ""),
      "box.goal": cardBox(sky, "#8ec8f6", "#eef6fd", "学习目标"),
      "box.knowledge": cardBox(sky, "#8ec8f6", "#eef6fd", "知识要点"),
      "box.note": cardBox(skyRed, "#f4a9aa", "#fff7f7", "注意"),
      "box.method": cardBox(skyTeal, "#8bd1c4", "#f1faf8", "方法总结"),
    },
    styles: classNumbers({ numberLook: "duo" }, { numberLook: "duo", color: skyTeal }),
    boxStyleRef: "box.sky",
    headerFooter: running({ color: sky, fontWeight: "bold", rule: { style: "solid", widthPt: 1.5, color: sky } }),
    questionNumbering: numbers(sky)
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
    boxStyleRef: "box.violet",
    headerFooter: running({ color: violet, rule: { style: "solid", widthPt: .75, color: "#b3a9e6" } }),
    questionNumbering: numbers(violet)
  }
];

/**
 * 例题 and 练习 are drawn in the template's 例题 and 练习 frames, numbered before their stems as ever; a template without
 * them numbers the classes in its own way. The template sets only the classes' frames and number looks: their
 * numbering stays the document's, and the paragraphs keep their own styles.
 */
export const CHALKLEE_BUILTIN_LAYOUTS: readonly ChalkLeeLayout[] = LAYOUTS.map(layout => layout.boxStyles?.["box.example"] ? {
  ...layout,
  styles: { version: 1, paragraphs: {}, categories: { 2: { boxStyleRef: "box.example" }, ...(layout.boxStyles["box.practice"] ? { 3: { boxStyleRef: "box.practice" } } : {}) } }
} : layout);
