/** Printed choice answer brackets and Markdown emphasis are not part of a question number. */
export function importQuestionAnchors(text: string): RegExpMatchArray[] {
  // "11.2010—2020年江苏省…", "1.5月20日为中国学生营养日": a number before a year or a date is the question's
  // number, not a decimal.
  // A bare number followed by a checkbox of its own ("16 □", "10 $\\square$", a row "10 □  8 □  6 □") is a primary-school
  // choice, never a question number; nor is one before a box or circle to fill in ("3 [○] 5").
  return [...text.matchAll(/^[^\S\r\n]*(?:\*{1,2})?(?:[（(][^\S\r\n]*(?:[A-H]{1,4}|[TF√×✓✗])?[^\S\r\n]*[）)][^\S\r\n]*)?(\d{1,3})(?:(?:\.(?!\d)|\.(?=(?:19|20)\d\d(?:年|[^\S\r\n]*[—–~～-])|1?\d月\d{1,2}日)|[．、])[^\S\r\n]*|[^\S\r\n]+)(?:\*{1,2})?/gm)]
    .filter(match => {
      // An answer filled in the brackets ("(B) 1.") is before a number with its point only.
      if (/[（(][^\S\r\n]*[^\s）)]/.test(match[0])) return /[.．、]/.test(match[0]) && !!importAnswerBracket(text.slice(match.index!).replace(/^\*{1,2}/, ""));
      if (/[.．、]/.test(match[0])) return true;
      const rest = text.slice(match.index! + match[0].length).split(/\r?\n/, 1)[0].trim();
      // "1 9 9 3" on a line of its own is a row of a sum written out, not question 1.
      if (/^\d(?:\s+\d)*$/.test(rest) && /^\s*\d\s/.test(match[0])) return false;
      // "9 ~ 14 组数据未列出" carried over to a line of its own is a range in a sentence.
      if (/^[~～—–\-至到]\s*\d/.test(rest)) return false;
      // So is "360 米/分的速度…", "12 元，": a quantity with its unit, where a line breaks in a sentence. A unit is
      // followed by what a quantity is, not by the rest of a word ("1 分析", "2 天气").
      if (/^(?:[千厘分毫]?米|公里|[千毫]?克|吨|升|毫升|元|角|小时|分钟?|秒|天|[mk]?m|k?g|h|min|s|°|%)(?:[/／²³]|的|[，,。．、）)]|\s|$)/i.test(rest)) return false;
      return !/^(?:[□☐◻◽]|\[[□○]\]|\$\\(?:square|Box)\$|\\(?:square|Box))(?:\s|$)/.test(rest);
    });
}

/**
 * Where a blank's number is printed in running text: "falls 46 May", "(13)", "room.26. Let's", "37.________(smart)".
 * A number glued to the end of the previous sentence is still printed once, and its own period goes with it;
 * a decimal ("3.26", "26.5") never is the number.
 */
export function printedBlankNumbers(text: string, label: string): RegExpMatchArray[] {
  return [...text.matchAll(new RegExp(`(?<![\\d\\w])(?<!\\d[.．])[（(]?[ \\t]*${label}[ \\t]*(?:[）)]|[.．](?=[\\s_]|$))?(?![\\dA-Za-z])(?![.．]\\d)`, "g"))];
}

/** The number of a question printed with its separator ("2．", "2."), not a count opening a sentence ("2 次"). */
export function importPunctuatedQuestionStart(text: string): string | undefined {
  const match = importQuestionAnchors(text).find(anchor => anchor.index === 0);
  return match && /[.．、]/.test(match[0]) ? match[1] : undefined;
}

/** A line naming the paper's instructions, "说明：", "注意事项", "【考生须知】", "要求：": the numbered lines under it are its points. */
const INSTRUCTIONS_LABEL = /^\s*【?\s*(?:考生|考试|答题|答卷|写作|作文)?(?:说明|注意事项|注意|须知|温馨提示|友情提示|特别提示|要求)\s*】?\s*[:：]?\s*$/;

/**
 * The numbered points of a paper's instructions under their label ("说明：", then "1. 答题前…", "2. …"), on over lines
 * the page wrapped, until a heading or a number that does not follow: what to do, not questions.
 */
export function importInstructionPoints(entries: readonly { ref: string; role: string; text: string }[]): Set<string> {
  const points = new Set<string>();
  let next: number | undefined;
  entries.forEach((entry, at) => {
    if (entry.role === "heading") { next = undefined; return; }
    const printed = entry.role === "body" ? importPunctuatedQuestionStart(entry.text) : undefined;
    if (!printed) return;
    const number = Number(printed), before = entries[at - 1];
    if (number === 1 && before?.role === "body" && INSTRUCTIONS_LABEL.test(before.text)) next = 1;
    if (number === next) { points.add(entry.ref); next = number + 1; }
    else next = undefined;
  });
  return points;
}

