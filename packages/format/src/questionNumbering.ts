import {
  chalkLeeCategoryNumberText, chalkLeeCategoryNumbering, isChalkLeeNumberedCategory, type ChalkLeeCategoryNumberLook, type ChalkLeeStyleTable
} from "./styleTable";
import type { ChalkLeeBoxFrame, ChalkLeeBoxStyle, ChalkLeeQuestionNumbering } from "./types";

export type ChalkLeeQuestionNumberStyle = NonNullable<ChalkLeeQuestionNumbering["style"]>;

/** Question numbers with every choice made, so screen, print and Word write them the same. */
export type ChalkLeeQuestionNumberLook = {
  style: ChalkLeeQuestionNumberStyle;
  subStyle: NonNullable<ChalkLeeQuestionNumbering["subStyle"]>;
  fontWeight: "normal" | "bold";
  color: string;
  frame: boolean;
};

/** Numbers are deep blue unless the document picks a colour: in colour they match the answer and analysis labels,
 * in black and white they print almost black. question-numbers.css uses the same colour. */
export const CHALKLEE_QUESTION_NUMBER_COLOR = "#113264";

export function chalkLeeQuestionNumberLook(numbering: ChalkLeeQuestionNumbering | undefined): ChalkLeeQuestionNumberLook {
  return {
    style: numbering?.style ?? "dot",
    subStyle: numbering?.subStyle ?? "paren",
    fontWeight: numbering?.fontWeight ?? "bold",
    color: numbering?.color ?? CHALKLEE_QUESTION_NUMBER_COLOR,
    frame: numbering?.frame ?? false
  };
}

export const CHALKLEE_NUMBER_COLUMN_MIN_PT = 12;
export const CHALKLEE_NUMBER_COLUMN_MAX_PT = 90;

/** The numbers' column as wide as the document sets it; null where it follows how the numbers are written. */
export function chalkLeeQuestionNumberColumnPt(numbering: ChalkLeeQuestionNumbering | undefined): number | null {
  const width = numbering?.slotPt;
  return typeof width === "number" && width >= CHALKLEE_NUMBER_COLUMN_MIN_PT && width <= CHALKLEE_NUMBER_COLUMN_MAX_PT ? width : null;
}

/**
 * The width a question number takes before the stem, in points: the stem starts here and its later lines line up
 * with it. The paper's question-numbers.css uses the same widths.
 */
export function chalkLeeQuestionNumberSlotPt(numbering: ChalkLeeQuestionNumbering | undefined): number {
  const own = chalkLeeQuestionNumberColumnPt(numbering);
  if (own !== null) return own;
  const look = chalkLeeQuestionNumberLook(numbering);
  if (look.frame || look.style === "paren") return 22;
  return look.style === "comma" ? 21 : 18;
}

/** Circled numbers exist for 1 to 50 only. */
export const CHALKLEE_CIRCLED_NUMBER_MAX = 50;

export function chalkLeeCircledNumber(value: number): string | null {
  if (!Number.isInteger(value) || value < 1 || value > CHALKLEE_CIRCLED_NUMBER_MAX) return null;
  const code = value <= 20 ? 0x2460 + value - 1 : value <= 35 ? 0x3251 + value - 21 : 0x32b1 + value - 36;
  return String.fromCodePoint(code);
}

/** A number written in a style; a circled number past ㊿ is written as "51.". */
export function chalkLeeQuestionNumberText(style: ChalkLeeQuestionNumberStyle, value: number): string {
  switch (style) {
    case "comma": return `${value}、`;
    case "paren": return `(${value})`;
    case "circle": return chalkLeeCircledNumber(value) ?? `${value}.`;
    case "plain": return String(value);
    default: return `${value}.`;
  }
}

/**
 * The number a teacher's own label stands for, when it is only a number in one of the ways numbers are written:
 * "3", "3.", "3、", "(3)", "（3）" or "③". Null for labels with letters or words, such as "例1" or "A1".
 */
export function chalkLeeQuestionLabelValue(label: string): number | null {
  const written = label.trim();
  const digits = written.match(/^[(（]?\s*(\d{1,4})\s*[)）]?\s*[.．、]?$/);
  if (digits && (/^[(（]/.test(written) === /[)）]\s*[.．、]?$/.test(written))) return Number(digits[1]);
  for (let value = 1; value <= CHALKLEE_CIRCLED_NUMBER_MAX; value += 1) if (chalkLeeCircledNumber(value) === written) return value;
  return null;
}

/**
 * A teacher's own number on a question of a class numbered apart, as it prints without 【】, which are the class's to
 * add: one that is only a number is written as the class writes its numbers (5 as 例5, 例五 or 变式2-5); one that starts
 * with its number takes the class's prefix (5A as 例5A); one with words of its own (例题5, 练1) is printed as written.
 */
