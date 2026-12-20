/**
 * Whether a choice question has one correct choice or several, as papers say it: in a section's title or
 * instructions ("在每小题给出的四个选项中，只有一项是符合题目要求的"), in a mark on the question ("（多选）"), or
 * by the letters of its answer.
 */
export type ChoiceCount = "one" | "many";

/** Letters and figures alike however they were typed, without spaces. */
const plain = (text: string) => text.normalize("NFKC").replace(/\s+/g, "").replace(/[∼〜˜]/g, "~");

/** "不选、多选、错选均不得分" says how marks are lost, under questions with one correct choice too. */
const PENALTIES = /(?:[不错漏未少多][选答](?:题)?(?:[、,,或和及与]|均|都)?){2,}|多选(?:题)?(?:或|均|都|不得|不给|不计|得0|得零|记0|为0|扣|无效)/g;
const SEVERAL = /多选|双选|不定项|多项选择|双项选择|[一1][项个]或(?:者)?(?:多|几|两|2)[项个]?|至少(?:有)?[一二两12][项个]|(?:不止|不只)(?:有)?[一1][项个]|(?:有|选出|找出)(?:多|两|二|三|几|若干|[2-4])[项个](?=.{0,8}?(?:选项|答案|符合|正确|题意|要求))|多[项个](?:选项|答案)?(?:是)?(?:符合|正确)|部分选对|选对但|(?:选|答)(?:对)?(?:而|但)?不全|选对(?:其中)?[2-4二两三][项个]/g;
const SINGLE = /单选|单项选择|唯一(?:的)?(?:正确|答案|选项)|(?:只|仅)(?:有|能选|选)?[一1][项个](?=.{0,8}?(?:选项|答案|符合|正确|恰当|合适|题意|要求))|(?<!选对)[一1][项个](?:选项|答案)?(?:是)?(?:最)?(?:符合|正确|恰当|合适)|(?:选出|找出|选择(?!题)).{0,14}?的?[一1][项个](?!或)|最佳(?:选项|答案)/g;
const RANGE = /(\d{1,3})(?:小?题)?(?:~|-|‐|‑|–|—|―|−|至|到)+第?(\d{1,3})(?![\d.]|分)|第(\d{1,3}(?:(?:[、,和及]|、第)\d{1,3})*)(?:小?题)/g;

interface Told { at: number; count: ChoiceCount }
interface Instructions { all: ChoiceCount | null; ranges: Array<{ numbers: ReadonlySet<number>; count: ChoiceCount }> }

const SAYS_NOTHING: Instructions = { all: null, ranges: [] };
const readings = new Map<string, Instructions>();

/**
 * What a section's title and instructions say: the same of all its questions, or of some by their numbers, as
 * "第1～7题只有一项符合题目要求，第8～10题有多项符合题目要求".
 */
function instructions(text: string): Instructions {
  const known = readings.get(text);
  if (known) return known;
  const read = readInstructions(plain(text));
  if (readings.size > 5000) readings.clear();
  readings.set(text, read);
  return read;
}

function readInstructions(text: string): Instructions {
  if (!/[选项]|正确|唯一/.test(text)) return SAYS_NOTHING;
  const blank = (match: string) => "\u0000".repeat(match.length);
  const told: Told[] = [];
  const words = text.replace(PENALTIES, blank)
    .replace(SEVERAL, (match, ...rest) => { told.push({ at: rest.find((part): part is number => typeof part === "number")!, count: "many" }); return blank(match); });
  for (const match of words.matchAll(SINGLE)) told.push({ at: match.index, count: "one" });
  if (!told.length) return SAYS_NOTHING;
  const counts = new Set(told.map(each => each.count));
  if (counts.size === 1) return { all: told[0].count, ranges: [] };
  // Both, so it says which questions are which: "第1～7题只有一项…" names them first, "单选题（1～7题）" after.
  const places = [...text.matchAll(RANGE)].flatMap(match => {
    const numbers = match[3] ? match[3].split(/\D+/).filter(Boolean).map(Number) : between(Number(match[1]), Number(match[2]));
    return numbers.length ? [{ at: match.index, end: match.index + match[0].length, numbers: new Set(numbers) }] : [];
  });
  if (!places.length) return SAYS_NOTHING;
  told.sort((left, right) => left.at - right.at);
  const numbersFirst = places[0].at < told[0].at;
  const ranges = places.flatMap((place, index) => {
    const count = numbersFirst
      ? told.find(each => each.at >= place.end && each.at < (places[index + 1]?.at ?? Infinity))?.count
      : told.findLast(each => each.at < place.at && each.at >= (places[index - 1]?.end ?? 0))?.count;
    return count ? [{ numbers: place.numbers, count }] : [];
  });
  return { all: null, ranges };
}

const between = (from: number, to: number) => from < to && to - from < 100 ? Array.from({ length: to - from + 1 }, (_, index) => from + index) : [];

