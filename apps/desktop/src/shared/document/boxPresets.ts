import type { ChalkLeeBoxFrame, ChalkLeeBoxStyle } from "@chalklee/format";

export type ChalkLeeBoxPresetGroup = "简洁" | "讲义" | "趣味" | "特别用途";

/** A box style shipped with the app, offered as an 外框 and to ChalkLee AI as a starting point. */
export interface ChalkLeeBoxPreset {
  /** Stable id; the style is copied into a document as `box.preset-<id>`. */
  id: string;
  name: string;
  group: ChalkLeeBoxPresetGroup;
  /** 黑白清楚: keeps its look in black-and-white print. 费墨: large dark or patterned areas, for screens. */
  tags: readonly ("黑白清楚" | "费墨")[];
  style: ChalkLeeBoxStyle;
}

export const CHALKLEE_BOX_PRESET_GROUPS: readonly ChalkLeeBoxPresetGroup[] = ["简洁", "讲义", "趣味", "特别用途"];

// Box style CSS selectors: the box itself, its title and the decoration layer over it.
const BOX = "[data-chalklee-box]";
const LABEL = `${BOX} > [data-chalklee-frame-label]`;
const DECO = `${BOX} > [data-chalklee-frame-decoration]`;
const svg = (body: string, width = 24, height = width) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${height}' width='${width}' height='${height}'>${body}</svg>`)}")`;
const pad = (top: number, right: number, bottom: number, left: number) => ({ top, right, bottom, left });
const frame = (accentColor: string, extra: Partial<ChalkLeeBoxFrame> = {}): ChalkLeeBoxFrame =>
  ({ label: "", design: "line", labelPosition: "top-left", labelStyle: "plain", accentColor, ...extra });
const solid = (color: string, widthPt = .75, style: "solid" | "dashed" | "dotted" = "solid") => ({ style, widthPt, color });
/** A title inside the box's top-left corner rather than on its top edge. */
const insideLabel = (top: string, left: string, extra = "") =>
  `${LABEL} { top: ${top}; left: ${left}; transform: none; padding: 0; background: transparent; ${extra} }`;
const icon = (picture: string) =>
  `${LABEL}::before { content: ""; display: inline-block; width: 11pt; height: 11pt; margin-right: 4pt; vertical-align: -1.5pt; background: ${picture} center / contain no-repeat; }`;

/** A white line drawing in a disc of the box's colour before a title inside the box. */
const chip = (color: string, picture: string) =>
  `${LABEL}::before { content: ""; display: inline-block; width: 16pt; height: 16pt; margin-right: 6pt; vertical-align: -4pt; border-radius: 50%; background: ${svg(`<g fill='none' stroke='#fff' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'>${picture}</g>`)} center / 10.5pt 10.5pt no-repeat ${color}; } ${LABEL} { line-height: 16pt; }`;

/** A filled pill title on the top edge in white, with a picture before it, optionally tilted. */
const pillLabel = (color: string, { tilt = 0, picture = "" } = {}) =>
  `${LABEL} { top: 0; left: 14pt; transform: translateY(-50%)${tilt ? ` rotate(${tilt}deg)` : ""}; padding: 2pt 11pt; background: ${color}; border-radius: 999pt; color: #ffffff; letter-spacing: .08em; }`
  + (picture ? ` ${LABEL}::before { content: ""; display: inline-block; width: 10pt; height: 10pt; margin-right: 4pt; vertical-align: -1.25pt; background: ${picture} center / contain no-repeat; }` : "");