export function chalkLeeCategoryFixedName(look: ChalkLeeCategoryNumberLook, written: string, lead?: number | null): string {
  const label = written.trim().replace(/^【\s*(.*?)\s*】$/u, "$1"), value = chalkLeeQuestionLabelValue(label);
  if (value !== null) return chalkLeeCategoryNumberText({ ...look, brackets: false }, value, lead);
  return look.label && /^\d/.test(label) ? `${look.label}${label}` : label;
}

/** A class question's number in its two parts, the words before the number and the rest: 例 and 5, 练 and 1. */
export function chalkLeeCategoryNumberParts(look: ChalkLeeCategoryNumberLook, name: string): { prefix: string; number: string } {
  const prefix = look.label && name.startsWith(look.label) ? look.label : /^[^\d一二三四五六七八九十〇]*/u.exec(name)?.[0] ?? "";
  return { prefix, number: name.slice(prefix.length) };
}

/**
 * The number a question prints. A teacher's own number that is only a number follows the style, however it was
 * typed; one with letters or words, such as "例1", is printed as written.
 */
export function chalkLeeQuestionLabelText(style: ChalkLeeQuestionNumberStyle, label: string): string {
  const value = chalkLeeQuestionLabelValue(label);
  return value === null ? label.trim() : chalkLeeQuestionNumberText(style, value);
}

/**
 * How a teacher names a question by its number: 第 3 题 (题组 3 for a group), the number read however it was typed,
 * "(3)" or "③"; a number with words in it names the question by itself, as 例1, 【变式1-1】 and A1 do.
 */
export function chalkLeeQuestionNumberName(label: string, group = false): string {
  const written = label.trim();
  if (/[\p{Script=Han}【】]/u.test(written) || /^[A-Za-z]+\d/.test(written)) return written;
  const value = chalkLeeQuestionLabelValue(written);
  const shown = value === null ? written : String(value);
  return group ? `题组 ${shown}` : `第 ${shown} 题`;
}

type CountedNode = {
  type?: string;
  attrs?: { id?: unknown; number?: { mode?: string; start?: unknown } | null; styleRef?: unknown; label?: unknown; runtimeFrame?: unknown; category?: unknown } | null;
};

/** A question group whose subquestions take the paper's numbers: it shows no number and takes none itself. */
export const chalkLeeGroupContinuesNumbers = (node: CountedNode) => node.type === "questionGroup" && node.attrs?.number?.mode === "continue";

/** The place a question's number begins again from (1 for a section numbered from 1), or null where it counts on. */
export function chalkLeeNumberStart(number: unknown): number | null {
  const start = (number as { start?: unknown } | null | undefined)?.start;
  return typeof start === "number" && Number.isInteger(start) && start >= 1 ? start : null;
}

/** A document's box styles, enough to tell which boxes their title numbers, and its 题类, enough to tell which count on from another (变式1-1). */
export type ChalkLeeFrameNumberSource = {
  boxStyles?: Readonly<Record<string, ChalkLeeBoxStyle | undefined>>;
  defaults?: { boxStyleRef?: string };
  styles?: { categories?: Readonly<Record<string, { name?: string; label?: string; numberStyle?: string; brackets?: boolean } | undefined>> };
};

/** A question's own count among its 题类 (例2), and for a 题类 written 1-1 the count it follows (变式2-1 follows 例2). */
export type ChalkLeeCategoryCount = { count: number; lead: number | null };

/** The class a question numbers itself by (二类 and after), as the key its count is kept under; null for 一类, which takes the paper's numbers. */
const categoryOf = (node: CountedNode): string | null => {
  const kind = node.attrs?.category;
  return isChalkLeeNumberedCategory(kind) ? String(kind) : null;
};

/**
 * The frame that numbers a box by its title (`frame.numbered`), or null. Editor boxes carry their frame as resolved
 * from the style; a stored document's are found through its styles.
 */
export function chalkLeeNumberingFrame(node: CountedNode, styles?: ChalkLeeFrameNumberSource): ChalkLeeBoxFrame | null {
  if (node.type !== "box") return null;
  const attrs = node.attrs ?? {};
  const frame = "runtimeFrame" in attrs ? attrs.runtimeFrame as ChalkLeeBoxFrame | null | undefined
    : styles?.boxStyles?.[String(attrs.styleRef ?? styles.defaults?.boxStyleRef ?? "")]?.frame;
  return frame?.numbered ? frame : null;
}

const isQuestion = (node: CountedNode) => node.type === "question" || node.type === "questionGroup";

const CHINESE_DIGITS = "〇一二三四五六七八九";

