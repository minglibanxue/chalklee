/** Only explicit answer-section titles, never instructions such as “写出答案”. */
export function isImportAnswerHeading(text: string): boolean {
  const title = text.trim().replace(/^[#*【\[\s]+|[*】\]:：\s]+$/g, "")
    .replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, "")
    // “答案解析部分” names the same section as “答案解析”.
    .replace(/(?<=答案|解析|详解)部分$/, "");
  return /^(?:(?:参考|标准)?答案(?:[与及和]?解析|详解)?|(?:课后|课堂|随堂)?(?:习题|练习题?|复习题|思考题|测试题|作业)(?:参考)?(?:答案|解答|详解)(?:[与及和](?:解析|解答|提示))?|(?:(?:语文|数学|英语|物理|化学|生物学?|历史|地理|政治|思想政治|道德与法治)(?:试卷)?|试卷)(?:参考|标准)?答案(?:[与及和]?解析)?|试题解析|答案及评分(?:标准|参考)|answer\s*key|answers?(?:\s+and\s+solutions?)?|solutions?)$/i.test(title)
    || (!/请|不要|不得|写出|填写|抄写|对照|参照|查看|查阅|[。！？!?]/.test(title)
      && /^[\p{L}\p{N}\s()（）—–-]{1,80}(?:试卷|试题|考试|检测|调研)\s*(?:参考|标准)?答案(?:[与及和]?解析|详解)?$/u.test(title));
}

/** A section's printed label is independent of its score/count description. */
export function importSectionLabel(text: string): string | undefined {
  return text.normalize("NFKC").trim().replace(/^#+\s*/, "")
    .match(/^(第[一二三四五六七八九十百\d]+(?:章|节|部分|卷)|[一二三四五六七八九十百]+\s*[、.]|[IVX](?:\s*[IVX])*\s*[、.])\s*/)?.[1].replace(/\s*[、.]$/, "").replace(/\s/g, "");
}

const PART_TITLE = "(?:(?:课\\s*后|课\\s*堂|随\\s*堂)?\\s*(?:练\\s*习|习\\s*题|测\\s*试|自\\s*测|检\\s*测|复\\s*习|思\\s*考|作\\s*业)(?:\\s*题)?|[A-C]\\s*组)\\s*[:：]?\\s*";

/** The title of a part of a chapter, printed at the start of its answers: "练习题 1. …", "B 组 11. …". */
export const importPartTitle = new RegExp(`^\\s*${PART_TITLE}(?=\\d{1,3}\\s*[.．、](?!\\d)|1\\s*[.．]\\d\\S{0,8}\\s+2\\s*[.．])`);
/** The same title on a line of its own. */
export const isImportPartTitle = (text: string): boolean => new RegExp(`^\\s*${PART_TITLE}$`).test(text);

export const normalizeImportNumber = (number: string): string => number.normalize("NFKC").trim().replace(/[（(]\s*(\d+)\s*[）)]/g, "$1").replace(/[.．、]$/, "");

/** Printed subsection titles are not the preceding question's answer. */
export const isImportSubsectionHeading = (text: string): boolean => /^\s*[（(][一二三四五六七八九十]+[）)]\s*(?:必考题|选考题|选择题|非选择题|填空题|解答题)(?:\s*[:：。]|\s*$)/.test(text)
  || /^\s*【选修\s*\d+\s*[:：][^】\n]{1,40}】\s*$/.test(text)
  // The paper's halves: "选择题部分（共40分）", "第Ⅱ卷（非选择题 共90分）".
  || /^\s*(?:(?:非)?选择题部分|第\s*(?:[ⅠⅡ]|I{1,2}|[一二12])\s*卷)\s*(?:(?:非)?选择题)?\s*(?:[（(][^（）()\n]{1,20}[）)])?\s*$/.test(text)
  // A Chinese paper's subsections: "（四）阅读IV（本题共2小题，9分）", "（一）现代文阅读Ⅰ".
  || /^\s*[（(][一二三四五六七八九十]+[）)]\s*[^。！？!?；;，,（()\n]{1,24}[（(][^（）()\n]{0,24}(?:分|小题)[^（）()\n]{0,12}[）)]\s*$/.test(text)
  || /^\s*[（(][一二三四五六七八九十]+[）)]\s*(?:现代文|古代诗文|古诗文|文言文|古代诗歌|诗歌|名篇名句|论述类文本|实用类文本|文学类文本|语言文字|语言运用|写作|作文)[^。！？!?；;，,\n]{0,16}$/.test(text);

/** "阅读下面的文字，完成18～22题。", "据此完成6～8题。": the lead-in of the questions that follow, never an answer. */
export const isImportQuestionLeadIn = (text: string): boolean => text.length <= 200 && !/^\s*【/.test(text)
  && /(?:完成|回答)\s*(?:第\s*)?\d{1,3}\s*(?:[～~—–-]\s*\d{1,3}\s*)?(?:小)?题\s*[。.]?\s*$/.test(text.trim());

export const isImportSampleHeading = (text: string): boolean => /^(?:(?:参考)?范文|范文参考|参考作文|one possible version|sample (?:answer|essay))\s*[:：]?$/i.test(text.trim());

/** Rubric lists have their own numbering, independent of the paper's answers.
 * A short inline scoring note does not start a new section. */
export const isImportScoringSection = (text: string): boolean => /^(?:参考)?(?:评分细则|评分原则|阅卷说明|评分档次(?:[和及]要求)?)(?:\s*[:：]|$)/.test(text.trim())
  || /^(?:参考)?评分标准\s*[:：]?$/.test(text.trim());

const DIGITS = "零一二三四五六七八九";
/** 三 → 3, 十二 → 12, 二十四 → 24. */
export function chineseNumber(text: string): number | undefined {
  if (/^\d+$/.test(text)) return Number(text);
  const match = text.replace(/〇/g, "零").match(/^(?:([一二三四五六七八九])百零?)?(?:([一二三四五六七八九])?(十))?([一二三四五六七八九])?$/);
  if (!match || !text) return undefined;
  const [, hundreds, tens, ten, ones] = match;
  return (hundreds ? DIGITS.indexOf(hundreds) * 100 : 0) + (ten ? (tens ? DIGITS.indexOf(tens) : 1) * 10 : 0) + (ones ? DIGITS.indexOf(ones) : 0);
}

/**
 * "第一讲 图形的规律" and "第1讲" are the same chapter. 课时 divides a 课, so it is a part of one. A topic is numbered with
 * 第 or without it: "专题02 状语从句100题" is "第二专题".
 */
export function chapterLabel(text: string): string | undefined {
  const title = text.normalize("NFKC").trim();
  const match = title.match(/^第\s*([一二三四五六七八九十百零〇]+|\d+)\s*(讲|章|单元|课|专题)(?!时|[一-鿿]*[，。；？！,;?!])/)
    ?? title.match(/^(?:专题)\s*([一二三四五六七八九十百零〇]+|\d+)()(?![一-鿿]*[，。；？！,;?!])/);
  const number = match && chineseNumber(match[1]);
  return number ? `第${number}${match![2] || "专题"}` : undefined;
}

const TEST_SET = /^(?:综合|期中|期末|阶段|单元|模拟)[^，。；！？,.;!?]{0,8}(?:测试|检测|练习|试)(?:题|卷)?(?:[（(]?[一二三四五六七八九十\d]+[）)]?)?$/;
/** "综合测试题(一)" and "综合测试题（一）": the same set, with its own numbers and its own answers, as a chapter has. */
export function testSetLabel(text: string): string | undefined {
  const title = text.normalize("NFKC").replace(/\s+/g, "");
  return title.length <= 20 && TEST_SET.test(title) ? title : undefined;
}

/**
 * The name of a chapter's part: "练习题" also for "三、练 习 题" and for one of several, "练习题（二）". A group within a
 * part ("A 组") goes on with the part's numbers and has none.
 */
export function importPartKey(text: string): string | undefined {
  const title = text.normalize("NFKC").replace(/\s+/g, "").replace(/^[一二三四五六七八九十]+[、.]/, "").replace(/[:：]$/, "");
  const name = title.replace(/(?<=[题习试])[（(]?(?:[一二三四五六七八九十]+|\d{1,2})[）)]?$/, "");
  return isImportPartTitle(name) && !/^[A-C]组$/.test(name) ? name : undefined;
}
