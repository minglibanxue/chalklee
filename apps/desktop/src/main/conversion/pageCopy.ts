import { insideEmptyPair, readingTokens, settleReading, wholeFormulas, type ReadingToken } from "./ocrReadings";
import { textWidth } from "./pageInk";

/** Asks a vision model for a page as it is printed. It is shown no reading: shown one, it copies that. */
export const PAGE_COPY_PROMPT = `图片是扫描书的一页。按阅读顺序逐字照抄这一页印出的全部文字、算式和标点，保留原来的换行。算式用普通文字写，乘号写×，除号写÷，指数写成^{}，分数写成a/b，同余写≡，空格和要填的横线写____，方框写□。图、表格和竖式不抄，只在它的位置写[图]，图里的文字也不抄。只照抄看见的：书上可能有错字、错数，不要改正，不要补充，也不要漏掉重复的字和数字。只输出抄写的文字。`;

/** A place where a block's words and the page's copy part, with the words on both sides of it. */
export interface CopyDifference {
  /** Where the block's words are replaced: an empty stretch is where the copy has more. */
  start: number;
  end: number;
  mine: string[];
  theirs: string[];
  before: string[];
  after: string[];
  /** How far into the block's words it is, from 0 to 1. */
  share: number;
}

/** How many of the words on each side have to be there, and how many are looked at where that fits both. */
const BESIDE = 4, FURTHER = 16;
/** What a page says, the way the two are written left aside: a fraction's bar, an arrow, the width of a minus. */
const tokensOf = (text: string): ReadingToken[] => readingTokens(text).filter(token => token.value !== "/" && token.value !== "→")
  .map(token => ({ ...token, value: token.value.replace(/[−–]/, "-").replace("⩽", "≤").replace("⩾", "≥") }));
/** A copy's tokens, each with the line it is on. */
export interface CopyToken extends ReadingToken { line: number }
export function copyTokens(copy: string): CopyToken[] {
  return copy.split("\n").flatMap((text, line) => tokensOf(text.replace(/\[图\]/g, " ").replace(/\^\{([^}]*)\}/g, " $1")).map(token => ({ ...token, line })));
}

const values = (tokens: readonly ReadingToken[], from: number, to: number) => tokens.slice(Math.max(0, from), Math.max(0, to)).map(token => token.value);

/**
 * Where a block and the copy of its page part. The block may stand anywhere in the page, and a block the copy does not
 * have is left alone. What only the copy or only the print can tell is not asked about here: signs go by their strokes
 * and 人 and 入 by the sentence. Undefined where the block is not in the copy.
 */
export function differencesFromCopy(text: string, copy: readonly CopyToken[]): CopyDifference[] | undefined {
  const own = tokensOf(text), n = own.length, m = copy.length, w = m + 1;
  if (n < 8 || !m || n * m > 4_000_000) return undefined;
  const cost = new Float32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    cost[i * w + m] = n - i;
    for (let j = m - 1; j >= 0; j--)
      cost[i * w + j] = Math.min(cost[(i + 1) * w + j + 1] + (own[i].value === copy[j].value ? 0 : 1), cost[(i + 1) * w + j] + 1, cost[i * w + j + 1] + 1);
  }
  let start = 0;
  // What the block has more of at its start or end is its own, not a word of another line read otherwise.
  const sameLine = (j: number) => j > 0 && j < m && copy[j - 1].line === copy[j].line;
  for (let j = 1; j <= m; j++) if (cost[j] <= cost[start]) start = j;
  if (cost[start] === cost[w + start] + 1 && sameLine(start) && cost[start - 1] === cost[start]) start--;
  if (cost[start] > Math.max(3, n * .3)) return undefined;
  const found: CopyDifference[] = [], width = textWidth(text);
  for (let i = 0, j = start; i < n;) {
    const from = i, otherFrom = j;
    while (i < n && !(j < m && own[i].value === copy[j].value && cost[i * w + j] === cost[(i + 1) * w + j + 1])) {
      const here = cost[i * w + j];
      if (i === n - 1 && !sameLine(j) && here === cost[(i + 1) * w + j] + 1) i++;
      else if (j < m && here === cost[(i + 1) * w + j + 1] + 1) { i++; j++; } else if (here === cost[(i + 1) * w + j] + 1) i++; else j++;
    }
    if (i > from || j > otherFrom) {
      const mine = values(own, from, i), theirs = values(copy, otherFrom, j), said = [...mine, ...theirs].join("");
      const single = mine.length === 1 && theirs.length === 1 ? mine[0] + theirs[0] : "";
      // A sign only one of the two has is looked at; which sign it is, its strokes tell.
      if ((/[\p{L}\p{N}=<>≤≥≠≡≈□○△∠√°]/u.test(said) || /^[+\-×÷]$/.test(said)) && !/^[+\-×÷]{2}$/.test(single) && !/^[人入]{2}$/.test(single)) found.push({
        start: from < i ? own[from].start : from ? own[from - 1].end : 0, end: from < i ? own[i - 1].end : from ? own[from - 1].end : 0,
        mine, theirs, before: values(own, from - FURTHER, from), after: values(own, i, i + FURTHER),
        share: width ? Math.min(1, textWidth(text.slice(0, own[Math.min(from, n - 1)].start)) / width) : 0
      });
    }
    if (i < n) { i++; j++; }
  }
  return found;
}