/** 1 to 99 in Chinese numerals, as 题型十二 is counted; other counts stay in digits. */
export function chalkLeeChineseNumber(value: number): string {
  if (!Number.isInteger(value) || value < 1 || value > 99) return String(value);
  const tens = Math.floor(value / 10), ones = value % 10;
  return `${tens > 1 ? CHINESE_DIGITS[tens] : ""}${tens ? "十" : ""}${ones ? CHINESE_DIGITS[ones] : ""}`;
}

type FrameNumberStyle = ChalkLeeBoxFrame["numberStyle"];

/**
 * True when a frame title is written with its number, as 例1 and 变式1-1 are, or 题型三 where boxes are counted in
 * Chinese: it is printed as written.
 */
export const chalkLeeFrameTitleHasNumber = (title: string, numberStyle?: FrameNumberStyle) =>
  /\d\s*$/.test(title) || numberStyle === "chinese" && /[一二三四五六七八九十]\s*$/.test(title);

/** A frame title followed by its number: 例1, 变式2, Example 3; 题型一 when counted in Chinese; 变式1-1 when given so. */
export function chalkLeeFrameNumberTitle(title: string, number: number | string, numberStyle?: FrameNumberStyle): string {
  const text = title.trim();
  if (chalkLeeFrameTitleHasNumber(text, numberStyle)) return text;
  const written = typeof number === "number" && numberStyle === "chinese" ? chalkLeeChineseNumber(number) : String(number);
  return `${text}${/[A-Za-z]$/.test(text) ? " " : ""}${written}`;
}

/** How the first box of a numbered style reads, as its thumbnail shows it: 例1, 【例1】, 例一 or 变式1-1. */
export function chalkLeeFrameNumberSample(title: string, frame: Pick<ChalkLeeBoxFrame, "numberStyle" | "numberBrackets">): string {
  const name = chalkLeeFrameNumberTitle(title, frame.numberStyle === "sub" ? "1-1" : 1, frame.numberStyle);
  return frame.numberBrackets ? `【${name}】` : name;
}

/** A box its title numbers: its count among boxes with the same title, and what is printed and said of it and of the question it holds. */
export type ChalkLeeFrameNumber = {
  /** Among boxes with the same title; for a `sub` style, since the box it follows. */
  count: number;
  /** The printed title, as 例2 or 【例2】; empty when the question hides it. */
  title: string;
  /** How the box and its question are named, as 例2, even with its title hidden. */
  name: string;
  /** What is printed after the title as written: its number (2, 二, 1-2), or nothing when the title writes its own. */
  number: string;
  /** Whether the title and number are printed in 【】. */
  brackets: boolean;
  /**
   * For a box around a single question of a 题类, the word its number follows, the 题类's (例): the box prints its
   * question's number in place of its own title.
   */
  label?: string;
};

/**
 * Counts question numbers as the paper prints them, for every place that shows or names them (screen, print, Word,
 * ChalkLee AI): questions and groups in order, those in a box with the rest, every question taking a place whether
 * its number is shown or not. A group's subquestions count from 1, or on from the paper's numbers when the group
 * continues them. A box its title numbers (例1, 例2) counts among boxes with the same title, each title on its own, or
 * in a `sub` style after the box it follows (变式1-1); holding a single question, it names it so, and the question
 * takes no place among the paper's. Holding a single question of a 题类, it prints the number the 题类 gives that
 * question instead. A question with a `start` begins its count again there: the paper's, or its 题类's. Call `box` for
 * each box before counting what is in it.
 */
