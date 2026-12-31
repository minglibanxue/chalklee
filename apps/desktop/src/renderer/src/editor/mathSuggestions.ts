import { markedArcs } from "../../../shared/document/mathLatex";
import type { MathOverMark } from "./mathFieldTyping";
import { MATH_BLANK, MATH_BLANK_PAIR } from "./mathToolEntries";
import { CHALKLEE_MATH_INLINE_SHORTCUTS } from "./mathTyping";

/**
 * What can be written in a formula by name: typed in letters, by its pinyin or its LaTeX name, and picked from the
 * list that appears. `latex` is written in place of the name; `over` marks the letters before it instead.
 */
export interface ChalkLeeMathSuggestion {
  label: string;
  keys: readonly string[];
  latex: string;
  /** What the list shows beside the label; the written formula when not given, nothing when empty. */
  preview?: string;
  over?: MathOverMark;
}

const word = (label: string, ...keys: string[]): ChalkLeeMathSuggestion => ({ label, keys, latex: `\\text{${label}}`, preview: "" });

export const CHALKLEE_MATH_SUGGESTIONS: readonly ChalkLeeMathSuggestion[] = [
  { label: "分数", keys: ["fenshu", "frac"], latex: "\\frac{#?}{#?}", preview: "\\frac{a}{b}" },
  { label: "根号", keys: ["genhao", "sqrt"], latex: "\\sqrt{#?}", preview: "\\sqrt{x}" },
  { label: "立方根", keys: ["lifanggen", "cbrt"], latex: "\\sqrt[3]{#?}", preview: "\\sqrt[3]{x}" },
  { label: "n 次方根", keys: ["cifanggen", "nthroot"], latex: "\\sqrt[#?]{#?}", preview: "\\sqrt[n]{x}" },
  { label: "绝对值", keys: ["jueduizhi", "abs"], latex: "\\left|#?\\right|", preview: "\\left|x\\right|" },
  { label: "方程组", keys: ["fangchengzu", "dakuohao", "cases"], latex: "\\begin{cases}#?\\\\#?\\end{cases}", preview: "\\begin{cases}x\\\\y\\end{cases}" },
  { ...MATH_BLANK, keys: ["tiankong", "tiankongxian", "hengxian"] },
  { ...MATH_BLANK_PAIR, keys: ["lianghangtiankong"] },
  { label: "向量", keys: ["xiangliang", "vec"], latex: "\\overrightarrow{#?}", preview: "\\overrightarrow{AB}", over: "vector" },
  { label: "弧", keys: ["hu", "arc"], latex: "\\overset{\\frown}{#?}", preview: markedArcs("\\overset{\\frown}{AB}"), over: "arc" },
  { label: "上划线", keys: ["shanghuaxian", "pingjunshu", "bar"], latex: "\\overline{#?}", preview: "\\overline{x}", over: "bar" },
  { label: "角", keys: ["jiao", "angle"], latex: "\\angle" },
  { label: "三角形", keys: ["sanjiaoxing", "triangle"], latex: "\\triangle" },
  { label: "度", keys: ["du", "deg"], latex: "^{\\circ}" },
  { label: "垂直", keys: ["chuizhi", "perp"], latex: "\\perp" },
  { label: "平行", keys: ["pingxing", "parallel"], latex: "\\parallel" },
  { label: "全等", keys: ["quandeng", "cong"], latex: "\\cong" },
  { label: "相似", keys: ["xiangsi", "sim"], latex: "\\backsim" },
  { label: "因为", keys: ["yinwei", "because"], latex: "\\because" },
  { label: "所以", keys: ["suoyi", "therefore"], latex: "\\therefore" },
  { label: "圆周率", keys: ["pi", "pai", "yuanzhoulv"], latex: "\\pi" },
  // Greek letters whose names are also two letters written side by side; the longer names turn as they are typed.
  { label: "mu", keys: ["mu", "miu"], latex: "\\mu" },
  { label: "nu", keys: ["nu", "niu"], latex: "\\nu" },
  { label: "xi", keys: ["xi", "ksai"], latex: "\\xi" },
  { label: "chi", keys: ["chi"], latex: "\\chi" },
  { label: "圆", keys: ["yuan", "odot"], latex: "\\odot" },
  { label: "属于", keys: ["shuyu"], latex: "\\in" },
  { label: "不属于", keys: ["bushuyu", "notin"], latex: "\\notin" },
  { label: "包含于", keys: ["baohanyu", "ziji", "subseteq"], latex: "\\subseteq" },
  { label: "真包含于", keys: ["zhenbaohanyu", "zhenziji", "subsetneqq"], latex: "\\subsetneqq" },
  { label: "交集", keys: ["jiaoji", "cap"], latex: "\\cap" },
  { label: "并集", keys: ["bingji", "cup"], latex: "\\cup" },
  { label: "空集", keys: ["kongji", "empty"], latex: "\\varnothing" },
  { label: "补集", keys: ["buji", "complement"], latex: "\\complement_{#?}#?", preview: "\\complement_{U}A" },
  { label: "推出", keys: ["tuichu"], latex: "\\Rightarrow" },
  { label: "等价于", keys: ["dengjia", "iff"], latex: "\\Leftrightarrow" },
  { label: "约等于", keys: ["yuedengyu", "approx"], latex: "\\approx" },
  { label: "不等于", keys: ["budengyu", "neq"], latex: "\\ne" },
  { label: "恒等于", keys: ["hengdengyu", "equiv"], latex: "\\equiv" },
  { label: "正负", keys: ["zhengfu"], latex: "\\pm" },
  { label: "乘号", keys: ["chenghao", "times"], latex: "\\times" },
  { label: "点乘", keys: ["dian", "cdot"], latex: "\\cdot" },
  { label: "除号", keys: ["chuhao", "div"], latex: "\\div" },
  { label: "省略号", keys: ["shenglve", "cdots"], latex: "\\cdots" },
  { label: "无穷大", keys: ["wuqiong"], latex: "\\infty" },
  { label: "求和", keys: ["qiuhe", "sum"], latex: "\\sum_{#?}^{#?}", preview: "\\sum_{i=1}^{n}" },
  { label: "积分", keys: ["jifen", "int"], latex: "\\int_{#?}^{#?}", preview: "\\int_{a}^{b}" },
  { label: "极限", keys: ["jixian"], latex: "\\lim_{#?}", preview: "\\lim_{x\\to 0}" },
  { label: "对数", keys: ["duishu"], latex: "\\log_{#?}#?", preview: "\\log_{a}x" },
  { label: "组合数", keys: ["zuhe", "binom"], latex: "\\mathrm{C}_{#?}^{#?}", preview: "\\mathrm{C}_{n}^{m}" },
  { label: "排列数", keys: ["pailie"], latex: "\\mathrm{A}_{#?}^{#?}", preview: "\\mathrm{A}_{n}^{m}" },
  { label: "实数集", keys: ["shishu"], latex: "\\mathbf{R}" },
  { label: "自然数集", keys: ["ziranshu"], latex: "\\mathbf{N}" },
  { label: "整数集", keys: ["zhengshu"], latex: "\\mathbf{Z}" },
  { label: "有理数集", keys: ["youlishu"], latex: "\\mathbf{Q}" },
  { label: "文字", keys: ["wenzi", "text"], latex: "\\text{#?}", preview: "\\text{文字}" },
  { label: "分段函数", keys: ["fenduanhanshu", "piecewise"], latex: "\\begin{cases}#?, & #?\\\\#?, & #?\\end{cases}", preview: "\\begin{cases}1, & x>0\\\\0, & x\\le 0\\end{cases}" },
  { label: "矩阵", keys: ["juzhen", "matrix"], latex: "\\begin{pmatrix}#?&#?\\\\#?&#?\\end{pmatrix}", preview: "\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}" },
  { label: "行列式", keys: ["hanglieshi", "vmatrix"], latex: "\\begin{vmatrix}#?&#?\\\\#?&#?\\end{vmatrix}", preview: "\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}" },
  { label: "小于等于", keys: ["xiaoyudengyu", "leq"], latex: "\\le" },
  { label: "大于等于", keys: ["dayudengyu", "geq"], latex: "\\ge" },
  { label: "小于等于（斜）", keys: ["xiaoyudengyu", "leqslant"], latex: "\\leqslant" },
  { label: "大于等于（斜）", keys: ["dayudengyu", "geqslant"], latex: "\\geqslant" },
  { label: "远小于", keys: ["yuanxiaoyu"], latex: "\\ll" },
  { label: "远大于", keys: ["yuandayu"], latex: "\\gg" },
  { label: "正比于", keys: ["zhengbi", "propto"], latex: "\\propto" },
  { label: "波浪号", keys: ["bolanghao"], latex: "\\sim" },
  { label: "偏导", keys: ["piandao", "partial"], latex: "\\partial" },
  { label: "连乘号", keys: ["lianche", "prod"], latex: "\\prod" },
  { label: "直角三角形", keys: ["zhijiaosanjiaoxing"], latex: "\\mathrm{Rt}\\triangle" },
  { label: "正方形", keys: ["zhengfangxing", "square"], latex: "\\square" },
  { label: "平行四边形", keys: ["pingxingsibianxing"], latex: "▱" },
  { label: "包含", keys: ["baohan", "supseteq"], latex: "\\supseteq" },
  { label: "真包含", keys: ["zhenbaohan", "supsetneqq"], latex: "\\supsetneqq" },
  { label: "正整数集", keys: ["zhengzhengshu"], latex: "\\mathbf{N}^{*}" },
  { label: "复数集", keys: ["fushu"], latex: "\\mathbf{C}" },
  { label: "任意", keys: ["renyi", "forall"], latex: "\\forall" },
  { label: "存在", keys: ["cunzai", "exists"], latex: "\\exists" },
  { label: "逻辑且", keys: ["luojiqie", "land"], latex: "\\land" },
  { label: "逻辑或", keys: ["luojihuo", "lor"], latex: "\\lor" },
  { label: "逻辑非", keys: ["luojifei", "neg"], latex: "\\neg" },
  { label: "向左", keys: ["xiangzuo"], latex: "\\leftarrow" },
  { label: "左右", keys: ["zuoyoujiantou"], latex: "\\leftrightarrow" },
  { label: "长箭头", keys: ["changjiantou"], latex: "\\longrightarrow" },
  { label: "被推出", keys: ["beituichu"], latex: "\\Leftarrow" },
  { label: "向上", keys: ["xiangshang"], latex: "\\uparrow" },
  { label: "向下", keys: ["xiangxia"], latex: "\\downarrow" },
  { label: "气体", keys: ["qiti"], latex: "\\uparrow" },
  { label: "沉淀", keys: ["chendian"], latex: "\\downarrow" },
  { label: "右上", keys: ["youshang"], latex: "\\nearrow" },
  { label: "右下", keys: ["youxia"], latex: "\\searrow" },
  { label: "可逆", keys: ["keni"], latex: "\\rightleftharpoons" },
  { label: "条件箭头", keys: ["tiaojianjiantou", "xrightarrow"], latex: "\\xrightarrow{#?}", preview: "\\xrightarrow{\\text{点燃}}" },
  { label: "上下条件", keys: ["shangxiatiaojian"], latex: "\\xrightarrow[#?]{#?}", preview: "\\xrightarrow[\\triangle]{\\text{催化剂}}" },
  { label: "等号上条件", keys: ["denghaotiaojian"], latex: "\\overset{#?}{=}", preview: "\\overset{\\text{高温}}{=}" },
  { label: "摄氏度", keys: ["sheshidu"], latex: "^{\\circ}\\mathrm{C}" },
  { label: "正体文字", keys: ["zhengti", "mathrm"], latex: "\\mathrm{#?}", preview: "\\mathrm{kg}" },
  word("当", "dang"), word("时", "shi"), word("且", "qie"), word("或", "huo"), word("即", "ji"), word("则", "ze"),
  word("解得", "jiede"), word("其中", "qizhong")
];