/** A question's printed number, read only where a section tells its questions apart by it. */
export type QuestionNumber = string | null | undefined | (() => string | null | undefined);

/** What a section says of the question with this number; null when it says nothing. */
export function sectionChoiceCount(text: string, number?: QuestionNumber): ChoiceCount | null {
  const { all, ranges } = instructions(text);
  if (all || !ranges.length) return all;
  const own = Number(/^\D*(\d{1,3})\D*$/.exec((typeof number === "function" ? number() : number) ?? "")?.[1] ?? NaN);
  return ranges.find(range => range.numbers.has(own))?.count ?? null;
}

/** What a section says of its questions' choices, written alike for texts that say the same. */
export const sectionChoiceCounts = (text: string) => {
  const { all, ranges } = instructions(text);
  return [all ?? "", ...ranges.map(range => `${[...range.numbers].join(",")}:${range.count}`)].join(";");
};

const SECTION_LABEL = /^(?:第[一二三四五六七八九十\dIVX]+(?:部分|节|大题|卷)|[一二三四五六七八九十]+[、.]|[(][一二三四五六七八九十]+[)])/;
const INSTRUCTION_LEAD = /^(?:[(\[【]?)(?:单选|多选|不定项|双选|单项|多项|选择题|本(?:大|小)?题|本(?:部分|节|组|卷)|(?:以下|下列|下面)(?:各|每|小|\d)|在?每(?:小|道|个)?题|在?(?:下列|以下)?(?:各|每)(?:小)?题|第\d+|\d+[~-]\d+)/;

/**
 * A line of text over the questions, where a paper leaves its section's title or instructions as ordinary text:
 * what it says of one or several correct choices as a heading would, "" where a section begins that says nothing
 * of it, or null for any other text.
 */
export function sectionLine(text: string): string | null {
  if (text.length > 240) return null;
  const words = plain(text), label = SECTION_LABEL.exec(words)?.[0];
  const { all, ranges } = instructions(text);
  if ((all || ranges.length) && (label || INSTRUCTION_LEAD.test(words))) return text;
  return label ? "" : null;
}

/** A question's own mark, anywhere in its stem: "（多选）", "[双选，填正确答案标号]", "多选题：". */
export function markedChoiceCount(stem: string): ChoiceCount | null {
  const text = plain(stem);
  if (!/选|不定项|多项|单项/.test(text)) return null;
  for (const [, lead, inside] of text.matchAll(/(?:^((?:单|多|双|不定项)(?:项)?选(?:择)?题)[:.、]?)|[(\[【〔]([^()[\]【】〔〕]{2,60})[)\]】〕]/g)) {
    const words = (lead ?? inside).replace(PENALTIES, "");
    if (/多选|双选|不定项|多项选择|选对(?:其中)?[2-4二两三][项个]/.test(words)) return "many";
    if (/单选|单项选择/.test(words)) return "one";
  }
  return null;
}

/**
 * How many choices an answer names, from the letters it opens with. `brackets` is how many places the stem leaves
 * to write in: with more than one, "AC" answers two of them. Letters out of order ("BA") are no set of choices.
 */
export function answeredChoiceCount(answer: string, labels: readonly string[], brackets: number): ChoiceCount | null {
  const text = answer.normalize("NFKC").replace(/^\s*(?:【?(?:参考)?答案】?|故?选)\s*[::]?\s*/, "").trim();
  const [, letters, rest] = /^\(?([A-H](?:[、,, \t和及;;]*[A-H])*)\)?(?![ \t]*[A-Za-z0-9'′=<>≠≤≥∥⊥+×÷/-])([\s\S]*)$/.exec(text) ?? [];
  // A second line that opens with a letter too answers something else.
  if (!letters || /^[^\S\n]*\n\s*\(?[A-H]\)?(?![A-Za-z])/.test(rest)) return null;
  const chosen = letters.match(/[A-H]/g)!, offered = new Set(labels.map(label => label.trim().toUpperCase()));
  if (chosen.some((letter, index) => !offered.has(letter) || index > 0 && letter <= chosen[index - 1])) return null;
  return chosen.length === 1 ? "one" : brackets > 1 ? null : "many";
}

/**
 * What a choice question says of itself: by its mark or several letters, which hold whatever its section says
 * (`sure`), or by a single letter, which under "有一个或多个选项正确" may be one of several kinds.
 */
export function ownChoiceCount({ stem, answer, labels, blanks = 0 }: { stem: string; answer: string; labels: readonly string[]; blanks?: number }): OwnChoiceCount | null {
  const marked = markedChoiceCount(stem);
  if (marked) return { count: marked, sure: true };
  const brackets = blanks + (stem.normalize("NFKC").match(/\(\s*\)/g)?.length ?? 0);
  const answered = answer.trim() ? answeredChoiceCount(answer, labels, brackets) : null;
  return answered && { count: answered, sure: answered === "many" };
}
export interface OwnChoiceCount { count: ChoiceCount; sure: boolean }