/** The dot some handouts print between a label's name and its number, "【变式▪17】", "例·3"; never a decimal's point. */
const LABEL_DOT = "·•‧∙⋅・･▪▫■●◆";
/** That dot, or in brackets a dash, "【变式-17】", with the space around it. */
const labelJoiner = (space: string) => `(?:${space}([${LABEL_DOT}]|[-－–—]))?`;

/** "例 6", "【典例6】", "变式 6": examples and their variations are numbered apart from the questions. */
const EXAMPLE_NUMBER = new RegExp(`^\\s*[【[(]?\\s*(?:典型例题|典例|例题?|变式(?:训练|练习|题)?)\\s*(?:[${LABEL_DOT}]\\s*)?(\\d{1,3})(?!\\d)`);
export const importExampleNumber = (text: string): string | undefined =>
  text.normalize("NFKC").match(EXAMPLE_NUMBER)?.[1];

const EXAMPLE_LABEL = new RegExp(`^\\s*([【[(]?)\\s*(典型例题|典例|例题?|变式(?:训练|练习|题)?|(?:跟踪|对点|针对|即时|巩固)(?:训练|练习)|举一反三|练|辨析?|拓展?)${labelJoiner("\\s*")}\\s*(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,2}))?(?!\\d)`);
export interface ImportExampleLabel { kind: "example" | "practice"; number: number; sub?: number }
/**
 * What a worked example, or the practice printed after one, is called: "例1", "【例1-2】", and "变式1", "【练2】",
 * "跟踪训练3", "【辨1】", "【拓2】". A practice label is set off from its words; "变式1的解法", "例1的方法" and "例1和例2"
 * are mentions.
 */
export function importExampleLabel(text: string): ImportExampleLabel | undefined {
  const plain = text.normalize("NFKC");
  const found = plain.match(EXAMPLE_LABEL);
  if (!found) return undefined;
  const [label, bracket, name, joiner, number, sub] = found, rest = plain.slice(label.length), next = rest.slice(0, 1), kind = /例/.test(name) ? "example" : "practice";
  if (joiner && !bracket && !LABEL_DOT.includes(joiner)) return undefined;
  if (kind === "practice" && (bracket ? !/[】\])]/.test(next) : /^[练辨拓]$/.test(name) || next && !/[\s.、:,(【]/.test(next))) return undefined;
  if (kind === "example" && !bracket && /^\s*(?:的|中的|[和与、]\s*例)/.test(rest)) return undefined;
  return { kind, number: Number(number), ...(sub ? { sub: Number(sub) } : {}) };
}

/**
 * What worked examples and the practice after them are commonly printed with: "例1", "【典例2】", "【变式1-2】",
 * "跟踪训练3", "【对点训练1】", "【变式▪17】", "练习4", "习题5", "第6题", and a handout's "辨1" (辨析) and "拓2" (拓展). A bracket closes
 * right after the number; "例1的方法", "例1中", "例1和例2" and "习题1.2" speak of questions or a set of them.
 */
const QUESTION_LABEL = new RegExp(`^[ \\t]*([【[［〔]?)[ \\t]*(典型例题|典例|例题?|变式(?:训练|练习|演练|题)?|(?:跟踪|对点|针对|即时|巩固|课堂|随堂|当堂|拓展|迁移)(?:训练|练习|检测|演练|应用)|举一反三|练习?|辨析?|拓展?|习题|第(?=[ \\t]*[0-9０-９]{1,3}[ \\t]*题))${labelJoiner("[ \\t]*")}[ \\t]*([0-9０-９]{1,3})(?:[ \\t]*[-－–—][ \\t]*[0-9０-９]{1,2})?(?![0-9０-９])[ \\t]*(题?)[ \\t]*`);