/** A list shows this many at most: what the letters most likely mean comes first. */
export const CHALKLEE_MATH_SUGGESTION_LIMIT = 6;

/**
 * What the lowercase letters just typed may name: names they spell whole first, then names they begin, so pinyin
 * comes up as it is typed.
 */
export function chalkLeeMathSuggestions(letters: string, extra: readonly ChalkLeeMathSuggestion[] = []): { item: ChalkLeeMathSuggestion; exact: boolean }[] {
  if (letters.length < 2 || !/^[a-z]+$/.test(letters)) return [];
  const found: { item: ChalkLeeMathSuggestion; exact: boolean; length: number; order: number }[] = [];
  [...extra, ...CHALKLEE_MATH_SUGGESTIONS].forEach((item, order) => {
    const keys = item.keys.filter(key => key.startsWith(letters));
    if (!keys.length) return;
    found.push({ item, exact: keys.includes(letters), length: Math.min(...keys.map(key => key.length)), order });
  });
  // Two letters are mostly a product such as ab or xy: they bring the list up only when they spell a name whole.
  if (letters.length < 3 && !found.some(entry => entry.exact)) return [];
  return found.sort((a, b) => Number(b.exact) - Number(a.exact) || a.length - b.length || a.order - b.order)
    .slice(0, CHALKLEE_MATH_SUGGESTION_LIMIT).map(({ item, exact }) => ({ item, exact }));
}

