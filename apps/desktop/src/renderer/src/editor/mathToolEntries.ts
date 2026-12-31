import { markedArcs } from "../../../shared/document/mathLatex";
import type { MathOverMark, MathScript } from "./mathFieldTyping";

/**
 * What the formula tools write: structures to fill in, symbols, function names and kept formulas. `latex` is written
 * at the caret, `#0` taking what is selected and `#?` leaving a box to fill; `over` marks the letters just typed
 * instead. `preview` is what the button shows when the written formula would not read well on its own.
 */
export interface MathToolEntry {
  label: string;
  latex: string;
  preview?: string;
  over?: MathOverMark;
  blank?: "line" | "pair";
  /** A power or an index, written on what is just before the caret as typing ^ or _ does. */
  script?: MathScript;
  /** Typed as it is, on the keyboard. */
  typed?: string;
}

export interface MathToolSection {
  label?: string;
  entries: readonly MathToolEntry[];
}

export interface MathStructureGroup {
  id: "frac-root" | "script-mark" | "bracket-system" | "operator-science";
  label: string;
  /** Columns in the group's own popover grid so rows sit neatly without trailing holes. */
  columns: 3 | 4;
  sections: readonly MathToolSection[];
}

export interface MathToolGroup {
  id: string;
  label: string;
  /** Structures show their names under them; functions are words. */
  look: "structure" | "symbol" | "word";
  entries: readonly MathToolEntry[];
}

const symbol = (label: string, latex: string, preview?: string): MathToolEntry => ({ label, latex, ...(preview ? { preview } : {}) });
const key = (label: string, latex: string, typed: string, preview?: string): MathToolEntry => ({ ...symbol(label, latex, preview), typed });

/** Printed writing space within a formula, including a pair of lines under a single brace. */
const line = (units: number) => "\\underline{" + "\\qquad".repeat(units) + "}";
export const MATH_BLANK = { label: "填空线", blank: "line" as const, latex: line(2), preview: "\\underline{\\qquad}" };
export const MATH_BLANK_PAIR = {
  label: "两行填空", blank: "pair" as const,
  latex: "\\begin{cases}" + line(2) + "\\\\" + line(2) + "\\end{cases}",
  preview: "\\begin{cases}\\underline{\\qquad}\\\\\\underline{\\qquad}\\end{cases}"
};

/**
 * The structures grouped as peers in the toolbar: fractions and roots, scripts and over-marks, brackets and systems,
 * and calculus, counting and science. Narrow toolbars and floating bars collapse them into one combined list.
 */
export const CHALKLEE_MATH_STRUCTURE_GROUPS: readonly MathStructureGroup[] = [
  { id: "frac-root", label: "分式根式", columns: 4, sections: [
    { entries: [
      { label: "分数", latex: "\\frac{#0}{#?}", preview: "\\frac{a}{b}" },
      { label: "根号", latex: "\\sqrt{#0}", preview: "\\sqrt{x}" },
      { label: "立方根", latex: "\\sqrt[3]{#0}", preview: "\\sqrt[3]{x}" },
      { label: "n 次方根", latex: "\\sqrt[#?]{#0}", preview: "\\sqrt[n]{x}" }
    ] }
  ] },
  { id: "script-mark", label: "上下标", columns: 3, sections: [
    { entries: [
      { label: "上标", latex: "#0^{#?}", preview: "x^{2}", script: "superscript" },
      { label: "下标", latex: "#0_{#?}", preview: "x_{1}", script: "subscript" },
      { label: "上下标", latex: "#0_{#?}^{#?}", preview: "x_{1}^{2}", script: "both" },
      { label: "向量", latex: "\\overrightarrow{#0}", preview: "\\overrightarrow{AB}", over: "vector" },
      { label: "弧", latex: "\\overset{\\frown}{#0}", preview: markedArcs("\\overset{\\frown}{AB}"), over: "arc" },
      { label: "上划线", latex: "\\overline{#0}", preview: "\\overline{x}", over: "bar" }
    ] }
  ] },
  { id: "bracket-system", label: "括号方程", columns: 4, sections: [
    { label: "括号", entries: [
      { label: "绝对值", latex: "\\left|#0\\right|", preview: "\\left|x\\right|" },
      { label: "小括号", latex: "\\left(#0\\right)", preview: "\\left(x\\right)", typed: "(" },
      { label: "中括号", latex: "\\left[#0\\right]", preview: "\\left[x\\right]", typed: "[" },
      { label: "大括号", latex: "\\left\\{#0\\right\\}", preview: "\\left\\{x\\right\\}", typed: "{" }
    ] },
    { label: "方程与矩阵", entries: [
      { label: "方程组", latex: "\\begin{cases}#0\\\\#?\\end{cases}", preview: "\\begin{cases}x\\\\y\\end{cases}" },
      { label: "三行方程组", latex: "\\begin{cases}#0\\\\#?\\\\#?\\end{cases}", preview: "\\begin{cases}x\\\\y\\\\z\\end{cases}" },
      { label: "分段函数", latex: "\\begin{cases}#?, & #?\\\\#?, & #?\\end{cases}", preview: "\\begin{cases}1, & x>0\\\\0, & x\\le 0\\end{cases}" },
      { label: "矩阵", latex: "\\begin{pmatrix}#?&#?\\\\#?&#?\\end{pmatrix}", preview: "\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}" },
      { label: "行列式", latex: "\\begin{vmatrix}#?&#?\\\\#?&#?\\end{vmatrix}", preview: "\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}" }
    ] },
    { label: "填空", entries: [
      { label: "短填空线", blank: "line", latex: line(1), preview: "\\underline{\\quad}" },
      MATH_BLANK,
      { label: "长填空线", blank: "line", latex: line(3), preview: "\\underline{\\qquad\\quad}" },
      MATH_BLANK_PAIR
    ] }
  ] },
  { id: "operator-science", label: "运算理化", columns: 4, sections: [
    { label: "求和、积分与计数", entries: [
      { label: "求和", latex: "\\sum_{#?}^{#?}", preview: "\\sum_{i=1}^{n}" },
      { label: "积分", latex: "\\int_{#?}^{#?}", preview: "\\int_{a}^{b}" },
      { label: "极限", latex: "\\lim_{#?}", preview: "\\lim_{x\\to 0}" },
      { label: "对数", latex: "\\log_{#?}#?", preview: "\\log_{a}x" },
      { label: "组合数", latex: "\\mathrm{C}_{#?}^{#?}", preview: "\\mathrm{C}_{n}^{m}" },
      { label: "排列数", latex: "\\mathrm{A}_{#?}^{#?}", preview: "\\mathrm{A}_{n}^{m}" }
    ] },
    { label: "理化与文字", entries: [
      { label: "条件箭头", latex: "\\xrightarrow{#?}", preview: "\\xrightarrow{\\text{点燃}}" },
      { label: "上下条件", latex: "\\xrightarrow[#?]{#?}", preview: "\\xrightarrow[\\triangle]{\\text{催化剂}}" },
      { label: "等号上条件", latex: "\\overset{#?}{=}", preview: "\\overset{\\text{高温}}{=}" },
      { label: "正体文字", latex: "\\mathrm{#?}", preview: "\\mathrm{kg}" },
      { label: "文字", latex: "\\text{#?}", preview: "\\text{文字}" }
    ] }
  ] }
];