/** Slanted strokes in turn along a strip `height` pt deep, long enough for any page: drawn as shapes, which print clean where a slanted gradient does not. */
const strokes = (colors: readonly string[], height: number, width: number, step: number) => {
  const across = 1200;
  const drawn = colors.map((color, index) => `<path fill='${color}' d='${Array.from({ length: Math.ceil(across / step / colors.length) + 1 }, (_, turn) => {
    const x = (turn * colors.length + index) * step;
    return `M${x} 0h${width}l-${height} ${height}h-${width}z`;
  }).join("")}'/>`).join("");
  return svg(drawn, across, height);
};
const strip = (picture: string, height: number, edge: "top" | "bottom") => `${picture} left ${edge} / 1200pt ${height}pt no-repeat`;
/** A stroke of the brush across the box, thick where it starts and thin where it ends, stretched to the box's width. */
const brush = (path: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 10' preserveAspectRatio='none'><path d='${path}' fill='#1c2024'/></svg>`)}")`;
const PETALS = [0, 72, 144, 216, 288].map(turn => `<path d='M12 11.2C8.6 8.4 8.8 3.6 10.6 1.8L12 3.4 13.4 1.8C15.2 3.6 15.4 8.4 12 11.2z' transform='rotate(${turn} 12 12)'/>`).join("");

const preset = (id: string, name: string, group: ChalkLeeBoxPresetGroup, tags: ChalkLeeBoxPreset["tags"], style: ChalkLeeBoxStyle): ChalkLeeBoxPreset =>
  ({ id, name, group, tags, style: { name, spaceBeforePt: 14, spaceAfterPt: 12, ...style } });

const corner = (path: string) => svg(`<path d='${path}' fill='none' stroke='#111' stroke-width='1.5'/>`, 14);
const meander = (path: string) => svg(`<path d='${path}' fill='none' stroke='#641723' stroke-width='1.2'/>`, 18);

export const CHALKLEE_BOX_PRESETS: readonly ChalkLeeBoxPreset[] = [
  // 简洁：线条为主，黑白打印清楚；浅底只有一层淡灰，转换原稿时认出的讲解用它。
  preset("shade", "浅底", "简洁", [], {
    backgroundColor: "#f3f4f6", borderRadiusPt: 3, paddingPt: pad(26, 13, 9, 13), spaceBeforePt: 8, spaceAfterPt: 8, frame: frame("#111111"),
    css: insideLabel("7pt", "13pt")
  }),
  preset("barline", "竖线", "简洁", ["黑白清楚"], {
    paddingPt: pad(21, 4, 3, 14), frame: frame("#111111"),
    css: `${BOX} { border-left: 2pt solid #111111; } ${insideLabel("2pt", "14pt")}`
  }),
  preset("line", "素线", "简洁", ["黑白清楚"], {
    border: solid("#111111"), paddingPt: pad(14, 14, 10, 14), frame: frame("#111111")
  }),
  preset("rounded", "细框圆角", "简洁", ["黑白清楚"], {
    border: solid("#8b8d98"), borderRadiusPt: 6, paddingPt: pad(27, 14, 10, 14), frame: frame("#111111"),
    css: insideLabel("8pt", "14pt")
  }),
  preset("double", "双线", "简洁", ["黑白清楚"], {
    border: solid("#111111", 1.25), paddingPt: pad(18, 18, 14, 18), frame: frame("#111111", { design: "double", labelPosition: "top-center" }),
    css: `${DECO} { opacity: 1; border-width: .5pt; } ${LABEL} { letter-spacing: .2em; padding-inline: 10pt; }`
  }),
  preset("corners", "角标", "简洁", ["黑白清楚"], {
    paddingPt: pad(27, 16, 13, 16), frame: frame("#111111"),
    css: `${DECO} { background: ${corner("M1 13V1h12")} left top no-repeat, ${corner("M1 1h12v12")} right top no-repeat, ${corner("M1 1v12h12")} left bottom no-repeat, ${corner("M13 1v12H1")} right bottom no-repeat; } ${insideLabel("8pt", "16pt")}`
  }),
  preset("dashed", "虚线提示", "简洁", ["黑白清楚"], {
    border: solid("#60646c", .75, "dashed"), borderRadiusPt: 8, paddingPt: pad(16, 16, 11, 16), frame: frame("#111111"),
    css: `${LABEL} { border: .75pt solid #111111; border-radius: 20pt; padding-inline: 9pt; }`
  }),
  preset("rules", "上下线", "简洁", ["黑白清楚"], {
    paddingPt: pad(23, 2, 10, 2), frame: frame("#111111"),
    css: `${BOX} { border-top: 1.5pt solid #111111; border-bottom: .75pt solid #111111; } ${insideLabel("5pt", "2pt", "letter-spacing: .1em;")}`
  }),

  // 讲义：一框一个主意，底色平涂，边线取同一色的浅档，标题取深档。
  preset("card", "知识卡", "讲义", [], {
    border: solid("#8ec8f6"), borderRadiusPt: 5, backgroundColor: "#f4faff", paddingPt: pad(17, 16, 11, 16),
    frame: frame("#0d74ce", { labelStyle: "filled" })
  }),
  preset("band", "题头色带", "讲义", [], {
    border: solid("#218358"), borderRadiusPt: 5, paddingPt: pad(30, 16, 11, 16), frame: frame("#218358", { design: "band" })
  }),
  preset("ribbon", "书签", "讲义", [], {
    border: solid("#efacb8"), backgroundColor: "#fff7f8", paddingPt: pad(18, 16, 11, 16), frame: frame("#ca244d", { design: "ribbon", labelStyle: "filled" })
  }),
  preset("inset", "嵌角", "讲义", [], {
    border: solid("#8da4ef"), borderRadiusPt: 5, paddingPt: pad(29, 15, 11, 15), frame: frame("#3a5bc7", { labelStyle: "filled" }),
    css: `${LABEL} { top: -.75pt; left: -.75pt; transform: none; padding: 3pt 14pt 3pt 15.75pt; border-radius: 5pt 0 10pt 0; }`
  }),
  preset("trapezoid", "梯形", "讲义", [], {
    border: solid("#53b9ab"), borderRadiusPt: 5, paddingPt: pad(30, 16, 11, 16), frame: frame("#008573", { labelPosition: "top-center", labelStyle: "filled" }),
    css: `${LABEL} { top: -.75pt; transform: translateX(-50%); padding: 3pt 24pt; border-radius: 0; letter-spacing: .1em; clip-path: polygon(0 0, 100% 0, calc(100% - 11pt) 100%, 11pt 100%); }`
  }),
  preset("plaque", "匾额", "讲义", [], {
    border: solid("#aa99ec"), borderRadiusPt: 8, paddingPt: pad(20, 16, 12, 16), spaceBeforePt: 16, frame: frame("#6550b9", { labelPosition: "top-center", labelStyle: "filled" }),
    css: `${LABEL} { padding: 2.5pt 18pt; border-radius: 999pt; letter-spacing: .12em; box-shadow: 0 0 0 2pt var(--chalklee-page-background, #ffffff), 0 0 0 2.75pt #aa99ec; }`
  }),
  preset("formula", "公式卡", "讲义", [], {
    border: solid("#abbdf9"), borderRadiusPt: 4, backgroundColor: "#f7f9ff", paddingPt: pad(28, 16, 12, 16), frame: frame("#3a5bc7", { labelPosition: "top-center" }),
    css: `${BOX} p { text-align: center; } ${LABEL} { top: 7pt; transform: translateX(-50%); padding: 0; background: transparent; letter-spacing: .12em; } ${LABEL}::before, ${LABEL}::after { content: ""; display: inline-block; width: 20pt; height: .75pt; margin: 0 7pt; vertical-align: middle; background: #3a5bc7; opacity: .55; }`
  }),
  preset("fold", "折角", "讲义", [], {
    border: solid("#e2a336"), backgroundColor: "#fefbe9", paddingPt: pad(27, 24, 11, 16), frame: frame("#ab6400"),
    css: `${insideLabel("8pt", "16pt")} ${DECO}::before { content: ""; position: absolute; top: -1.5pt; right: -1.5pt; width: 17pt; height: 17pt; background: var(--chalklee-page-background, #ffffff); clip-path: polygon(0 0, 100% 0, 100% 100%); } ${DECO}::after { content: ""; position: absolute; top: -.75pt; right: -.75pt; width: 16.25pt; height: 16.25pt; background: ${svg("<path d='M.75 .4V15.5H15.85z' fill='#fbe577' stroke='#e2a336' stroke-width='.75' stroke-linejoin='round'/>", 16.25)} center / 100% 100% no-repeat; }`
  }),
  preset("folder", "档案夹", "讲义", [], {
    border: solid("#8da4ef"), borderRadiusPt: 6, backgroundColor: "#f7f9ff", paddingPt: pad(12, 16, 11, 16), spaceBeforePt: 26, frame: frame("#3a5bc7"),
    css: `${BOX} { border-top-left-radius: 0 !important; } ${LABEL} { top: 0; left: -.75pt; transform: translateY(-100%); padding: 3pt 14pt 2.25pt 16pt; margin-top: .1pt; background: #f7f9ff; border: .75pt solid #8da4ef; border-bottom: 0; border-radius: 6pt 6pt 0 0; }`
  }),
  preset("side", "侧标", "讲义", [], {
    border: solid("#53b9ab"), borderRadiusPt: 5, paddingPt: pad(10, 14, 10, 42), frame: frame("#008573", { labelPosition: "left" }),
    css: `${BOX} { min-height: 70pt; } ${DECO} { right: auto; width: 28pt; background: #e0f8f3; border-radius: 4.25pt 0 0 4.25pt; } ${LABEL} { display: flex; align-items: center; justify-content: center; top: 0; bottom: 0; width: 28pt; max-height: none; transform: none; padding: 2pt 0 0; background: transparent; letter-spacing: 2pt; line-height: 1; }`
  }),

  preset("tabblue", "青蓝标签", "讲义", [], {
    backgroundColor: "#f2fafb", paddingPt: pad(30, 16, 12, 16), frame: frame("#107d98"),
    css: `${BOX} { border-top: 1.25pt solid #107d98; } ${LABEL} { top: -1.25pt; left: 16pt; transform: none; padding: 3.5pt 10pt 3pt; background: #107d98; border-radius: 0 0 4pt 4pt; color: #ffffff; }`
  }),
  preset("mint", "薄荷卡片", "讲义", [], {
    borderRadiusPt: 10, backgroundColor: "#f2fbf9", paddingPt: pad(33, 16, 13, 16), frame: frame("#027864"),
    css: `${LABEL} { top: 9pt; left: 13pt; transform: none; padding: 2pt 10pt 2pt 8pt; background: #c8f4e9; border-radius: 999pt; } ${icon(svg("<path d='M20.5 3.5C10 3.5 4.5 8.6 4.5 15.4c0 1.4.3 2.7.8 3.8C7.2 13.8 11 10.3 15.5 8.6 11.3 11.3 8.2 15 6.7 20.4 14.9 21.9 20.5 15.8 20.5 3.5z' fill='#027864'/>"))}`
  }),
  preset("topbar", "学术蓝条", "讲义", ["黑白清楚"], {
    paddingPt: pad(28, 2, 12, 2), frame: frame("#0d74ce"),
    css: `${BOX} { border-top: .75pt solid #8ec8f6; border-bottom: .75pt solid #8ec8f6; } ${DECO}::before { content: ""; position: absolute; top: -.75pt; left: 0; width: 44pt; height: 2.5pt; background: #0d74ce; } ${insideLabel("9pt", "2pt", "letter-spacing: .1em;")}`
  }),
  preset("book", "书本", "讲义", [], {
    border: solid("#dcbc9f"), borderRadiusPt: 5, backgroundColor: "#fcf9f6", paddingPt: pad(32, 16, 11, 16), frame: frame("#815e46"),
    css: `${insideLabel("8pt", "16pt")} ${chip("#815e46", "<path d='M12 6.5C10 5 7 4.5 4 4.8V18c3-.3 6 .2 8 1.7 2-1.5 5-2 8-1.7V4.8c-3-.3-6 .2-8 1.7zM12 6.5v13'/>")}`
  }),
  preset("pencil", "铅笔", "讲义", [], {
    border: solid("#8eceaa"), borderRadiusPt: 5, backgroundColor: "#f4fbf6", paddingPt: pad(32, 16, 11, 16), frame: frame("#218358"),
    css: `${insideLabel("8pt", "16pt")} ${chip("#218358", "<path d='M4 20l1.2-4.6L16.6 4a2.1 2.1 0 0 1 3 3L8.2 18.6zM14.4 6.2l3 3'/>")}`
  }),
  preset("star", "星标", "讲义", [], {
    border: solid("#f4a9aa"), borderRadiusPt: 5, backgroundColor: "#fff7f7", paddingPt: pad(32, 16, 11, 16), frame: frame("#ce2c31"),
    css: `${insideLabel("8pt", "16pt")} ${chip("#ce2c31", "<path d='M12 4l2.4 5 5.6.7-4.1 3.8 1 5.5L12 16.4 7.1 19l1-5.5L4 9.7 9.6 9z' fill='#fff'/>")}`
  }),

  // 趣味：手账风格，每款只有一样东西是画上去的。
  preset("sticky", "便签", "趣味", [], {
    backgroundColor: "#fff7c2", paddingPt: pad(28, 16, 13, 16), spaceBeforePt: 18, frame: frame("#ab6400"),
    css: `${DECO}::before { content: ""; position: absolute; top: -7pt; left: 50%; width: 58pt; height: 14pt; margin-left: -29pt; background: #f3d673; opacity: .75; transform: rotate(-2deg); } ${insideLabel("9pt", "16pt")}`
  }),
  preset("notebook", "笔记本", "趣味", ["黑白清楚"], {
    border: solid("#b9bbc6"), borderRadiusPt: 6, paddingPt: pad(28, 15, 12, 40), frame: frame("#3a5bc7"),
    css: `${DECO}::before { content: ""; position: absolute; top: 0; bottom: 0; left: 28pt; border-left: .75pt solid #f4a9aa; } ${DECO}::after { content: ""; position: absolute; top: 8pt; bottom: 8pt; left: 11pt; border-left: 5pt dotted #b9bbc6; } ${insideLabel("9pt", "40pt")}`
  }),
  preset("grid", "方格纸", "趣味", [], {
    border: solid("#8ec8f6"), paddingPt: pad(20, 16, 12, 16), frame: frame("#0d74ce"),
    css: `${BOX} { background-image: linear-gradient(#e6f4fe 1px, transparent 1px), linear-gradient(90deg, #e6f4fe 1px, transparent 1px); background-size: 14px 14px; } ${LABEL} { border: .75pt solid #8ec8f6; border-radius: 3pt; padding: 1.5pt 9pt; background: #ffffff; }`
  }),
  preset("bubble", "对话气泡", "趣味", ["黑白清楚"], {
    border: solid("#60646c"), borderRadiusPt: 12, paddingPt: pad(17, 16, 12, 16), spaceAfterPt: 20, frame: frame("#1c2024"),
    css: `${DECO}::after { content: ""; position: absolute; bottom: -8.5pt; left: 26pt; width: 15pt; height: 8.75pt; background: ${svg("<path d='M0 0H15V.75C11 1.5 7 4.5 4.5 8 4.7 5 3.5 2 0 .75z' fill='#ffffff'/><path d='M0 .4C3.5 2 4.7 5 4.5 8 7 4.5 11 1.5 15 .4' fill='none' stroke='#60646c' stroke-width='.75' stroke-linejoin='round'/>", 15, 8.75)} center / 100% 100% no-repeat; } ${icon(svg("<g fill='none' stroke='#1c2024' stroke-width='2' stroke-linecap='round'><circle cx='12' cy='8' r='4'/><path d='M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6'/></g>"))}`
  }),
  preset("warning", "警示条", "趣味", [], {
    backgroundColor: "#fff7ed", paddingPt: pad(33, 16, 12, 16), frame: frame("#cc4e00"),
    css: `${DECO} { background: ${strip(strokes(["#cc4e00"], 5, 7, 12), 5, "top")}; } ${insideLabel("13pt", "16pt")} ${icon(svg("<path d='M10.3 3.9L1.9 18.5A2 2 0 0 0 3.6 21.5H20.4A2 2 0 0 0 22.1 18.5L13.7 3.9A2 2 0 0 0 10.3 3.9z' fill='#cc4e00'/><path d='M12 9v5' stroke='#fff' stroke-width='2.2' stroke-linecap='round'/><circle cx='12' cy='17.6' r='1.3' fill='#fff'/>"))}`
  }),
  preset("idea", "灯泡提示", "趣味", [], {
    border: solid("#e9c162"), borderRadiusPt: 8, backgroundColor: "#fefbe9", paddingPt: pad(19, 16, 12, 16), frame: frame("#ab6400"),
    css: `${LABEL} { border: .75pt solid #e9c162; border-radius: 999pt; padding: 2pt 11pt 2pt 8pt; } ${icon(svg("<g fill='none' stroke='#ab6400' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='M9 18h6M10 22h4'/><path d='M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z'/></g>"))}`
  }),

  preset("lively", "活力便签", "趣味", [], {
    border: solid("#f5ae73", 1, "dashed"), borderRadiusPt: 10, backgroundColor: "#fff7ed", paddingPt: pad(21, 16, 13, 16), spaceBeforePt: 16, frame: frame("#cc4e00"),
    css: pillLabel("#ef5f00", { tilt: -2.5 })
  }),
  preset("sakura", "樱花", "趣味", [], {
    borderRadiusPt: 10, backgroundColor: "#fef7f9", paddingPt: pad(30, 16, 13, 16), spaceBeforePt: 18, frame: frame("#cb1d63"),
    css: `${insideLabel("9pt", "16pt", "letter-spacing: .08em;")} ${DECO}::after { content: ""; position: absolute; top: -9pt; right: 14pt; width: 44pt; height: 26pt; background: ${svg(`<g transform='translate(18 0)' fill='#eaacc3'>${PETALS}<circle cx='12' cy='12' r='1.7' fill='#fef7f9'/></g><g transform='translate(0 8) scale(.62) rotate(20 12 12)' fill='#f3bed1'>${PETALS}<circle cx='12' cy='12' r='1.9' fill='#fef7f9'/></g>`, 44, 26)} center / 100% 100% no-repeat; }`
  }),
  preset("dots", "糖果波点", "趣味", [], {
    border: solid("#8ec8f6", 3, "dotted"), borderRadiusPt: 12, paddingPt: pad(21, 16, 13, 16), spaceBeforePt: 16, frame: frame("#0d74ce"),
    css: pillLabel("#0588f0")
  }),
  preset("clip", "回形针", "趣味", [], {
    border: solid("#cdced6"), borderRadiusPt: 3, paddingPt: pad(28, 34, 12, 16), spaceBeforePt: 18, frame: frame("#3a5bc7"),
    css: `${insideLabel("9pt", "16pt")} ${DECO}::after { content: ""; position: absolute; top: -9pt; right: 14pt; width: 12pt; height: 32pt; transform: rotate(6deg); background: ${svg("<path d='M3 9v17a5 5 0 0 0 10 0V6.5a3.5 3.5 0 0 0-7 0V25a2 2 0 0 0 4 0V10' fill='none' stroke='#3a5bc7' stroke-width='1.5' stroke-linecap='round'/>", 16, 36)} center / contain no-repeat; }`
  }),

  // 特别用途：投屏、传统文化单元或强调重点。
  preset("chalkboard", "黑板", "特别用途", ["费墨"], {
    border: solid("#a07553", 4.5), borderRadiusPt: 4, backgroundColor: "#193b2d", paddingPt: pad(29, 16, 14, 16), frame: frame("#ffee9c"),
    css: `${BOX} { color: #f4fbf6; } ${insideLabel("10pt", "16pt", "letter-spacing: .1em; color: #ffee9c;")} ${DECO}::after { content: ""; position: absolute; right: 18pt; bottom: 0; width: 22pt; height: 3pt; border-radius: 1.5pt 1.5pt 0 0; background: #f4fbf6; }`
  }),
  preset("classic", "古典", "特别用途", ["黑白清楚"], {
    border: solid("#641723"), paddingPt: pad(22, 22, 16, 22), frame: frame("#641723", { design: "double", labelPosition: "top-center" }),
    css: `${DECO} { opacity: 1; border-width: .5pt; background: ${meander("M1 17V1h16M5 13V5h8v4H9")} 2pt 2pt no-repeat, ${meander("M17 17V1H1M13 13V5H5v4h4")} calc(100% - 2pt) 2pt no-repeat, ${meander("M1 1v16h16M5 5v8h8V9H9")} 2pt calc(100% - 2pt) no-repeat, ${meander("M17 1v16H1M13 5v8H5V9h4")} calc(100% - 2pt) calc(100% - 2pt) no-repeat; } ${LABEL} { font-family: "Songti SC", "STSong", "SimSun", serif; font-size: 11pt; letter-spacing: .3em; padding-inline: 12pt; } ${LABEL}::before, ${LABEL}::after { content: ""; display: inline-block; width: 3.5pt; height: 3.5pt; margin: 0 8pt; vertical-align: 2.25pt; background: #641723; transform: rotate(45deg); } ${LABEL}::after { margin-left: 5pt; }`
  }),
  preset("seal", "印章", "特别用途", [], {
    border: solid("#111111"), paddingPt: pad(13, 62, 10, 14), frame: frame("#ce2c31"),
    css: `${BOX} { min-height: 58pt; } ${LABEL} { left: auto; right: 13pt; top: 10pt; transform: rotate(-5deg); box-sizing: border-box; width: auto; height: 37pt; max-width: none; padding: 3pt 2.5pt 1.5pt; writing-mode: vertical-rl; white-space: normal; line-height: 1.15; letter-spacing: 1.5pt; color: #ce2c31; border: 1.5pt solid #ce2c31; border-radius: 3pt; background: var(--chalklee-page-background, #ffffff); font-family: "Songti SC", "STSong", "SimSun", serif; font-size: 11.5pt; font-weight: 700; } ${LABEL} * { display: inline !important; white-space: normal !important; }`
  }),
  preset("kraft", "牛皮纸", "特别用途", [], {
    borderRadiusPt: 4, backgroundColor: "#f0e4d9", paddingPt: pad(23, 18, 15, 18), spaceBeforePt: 18, frame: frame("#815e46"),
    css: `${DECO} { inset: 3.5pt; border: .75pt dashed #cea37e; border-radius: 2pt; } ${LABEL} { left: 16pt; transform: translateY(-50%) rotate(-2deg); padding: 2pt 11pt 2pt 8pt; background: #fcf9f6; border: .75pt solid #cea37e; border-radius: 2pt 10pt 10pt 2pt; } ${LABEL}::before { content: ""; display: inline-block; box-sizing: border-box; width: 4.5pt; height: 4.5pt; margin-right: 6pt; vertical-align: 1.25pt; border: .75pt solid #cea37e; border-radius: 50%; }`
  }),
  preset("airmail", "航空信", "特别用途", [], {
    border: solid("#c1d0ff"), paddingPt: pad(33, 18, 19, 18), frame: frame("#3a5bc7"),
    css: `${DECO} { inset: -.75pt; background: ${strip(strokes(["#dc3e42", "#3a5bc7"], 5, 9, 14), 5, "top")}, ${strip(strokes(["#dc3e42", "#3a5bc7"], 5, 9, 14), 5, "bottom")}; } ${insideLabel("13pt", "18pt", "letter-spacing: .08em;")} ${icon(svg("<g fill='none' stroke='#3a5bc7' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><rect x='2.5' y='5' width='19' height='14' rx='2'/><path d='M3 7l9 6.5L21 7'/></g>"))}`
  }),
  preset("ink", "墨韵", "特别用途", ["黑白清楚"], {
    paddingPt: pad(33, 6, 14, 6), frame: frame("#1c2024"),
    css: `${DECO} { background: ${brush("M0 1.5C.4 0 2 0 5 .3L100 4.6V5.4L5 9.3C2 10 .5 9 0 7z")} left top / 100% 2.75pt no-repeat, ${brush("M100 3C99.6 1 98 .5 95 1L0 4.6V5.4L95 8.5C98 9 99.5 8.5 100 7z")} left bottom / 100% 2pt no-repeat; } ${insideLabel("9pt", "6pt")} ${LABEL} * { font-family: "Kaiti SC", "STKaiti", "KaiTi", serif !important; font-size: 13pt !important; font-weight: 700 !important; letter-spacing: .2em !important; } ${LABEL}::after { content: ""; display: inline-block; width: 6.5pt; height: 6.5pt; margin-left: 3pt; vertical-align: -1.75pt; border-radius: 1pt; background: #ce2c31; }`
  }),
  preset("scroll", "卷轴", "特别用途", [], {
    backgroundColor: "#fcf9f6", paddingPt: pad(32, 26, 14, 26), frame: frame("#815e46", { labelPosition: "top-center" }),
    css: `${BOX} { border-top: .75pt solid #dcbc9f; border-bottom: .75pt solid #dcbc9f; } ${DECO}::before, ${DECO}::after { content: ""; position: absolute; top: -5pt; bottom: -5pt; width: 6pt; border-radius: 3pt; background: #a07553; } ${DECO}::before { left: 0; } ${DECO}::after { right: 0; } ${LABEL} { top: 8pt; transform: translateX(-50%); padding: 0 0 0 .3em; background: transparent; font-family: "Kaiti SC", "STKaiti", "KaiTi", serif; font-size: 13pt; font-weight: 700; letter-spacing: .3em; }`
  }),
  preset("notes", "笔记横线", "特别用途", ["黑白清楚"], {
    border: solid("#b9bbc6"), borderRadiusPt: 5, paddingPt: pad(27, 14, 94, 14), frame: frame("#1c2024"),
    css: `${insideLabel("8pt", "14pt")} ${DECO}::after { content: ""; position: absolute; left: 14pt; right: 14pt; bottom: 14pt; height: 66pt; background: linear-gradient(#cdced6, #cdced6) left 0 / 100% .75pt no-repeat, linear-gradient(#cdced6, #cdced6) left 33.3% / 100% .75pt no-repeat, linear-gradient(#cdced6, #cdced6) left 66.6% / 100% .75pt no-repeat, linear-gradient(#cdced6, #cdced6) left 100% / 100% .75pt no-repeat; }`
  }),
  preset("cut", "剪切线", "特别用途", ["黑白清楚"], {
    border: solid("#60646c", .75, "dashed"), paddingPt: pad(28, 16, 12, 16), spaceBeforePt: 16, frame: frame("#1c2024", { labelPosition: "top-center" }),
    css: `${LABEL} { top: 8pt; transform: translateX(-50%); padding: 0; background: transparent; letter-spacing: .12em; } ${DECO}::after { content: ""; position: absolute; top: -6.5pt; left: 12pt; width: 18pt; height: 12pt; background: ${svg("<g fill='none' stroke='#1c2024' stroke-width='1.5' stroke-linecap='round'><circle cx='6' cy='6' r='2.6'/><circle cx='6' cy='18' r='2.6'/><path d='M20 4L8.1 16.1M14.5 14.5L20 20M8.1 7.9L12 12'/></g>")} var(--chalklee-page-background, #ffffff) center / 12pt 12pt no-repeat; }`
  })
];

export const chalkLeeBoxPresetStyleName = (id: string) => `box.preset-${id}`;

/** The look explanations recognised in an original get where it draws no frame round them. */
export const CHALKLEE_KNOWLEDGE_BOX_PRESET = "shade";

/** 无: a 学习目标 set as the words round it are, with neither a frame nor a title. Only 正文's blocks may be. */
export const CHALKLEE_FRAMELESS_STYLE: ChalkLeeBoxStyle = {
  border: { style: "none", widthPt: 0, color: "#111111" }, paddingPt: pad(0, 0, 0, 0), frame: frame("#111111"), css: `${LABEL} { display: none; }`
};