/**
 * Names for the letters typed, read from the longest ending of them that names something, so a name typed right after
 * a letter, as in 2xpi, still comes up; `skip` is how many letters before it are not part of the name.
 */
export function chalkLeeMathSuggestionsAfter(letters: string, extra: readonly ChalkLeeMathSuggestion[] = []): { skip: number; items: { item: ChalkLeeMathSuggestion; exact: boolean }[] } {
  for (let skip = 0; skip <= letters.length - 2; skip++) {
    const items = chalkLeeMathSuggestions(letters.slice(skip), extra);
    if (items.length) return { skip, items };
  }
  return { skip: 0, items: [] };
}

/** Ways of writing that a structure's own key starts, beyond its name. */
const STRUCTURE_KEYS: Record<string, string> = { "\\frac": "/", "#0^": "^", "#0_": "_" };

/**
 * How to type what a button writes without the button, for its tooltip: the letters that turn into it as they are
 * typed, or else the pinyin that finds it by name.
 */
export function chalkLeeMathTypingHint(latex: string, label?: string): string | null {
  const structure = Object.entries(STRUCTURE_KEYS).find(([start]) => latex.startsWith(start));
  if (structure) return structure[1];
  const bare = (value: string) => value.replace(/\{#[0?@]\}|#[0?@]/g, "").replace(/\{\}/g, "");
  const typed = Object.entries(CHALKLEE_MATH_INLINE_SHORTCUTS).find(([, value]) => bare(value) === bare(latex));
  if (typed) return typed[0];
  const same = CHALKLEE_MATH_SUGGESTIONS.filter(item => bare(item.latex) === bare(latex));
  const named = same.find(item => item.label === label) ?? same[0];
  return named?.keys[0] ?? null;
}