/** The symbols by kind; “常用” before them is worked out from what was used. */
export const CHALKLEE_MATH_SYMBOL_GROUPS: readonly MathToolGroup[] = [
  { id: "relation", label: "关系", look: "symbol", entries: [
    key("等于", "=", "="), symbol("不等于", "\\ne"), symbol("约等于", "\\approx"), symbol("恒等于", "\\equiv"),
    key("小于", "<", "<"), key("大于", ">", ">"), symbol("小于等于", "\\le"), symbol("大于等于", "\\ge"),
    symbol("小于等于（斜）", "\\leqslant"), symbol("大于等于（斜）", "\\geqslant"), symbol("远小于", "\\ll"), symbol("远大于", "\\gg"),
    symbol("正比于", "\\propto"), symbol("波浪号", "\\sim")
  ] },
  { id: "operation", label: "运算", look: "symbol", entries: [
    key("加号", "+", "+"), key("减号", "-", "-"), symbol("乘号", "\\times"), symbol("除号", "\\div"), symbol("点乘", "\\cdot"),
    symbol("正负", "\\pm"), symbol("负正", "\\mp"), symbol("无穷大", "\\infty"), key("阶乘", "!", "!"), key("百分号", "\\%", "%"),
    key("撇", "^{\\prime}", "'", "x^{\\prime}"), key("两撇", "^{\\prime\\prime}", "''", "x^{\\prime\\prime}"), symbol("偏导", "\\partial"), symbol("连乘号", "\\prod")
  ] },
  { id: "geometry", label: "几何", look: "symbol", entries: [
    symbol("角", "\\angle"), symbol("三角形", "\\triangle"), symbol("直角三角形", "\\mathrm{Rt}\\triangle"), symbol("垂直", "\\perp"),
    symbol("平行", "\\parallel"), symbol("全等", "\\cong"), symbol("相似", "\\backsim"), symbol("圆", "\\odot"),
    symbol("度", "^{\\circ}", "30^{\\circ}"), key("分", "^{\\prime}", "'", "30^{\\prime}"), key("秒", "^{\\prime\\prime}", "''", "30^{\\prime\\prime}"),
    symbol("正方形", "\\square"), symbol("平行四边形", "▱")
  ] },
  { id: "logic", label: "集合与逻辑", look: "symbol", entries: [
    symbol("属于", "\\in"), symbol("不属于", "\\notin"), symbol("包含于", "\\subseteq"), symbol("包含", "\\supseteq"),
    symbol("真包含于", "\\subsetneqq"), symbol("真包含", "\\supsetneqq"), symbol("交集", "\\cap"), symbol("并集", "\\cup"),
    symbol("空集", "\\varnothing"), symbol("补集", "\\complement_{#?}#?", "\\complement_{U}A"), symbol("自然数集", "\\mathbf{N}"), symbol("正整数集", "\\mathbf{N}^{*}"),
    symbol("整数集", "\\mathbf{Z}"), symbol("有理数集", "\\mathbf{Q}"), symbol("实数集", "\\mathbf{R}"), symbol("复数集", "\\mathbf{C}"),
    symbol("所以", "\\therefore"), symbol("因为", "\\because"), symbol("推出", "\\Rightarrow"), symbol("等价于", "\\Leftrightarrow"),
    symbol("任意", "\\forall"), symbol("存在", "\\exists"), symbol("逻辑且", "\\land"), symbol("逻辑或", "\\lor"), symbol("逻辑非", "\\neg")
  ] },
  { id: "greek", label: "希腊字母", look: "symbol", entries: [
    ...["alpha", "beta", "gamma", "delta", "varepsilon", "zeta", "eta", "theta", "lambda", "mu", "nu", "xi", "pi", "rho", "sigma", "tau", "varphi", "chi", "psi", "omega"]
      .map(name => symbol(name.replace(/^var/, ""), `\\${name}`)),
    ...["Gamma", "Delta", "Theta", "Lambda", "Pi", "Sigma", "Phi", "Psi", "Omega"].map(name => symbol(name, `\\${name}`))
  ] },
  { id: "arrow", label: "箭头", look: "symbol", entries: [
    symbol("向右", "\\to"), symbol("向左", "\\leftarrow"), symbol("左右", "\\leftrightarrow"), symbol("长箭头", "\\longrightarrow"),
    symbol("推出", "\\Rightarrow"), symbol("被推出", "\\Leftarrow"), symbol("等价于", "\\Leftrightarrow"),
    symbol("向上", "\\uparrow"), symbol("向下", "\\downarrow"), symbol("右上", "\\nearrow"), symbol("右下", "\\searrow"), symbol("可逆", "\\rightleftharpoons")
  ] },
  { id: "science", label: "理化", look: "symbol", entries: [
    symbol("可逆", "\\rightleftharpoons"), symbol("气体", "\\uparrow"), symbol("沉淀", "\\downarrow"), symbol("摄氏度", "^{\\circ}\\mathrm{C}", "30^{\\circ}\\mathrm{C}"),
    symbol("欧姆", "\\Omega"), symbol("微", "\\mu"), symbol("变化量", "\\Delta"), symbol("正比于", "\\propto")
  ] },
  { id: "function", label: "函数", look: "word", entries: ["sin", "cos", "tan", "cot", "arcsin", "arccos", "arctan", "log", "ln", "lg", "lim", "max", "min", "exp"]
    .map(name => symbol(name, `\\${name}`, `\\${name}`)) }
];

