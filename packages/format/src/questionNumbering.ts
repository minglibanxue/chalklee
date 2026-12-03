import type { ChalkLeeQuestionFrame, ChalkLeeQuestionNumbering, ChalkLeeQuestionStyle } from "./types";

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

/**
 * The width a question number takes before the stem, in points: the stem starts here and its later lines line up
 * with it. The paper's question-numbers.css uses the same widths.
 */
export function chalkLeeQuestionNumberSlotPt(numbering: ChalkLeeQuestionNumbering | undefined): number {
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
 * The number a question prints. A teacher's own number that is only a number follows the style, however it was
 * typed; one with letters or words, such as "例1", is printed as written.
 */
export function chalkLeeQuestionLabelText(style: ChalkLeeQuestionNumberStyle, label: string): string {
  const value = chalkLeeQuestionLabelValue(label);
  return value === null ? label.trim() : chalkLeeQuestionNumberText(style, value);
}

type CountedNode = {
  type?: string;
  attrs?: { number?: { mode?: string } | null; styleRef?: unknown; frameLabel?: unknown; runtimeFrame?: unknown } | null;
};

/** A question group whose subquestions take the paper's numbers: it shows no number and takes none itself. */
export const chalkLeeGroupContinuesNumbers = (node: CountedNode) => node.type === "questionGroup" && node.attrs?.number?.mode === "continue";

/** A document's question styles, enough to tell which questions their frame numbers. */
export type ChalkLeeFrameNumberSource = {
  questionStyles?: Readonly<Record<string, ChalkLeeQuestionStyle | undefined>>;
  defaults?: { questionStyleRef?: string };
};

/**
 * The frame that numbers a question or group by itself (`frame.numbered`), or null. Editor nodes carry their frame as
 * resolved from the style; a stored document's are found through its styles.
 */
export function chalkLeeNumberingFrame(node: CountedNode, styles?: ChalkLeeFrameNumberSource): ChalkLeeQuestionFrame | null {
  if (node.type !== "question" && node.type !== "questionGroup") return null;
  const attrs = node.attrs ?? {};
  const frame = "runtimeFrame" in attrs ? attrs.runtimeFrame as ChalkLeeQuestionFrame | null | undefined
    : styles?.questionStyles?.[String(attrs.styleRef ?? styles.defaults?.questionStyleRef ?? "")]?.frame;
  return frame?.numbered ? frame : null;
}

/** True when a frame title is written with its number, as 例1 is: it is printed as written. */
export const chalkLeeFrameTitleHasNumber = (title: string) => /\d\s*$/.test(title);

/** A frame title followed by its count: 例1, 变式2, Example 3. */
export function chalkLeeFrameNumberTitle(title: string, count: number): string {
  const text = title.trim();
  if (chalkLeeFrameTitleHasNumber(text)) return text;
  return `${text}${/[A-Za-z]$/.test(text) ? " " : ""}${count}`;
}

/** A question its frame numbers: its count among questions with the same title, and what is printed and said. */
export type ChalkLeeFrameNumber = {
  count: number;
  /** The printed title, empty when the question hides it. */
  title: string;
  /** How the question is named, as 例2, even with its title hidden. */
  name: string;
};

/**
 * Counts question numbers as the paper prints them, for every place that shows or names them (screen, print, Word,
 * ChalkLee AI): questions and groups in order, those in a box with the rest, every question taking a place whether
 * its number is shown or not. A group's subquestions count from 1, or on from the paper's numbers when the group
 * continues them. A question whose frame numbers it (例1, 例2) takes no place among the paper's: questions count by
 * their frame title instead, each title on its own.
 */
export function chalkLeeQuestionCounter(styles?: ChalkLeeFrameNumberSource) {
  let paper = 0;
  const titles = new Map<string, number>();
  return {
    /** The place of a question or group outside a group; null for a group that leaves its numbers to its subquestions or a question its frame numbers. */
    next(node: CountedNode): number | null {
      return chalkLeeGroupContinuesNumbers(node) || chalkLeeNumberingFrame(node, styles) ? null : ++paper;
    },
    /** For a question outside a group that its frame numbers, its number; null for others. Call once for each, in order. */
    frame(node: CountedNode): ChalkLeeFrameNumber | null {
      const frame = chalkLeeNumberingFrame(node, styles);
      if (!frame) return null;
      const own = typeof node.attrs?.frameLabel === "string" ? node.attrs.frameLabel.trim() : null;
      const label = own || frame.label.trim();
      const count = (titles.get(label) ?? 0) + 1;
      titles.set(label, count);
      const name = chalkLeeFrameNumberTitle(label, count);
      return { count, title: own === "" ? "" : name, name };
    },
    /** Counts a group's subquestions. */
    group(node: CountedNode): () => number {
      if (chalkLeeGroupContinuesNumbers(node)) return () => ++paper;
      let sub = 0;
      return () => ++sub;
    }
  };
}
