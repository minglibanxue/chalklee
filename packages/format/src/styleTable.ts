import { chalkLeeChineseNumber, chalkLeeQuestionNumberText, type ChalkLeeQuestionNumberStyle } from "./questionNumbering";
import type { ChalkLeeBlockText, ChalkLeeBorder, ChalkLeeQuestionOwnLook, ChalkLeeSpacing } from "./types";

/**
 * A paragraph's look, as a style holds it. Every field is optional: a style sets what it changes, and what it leaves
 * out comes from the style it is based on, or from the application.
 */
export type ChalkLeeParagraphLook = {
  fontFamilies?: string[];
  fontSizePt?: number;
  fontWeight?: "normal" | "bold";
  italic?: boolean;
  underline?: boolean;
  color?: string;
  textAlign?: "left" | "center" | "right" | "justify";
  lineHeight?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  /** 首行缩进; a negative value hangs the first line, as under a numbered head. */
  firstLineIndentPt?: number;
  /** 左缩进, and the room a bullet or number sits in. */
  indentLeftPt?: number;
  indentRightPt?: number;
  /**
   * The three indents in characters of the paragraph's own words, which they follow when the size changes: 首行缩进 2
   * 字符. Drawn rather than the points beside them, which say about as much to an application that reads none of these.
   */
  firstLineIndentChars?: number;
  indentLeftChars?: number;
  indentRightChars?: number;
  /** A fill behind the paragraph, written as a CSS colour. */
  background?: string;
  border?: ChalkLeeBorder;
  /** The sides `border` is drawn on, as below alone for a rule under the words; absent, all four. */
  borderSides?: ChalkLeeBorderSide[];
  borderRadiusPt?: number;
  paddingPt?: ChalkLeeSpacing;
  /** With a fill or a border: these are as wide as the words, standing where `textAlign` puts them, not as the column. */
  fitWords?: boolean;
  pageBreakBefore?: boolean;
  /** Keeps the paragraph on the same page as what follows, as a section head does. */
  keepWithNext?: boolean;
  /** On a heading level: how its number (第一讲, 一、) is written, where not as the words after it. */
  number?: ChalkLeeNumberWords;
  /** Written last, for a decoration the fields above cannot say. */
  css?: string;
};

/** What can be set of a heading's number apart from its words. */
export type ChalkLeeNumberWords = Pick<ChalkLeeParagraphLook, "fontFamilies" | "fontSizePt" | "fontWeight" | "italic" | "underline" | "color">;

/** How a question's number is written; its colours are its numbering's own. */
export type ChalkLeeQuestionNumberWords = Pick<ChalkLeeNumberWords, "fontFamilies" | "fontSizePt" | "fontWeight" | "italic">;

/** How the words of a table's header are written. */
export type ChalkLeeTableHeaderWords = Pick<ChalkLeeNumberWords, "fontFamilies" | "fontSizePt" | "fontWeight" | "color">;
/** How the labels of answers and analyses (答案, 解析) are written. */
export type ChalkLeeSolutionLabelWords = Pick<ChalkLeeNumberWords, "fontFamilies" | "fontSizePt" | "fontWeight" | "italic" | "color">;

/** Each indent by its name in points and in characters. */
export const CHALKLEE_INDENTS = [
  { points: "firstLineIndentPt", characters: "firstLineIndentChars" }, { points: "indentLeftPt", characters: "indentLeftChars" }, { points: "indentRightPt", characters: "indentRightChars" }
] as const;

/** One look over another, field by field. An indent said only in points takes the place of one said in characters. */
export function chalkLeeLookOver<T extends Partial<ChalkLeeParagraphLook>>(under: T, over: T): T {
  const look = { ...under, ...over };
  for (const { points, characters } of CHALKLEE_INDENTS) if (over[points] !== undefined && over[characters] === undefined) delete look[characters];
  return look;
}

export type ChalkLeeBorderSide = "top" | "right" | "bottom" | "left";
export const CHALKLEE_BORDER_SIDES: readonly ChalkLeeBorderSide[] = ["top", "right", "bottom", "left"];

/** The sides a look's border is drawn on: those it names, or all four. */
export const chalkLeeBorderSides = (look: Pick<ChalkLeeParagraphLook, "borderSides">): readonly ChalkLeeBorderSide[] => {
  const named = CHALKLEE_BORDER_SIDES.filter(side => look.borderSides?.includes(side));
  return named.length ? named : CHALKLEE_BORDER_SIDES;
};

/**
 * One named paragraph style. `id` is the key the style is found by — `h1`…`h6`, `body`, `role.<role>`, `q.stem`,
 * `q.option`, `q.answer`, `q.analysis`, and for a 题类 `q.<题类>` or `q.<题类>.stem` and the like — so two styles
 * never carry the same name of what they style.
 */
export type ChalkLeeParagraphStyle = {
  id: string;
  name: string;
  /** Inherits every field this style leaves out. Empty names the application's own look. */
  basedOn?: string;
  look: ChalkLeeParagraphLook;
};

/** How a bullet or number is written, and the room it takes. */
export type ChalkLeeListStyle = {
  id: string;
  name: string;
  kind: "none" | "bullet" | "ordered";
  /** The bullet's own character, such as •, ◦ or ▪; unused by an ordered list. */
  marker?: string;
  /** An ordered list's number: 1. 1、 (1) ① or bare. */
  numberStyle?: "dot" | "comma" | "paren" | "circle" | "plain";
  indentPt?: number;
  /** The room between the marker and the words after it. */
  hangPt?: number;
};

/**
 * A template's or document's style sheet: every paragraph style by the key of what it styles, plus the list looks
 * and how each question category numbers itself.
 * A paragraph carries no formatting of its own; this table is where all of it lives, so changing one entry changes
 * every paragraph that resolves to it.
 */
export type ChalkLeeStyleTable = {
  version: 1;
  paragraphs: Record<string, ChalkLeeParagraphStyle>;
  lists?: Record<string, ChalkLeeListStyle>;
  /**
   * 文档的各类题（普通题、例题、练习……）：每一类的题号前缀、写法和外框，按第几类记（"1"、"2"…）。题目只记自己是第几类，
   * 所以换了模板、到了别的老师手里，同一类题仍对得上，题号和样子跟着模板走。第 1 类就是普通题，用全卷的题号；
   * 写在这里的类，即使还没有题用到，也列给老师选。
   */
  categories?: Record<string, ChalkLeeCategoryNumbering>;
  /** 加粗的字（重点词）在正文、题目里的样子；不写则只是加粗。 */
  strong?: ChalkLeeStrongLook;
};

/** The keys a paragraph can resolve to, in the order the style panel lists them. */
export const CHALKLEE_PARAGRAPH_STYLE_KEYS = [
  "h1", "h2", "h3", "h4", "h5", "h6", "body", "q.stem", "q.option", "q.answer", "q.analysis"
] as const;

/** 加粗的字: how the words set bold in running text are drawn, beside or in place of their weight. */
export type ChalkLeeStrongLook = Pick<ChalkLeeParagraphLook, "fontFamilies" | "color" | "background"> & {
  /** `normal`: told apart by the face, colour or ground alone. Absent, bold. */
  fontWeight?: "normal";
};
/** Where they are: a heading's words and a table's header are bold for what they are, not as words that matter. */
export const CHALKLEE_STRONG_SELECTOR = "p strong:where(:not([data-repeat-header] *))";

/**
 * A class of question, by its place: 一类 (1) is the ordinary question, numbered with the paper; 二类 (2), 三类 (3) …
 * each number their own questions (例1, 练习1). A question keeps only this, so it finds its class in any template;
 * what each class prints before its numbers and how it is framed are the template's.
 */
export type ChalkLeeQuestionCategory = number;

/** How many classes of question a document may set apart. */
export const CHALKLEE_CATEGORY_LIMIT = 20;

/** 普通题: a question of no class is one. */
export const CHALKLEE_ORDINARY_CATEGORY: ChalkLeeQuestionCategory = 1;

/** The classes every document has from the start: 一类, 二类 and 三类. */
export const CHALKLEE_OFFERED_CATEGORIES: readonly ChalkLeeQuestionCategory[] = [1, 2, 3];

/** What 二类 and 三类 print before their numbers until the table says otherwise: 例1, 练习1. Later classes print none. */
const DEFAULT_LABELS: Readonly<Record<number, string>> = { 2: "例", 3: "练习" };

/**
 * Words a class was once known by, before classes were counted by place, and the prefix each printed: a 题类 called
 * 例题 printed 例. Read in older documents, conversion rules and requests.
 */
const OLD_NAMES: Readonly<Record<string, string>> = { 例题: "例", 例: "例" };

/** Whether a value is a class of question: a whole number from 1 to the limit. */
export function isChalkLeeCategory(value: unknown): value is ChalkLeeQuestionCategory {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= CHALKLEE_CATEGORY_LIMIT;
}

/** A class numbered apart from the paper: 二类 and after. 一类 and a question of no class take the paper's numbers. */
export function isChalkLeeNumberedCategory(value: unknown): value is ChalkLeeQuestionCategory {
  return isChalkLeeCategory(value) && value !== CHALKLEE_ORDINARY_CATEGORY;
}

/** The class a question is: its own, or 一类 for a question of none. */
export function chalkLeeQuestionCategoryOf(value: unknown): ChalkLeeQuestionCategory {
  return isChalkLeeCategory(value) ? value : CHALKLEE_ORDINARY_CATEGORY;
}

/** A class read back from where it is written as text: a style key, a table key, the paper's `data-chalklee-category`. */
export function chalkLeeCategoryFromText(text: unknown): ChalkLeeQuestionCategory | null {
  const value = typeof text === "number" ? text : typeof text === "string" && /^[1-9][0-9]?$/.test(text) ? Number(text) : NaN;
  return isChalkLeeCategory(value) ? value : null;
}