/** The label a question is printed with, as printed, and its number, for reading worked examples and practice as questions. */
export function importQuestionLabel(text: string): { label: string; number: string } | undefined {
  const found = text.match(QUESTION_LABEL);
  if (!found) return undefined;
  const [, bracket, name, joiner, number, title] = found;
  if ((name === "第") !== !!title || joiner && !bracket && !LABEL_DOT.includes(joiner)) return undefined;
  const rest = text.slice(found[0].length);
  // "第6题图" is the caption of a question's picture, under it or beside its neighbour's; "例3 图中…" opens a question.
  if (name === "第" && /^图/.test(rest)) return undefined;
  // A space before 的 does not turn a mention in an explanation into the next question.
  if (!bracket && /^(?:的|[中里]的)/.test(rest)) return undefined;
  let label = found[0];
  if (bracket) {
    const close = rest.match(/^[】\]］〕][ \t]*/);
    if (!close) return undefined;
    label += close[0];
  } else if (!/\s$/.test(label)) {
    // Run on into the words: "例1已知…", but "例1的方法", "例1中", "例1、例2" speak of it.
    if (/^(?:[中里]|[和与及、][ \t]*(?:例|变式|练|辨|拓|习题|第)|[.．][0-9０-９])/.test(rest)) return undefined;
    label += rest.match(/^[.．、:：][ \t]*/)?.[0] ?? "";
  }
  return { label: label.trim(), number: number.normalize("NFKC") };
}

/**
 * What worked examples and the practice after them are printed with: 例1, 【典例2】, 变式1-1, 跟踪训练3, 【练2】, and a
 * handout's 辨1 (辨析) and 拓2 (拓展). Plain exercise numbers (练习4, 习题5, 第6题) are the paper's own numbering, not a kind
 * of question of their own.
 */
const NAMES = "典型例题|典例|例题?|变式(?:训练|练习|演练|题)?|(?:跟踪|对点|针对|即时|巩固|课堂|随堂|当堂|拓展|迁移)(?:训练|练习|检测|演练|应用)|举一反三|练|辨析?|拓展?";
const PRINTED = new RegExp(`^([【\\[〔]?)\\s*(${NAMES})${labelJoiner("\\s*")}\\s*(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,2}))?\\s*([】\\]〕]?)\\s*[.．、:：]?$`);

export interface ImportPrintedLabel { name: string; /** The dot or dash between them, as 【变式▪17】 prints. */ joiner?: string; number: number; sub?: number; brackets: boolean }

/** 例1, 【例1】, 例 1．, 变式1-2: the kind of question a label names and its number as printed. */
export function importPrintedExampleLabel(text: string): ImportPrintedLabel | undefined {
  const found = PRINTED.exec(text.normalize("NFKC").trim());
  if (!found || !found[1] !== !found[6]) return undefined;
  const [, bracket, name, joiner, number, sub] = found;
  if (joiner && !bracket && !LABEL_DOT.includes(joiner)) return undefined;
  return { name, ...(joiner ? { joiner } : {}), number: Number(number), ...(sub ? { sub: Number(sub) } : {}), brackets: Boolean(bracket) };
}

/**
 * The 题类 a printed name stands for, and the prefix it prints: 例 and 例题 are 例题, 练 is 练习 printed 练, 辨 is 辨析,
 * 拓 is 拓展, every 变式 is 变式; another name (跟踪训练, 举一反三) is a 题类 of its own name. A dot before the number is
 * part of the prefix: 【变式▪17】 prints 变式▪.
 */
export function importPrintedCategory({ name, joiner = "" }: Pick<ImportPrintedLabel, "name" | "joiner">): { category: string; label: string } {
  const category = /^(?:例题?|典例|典型例题)$/.test(name) ? "例题" : name === "练" ? "练习" : /^辨析?$/.test(name) ? "辨析"
    : /^拓展?$/.test(name) ? "拓展" : name.startsWith("变式") ? "变式" : name;
  return { category, label: `${name}${joiner}` };
}

/** A label as a question's number prints it: 例1, 【例1】, 变式1-1, without the stop after it. */
export const importWrittenExampleLabel = (label: ImportPrintedLabel) => {
  const name = `${label.name}${label.joiner ?? ""}${label.number}${label.sub !== undefined ? `-${label.sub}` : ""}`;
  return label.brackets ? `【${name}】` : name;
};

/**
 * "A1 解不等式…", "B2．…": a question numbered with a letter, as handouts number homework by level (A 组, B 组). The
 * letter is a capital written against its number ("A 1" is a choice and its value), and the number is set off from the
 * words. Only a run of them is a numbering (`withLetteredRuns`): a line that opens "H2 在空气中燃烧" is words.
 */
export function importLetteredLabel(text: string): { letter: string; number: number; label: string } | undefined {
  const found = text.match(/^[ \t]*([A-Z])([0-9０-９]{1,2})(?![0-9０-９A-Za-z])(?=[ \t]*[.．、:：]|[ \t]+\S)/);
  if (!found) return undefined;
  const number = Number(found[2].normalize("NFKC"));
  return { letter: found[1], number, label: `${found[1]}${number}` };
}