/** Where a reading has these words between the same words, so many on each side; undefined where it does not. */
function placeIn(reading: readonly ReadingToken[], difference: CopyDifference, middle: readonly string[], beside = BESIDE): number | undefined {
  const before = difference.before.slice(-beside), after = difference.after.slice(0, beside), wanted = [...before, ...middle, ...after];
  if (before.length + after.length < BESIDE) return undefined;
  for (let at = 0; at + wanted.length <= reading.length; at++) if (wanted.every((value, step) => reading[at + step].value === value)) return at + before.length;
  return undefined;
}

/** Whose side another reading of the same lines is on; undefined where it has neither, or both. */
export function sideOf(difference: CopyDifference, reading: string): "mine" | "theirs" | undefined {
  const tokens = tokensOf(reading);
  // "2 × 2 × 2 = 8" has "2 × 2 = 8" in it as well: more of what is around it tells which.
  for (let beside = BESIDE; beside <= FURTHER; beside *= 2) {
    const mine = placeIn(tokens, difference, difference.mine, beside) !== undefined, theirs = placeIn(tokens, difference, difference.theirs, beside) !== undefined;
    if (mine !== theirs) return mine ? "mine" : "theirs";
    if (!mine) return undefined;
  }
  return undefined;
}

/** The text with what that reading has in this place, written as it wrote it; undefined where that would break a formula. */
export function withReading(text: string, difference: CopyDifference, reading: string): string | undefined {
  const tokens = tokensOf(reading), at = placeIn(tokens, difference, difference.theirs);
  if (at === undefined) return undefined;
  let from = difference.theirs.length ? tokens[at].start : 0, to = difference.theirs.length ? tokens[at + difference.theirs.length - 1].end : 0;
  // A number in brackets, "(2)", comes with them where the text has none.
  const bracketed = /[（(]\s*$/.test(reading.slice(0, from)) && /^\s*[)）]/.test(reading.slice(to));
  if (bracketed && to > from && /^\d{1,2}$/.test(difference.theirs.join("")) && !/[（(]\s*\$?$/.test(text.slice(0, difference.start))) {
    from = reading.slice(0, from).search(/[（(]\s*$/);
    to += reading.slice(to).search(/[)）]/) + 1;
  }
  const piece = reading.slice(from, to), between = difference.mine.length ? undefined : insideEmptyPair(text, difference.start, reading.slice(0, from));
  if (between !== undefined) {
    const put = `${text.slice(0, between)}${piece}${text.slice(between)}`;
    return wholeFormulas(put) ? put : undefined;
  }
  const whole = `${text.slice(0, difference.start)}${piece}${text.slice(difference.end)}`;
  // Brackets are no part of what is said, so a settled reading would leave them out.
  if (/^[（(]/.test(piece)) return wholeFormulas(whole) ? whole : undefined;
  const settled = settleReading(text, whole, whole);
  return settled.open.length || settled.text === text ? undefined : settled.text;
}