export function chalkLeeQuestionCounter(styles?: ChalkLeeFrameNumberSource) {
  let paper = 0;
  const titles = new Map<string, number>();
  // 题类各自的计数：例题数例1、例2…，练习从练习1重数，互不相干。1-1 写法的题类（变式）接着最近一道别类题数，
  // 换了一道才从 1 数起。
  const groups = new Map<string, number>();
  let categoryLead: { count: number } | null = null;
  const categorySubs = new Map<string, { lead: { count: number } | null; count: number }>();
  const writtenSub = (name: string) => styles?.styles?.categories?.[name]?.numberStyle === "sub";
  // The last box numbered by its title in a way other than `sub`, which `sub` boxes count after (变式1-1, 变式1-2).
  let lead: { count: number } | null = null;
  const subs = new Map<string, { lead: { count: number } | null; count: number }>();
  // The single question of the numbered box last counted, which it names.
  let boxed: { id: string; number: ChalkLeeFrameNumber } | null = null;
  // What a question of the 题类 would count as next, without counting it.
  const nextOfCategory = (name: string, node: CountedNode): ChalkLeeCategoryCount => {
    if (!writtenSub(name)) return { count: chalkLeeNumberStart(node.attrs?.number) ?? (groups.get(name) ?? 0) + 1, lead: null };
    const last = categorySubs.get(name);
    return { count: last && last.lead === categoryLead ? last.count + 1 : 1, lead: categoryLead?.count ?? null };
  };
  const named = (node: CountedNode) => boxed !== null && isQuestion(node) && String(node.attrs?.id ?? "") === boxed.id;
  return {
    /** A box, before what is in it: its number when its title numbers it, else null. */
    box(node: CountedNode, content: readonly CountedNode[] = []): ChalkLeeFrameNumber | null {
      boxed = null;
      const frame = chalkLeeNumberingFrame(node, styles);
      if (!frame) return null;
      const own = typeof node.attrs?.label === "string" ? node.attrs.label.trim() : null;
      const questions = content.filter(isQuestion);
      // Around a single question of a 题类, the box prints that question's number where its title goes (例1): the 题类
      // counts it, with the questions of its kind outside boxes, and writes it as the 题类 does.
      const kind = questions.length === 1 ? categoryOf(questions[0]) : null;
      const look = kind ? chalkLeeCategoryNumbering(styles?.styles as ChalkLeeStyleTable | undefined, Number(kind)) : null;
      if (kind && look) {
        const { count, lead } = nextOfCategory(kind, questions[0]);
        // A number the question keeps as written (例1 where it came from) is printed so, and it still counts.
        const kept = questions[0].attrs?.number as { mode?: string; label?: unknown } | undefined;
        const written = kept?.mode === "fixed" && String(kept.label ?? "").trim() ? String(kept.label).trim() : null;
        const name = written ? chalkLeeCategoryFixedName(look, written, lead) : chalkLeeCategoryNumberText({ ...look, brackets: false }, count, lead);
        const prefix = name.startsWith(look.label) ? look.label : "";
        const hidden = own === "" || kept?.mode === "none";
        const number = { count, title: hidden ? "" : look.brackets ? `【${name}】` : name, name, number: name.slice(prefix.length), brackets: look.brackets, label: prefix };
        boxed = { id: String(questions[0].attrs?.id ?? ""), number };
        return number;
      }
      const label = own || frame.label.trim();
      const style = frame.numberStyle;
      let count: number, written: string;
      if (style === "sub") {
        const last = subs.get(label);
        count = last && last.lead === lead ? last.count + 1 : 1;
        subs.set(label, { lead, count });
        written = lead ? `${lead.count}-${count}` : String(count);
      } else {
        count = (titles.get(label) ?? 0) + 1;
        titles.set(label, count);
        written = style === "chinese" ? chalkLeeChineseNumber(count) : String(count);
        lead = { count };
      }
      const name = chalkLeeFrameNumberTitle(label, written, style);
      const brackets = Boolean(frame.numberBrackets);
      const number = { count, title: own === "" ? "" : brackets ? `【${name}】` : name, name, number: chalkLeeFrameTitleHasNumber(label, style) ? "" : written, brackets };
      if (questions.length === 1) boxed = { id: String(questions[0].attrs?.id ?? ""), number };
      return number;
    },
    /**
     * The place of a question or group outside a group; null for a group that leaves its numbers to its subquestions,
     * the question a numbered box names, and a question of a 题类, which its 题类 numbers (例1) apart from the paper.
     */
    next(node: CountedNode): number | null {
      if (named(node) || (isQuestion(node) && categoryOf(node))) return null;
      const start = chalkLeeNumberStart(node.attrs?.number);
      if (start !== null) paper = start - 1;
      return chalkLeeGroupContinuesNumbers(node) ? null : ++paper;
    },
    /** For the question a numbered box names (例1), the box's number; null for others. */
    frame(node: CountedNode): ChalkLeeFrameNumber | null {
      return named(node) ? boxed!.number : null;
    },
    /** Counts a group's subquestions. */
    group(node: CountedNode): () => number {
      if (chalkLeeGroupContinuesNumbers(node)) return () => ++paper;
      let sub = 0;
      return () => ++sub;
    },
    /**
     * A question's place among the questions of its own category, counted in reading order: 例1, 例2, then 练习1.
     * Null for a question of no category, which keeps the paper's numbers. Call it for every question, in order.
     */
    category(node: CountedNode): ChalkLeeCategoryCount | null {
      const name = categoryOf(node);
      if (!name) return null;
      const next = nextOfCategory(name, node);
      if (writtenSub(name)) categorySubs.set(name, { lead: categoryLead, count: next.count });
      else {
        groups.set(name, next.count);
        categoryLead = { count: next.count };
      }
      return next;
    }
  };
}