/**
 * "(B) 1.", "（ AC ）12．", "(√)3、": the answer written in the brackets a worksheet prints before each number, as a
 * teacher's copy has it filled in, with the question's words or options after the number. A row of options,
 * "(A) 1. (B) 2.", goes on with the next letter after the number; "(A) 1.5" has no number of a question, and "(A) 1."
 * on a line of its own may be an option.
 */
export function importAnswerBracket(text: string): { answer: string; prefix: string } | undefined {
  const match = text.match(/^[^\S\r\n]*[（(][^\S\r\n]*([A-H]{1,4}|[TF√×✓✗])[^\S\r\n]*[）)][^\S\r\n]*(?=\d{1,3}[^\S\r\n]*(?:\.(?!\d)|[．、])[^\S\r\n]*\S)/);
  if (!match) return undefined;
  const after = text.slice(match[0].length).replace(/^\d{1,3}[^\S\r\n]*[.．、]/, "");
  const next = after.match(/^[^\S\r\n]*[（(]?[^\S\r\n]*([A-H])[^\S\r\n]*[.．、:：)）]/)?.[1];
  if (match[1].length === 1 && next && next.charCodeAt(0) === match[1].charCodeAt(0) + 1) return undefined;
  return { answer: match[1], prefix: match[0] };
}

/** "41. A. ": the number of a question printed on its first option, as cloze questions are; "( )41. A." and "(B) 41. A." too. */
export const importNumberedFirstOption = (text: string) => {
  const bracket = importAnswerBracket(text)?.prefix ?? text.match(/^\s*[（(]\s*[）)]\s*(?=\d)/)?.[0] ?? "";
  const first = text.slice(bracket.length).match(/^\s*\d{1,3}\s*[.．、]\s*A\s*[.．、]\s*/)?.[0];
  return first && bracket + first;
};

export function importOptionAnchors(text: string): RegExpMatchArray[] {
  const marked = [...text.matchAll(/(?:^|\s)(?:\*{1,2})?([A-H])[ \t]*[.．、:：)）](?:\*{1,2})?[ \t]*/g)].filter(match => {
    if (!/[)）]/.test(match[0])) return true;
    // A wrapped parenthetical name, such as "(region\nA)", is still prose.
    const before = text.slice(0, match.index);
    return Math.max(before.lastIndexOf("("), before.lastIndexOf("（")) <= Math.max(before.lastIndexOf(")"), before.lastIndexOf("）"));
  });
  const unmarked = [...text.matchAll(/(?:^|\n)[ \t]*([A-H])[ \t]+(?=\S)/g)];
  const anchors = [...marked, ...unmarked].sort((a, b) => a.index! - b.index!);
  return anchors.filter((anchor, index) => {
    const letter = anchor[1].charCodeAt(0);
    if (anchors[index - 1]?.[1].charCodeAt(0) === letter - 1 || anchors[index + 1]?.[1].charCodeAt(0) === letter + 1) return true;
    // A page may contain just one continued option. An isolated letter in a
    // sentence ("points H、F") is not an option boundary for moving a figure.
    return anchors.length === 1 && (anchor[0].includes("\n") || !text.slice(text.lastIndexOf("\n", anchor.index!) + 1, anchor.index!).trim());
  });
}

/** A caption that only names the question a figure belongs to, e.g. “第6题图”, or “题1图” in primary-school papers. */
export const QUESTION_CAPTION = /^[（(【]?\s*(?:第\s*(\d{1,3})\s*(?:[—–-]\s*[ⅠⅡⅢⅣⅤIVX]{1,3}\s*)?题\s*(?:图\s*\d{0,2})?|题\s*(\d{1,3})\s*图)\s*[）)】]?$/;
/** A line of only pictures, and a line of only their captions ("第5题图  第6题图"): where such a line is printed does not
 * say which question it is in, its captions do. */
export const PICTURE_ONLY_LINE = /^(?:\s*(?:\[图片 [^\]]+\]|\[图片：[^\]]*\]\s*\(\S+\)))+\s*$/;
const ONE_FIGURE_CAPTION = `(?:[（(]?图\\s*\\d{1,2}[）)]?|${QUESTION_CAPTION.source.slice(1, -1)})`;
export const FIGURE_CAPTION_ROW = new RegExp(`^${ONE_FIGURE_CAPTION}(?:\\s*${ONE_FIGURE_CAPTION})*$`);
export const placedByCaption = (text: string | undefined) => !!text && (PICTURE_ONLY_LINE.test(text) || FIGURE_CAPTION_ROW.test(text.trim()));
/** The question number a caption such as “第6题图” or “题1图” names. */
export const questionCaptionNumber = (text: string) => { const match = text.match(QUESTION_CAPTION); return match ? match[1] ?? match[2] : undefined; };