/** Whether a word can name a class or be printed before its numbers: one to eight characters, no space, quote or angle bracket. */
export function isChalkLeeCategoryName(name: unknown): name is string {
  return typeof name === "string" && /^[^\s"'\\<>]{1,8}$/u.test(name);
}

/** A class by its place, as a template's looks are listed: 一类, 二类 … 二十类. */
export function chalkLeeCategoryPlace(category: ChalkLeeQuestionCategory): string {
  return `${chalkLeeChineseNumber(category)}类`;
}

/**
 * What a class is called: 普通题, 例题, 练习, or the name it was given. One given none goes by what it prints before
 * its numbers (典例), 例 being 例题; one printing nothing by its place.
 */
export function chalkLeeCategoryName(table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory): string {
  if (!isChalkLeeNumberedCategory(category)) return "普通题";
  const own = table?.categories?.[String(category)];
  const named = typeof own?.kind === "string" ? own.kind.trim() : "";
  if (named) return named;
  const label = (own?.label ?? DEFAULT_LABELS[category] ?? "").trim() || (DEFAULT_LABELS[category] ?? "");
  return label === "例" ? "例题" : label || `${chalkLeeCategoryPlace(category)}题`;
}

/** The class a place says, as 二类题 or 二类 say 2, and 普通题 the first; null for any other word. */
function categoryOfName(word: string): ChalkLeeQuestionCategory | null {
  if (word === "普通题") return CHALKLEE_ORDINARY_CATEGORY;
  const found = /^(.+?)类题?$/u.exec(word);
  if (!found) return null;
  for (let kind = 1; kind <= CHALKLEE_CATEGORY_LIMIT; kind++) if (chalkLeeChineseNumber(kind) === found[1] || String(kind) === found[1]) return kind;
  return null;
}

/**
 * The class a word names in a table: one of that name (跟踪训练) or place (二类题), else the class that prints it before
 * its numbers (例 is 例题's until the table says otherwise), else, for a word a class was once called, the class
 * printing what it printed. Null where none is; `also` are classes the questions use that the table does not list.
 */
export function chalkLeeCategoryNamed(table: ChalkLeeStyleTable | undefined, name: string, also: Iterable<ChalkLeeQuestionCategory> = []): ChalkLeeQuestionCategory | null {
  const wanted = name.trim().replace(/^【(.*)】$/u, "$1").trim();
  if (!wanted) return null;
  const byPlace = categoryOfName(wanted);
  if (byPlace !== null) return byPlace;
  const kinds = [...new Set([...chalkLeeStyleTableCategories(table), ...also, ...CHALKLEE_OFFERED_CATEGORIES])]
    .filter(isChalkLeeNumberedCategory).sort((a, b) => a - b);
  const called = kinds.find(kind => chalkLeeCategoryName(table, kind) === wanted);
  if (called !== undefined) return called;
  const printing = (word: string) => kinds.find(kind => chalkLeeCategoryNumbering(table, kind)?.label === word) ?? null;
  return printing(wanted) ?? (OLD_NAMES[wanted] ? printing(OLD_NAMES[wanted]!) : null);
}

/**
 * The class a new one takes: the first after the three every document has that no question and no entry of the table
 * takes yet, else any free one numbered apart from the paper. Null when all are taken.
 */
export function chalkLeeFreeCategory(table: ChalkLeeStyleTable | undefined, taken: Iterable<ChalkLeeQuestionCategory> = []): ChalkLeeQuestionCategory | null {
  const used = new Set([...chalkLeeStyleTableCategories(table), ...taken]);
  for (let kind = CHALKLEE_OFFERED_CATEGORIES.length + 1; kind <= CHALKLEE_CATEGORY_LIMIT; kind++) if (!used.has(kind)) return kind;
  for (let kind = 2; kind <= CHALKLEE_CATEGORY_LIMIT; kind++) if (!used.has(kind)) return kind;
  return null;
}

/**
 * The class a word names in a table, written in where it was not yet: the class `chalkLeeCategoryNamed` finds, else a
 * free class (as `chalkLeeFreeCategory` picks) printing the word before its numbers, as a paper printing 变式1 asks
 * for. `taken` are the classes the questions use. Null when the word cannot be printed so or every class is taken.
 */
export function chalkLeeCategoryEnsured(table: ChalkLeeStyleTable | undefined, name: string, taken: Iterable<ChalkLeeQuestionCategory> = []): { table: ChalkLeeStyleTable | undefined; category: ChalkLeeQuestionCategory } | null {
  const used = [...taken];
  const found = chalkLeeCategoryNamed(table, name, used);
  if (found !== null) {
    if (!isChalkLeeNumberedCategory(found)) return { table, category: found };
    return { table: table?.categories?.[String(found)] ? table : chalkLeeCategoryNumberingWith(table, found, {}), category: found };
  }
  const wanted = name.trim().replace(/^【(.*)】$/u, "$1").trim();
  const label = OLD_NAMES[wanted] ?? wanted;
  const category = isChalkLeeCategoryName(label) ? chalkLeeFreeCategory(table, used) : null;
  return category === null ? null : { table: chalkLeeCategoryNumberingWith(table, category, { label, kind: wanted === "例" ? "例题" : wanted }), category };
}

/** The parts of a question a template sets apart, in the order its card lists them; `""` is the question itself. */
export const CHALKLEE_QUESTION_REGIONS: ReadonlyArray<{ id: "" | "stem" | "option" | "answer" | "analysis"; name: string }> = [
  { id: "", name: "题目" }, { id: "stem", name: "题干" }, { id: "option", name: "选项" }, { id: "answer", name: "答案" }, { id: "analysis", name: "解析" }
];

const QUESTION_REGION_IDS = new Set<string>(CHALKLEE_QUESTION_REGIONS.map(region => region.id).filter(Boolean));

/**
 * A class's style key, `q.2` or `q.2.stem`, read back into the class and the part; null for any other key. `q.1` and
 * `q.1.stem` are 普通题's alone; `q.stem` is every question's, which each class starts from.
 */
export function chalkLeeCategoryStyleKey(key: string): { category: ChalkLeeQuestionCategory; region: "" | "stem" | "option" | "answer" | "analysis" } | null {
  const found = /^q\.([0-9]+)(?:\.([a-z]+))?$/u.exec(key);
  const category = found ? chalkLeeCategoryFromText(found[1]) : null;
  if (!found || category === null || (found[2] !== undefined && !QUESTION_REGION_IDS.has(found[2]))) return null;
  return { category, region: (found[2] ?? "") as "" | "stem" };
}

/** The style key of a class's own look, whole or of one part of it, such as `q.2.stem` for the stems of 二类题. */
export function chalkLeeClassStyleKey(category: ChalkLeeQuestionCategory, region: "" | "stem" | "option" | "answer" | "analysis" = ""): string {
  return ["q", category, ...(region ? [region] : [])].join(".");
}

/**
 * The style key a question of a class takes for one part of it, such as `q.2.stem` for the stems of 二类题; for 一类,
 * the questions' own key (`q.stem`), which every class starts from.
 */
export function chalkLeeQuestionStyleKey(category: ChalkLeeQuestionCategory, region: "" | "stem" | "option" | "answer" | "analysis" = ""): string {
  if (!isChalkLeeNumberedCategory(category)) return region ? `q.${region}` : "q.stem";
  return chalkLeeClassStyleKey(category, region);
}

/**
 * Whether 普通题 has words and spacing apart from what every class starts from: changing them leaves 例题 and 练习 as
 * they are.
 */
export const isChalkLeeOrdinaryApart = (table: ChalkLeeStyleTable | undefined): boolean =>
  table?.categories?.[String(CHALKLEE_ORDINARY_CATEGORY)]?.apart !== undefined || Object.keys(table?.paragraphs ?? {}).some(key => /^q\.1(?:\.|$)/.test(key));

/**
 * The keys a question part resolves to, every question's first and the class's after: a 二类 stem follows `q.stem`'s
 * look unless `q.2.stem` says otherwise.
 */
export function chalkLeeQuestionStyleKeys(category: unknown, region: "stem" | "option" | "answer" | "analysis"): string[] {
  return [`q.${region}`, chalkLeeClassStyleKey(chalkLeeQuestionCategoryOf(category), region)];
}

/** 题类的数字怎么写：全卷题号的几种写法，再加例一的汉字和变式1-1 这样接着上一道题数的两级编号。 */
export type ChalkLeeCategoryNumberStyle = ChalkLeeQuestionNumberStyle | "chinese" | "sub";

/**
 * 题号画成一块的样子：filled 色块、pill 胶囊是一种颜色的底上白字；duo 双色是前缀在底色上、数字在白底上，外加一圈边；
 * slash 斜标是前缀和数字各在一种颜色上，中间斜着分开；outline 描边是一圈边。
 */
export type ChalkLeeCategoryNumberBadge = "filled" | "duo" | "slash" | "pill" | "outline";
export const CHALKLEE_CATEGORY_NUMBER_BADGES: readonly ChalkLeeCategoryNumberBadge[] = ["filled", "duo", "slash", "pill", "outline"];

/**
 * How a class of question numbers its own questions and is framed: 二类 counted 例1, 例2 …, 三类 counted 练习1,
 * 练习2 … on its own, so a lesson can follow its 例 with 练习 without either count jumping. 一类 takes the paper's
 * numbers, which may be drawn in a look and colour of their own; the rest of how they are written does not apply.
 */
export type ChalkLeeCategoryNumbering = {
  /** 这一类题叫什么，如“例题”“跟踪训练”；不写时按前缀说：例 是例题，其余就叫它的前缀。改了前缀，名字仍是原来的。 */
  kind?: string;
  /**
   * 模板里这一类样式给哪些名字的题用，如 ["练", "变式"]：题的种类名里含其中一个词就用它，同名的最优先。不写时例题、
   * 练习各有一组常用的词；空数组表示只给同名的用。文档套用模板时把它一起带来，之后新加的种类照它找样式。
   */
  appliesTo?: string[];
  /** 前缀，写在数字前，如“例”；写成空串则只写数字。不写时二类印“例”、三类印“练习”，其余只写数字。 */
  label?: string;
  /**
   * 数字怎么写：1 / 1. / (1) / ① / 1、，汉字的一，或 1-1：接着前面最近一道别类题（不是 1-1 写法的）的号数，
   * 例2 之后的变式写成变式2-1、变式2-2。前面没有这样的题时只写变式1。
   */
  numberStyle?: ChalkLeeCategoryNumberStyle;
  /** 数字的颜色；不设则用文档的题号颜色。 */
  color?: string;
  /** 前缀的颜色；不设则与数字同色。 */
  labelColor?: string;
  /** 前缀与数字是否用【】括起，如【例1】. */
  brackets?: boolean;
  /**
   * 题号画成一块（见 `ChalkLeeCategoryNumberBadge`）；不写则是文字。画成一块的题号不加【】。前缀颜色不设时，色块、
   * 胶囊、双色、描边与数字同色，斜标用版式的主色；数字颜色不设时用版式的主色，斜标的数字用辅色。
   */
  numberLook?: ChalkLeeCategoryNumberBadge;
  /** 题号的字：字体、字号、加粗、斜体；不写时同全卷的题号，画成一块的用黑体。 */
  words?: ChalkLeeQuestionNumberWords;
  /** 这一类题的答案和解析铺的底色，盖过答案解析样式的底色；不写则照样式。 */
  solutionFill?: string;
  /** The space between a question and its answer and analysis, 0 to 72 pt; absent, the application's. */
  solutionSpacePt?: number;
  /** `asked`: the ground of the whole question (`q.<题类>`'s) lies behind its stem and options alone, not its answer and analysis. */
  groundScope?: "asked";
  /**
   * 这一类题的外框，写 `appearance.boxStyles` 中的一种：每道题外各画一个框，框的标题处只写这道题自己的小标题（题目的
   * `title`），题号照常写在题干前。不写则不画框。
   */
  boxStyleRef?: string;
  /**
   * 题间距：这一类每道题前留出的空，单位磅。一类题的是全卷的题间距，别的类不写时跟一类题；不写时用应用的 6 磅。
   * 每道题前的空留在上一段的末尾，题目换到下一页时不带到页首。
   */
  spaceBeforePt?: number;
  /**
   * 只写在一类上：普通题的文字（`q.1`、`q.1.stem` 等）和题间距只归它自己，这里的 `spaceBeforePt` 是它自己的题间距，
   * 不写时用全卷的。没有 `apart` 时，普通题的文字就是各类题共用的 `q.stem` 等，题间距就是全卷的。
   */
  apart?: { spaceBeforePt?: number };
};

/** A category's numbering with every choice made, so the paper, the panel and Word write it the same. */
export type ChalkLeeCategoryNumberLook = {
  label: string;
  numberStyle: ChalkLeeCategoryNumberStyle;
  color: string | null;
  labelColor: string | null;
  brackets: boolean;
  /** Drawn as one piece (色块, 双色 …), or null for words. */
  badge: ChalkLeeCategoryNumberBadge | null;
  /** The face, size and weight it is written in where the class sets any. */
  words?: ChalkLeeQuestionNumberWords;
};

/** The words a class's numbers are written in, kept to what is set. */
function numberWords(own: ChalkLeeCategoryNumbering | undefined): { words?: ChalkLeeQuestionNumberWords } {
  const words = stripUndefined(own?.words ?? {});
  return Object.keys(words).length ? { words } : {};
}

/** The most space between a question and its answers. */
export const CHALKLEE_SOLUTION_SPACE_MAX_PT = 72;

/** What a class prints before its numbers when the table does not say: 例 for 二类, 练习 for 三类, nothing after. */
export function chalkLeeCategoryDefaultLabel(category: ChalkLeeQuestionCategory): string {
  return DEFAULT_LABELS[category] ?? "";
}

/** A question's numbering as the style sheet says, or null for 一类 and a question of no class (it takes the paper's). */
export function chalkLeeCategoryNumbering(table: ChalkLeeStyleTable | undefined, category: unknown): ChalkLeeCategoryNumberLook | null {
  if (!isChalkLeeNumberedCategory(category)) return null;
  const own = table?.categories?.[String(category)];
  const badge = own?.numberLook && CHALKLEE_CATEGORY_NUMBER_BADGES.includes(own.numberLook) ? own.numberLook : null;
  return {
    label: (own?.label ?? chalkLeeCategoryDefaultLabel(category)).trim(),
    numberStyle: own?.numberStyle ?? "plain",
    color: own?.color ?? null,
    labelColor: own?.labelColor ?? null,
    // A number drawn as one piece is set apart by it, and takes no 【】.
    brackets: !badge && (own?.brackets ?? false),
    badge,
    ...numberWords(own)
  };
}

/**
 * How 普通题's numbers are drawn where not just as the paper's: in a colour or face of their own, or each as one piece
 * (色块, 斜标 …), which holds the number alone (1, not 1.). They are the paper's count all the same, with no word or 【】 of
 * their own. Null where they are the paper's throughout.
 */
export function chalkLeeOrdinaryNumbering(table: ChalkLeeStyleTable | undefined): ChalkLeeCategoryNumberLook | null {
  const own = table?.categories?.[String(CHALKLEE_ORDINARY_CATEGORY)];
  const badge = own?.numberLook && CHALKLEE_CATEGORY_NUMBER_BADGES.includes(own.numberLook) ? own.numberLook : null;
  const words = numberWords(own);
  if (!badge && !own?.color && !words.words) return null;
  return { label: "", numberStyle: "plain", color: own?.color ?? null, labelColor: badge ? own?.labelColor ?? null : null, brackets: false, badge, ...words };
}

/** How a question's number is drawn: as its class's are, or as 普通题's. Null where it is the paper's throughout. */
export const chalkLeeDrawnNumbering = (table: ChalkLeeStyleTable | undefined, category: unknown): ChalkLeeCategoryNumberLook | null =>
  isChalkLeeNumberedCategory(category) ? chalkLeeCategoryNumbering(table, category) : chalkLeeOrdinaryNumbering(table);

/** 前缀与数字整体前后的括注：【例1】。数字自己的写法（1.、(1)、①）由 numberStyle 决定。 */
export function chalkLeeCategoryNumberWrapper(look: ChalkLeeCategoryNumberLook): { open: string; close: string } {
  return look.brackets ? { open: "【", close: "】" } : { open: "", close: "" };
}

/**
 * 一类题的题号写出来的样子：例1、练习2.、【例3】、例四、变式2-1。`lead` 是 1-1 写法前面那一级的号数（例2 之后的变式
 * 是 2），没有时只写自己的数。
 */
export function chalkLeeCategoryNumberText(look: ChalkLeeCategoryNumberLook, count: number, lead?: number | null): string {
  const { open, close } = chalkLeeCategoryNumberWrapper(look);
  const number = look.numberStyle === "chinese" ? chalkLeeChineseNumber(count)
    : look.numberStyle === "sub" ? lead ? `${lead}-${count}` : String(count)
      : chalkLeeQuestionNumberText(look.numberStyle, count);
  return `${open}${look.label}${number}${close}`;
}

/**
 * A question in parts whose number is its own (18. …… (1) (2)): the words before its parts are its stem. The shared
 * passage of questions numbered one by one is a text to read, drawn as 正文.
 */
const NUMBERED_GROUPS = ["auto", "fixed"].map(mode => `.group[data-question-number-mode="${mode}"]`);
const materialIn = (group: string) => `${group} [data-chalklee-region="material"]`;

/** Where each key is drawn, for the stylesheet the paper reads. */
const KEY_SELECTORS: Readonly<Record<string, readonly string[]>> = {
  // 正文 is the paper's own running text: a stem, option, answer or analysis paragraph is drawn by its question part,
  // which is what the parts set and, under it, what 正文 sets.
  body: [`[data-pstyle="body"]:not(:where([data-chalklee-region]:not([data-chalklee-region="material"]) *, [data-chalklee-option] *, ${NUMBERED_GROUPS.map(group => `${materialIn(group)} *`).join(", ")}))`],
  "q.stem": [`[data-chalklee-region="stem"] p`, ...NUMBERED_GROUPS.map(group => `${materialIn(group)} p`)],
  "q.option": [`[data-chalklee-option] p`],
  "q.answer": [`[data-chalklee-region="answer"] p`],
  "q.analysis": [`[data-chalklee-region="analysis"] p`]
};

/**
 * 普通题 on the paper: questions of no class but a group's subquestions, which go with their group. A document's CSS
 * writes it `[data-chalklee-category="1"]`, as it does the other classes.
 */
export const CHALKLEE_ORDINARY_QUESTION = ".chalklee-question-object:where(:not([data-chalklee-category], [data-chalklee-subquestions] *))";
/** The questions printing 普通题's numbers: those, and the subquestions of a group that goes on with the paper's (33, 34). */
const ORDINARY_NUMBERED = `.chalklee-question-object:where(:not([data-chalklee-category], [data-chalklee-subquestions] *), [data-question-number-mode="continue"]:not([data-chalklee-category]) [data-chalklee-subquestions] *)`;

/** Document CSS with the rules for 普通题 found on the paper, where a question of no class carries none. */
export const chalkLeeCssForOrdinaryQuestions = (css: string): string => css.replace(/\[data-chalklee-category=(["']?)1\1\]/g, CHALKLEE_ORDINARY_QUESTION);

/** Where a question part is drawn inside a question of one category; the part stands where it does for all of them. */
function questionCategorySelector(category: ChalkLeeQuestionCategory, region?: string): string | null {
  const inside = isChalkLeeNumberedCategory(category) ? `[data-chalklee-category="${category}"]` : CHALKLEE_ORDINARY_QUESTION;
  if (!region) return inside;
  // A question in parts is itself the question of the class, not something inside it.
  return KEY_SELECTORS[`q.${region}`]?.map(part => part.startsWith(".group") ? `${inside}${part}` : `${inside} ${part}`).join(", ") ?? null;
}

/** A key a style may be written for: a heading level, a named key, a question's category, or a paragraph's `role`. */
export function isChalkLeeStyleKey(key: string): boolean {
  if (/^h[1-6]$/.test(key) || (CHALKLEE_PARAGRAPH_STYLE_KEYS as readonly string[]).includes(key)) return true;
  if (/^role\.[A-Za-z0-9_-]{1,40}$/.test(key)) return true;
  return chalkLeeCategoryStyleKey(key) !== null;
}

/** A node's type name, whether the node is document JSON (`type: "heading"`) or a ProseMirror node (`type.name`). */
function nodeTypeName(node: { type?: unknown }): string | null {
  if (typeof node.type === "string") return node.type;
  const name = (node.type as { name?: unknown } | null | undefined)?.name;
  return typeof name === "string" ? name : null;
}

/**
 * The style key a node resolves to: a heading by its level, a paragraph by what it is for (its `role`) or 正文, and
 * anything else null — questions, boxes and tables carry their own looks.
 */
export function chalkLeeStyleKeyFor(node: { type?: unknown; attrs?: Record<string, unknown> | null } | null | undefined): string | null {
  const type = node ? nodeTypeName(node as { type?: unknown }) : null;
  if (!node || !type) return null;
  const attrs = node.attrs ?? {};
  if (type === "heading") {
    const level = Number(attrs.level);
    return Number.isInteger(level) && level >= 1 && level <= 6 ? `h${level}` : "h1";
  }
  if (type !== "paragraph") return null;
  const role = typeof attrs.role === "string" ? attrs.role.trim() : "";
  return role ? `role.${role}` : "body";
}

/** The selector a style key is drawn at; null for a key the paper has no place for. */
export function chalkLeeStyleSelector(key: string): string | null {
  const heading = /^h([1-6])$/.exec(key);
  if (heading) return `[data-pstyle="h${heading[1]}"]`;
  if (KEY_SELECTORS[key]) return KEY_SELECTORS[key].join(", ");
  if (/^role\.[A-Za-z0-9_-]{1,40}$/.test(key)) return `[data-pstyle="${key}"]`;
  const category = chalkLeeCategoryStyleKey(key);
  return category ? questionCategorySelector(category.category, category.region || undefined) : null;
}

/**
 * The look a key resolves to, following `basedOn` until a style leaves a field out and the application's own shows.
 * A style that names a missing or looping base stops there, so a file edited by hand cannot hang the editor.
 */
export function chalkLeeParagraphLook(table: ChalkLeeStyleTable | undefined, key: string): ChalkLeeParagraphLook {
  const own = table?.paragraphs?.[key];
  if (!own) return {};
  const chain: ChalkLeeParagraphStyle[] = [];
  const seen = new Set<string>();
  let current: ChalkLeeParagraphStyle | undefined = own;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.unshift(current);
    const baseName: string | undefined = current.basedOn?.trim() || undefined;
    current = baseName ? table?.paragraphs?.[baseName] : undefined;
  }
  return chain.reduce<ChalkLeeParagraphLook>((look, style) => chalkLeeLookOver(look, stripUndefined(style.look)), {});
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;
}

/**
 * The look several keys make together, the later ones winning: a 练习's stem follows what every question's stem is
 * set to, and then what 练习 sets on top of it.
 */
export function chalkLeeParagraphLooks(table: ChalkLeeStyleTable | undefined, keys: readonly string[]): ChalkLeeParagraphLook {
  return keys.reduce<ChalkLeeParagraphLook>((look, key) => chalkLeeLookOver(look, chalkLeeParagraphLook(table, key)), {});
}

const cssString = (value: string) => `"${value.replace(/["\\]/g, "")}"`;
/** Faces as a `font-family` value. */
export const chalkLeeCssFamilies = (families: readonly string[]) => families.map(font => /^[\w-]+$/.test(font) ? font : cssString(font)).join(", ");
const trimNumber = (value: number) => String(Math.round(value * 100) / 100);

/** The declarations a look makes, in the order a paper reads them. */
export function chalkLeeParagraphLookDeclarations(look: ChalkLeeParagraphLook): string[] {
  const out: string[] = [];
  if (look.fontFamilies?.length) out.push(`font-family: ${chalkLeeCssFamilies(look.fontFamilies)}`);
  if (look.fontSizePt) out.push(`font-size: ${trimNumber(look.fontSizePt)}pt`);
  if (look.fontWeight) out.push(`font-weight: ${look.fontWeight === "bold" ? 700 : 400}`);
  // Off is written too, so a style can take back the italic or underline a template gives its kind.
  if (look.italic != null) out.push(`font-style: ${look.italic ? "italic" : "normal"}`);
  if (look.underline != null) out.push(`text-decoration: ${look.underline ? "underline" : "none"}`);
  if (look.color) out.push(`color: ${look.color}`);
  if (look.textAlign) out.push(`text-align: ${look.textAlign}`);
  if (look.lineHeight) out.push(`line-height: ${trimNumber(look.lineHeight)}`);
  if (look.spaceBeforePt != null) out.push(`margin-top: ${trimNumber(look.spaceBeforePt)}pt`);
  if (look.spaceAfterPt != null) out.push(`margin-bottom: ${trimNumber(look.spaceAfterPt)}pt`);
  const indent = (characters: number | undefined, points: number | undefined) => characters != null ? `${trimNumber(characters)}em` : points != null ? `${trimNumber(points)}pt` : null;
  const first = indent(look.firstLineIndentChars, look.firstLineIndentPt), left = indent(look.indentLeftChars, look.indentLeftPt), right = indent(look.indentRightChars, look.indentRightPt);
  if (first) out.push(`text-indent: ${first}`);
  // An indent moves the paragraph itself, its fill and border with it, as in Word; the paper's own room before a
  // question's number stays inside it.
  if (left) out.push(`margin-left: ${left}`);
  if (right) out.push(`margin-right: ${right}`);
  if (look.background) out.push(`background: ${look.background}`);
  if (look.border && look.border.style !== "none" && look.border.widthPt > 0) {
    const line = `${trimNumber(look.border.widthPt)}pt ${look.border.style} ${look.border.color}`, sides = chalkLeeBorderSides(look);
    // The other sides say so, or a line a template draws there would stay.
    if (sides.length === CHALKLEE_BORDER_SIDES.length) out.push(`border: ${line}`);
    else out.push("border: 0", ...sides.map(side => `border-${side}: ${line}`));
  }
  if (look.borderRadiusPt) out.push(`border-radius: ${trimNumber(look.borderRadiusPt)}pt`);
  if (look.paddingPt) {
    const { top, right, bottom, left } = look.paddingPt;
    out.push(`padding: ${trimNumber(top)}pt ${trimNumber(right)}pt ${trimNumber(bottom)}pt ${trimNumber(left)}pt`);
  }
  if (look.fitWords && (look.background || look.border && look.border.style !== "none")) {
    out.push("width: fit-content", "max-width: 100%");
    if (look.textAlign === "center" || look.textAlign === "right") out.push("margin-left: auto", ...look.textAlign === "center" ? ["margin-right: auto"] : []);
  }
  if (look.pageBreakBefore) out.push("break-before: page");
  if (look.keepWithNext) out.push("break-after: avoid");
  if (look.css?.trim()) out.push(look.css.trim());
  return out;
}

/** 题号在纸上画出的位置：题干首行、题组材料首行，以及题头里的那个数字；收窄到一类题上。 */
export function chalkLeeNumberBeforeSelectors(category: ChalkLeeQuestionCategory, ownNumbers = false): string[] {
  return numberBeforeSelectors(isChalkLeeNumberedCategory(category)
    ? `.chalklee-question-object[data-chalklee-category="${category}"]:where(:not([${CHALKLEE_OWN_NUMBER_ATTRIBUTE}]))` : ORDINARY_WITH_THEIR_NUMBERS, ownNumbers);
}

/** Set on a question whose number is drawn its own way: its class's drawing leaves it out. */
export const CHALKLEE_OWN_NUMBER_ATTRIBUTE = "data-own-number";
const ORDINARY_WITH_THEIR_NUMBERS = `${ORDINARY_NUMBERED}:where(:not([${CHALKLEE_OWN_NUMBER_ATTRIBUTE}], [${CHALKLEE_OWN_NUMBER_ATTRIBUTE}] *))`;

function numberBeforeSelectors(question: string, ownNumbers: boolean): string[] {
  const content = "> .chalklee-question-object-content > [data-node-view-content-react]";
  // 老师自己写的题号（例1 是打上去的）照原样写、一种颜色，不分两段；画成一块的（`ownNumbers`）也画成一块。
  const fixed = ownNumbers ? "" : `:not([data-question-number-mode="fixed"])`;
  const drawn = `:not(.group):not([data-inline-number="true"]):not([data-question-number-mode="none"])${fixed}:not([data-stem-empty="true"])`;
  return [
    // Its own: a group's subquestions print theirs, (1) and (2), inside it.
    `${question}${fixed} > .chalklee-question-object-head .chalklee-question-number::before`,
    `${question}${drawn} ${content} > [data-chalklee-region="stem"] > p:first-child::before`,
    `${question}.group:is([data-question-number-mode="fixed"], [data-question-number-mode="auto"]):not([data-material-number="true"], [data-opens-with-table]) ${content} > [data-chalklee-region="material"] > p:first-of-type::before`
  ];
}

/** 一段字占的宽度，按每个汉字一个字宽、其他字符半宽估，用来把前缀与数字分开着色。 */
const textWidthEm = (text: string) => [...text].reduce((sum, char) => sum + (/[\u2E80-\uFFFF]/.test(char) ? 1 : .55), 0);

/** Whether a class's numbers are drawn in two parts, its words on one colour and its number on another: 双色, 斜标. */
export const chalkLeeCategoryBadgeIsTwoPart = (look: Pick<ChalkLeeCategoryNumberLook, "badge">) => look.badge === "duo" || look.badge === "slash";

/** The space a number in two parts leaves between its words and its number, where the colours meet. */
export const CHALKLEE_BADGE_GAP = "\u2002";

function hasDistinctLabelColor(look: ChalkLeeCategoryNumberLook) {
  return !!look.labelColor && look.labelColor.toLowerCase() !== look.color?.toLowerCase();
}

/** Whether a number's words are in a colour other than its number's: 双色, or words given a colour of their own. */
const numberInTwoColours = (look: ChalkLeeCategoryNumberLook) =>
  look.badge === "duo" || (!look.badge || look.badge === "outline") && hasDistinctLabelColor(look);

/**
 * A number in two colours is written in two parts, each in its own colour: its words are the marker inside it and the
 * rest its content. (Glyphs cut out of a coloured layer would not do: a PDF viewer can draw them broken.) A teacher's
 * own number gives both parts itself. With no words written, no marker is drawn.
 */
const TWO_COLOUR_NUMBER = ["display: inline flow-root list-item", "list-style: none inside", "counter-increment: list-item 0",
  'content: var(--chalklee-number-own-rest, var(--chalklee-number-lead, "") counter(chalklee-question-number, var(--chalklee-number-counter, decimal)) var(--chalklee-number-after, "."))'];
const twoColourWords = (color: string) => ['content: var(--chalklee-number-own-words, var(--chalklee-number-words, ""))', `color: ${color}`, `-webkit-text-fill-color: ${color}`];

/**
 * Where the first part of a number drawn as one piece ends, from its left edge: past its padding and `prefix`, into
 * the gap (双色's number stands in the middle of its part). "0px" when it is one colour throughout.
 */
export function chalkLeeCategoryBadgeSplit(look: ChalkLeeCategoryNumberLook, prefix = look.label): string {
  const two = chalkLeeCategoryBadgeIsTwoPart(look);
  if (!prefix || !(two || look.badge === "outline" && hasDistinctLabelColor(look))) return "0px";
  // 双色's words stand in their part a little in from either side, as its number does in the white one.
  if (look.badge === "duo") return `calc(${trimNumber(.2 + textWidthEm(prefix) + .1)}em)`;
  return `calc(.3em + ${trimNumber(textWidthEm(prefix) + (two ? .25 : 0))}em)`;
}

/** Set in 黑体 a little smaller than the words, as the 答案 and 解析 labels are: 宋体 cut out of a colour loses its fine strokes. */
const BADGE_FACE = ['font-family: "PingFang SC", "Microsoft YaHei", sans-serif', "font-size: .9em", "font-weight: 600", "line-height: 1.5"];
const BADGE_PRIMARY = "var(--design-primary, var(--chalklee-number-color, #113264))";
const BADGE_SECONDARY = "var(--design-secondary, var(--design-primary, #c2410c))";
/** As wide as the numbers' column where the paper sets one, less the gap before the stem. */
const BADGE_WIDTH = "calc(var(--chalklee-number-slot-setting, .4em) - .4em)";
/** What a number in two parts has over, to either side of its words, when the column is wider than it (one figure reckoned). */
const BADGE_ROOM = "max(0px, (var(--chalklee-number-slot-setting, 0px) - var(--chalklee-badge-split, 0px) - 1.5em) / 2)";

/**
 * How a number drawn as one piece looks, for the place it is drawn (the paper's number, a thumbnail): its colours, as the
 * class sets them or else the template's, the piece's edge and fill, and the room around it.
 */
export function chalkLeeCategoryBadgeDeclarations(look: ChalkLeeCategoryNumberLook): string[] {
  const badge = look.badge;
  if (!badge) return [];
  // 斜标 is in two colours of its own; the others take the number's colour for their words unless these have one.
  const words = look.labelColor ?? (badge === "slash" ? null : look.color) ?? BADGE_PRIMARY;
  // With no words before it the number is the whole piece, in the main colour as the other pieces are.
  const number = look.color ?? (badge === "slash" && look.label ? BADGE_SECONDARY : BADGE_PRIMARY);
  const split = "var(--chalklee-badge-split, 0px)";
  const piece = ["width: auto", `min-width: ${BADGE_WIDTH}`, "text-align: center", "padding: 0 .3em", "margin-right: .4em", "border-radius: 2.5pt", "background-origin: padding-box", ...BADGE_FACE];
  const white = ["color: #ffffff", "-webkit-text-fill-color: #ffffff", "border: 0"];
  switch (badge) {
    case "filled": return [...piece, ...white, `background: ${number}`];
    case "pill": return [...piece, ...white, "padding: 0 .55em", "border-radius: 999px", `background: ${number}`];
    // The words in white on their colour, the number in its colour on white (see chalkLeeCategoryNumberMarkerDeclarations).
    case "duo": return [...piece, ...TWO_COLOUR_NUMBER, `--chalklee-badge-room: ${BADGE_ROOM}`, "text-align: left", "padding: 0 .4em 0 calc(.2em + var(--chalklee-badge-room))", "border-radius: .3em", `color: ${number}`, `border: 1pt solid ${words}`,
      // For a template that shapes the parts its own way, in whatever colour the teacher gives them.
      `--chalklee-badge-color: ${words}`,
      // The words' ground is laid as a piece as wide as they are: one gradient across both parts comes out blurred on a PDF.
      `background: linear-gradient(${words}, ${words}) left / calc(${split} + var(--chalklee-badge-room)) 100% no-repeat #ffffff`];
    // The colours meet on a slant, which a gradient a little off upright draws about where the words end.
    case "slash": return [...piece, ...white, `--chalklee-badge-room: ${BADGE_ROOM}`, "text-align: left", "border-radius: 0", "padding: 0 .5em 0 calc(.3em + var(--chalklee-badge-room))", "clip-path: polygon(0 0, 100% 0, calc(100% - .3em) 100%, 0 100%)",
      `background: linear-gradient(100deg, ${words} 0 calc(${split} + var(--chalklee-badge-room) + .1em), ${number} calc(${split} + var(--chalklee-badge-room) + .1em))`];
    case "outline": return [...piece, `color: ${number}`, `border: .75pt solid ${number}`, "background: none",
      ...hasDistinctLabelColor(look) ? TWO_COLOUR_NUMBER : []];
  }
}

/** For a number in two colours, its words: the marker inside its drawing. None for a number in one colour. */
export function chalkLeeCategoryNumberMarkerDeclarations(look: ChalkLeeCategoryNumberLook): string[] {
  if (!numberInTwoColours(look)) return [];
  return twoColourWords(look.badge === "duo" ? "#ffffff" : look.labelColor ?? BADGE_PRIMARY);
}

/** The counter style a 题类's numbers are drawn in on the paper. */
const CATEGORY_COUNTERS: Partial<Record<ChalkLeeCategoryNumberStyle, string>> = { circle: "chalklee-circled", chinese: "simp-chinese-informal" };

/** What a 题类's number is written with around the count itself: 例1. has "." after it, 例(1) its brackets. */
function categoryNumberAround(style: ChalkLeeCategoryNumberStyle): { before: string; after: string } {
  if (style === "chinese" || style === "sub") return { before: "", after: "" };
  const [before, after] = chalkLeeQuestionNumberText(style, 1).split("1");
  // ① is drawn by its own counter, not around a 1.
  return style === "circle" ? { before: "", after: "" } : { before, after };
}

/** 一类题的编号在纸上怎么画：前缀、写法、前缀占的宽度和两种颜色，都写在这一类的题上。 */
export function chalkLeeCategoryNumberDeclarations(look: ChalkLeeCategoryNumberLook): string[] {
  const { open, close } = chalkLeeCategoryNumberWrapper(look);
  const around = categoryNumberAround(look.numberStyle);
  const gap = look.label && chalkLeeCategoryBadgeIsTwoPart(look) ? CHALKLEE_BADGE_GAP : "";
  const out = [
    `--chalklee-number-before: ${cssString(`${open}${look.label}${gap}${around.before}`)}`,
    `--chalklee-number-after: ${cssString(`${around.after}${close}`)}`,
    `--chalklee-number-counter: ${CATEGORY_COUNTERS[look.numberStyle] ?? "decimal"}`
  ];
  if (look.color) out.push(`--chalklee-number-color: ${look.color}`);
  // In two colours, the words are written apart from what follows them.
  if (numberInTwoColours(look)) out.push(`--chalklee-number-words: ${cssString(`${open}${look.label}${gap}`)}`, `--chalklee-number-lead: ${cssString(around.before)}`);
  if (look.badge) out.push(`--chalklee-badge-split: ${chalkLeeCategoryBadgeSplit(look)}`);
  return out;
}

/** The room before the stem for a 普通题's number drawn as one piece, so the stems after 9 and 10 start alike. */
export const CHALKLEE_ORDINARY_BADGE_SLOT_PT = 22;

/**
 * 普通题的题号有自己的样子时，写在这些题上的：只换颜色时还是全卷的写法（1.、(1)）；画成一块时块里只写数字。
 */
function ordinaryNumberDeclarations(look: ChalkLeeCategoryNumberLook): string[] {
  if (!look.badge) return look.color ? [`--chalklee-number-color: ${look.color}`] : [];
  return [...chalkLeeCategoryNumberDeclarations(look), `--chalklee-number-slot: var(--chalklee-number-slot-setting, ${CHALKLEE_ORDINARY_BADGE_SLOT_PT}pt)`];
}

/** The piece a 普通题's number is drawn as, for the place it is drawn: as wide as its room, the number in its middle. */
const ordinaryBadgeDeclarations = (look: ChalkLeeCategoryNumberLook): string[] => look.badge
  ? [...chalkLeeCategoryBadgeDeclarations(look), `min-width: calc(var(--chalklee-number-slot, ${CHALKLEE_ORDINARY_BADGE_SLOT_PT}pt) - .4em)`, "text-align: center"] : [];

/** 普通题's numbers in a look of their own: what is written on the questions, and the piece each is drawn as. */
const ordinaryNumberDrawing = (look: ChalkLeeCategoryNumberLook, questions: string, before: readonly string[]): string[] => {
  const written = ordinaryNumberDeclarations(look), drawn = [...ordinaryBadgeDeclarations(look), ...numberWordDeclarations(look)];
  return [...written.length ? [`${questions} { ${written.join("; ")}; }`] : [], ...drawn.length ? [`${before.join(", ")} { ${drawn.join("; ")}; }`] : []];
};

/**
 * The face, size and weight a class's numbers are written in, over the piece's own. A document's own ::before may be
 * anything, so it is not asked to give way: the panel is said louder there, as for a heading's number.
 */
const numberWordDeclarations = (look: ChalkLeeCategoryNumberLook): string[] => [
  // Larger words would make the piece taller than the line it stands on, into the line above or the page's header.
  ...look.badge && look.words?.fontSizePt ? ["line-height: clamp(1.15em, 1lh - 2pt, 1.5em)"] : [],
  ...look.words ? chalkLeeParagraphLookDeclarations(look.words).map(word => `${word} !important`) : []
];

/**
 * A class's number drawn small, as in a thumbnail: what is written where it stands, the piece it is drawn as (or, in two
 * colours, how it is written), and its words when they are in a colour of their own.
 */
export const chalkLeeDrawnNumberDeclarations = (category: ChalkLeeQuestionCategory, look: ChalkLeeCategoryNumberLook): { number: string[]; badge: string[]; words: string[] } => isChalkLeeNumberedCategory(category)
  ? { number: chalkLeeCategoryNumberDeclarations(look), badge: look.badge ? chalkLeeCategoryBadgeDeclarations(look) : numberInTwoColours(look) ? TWO_COLOUR_NUMBER : [], words: chalkLeeCategoryNumberMarkerDeclarations(look) }
  : { number: ordinaryNumberDeclarations(look), badge: ordinaryBadgeDeclarations(look), words: [] };

/** An option whose letter is printed: those to tick (○, □) draw the place to tick where it would be, and no letter. */
const LETTERED_OPTION = '[data-chalklee-option]:where(:not([data-marker="circle"], [data-marker="square"], [data-marker="square-after"]))';
const isLetterLook = (declaration: string) => /^(font-family|font-size|font-weight|font-style|color):/.test(declaration);

/** A selector list's members, whatever commas stand inside their brackets. */
function selectorList(selector: string): string[] {
  const members = [""];
  let depth = 0;
  for (const character of selector) {
    if (character === "(" || character === "[") depth += 1;
    else if (character === ")" || character === "]") depth -= 1;
    if (character === "," && depth === 0) members.push("");
    else members[members.length - 1] += character;
  }
  return members.map(member => member.trim());
}

const IN_CELLS = "td *, th *", LISTED = "[data-chalklee-list]";
/** A paragraph the teacher centred or set to the right, by what it writes on itself. */
const SET_ASIDE = ["center", "right"].flatMap(side => [`[style*="text-align:${side}"]`, `[style*="text-align: ${side}"]`]).join(", ");
const apartFrom = (selector: string, places: string[]) => selectorList(selector).map(member => `${member}:not(:where(${places.join(", ")}))`).join(", ");

/**
 * The rules drawing a kind's paragraphs as its look says. How running text is set in — its indents, its frame, its
 * fill — is for running text: a table's cells keep to their own, a list to the room of its marks, and a centred line
 * to the middle, where a first line set in would put it off.
 */
export function chalkLeeParagraphRules(selector: string, look: ChalkLeeParagraphLook, { cells = false }: { cells?: boolean } = {}): string[] {
  const groups = new Map<string, string[]>(), { css, ...fields } = look;
  for (const declaration of chalkLeeParagraphLookDeclarations(fields)) {
    const property = declaration.slice(0, declaration.indexOf(":")), inCells = cells ? [] : [IN_CELLS];
    const places = property === "text-indent" ? [...inCells, LISTED, SET_ASIDE] : property === "margin-left" ? [...inCells, LISTED]
      : /^(margin-right|background|border.*|padding|(max-)?width)$/.test(property) ? inCells : [];
    const where = places.length ? apartFrom(selector, places) : selector;
    groups.set(where, [...groups.get(where) ?? [], declaration]);
  }
  // Written by hand over the fields, and so drawn last.
  return [...[...groups].map(([where, declarations]) => `${where} { ${declarations.join("; ")}; }`), ...css?.trim() ? [`${selector} { ${css.trim()}; }`] : []];
}

/** Whether a whole question's ground lies behind what it asks alone: one framed is drawn as a piece. */
const askedGround = (table: ChalkLeeStyleTable, key: string, look: ChalkLeeParagraphLook) => {
  const kind = chalkLeeCategoryStyleKey(key);
  return kind?.region === "" && Boolean(look.background) && !look.border && table.categories?.[String(kind.category)]?.groundScope === "asked";
};
/**
 * The ground behind a question's stem and options, or its material and subquestions, as one piece as wide as the
 * question: it reaches out past the words by the sides' padding and takes no room from them, so they stay in line with
 * the answers under it.
 */
function askedGroundRules(selector: string, { background, paddingPt, ...look }: ChalkLeeParagraphLook): string[] {
  const { top, right, bottom, left } = paddingPt ?? { top: 2, right: 3, bottom: 3, left: 3 };
  const asked = ':is([data-chalklee-region="stem"], [data-chalklee-region="material"], [data-chalklee-options], [data-chalklee-subquestions])';
  const parts = `:is(${selector}) > .chalklee-question-object-content > [data-node-view-content-react] > ${asked}`;
  const pt = (value: number) => `${trimNumber(value)}pt`;
  return [
    ...chalkLeeParagraphRules(selector, look),
    // Subquestions set in line with the stem start further in: their ground still starts where the stem's does.
    `${parts} { background: ${background}; box-shadow: calc(${pt(-left)} - var(--chalklee-sub-indent, 0pt)) 0 ${background}, ${pt(right)} 0 ${background}; }`,
    // The first and the last of them carry the room above and below; the gap between two is the ground's.
    `${parts}:not(${asked} ~ *) { padding-top: ${pt(top)}; }`,
    `${parts}:has(~ ${asked}) { margin-bottom: calc(-1 * var(--chalklee-question-gap, 0px)); padding-bottom: var(--chalklee-question-gap, 0px); }`,
    `${parts}:not(:has(~ ${asked})) { padding-bottom: ${pt(bottom)}; }`
  ];
}

/**
 * The style sheet as document CSS, ready to compile beside a template's own. Rules are written after the rest of
 * the sheet by the caller, so a teacher's hand-written rule can still win. `numberedFrom` is the first heading level the
 * document numbers by itself, whose numbers are drawn before the words, not among them.
 */
export function chalkLeeStyleTableCss(table: ChalkLeeStyleTable | undefined, { numberedFrom }: { numberedFrom?: number } = {}): string {
  if (!table) return "";
  const rules: string[] = [];
  for (const key of Object.keys(table.paragraphs ?? {})) {
    if (!isChalkLeeStyleKey(key)) continue;
    const selector = chalkLeeStyleSelector(key);
    if (!selector) continue;
    const look = chalkLeeParagraphLook(table, key);
    const declarations = chalkLeeParagraphLookDeclarations(look);
    const heading = /^h[1-6]$/.test(key);
    // A heading drawn as a tag is as wide as its words: aligning them moves the tag.
    if (heading && look.textAlign && CHALKLEE_INDENTS.slice(1).every(side => look[side.points] == null && look[side.characters] == null)) {
      declarations.push(`margin-left: ${look.textAlign === "center" || look.textAlign === "right" ? "auto" : "0"}`, `margin-right: ${look.textAlign === "center" ? "auto" : "0"}`);
    }
    if (heading) { if (declarations.length) rules.push(`${selector} { ${declarations.join("; ")}; }`); }
    else if (askedGround(table, key, look)) rules.push(...askedGroundRules(selector, look));
    // 说明 or 引文 in a table's cell was made one there.
    else rules.push(...chalkLeeParagraphRules(selector, look, { cells: key.startsWith("role.") }));
    if (heading && look.number) {
      const words = chalkLeeParagraphLookDeclarations(look.number), level = Number(key[1]);
      if (words.length) rules.push(`${selector} .chalklee-heading-number, ${selector} .chalklee-heading-number-mark { ${words.join("; ")}; }`);
      // A document's own ::before may be anything, so it is not asked to give way: the panel is said louder there.
      if (words.length && numberedFrom !== undefined && level >= numberedFrom && level < numberedFrom + 3) rules.push(`${selector}::before { ${words.map(word => `${word} !important`).join("; ")}; }`);
    }
    // An option's letter is part of the option to a teacher: it is set in the option's face, size, weight and colour.
    if (key === "q.option" || chalkLeeCategoryStyleKey(key)?.region === "option") {
      const letter = declarations.filter(isLetterLook);
      const letters = selector.replace("[data-chalklee-option] p", `${LETTERED_OPTION} > .chalklee-option-marker`);
      if (letter.length) rules.push(`${letters} { ${letter.join("; ")}; }`);
    }
    // A whole class's weight reaches its options' letters too, which the paper sets apart from what is round them.
    if (look.fontWeight && chalkLeeCategoryStyleKey(key)?.region === "") {
      rules.push(`:where(${selector} ${LETTERED_OPTION}) > .chalklee-option-marker { font-weight: ${look.fontWeight === "bold" ? 700 : 400}; }`);
    }
    // A template may draw a heading's words on a tag of their own (胶囊): its fill is the heading's to a teacher, as
    // its words' colour is, so the tag takes both.
    const tag = [look.color ? "color: inherit;" : "", look.background ? `background-color: ${look.background};` : ""].filter(Boolean).join(" ");
    if (heading && tag) rules.push(`${selector} > .chalklee-heading-text { ${tag} }`);
  }
  const strong = chalkLeeParagraphLookDeclarations(stripUndefined({ ...table.strong, fontWeight: undefined }));
  if (table.strong?.fontWeight === "normal") strong.push("font-weight: inherit");
  if (table.strong?.background) strong.push("padding: .1em .25em", "box-decoration-break: clone", "-webkit-box-decoration-break: clone");
  if (strong.length) rules.push(`${CHALKLEE_STRONG_SELECTOR} { ${strong.join("; ")}; }`);
  // 题间距: the space before every question, kept at the end of what is above it so a question starting a page brings
  // none to its top. 一类题's is the paper's; a class with its own has it before its questions, and around them for its
  // own outline and bars.
  for (const category of chalkLeeStyleTableCategories(table)) {
    const space = chalkLeeCategorySpacePt(table, category);
    if (!isChalkLeeNumberedCategory(category)) {
      if (space !== null) rules.push(`:root { --chalklee-question-spacing: ${space}pt; }`);
      // 普通题's alone: the paper's stays what the rest follow.
      const own = chalkLeeClassSpacePt(table, category);
      if (own !== null) rules.push(`${CHALKLEE_ORDINARY_QUESTION} { --chalklee-question-spacing: ${own}pt; }`,
        `[data-following-block="question"]:not([data-following-category]) { --chalklee-following-space: ${own}pt; }`);
      continue;
    }
    if (space === null) continue;
    rules.push(`[data-chalklee-category="${category}"] { --chalklee-question-spacing: ${space}pt; }`);
    rules.push(`[data-following-block="question"][data-following-category="${category}"] { --chalklee-following-space: ${space}pt; }`);
  }
  for (const category of chalkLeeStyleTableCategories(table)) {
    const { solutionFill: fill, solutionSpacePt: space } = table.categories?.[String(category)] ?? {};
    const questions = isChalkLeeNumberedCategory(category) ? `[data-chalklee-category="${category}"]` : CHALKLEE_ORDINARY_QUESTION;
    if (space !== undefined) rules.push(`${questions} { --chalklee-solution-space: ${trimNumber(space)}pt; }`);
    // Written on the answers as well, where a ground the document's CSS puts behind them gives way to it.
    // Labels without a frame stand at the edge of the words: the ground reaches out past both, and takes no room from them.
    const reach = "max(0pt, 2.8pt - var(--chalklee-solution-gutter, 8px))";
    if (fill) rules.push(`${questions} { --chalklee-solution-fill: ${fill}; --chalklee-solution-ground-inset: min(8px, var(--chalklee-solution-gutter, 8px)); --chalklee-solution-ground-reach: calc(-1 * ${reach}) 0 ${fill}, ${reach} 0 ${fill}; }`,
      `${["answer", "analysis"].map(part => `${questions} [data-chalklee-region="${part}"]:where(:not(.chalklee-group-solution *))`).join(", ")} { background: ${fill}; }`);
  }
  const ordinary = chalkLeeOrdinaryNumbering(table);
  if (ordinary) rules.push(...ordinaryNumberDrawing(ordinary, ORDINARY_WITH_THEIR_NUMBERS, chalkLeeNumberBeforeSelectors(CHALKLEE_ORDINARY_CATEGORY, true)));
  for (const category of chalkLeeStyleTableCategories(table)) {
    // A hand-edited file could write anything here; a key that is not a kind draws no rule.
    const look = chalkLeeCategoryNumbering(table, category);
    if (!look) continue;
    rules.push(`[data-chalklee-category="${category}"] { ${chalkLeeCategoryNumberDeclarations(look).join("; ")}; }`);
    rules.push(...categoryNumberDrawing(look, `[data-chalklee-category="${category}"]`, ownNumbers => chalkLeeNumberBeforeSelectors(category, ownNumbers)));
  }
  return rules.join("\n");
}

/** The rules a look needs beyond its declarations: the count before it (变式2-1), the piece it is drawn as, its two colours. */
function categoryNumberDrawing(look: ChalkLeeCategoryNumberLook, question: string, before: (ownNumbers: boolean) => string[]): string[] {
  const rules: string[] = [];
  // 变式2-1：前面那一级的号数由纸上的 chalklee-category-lead 计数给出，紧跟在前缀后面。
  if (look.numberStyle === "sub") {
    const { open } = chalkLeeCategoryNumberWrapper(look);
    const gap = look.label && chalkLeeCategoryBadgeIsTwoPart(look) ? CHALKLEE_BADGE_GAP : "";
    const lead = `${numberInTwoColours(look) ? '--chalklee-number-lead: counter(chalklee-category-lead) "-"; ' : ""}`;
    rules.push(`[data-chalklee-category-lead] > ${question} { ${lead}--chalklee-number-before: ${cssString(`${open}${look.label}${gap}`)} counter(chalklee-category-lead) "-"; }`);
  }
  // A number drawn as one piece, a teacher's own number too, which is written as the class writes its numbers.
  const words = chalkLeeCategoryNumberMarkerDeclarations(look);
  const marked = (selectors: string[]) => words.length ? [`${selectors.map(selector => `${selector}::marker`).join(", ")} { ${words.join("; ")}; }`] : [];
  if (look.badge) rules.push(`${before(true).join(", ")} { ${chalkLeeCategoryBadgeDeclarations(look).join("; ")}; }`, ...marked(before(true)));
  // 前缀另有着色时，前缀和后面的号分两段写，各用各的颜色；老师自己写的题号照原样一种颜色。
  else if (words.length) rules.push(`${before(false).join(", ")} { ${TWO_COLOUR_NUMBER.join("; ")}; }`, ...marked(before(false)));
  const face = numberWordDeclarations(look);
  if (face.length) rules.push(`${before(true).join(", ")} { ${face.join("; ")}; }`);
  return rules;
}

/** Whether a question's own look changes how its number is drawn, not only its frame or the space before it. */
export const chalkLeeOwnLookHasNumber = (own: ChalkLeeQuestionOwnLook | null | undefined) =>
  Boolean(own && (own.numberLook || own.color || own.labelColor || own.brackets !== undefined));

const QUESTION_PARTS = ["stem", "option", "answer", "analysis"] as const;
const isSolution = (part: typeof QUESTION_PARTS[number]) => part === "answer" || part === "analysis";

/**
 * A class with its questions' words written as `text` says, over what it and its parts set. Answers and analyses with a
 * colour of their own keep it.
 */
function withQuestionWords(table: ChalkLeeStyleTable | undefined, kind: ChalkLeeQuestionCategory, text: ChalkLeeBlockText): ChalkLeeStyleTable {
  const paragraphs = { ...table?.paragraphs };
  const called = chalkLeeCategoryName(table, kind);
  const write = (key: string, name: string, patch: ChalkLeeBlockText) => {
    if (Object.keys(patch).length) paragraphs[key] = { ...(paragraphs[key] ?? { id: key, name }), look: { ...paragraphs[key]?.look, ...patch } };
  };
  write(chalkLeeClassStyleKey(kind), called, text);
  for (const part of QUESTION_PARTS) {
    const keys = chalkLeeQuestionStyleKeys(kind, part), said = chalkLeeParagraphLooks(table, keys);
    const name = CHALKLEE_QUESTION_REGIONS.find(region => region.id === part)!.name;
    // A class's parts follow the whole question except in what they or every question's set.
    write(keys[keys.length - 1], `${called}的${name}`, Object.fromEntries(Object.entries(text).filter(([field]) =>
      field in said && !(field === "color" && isSolution(part)))) as ChalkLeeBlockText);
  }
  return { ...(table ?? { version: 1 }), paragraphs };
}

/**
 * The table as one question with a look of its own reads it: its class drawn as the question is — 例3 alone in a frame,
 * its number in another colour, its words larger — and everything it leaves unsaid as the class has it. 普通题 drawn so
 * has words and spacing apart: the classes that start from every question's stay as they are.
 */
export function chalkLeeStyleTableForOwnLook(table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory | null | undefined, own: ChalkLeeQuestionOwnLook | null | undefined): ChalkLeeStyleTable | undefined {
  if (!own) return table;
  const kind = chalkLeeQuestionCategoryOf(category);
  const { boxStyleRef, numberLook, color, labelColor, brackets, spaceBeforePt, text } = own;
  const worded = Boolean(text && Object.keys(text).length), spaced = spaceBeforePt !== undefined;
  const written = worded ? withQuestionWords(table, kind, text!) : table;
  const apart = !isChalkLeeNumberedCategory(kind) && (worded || spaced) ? { ...table?.categories?.[String(kind)]?.apart, ...spaced ? { spaceBeforePt } : {} } : undefined;
  return chalkLeeCategoryNumberingWith(written, kind, {
    ...boxStyleRef !== undefined ? { boxStyleRef: boxStyleRef || null } : {},
    ...numberLook !== undefined ? { numberLook: numberLook === "none" ? null : numberLook } : {},
    ...color !== undefined ? { color } : {}, ...labelColor !== undefined ? { labelColor } : {},
    ...brackets !== undefined ? { brackets } : {}, ...apart ? { apart } : spaced ? { spaceBeforePt } : {}
  });
}

/** How a question prints its number: as its class does, or its own way. */
export const chalkLeeQuestionNumbering = (table: ChalkLeeStyleTable | undefined, attrs: { category?: unknown; ownLook?: unknown } | null | undefined): ChalkLeeCategoryNumberLook | null => {
  const category = chalkLeeQuestionCategoryOf(attrs?.category), own = attrs?.ownLook as ChalkLeeQuestionOwnLook | null | undefined;
  return chalkLeeCategoryNumbering(own ? chalkLeeStyleTableForOwnLook(table, category, own) : table, category);
};

/** Several questions of the same kind can share the rules for their number, spacing and words. */
export function chalkLeeOwnLookCss(table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory | null | undefined, own: ChalkLeeQuestionOwnLook | null | undefined, id: string | readonly string[]): string {
  if (!own) return "";
  const targets = (typeof id === "string" ? [id] : id).filter(key => /^[\w-]+$/.test(key)).map(key => `[data-node-id="${key}"]`);
  if (!targets.length) return "";
  // Keep the same specificity and the same own-question marker for panel overrides.
  const target = targets.length === 1 ? targets[0] : `[data-node-id]:where(${targets.join(", ")})`;
  const kind = chalkLeeQuestionCategoryOf(category);
  // Over the document's own rules, which are kept to its paper by as much.
  const paper = ".chalklee-editor-content.chalklee-editor-content", question = `${paper} .chalklee-question-object${target}`;
  const rules: string[] = [];
  if (chalkLeeOwnLookHasNumber(own)) {
    const look = chalkLeeDrawnNumbering(chalkLeeStyleTableForOwnLook(table, kind, own), kind);
    // 普通题's, its group's subquestions too where they go on with the paper's numbers.
    if (look && !isChalkLeeNumberedCategory(kind)) rules.push(...ordinaryNumberDrawing(look, question,
      numberBeforeSelectors(`:is(${question}, ${question}[data-question-number-mode="continue"] [data-chalklee-subquestions] .chalklee-question-object)`, true)));
    else if (look) {
      rules.push(`${question} { ${chalkLeeCategoryNumberDeclarations(look).join("; ")}; }`);
      rules.push(...categoryNumberDrawing(look, `.chalklee-question-object${target}`, ownNumbers => numberBeforeSelectors(question, ownNumbers)));
    }
  }
  // The space itself is kept by what stands before the question.
  if (own.spaceBeforePt !== undefined) rules.push(`${question} { --chalklee-question-spacing: ${trimNumber(own.spaceBeforePt)}pt; }`);
  const words = chalkLeeParagraphLookDeclarations({ ...own.text });
  if (words.length) {
    const write = (where: string, declarations: string[]) => { if (declarations.length) rules.push(`${where} { ${declarations.join("; ")}; }`); };
    // A line under the words is the paragraphs' own: from the question round them, no word could be without it.
    write(question, words.filter(declaration => !declaration.startsWith("text-decoration")));
    write(`${question} :is([data-chalklee-region="stem"], [data-chalklee-region="material"], [data-chalklee-option]) p`, words);
    // Answers marked in a colour (红字) keep it; those with none take the question's from round them.
    write(`${question} :is([data-chalklee-region="answer"], [data-chalklee-region="analysis"]) p`, words.filter(declaration => !declaration.startsWith("color")));
    write(`${question} ${LETTERED_OPTION} > .chalklee-option-marker`, words.filter(isLetterLook));
  }
  return rules.join("\n");
}

/** Whether a style table says anything at all. */
export function chalkLeeStyleTableIsEmpty(table: ChalkLeeStyleTable | undefined): boolean {
  return !table || (!Object.keys(table.strong ?? {}).length && !Object.keys(table.paragraphs ?? {}).length && !Object.keys(table.lists ?? {}).length && !Object.keys(table.categories ?? {}).length);
}

/**
 * What a style table gets wrong, in the teacher's words: a key no paragraph can take, a base that is missing or
 * loops, a number out of range. The sheet is still readable; these are the parts that would not draw as written.
 */
export function chalkLeeStyleTableIssues(table: ChalkLeeStyleTable | undefined): string[] {
  if (!table) return [];
  const issues: string[] = [];
  const styles = table.paragraphs ?? {};
  const inRange = (value: unknown, low: number, high: number) => typeof value === "number" && Number.isFinite(value) && value >= low && value <= high;
  for (const [key, style] of Object.entries(styles)) {
    if (!isChalkLeeStyleKey(key)) { issues.push(`样式名“${key}”不是段落能用的样子`); continue; }
    if (!style || typeof style !== "object") { issues.push(`样式“${key}”内容为空`); continue; }
    if (style.id !== key) issues.push(`样式“${key}”的标识写成了“${style.id}”`);
    if (typeof style.name !== "string" || !style.name.trim()) issues.push(`样式“${key}”缺少名字`);
    if (style.basedOn && !styles[style.basedOn]) issues.push(`样式“${key}”基于不存在的“${style.basedOn}”`);
    if (style.basedOn === key) issues.push(`样式“${key}”不能基于自己`);
    const look = style.look ?? {};
    if (look.fontSizePt != null && !inRange(look.fontSizePt, 5, 72)) issues.push(`样式“${key}”的字号须在 5 至 72 磅之间`);
    if (look.lineHeight != null && !inRange(look.lineHeight, 0.8, 4)) issues.push(`样式“${key}”的行距须在 0.8 至 4 倍之间`);
    for (const property of ["spaceBeforePt", "spaceAfterPt", "indentLeftPt", "indentRightPt", "borderRadiusPt"] as const) {
      if (look[property] != null && !inRange(look[property], 0, 144)) issues.push(`样式“${key}”的 ${property} 须在 0 至 144 磅之间`);
    }
    if (look.firstLineIndentPt != null && !inRange(look.firstLineIndentPt, -144, 144)) issues.push(`样式“${key}”的首行缩进须在 -144 至 144 磅之间`);
    for (const { characters } of CHALKLEE_INDENTS) {
      const low = characters === "firstLineIndentChars" ? -20 : 0;
      if (look[characters] != null && !inRange(look[characters], low, 20)) issues.push(`样式“${key}”的 ${characters} 须在 ${low} 至 20 字符之间`);
    }
    if (look.fontFamilies && (look.fontFamilies.length < 1 || look.fontFamilies.length > 8)) issues.push(`样式“${key}”的字体须为 1 至 8 个`);
    if (look.number?.fontSizePt != null && !inRange(look.number.fontSizePt, 5, 72)) issues.push(`样式“${key}”的编号字号须在 5 至 72 磅之间`);
    if (look.css && look.css.length > 4000) issues.push(`样式“${key}”的自定义 CSS 过长`);
  }
  const strong = table.strong;
  if (strong?.fontFamilies && (strong.fontFamilies.length < 1 || strong.fontFamilies.length > 8)) issues.push("加粗的字的字体须为 1 至 8 个");
  for (const color of [strong?.color, strong?.background]) if (color != null && !/^#[0-9A-Fa-f]{3,8}$/.test(color)) issues.push("加粗的字的颜色须写成 #RRGGBB");
  const seen = new Set<string>();
  for (const key of Object.keys(styles)) {
    const chain: string[] = [];
    for (let current: string | undefined = key; current && styles[current];) {
      if (chain.includes(current)) { issues.push(`样式“${key}”的继承有循环`); break; }
      chain.push(current);
      current = styles[current].basedOn;
    }
    for (const item of chain) seen.add(item);
  }
  for (const [key, style] of Object.entries(table.lists ?? {})) {
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(key)) issues.push(`项目符号名“${key}”只能用字母、数字、点、下划线和连字符`);
    if (style?.id !== key) issues.push(`项目符号“${key}”的标识写成了“${style?.id}”`);
    if (!style?.name?.trim()) issues.push(`项目符号“${key}”缺少名字`);
  }
  for (const [key, numbering] of Object.entries(table.categories ?? {})) {
    const category = chalkLeeCategoryFromText(key);
    if (category === null) { issues.push(`题类“${key}”须按第几类记，写成 1 至 ${CHALKLEE_CATEGORY_LIMIT} 的数`); continue; }
    const name = chalkLeeCategoryName(table, category);
    if (!numbering || typeof numbering !== "object") { issues.push(`${name}的内容为空`); continue; }
    if (numbering.label != null && (typeof numbering.label !== "string" || numbering.label.length > 8)) issues.push(`${name}的题号前缀须在 8 个字以内`);
    if (numbering.numberStyle != null && !CATEGORY_NUMBER_STYLES.includes(numbering.numberStyle)) issues.push(`${name}的编号写法不认识`);
    if (numbering.words?.fontSizePt != null && !inRange(numbering.words.fontSizePt, 5, 72)) issues.push(`${name}的题号字号须在 5 至 72 磅之间`);
    if (numbering.words?.fontFamilies && (numbering.words.fontFamilies.length < 1 || numbering.words.fontFamilies.length > 8)) issues.push(`${name}的题号字体须为 1 至 8 个`);
    if (numbering.solutionSpacePt != null && !(numbering.solutionSpacePt >= 0 && numbering.solutionSpacePt <= CHALKLEE_SOLUTION_SPACE_MAX_PT)) issues.push(`${name}的答案解析与题目的间距须在 0 至 ${CHALKLEE_SOLUTION_SPACE_MAX_PT} 磅之间`);
    for (const field of ["color", "labelColor", "solutionFill"] as const) {
      const value = numbering[field];
      if (value != null && (typeof value !== "string" || !/^#[0-9A-Fa-f]{3,8}$/.test(value))) issues.push(`${name}的颜色须写成 #RRGGBB`);
    }
    if (numbering.groundScope != null && numbering.groundScope !== "asked") issues.push(`${name}的底色范围只能写 asked`);
    if (numbering.numberLook != null && !CHALKLEE_CATEGORY_NUMBER_BADGES.includes(numbering.numberLook)) issues.push(`${name}的题号样子不认识`);
    if (numbering.boxStyleRef != null && (typeof numbering.boxStyleRef !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(numbering.boxStyleRef))) issues.push(`${name}的外框须写成 boxStyles 中的样式名`);
    if (numbering.kind != null && (typeof numbering.kind !== "string" || !numbering.kind.trim() || numbering.kind.length > 20)) issues.push(`${name}的名称须为 1 至 20 个字`);
    if (numbering.appliesTo != null && (!Array.isArray(numbering.appliesTo) || numbering.appliesTo.length > 40 || numbering.appliesTo.some(word => typeof word !== "string" || !word.trim() || word.length > 20))) issues.push(`${name}适用于哪些名称，须写成最多 40 个、每个 20 字以内的词`);
    if (numbering.spaceBeforePt != null && chalkLeeCategorySpacePt(table, category) === null
      || numbering.apart?.spaceBeforePt != null && spacePt(numbering.apart.spaceBeforePt) === null) issues.push(`${name}的题间距须在 0 至 ${CATEGORY_SPACE_MAX_PT} 磅之间`);
  }
  return issues;
}

const CATEGORY_NUMBER_STYLES: readonly string[] = ["dot", "comma", "paren", "circle", "plain", "chinese", "sub"];

/** The table with bold words drawn as `strong` says, or only bold where that says nothing. */
export function chalkLeeStyleTableWithStrong(table: ChalkLeeStyleTable | undefined, strong: { [K in keyof ChalkLeeStrongLook]?: ChalkLeeStrongLook[K] | null } | null): ChalkLeeStyleTable | undefined {
  const { strong: _was, ...rest } = table ?? { version: 1 as const, paragraphs: {} };
  const written = Object.entries(strong ?? {}).filter(([field, value]) => value !== null && value !== undefined && !(field === "fontWeight" && value !== "normal"));
  return tableOrNothing(written.length ? { ...rest, strong: Object.fromEntries(written) as ChalkLeeStrongLook } : rest);
}

/** The table without anything left to say, as an absent table: the paper then follows the application's own look. */
const tableOrNothing = (table: ChalkLeeStyleTable): ChalkLeeStyleTable | undefined => {
  const { categories, ...rest } = table;
  const trimmed: ChalkLeeStyleTable = categories && Object.keys(categories).length ? { ...rest, categories } : rest;
  return chalkLeeStyleTableIsEmpty(trimmed) ? undefined : trimmed;
};

/**
 * The table with what a class prints before its numbers changed, the class still going by the name it had: 例题 printing
 * nothing, or 【典例1】, is 例题 to its template and its questions all the same.
 */
export function chalkLeeCategoryRelabeled(table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory, label: string | null): ChalkLeeStyleTable | undefined {
  const name = chalkLeeCategoryName(table, category);
  const next = chalkLeeCategoryNumberingWith(table, category, { label });
  return chalkLeeCategoryName(next, category) === name ? next : chalkLeeCategoryNumberingWith(next, category, { kind: name });
}

/**
 * A class's numbering and frame with these changes, the class written into the table if it was not yet: a class the
 * table lists is one the document has, even while all it says is the defaults, so its entry stays when a change takes
 * the last field off again.
 */
export function chalkLeeCategoryNumberingWith(
  table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory,
  patch: { [K in keyof ChalkLeeCategoryNumbering]?: ChalkLeeCategoryNumbering[K] | null }
): ChalkLeeStyleTable | undefined {
  if (!isChalkLeeCategory(category)) return table;
  const current = table ?? { version: 1, paragraphs: {} };
  const key = String(category);
  const own: Record<string, unknown> = { ...(current.categories?.[key] ?? {}) };
  for (const [field, value] of Object.entries(patch)) {
    if (value === null) delete own[field];
    else if (value !== undefined) own[field] = value;
  }
  // What the class would print anyway is not written. 一类 takes the paper's numbers: how they are drawn is its own, not
  // how they are written.
  delete own.name;
  if (own.words && !Object.keys(own.words).length) delete own.words;
  if (isChalkLeeNumberedCategory(category)) delete own.apart;
  else for (const field of Object.keys(own)) if (!ORDINARY_FIELDS.has(field)) delete own[field];
  if (own.label === chalkLeeCategoryDefaultLabel(category)) delete own.label;
  // A name the class goes by anyway is not written.
  if (own.kind !== undefined) {
    const { kind: _kind, ...unnamed } = own;
    if (chalkLeeCategoryName({ version: 1, paragraphs: {}, categories: { [key]: unnamed } }, category) === own.kind) delete own.kind;
  }
  if (own.numberStyle === "plain") delete own.numberStyle;
  if (own.brackets === false) delete own.brackets;
  // 一类 to 三类 are in every document: one that says nothing of its own is not written. A class added after them is
  // listed even when it says nothing, as it is there.
  if (!Object.keys(own).length && (CHALKLEE_OFFERED_CATEGORIES as readonly number[]).includes(category)) {
    const { [key]: _gone, ...rest } = current.categories ?? {};
    return tableOrNothing({ ...current, categories: rest });
  }
  return tableOrNothing({ ...current, categories: { ...current.categories, [key]: own as ChalkLeeCategoryNumbering } });
}

/** What an entry for 一类 may say. */
const ORDINARY_FIELDS = new Set<string>(["boxStyleRef", "spaceBeforePt", "numberLook", "color", "labelColor", "words", "solutionFill", "solutionSpacePt", "groundScope", "apart"] satisfies (keyof ChalkLeeCategoryNumbering)[]);

const CATEGORY_SPACE_MAX_PT = 144;
const spacePt = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= CATEGORY_SPACE_MAX_PT ? value : null;

/** 一类题的题间距是全卷的，别的类不写时跟它：这一类自己写的题间距，单位磅；没写或写得不对时为 null。 */
export function chalkLeeCategorySpacePt(table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory): number | null {
  return spacePt(table?.categories?.[String(category)]?.spaceBeforePt);
}

/** The 题间距 a class has for itself, 普通题's being what it has apart from the paper's; null where it follows the paper's. */
export function chalkLeeClassSpacePt(table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory): number | null {
  return isChalkLeeNumberedCategory(category) ? chalkLeeCategorySpacePt(table, category) : spacePt(table?.categories?.[String(CHALKLEE_ORDINARY_CATEGORY)]?.apart?.spaceBeforePt);
}

/** The space before a class's questions: its own, else the paper's; null where the document sets neither. */
export const chalkLeeQuestionSpacePt = (table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory): number | null =>
  chalkLeeClassSpacePt(table, category) ?? chalkLeeCategorySpacePt(table, CHALKLEE_ORDINARY_CATEGORY);

/** The classes a table lists, first to last. */
export function chalkLeeStyleTableCategories(table: ChalkLeeStyleTable | undefined): ChalkLeeQuestionCategory[] {
  return Object.keys(table?.categories ?? {}).map(chalkLeeCategoryFromText).filter((kind): kind is ChalkLeeQuestionCategory => kind !== null).sort((a, b) => a - b);
}

/**
 * A template's table taken by a document that had `own`: the template says how each class it lists numbers its
 * questions and looks, and a class only the document lists keeps its numbering, frame and looks, so its questions stay
 * what they were. Without a table of its own the template leaves the document just its classes.
 */
export function chalkLeeStyleTableKeepingCategories(taken: ChalkLeeStyleTable | undefined, own: ChalkLeeStyleTable | undefined): ChalkLeeStyleTable | undefined {
  const kept = chalkLeeStyleTableCategories(own).filter(kind => !taken?.categories?.[String(kind)]);
  if (!kept.length) return taken;
  const keys = new Set(kept.map(String));
  const paragraphs = { ...(taken?.paragraphs ?? {}) };
  for (const [key, style] of Object.entries(own?.paragraphs ?? {})) {
    const category = chalkLeeCategoryStyleKey(key)?.category;
    if (category !== undefined && keys.has(String(category))) paragraphs[key] = style;
  }
  const categories = { ...(taken?.categories ?? {}) };
  for (const kind of kept) categories[String(kind)] = own!.categories![String(kind)]!;
  return { ...(taken ?? { version: 1 }), paragraphs, categories };
}

/** The table without a class: its numbering, frame and looks go back to the defaults. */
export function chalkLeeStyleTableWithoutCategory(table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory): ChalkLeeStyleTable | undefined {
  if (!table) return table;
  const { [String(category)]: _gone, ...categories } = table.categories ?? {};
  const paragraphs = Object.fromEntries(Object.entries(table.paragraphs).filter(([key]) => chalkLeeCategoryStyleKey(key)?.category !== category));
  return tableOrNothing({ ...table, paragraphs, categories });
}