const symbols = CHALKLEE_MATH_SYMBOL_GROUPS.flatMap(group => group.entries);
const find = (latex: string) => symbols.find(entry => entry.latex === latex)!;

/** The symbols written most in papers, the most first. */
export const CHALKLEE_MATH_FREQUENT_SYMBOLS: readonly MathToolEntry[] = [
  "\\angle", "\\times", "^{\\circ}", "\\pi", "\\triangle", "\\le", "\\perp", "\\ge", "\\cdot", "\\therefore", "\\in", "\\div",
  "\\alpha", "\\parallel", "\\ne", "\\infty", "\\Delta", "\\because", "\\approx", "\\pm", "\\cap", "\\cong", "\\backsim", "\\odot"
].map(find);

/** “常用”: the symbols used lately, then those written most in papers, each once. */
export function frequentMathSymbols(recent: readonly MathToolEntry[]): MathToolEntry[] {
  const seen = new Set<string>();
  return [...recent, ...CHALKLEE_MATH_FREQUENT_SYMBOLS].filter(entry => !seen.has(entry.latex) && Boolean(seen.add(entry.latex))).slice(0, 32);
}

/** A symbol written from the tools, as recently used: kept by what it writes. */
export const CHALKLEE_MATH_RECENT_KEY = "chalklee.math.recent";
export const CHALKLEE_MATH_RECENT_LIMIT = 16;

type Reading = Pick<Storage, "getItem">;
type Writing = Pick<Storage, "setItem">;
const storage = () => typeof localStorage === "undefined" ? null : localStorage;

export function readMathRecent(from: Reading | null = storage()): MathToolEntry[] {
  try {
    const value: unknown = JSON.parse(from?.getItem(CHALKLEE_MATH_RECENT_KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.flatMap(latex => symbols.find(entry => entry.latex === latex) ?? []).slice(0, CHALKLEE_MATH_RECENT_LIMIT);
  } catch { return []; }
}

/** Puts `entry` first among the recently used, once. */
export function withMathRecent(list: readonly MathToolEntry[], entry: MathToolEntry): MathToolEntry[] {
  return [entry, ...list.filter(item => item.latex !== entry.latex)].slice(0, CHALKLEE_MATH_RECENT_LIMIT);
}

export function writeMathRecent(list: readonly MathToolEntry[], to: Writing | null = storage()) {
  try { to?.setItem(CHALKLEE_MATH_RECENT_KEY, JSON.stringify(list.map(entry => entry.latex))); } catch { /* Kept for this session only. */ }
}
