/** The last characters a reply repeats before it is taken for one that would only go on repeating them. */
const RUNAWAY = 800, LONGEST = 12;
/**
 * A paragraph or a question written again and again, at most this long and at least this many times over: no page
 * prints the same few hundred characters three times in a row. One repair of a page that usually takes 700 tokens
 * wrote 16,000, its length, over 171 seconds.
 */
const LONGEST_BLOCK = 2000, BLOCK_TIMES = 3;

/**
 * A reply going on repeating a few characters, as "■·■·■·" for a row of dots in a drawing, would go on to its length: on a
 * page of biology three readings in four did, each for about 47 seconds. What it repeats, where it does.
 */
export function runawayRepeat(text: string): string | undefined {
  if (text.length < RUNAWAY) return undefined;
  const tail = text.slice(-RUNAWAY);
  for (let period = 1; period <= LONGEST; period++) {
    let at = period;
    while (at < tail.length && tail[at] === tail[at - period]) at++;
    // Whole lines printed again and again, as the rows of an empty table, are no runaway.
    if (at === tail.length && !tail.slice(-period).includes("\n")) return tail.slice(-period);
  }
  return repeatedBlock(text);
}

/**
 * A longer block the reply has written over and over at its end, by the shortest it repeats. Rows of an empty table
 * or answer lines repeat with no words in them; a block with words is not printed so.
 */
function repeatedBlock(text: string): string | undefined {
  const key = text.slice(-32), from = Math.max(0, text.length - LONGEST_BLOCK - 32);
  for (let at = text.lastIndexOf(key, text.length - 33); at >= from; at = text.lastIndexOf(key, at - 1)) {
    const period = text.length - 32 - at;
    if (period <= LONGEST) continue;
    const span = Math.max(RUNAWAY, period * BLOCK_TIMES);
    if (span > text.length) return undefined;
    let same = true;
    for (let index = text.length - span + period; index < text.length && same; index++) same = text[index] === text[index - period];
    if (!same) continue;
    const block = text.slice(-period);
    return (block.match(/\p{L}/gu)?.length ?? 0) >= 6 ? block : undefined;
  }
  return undefined;
}

/** A reply stopped for repeating itself; what it wrote before it began to, for correcting it. */
export class RunawayReplyError extends Error {
  readonly written: string;
  constructor(readonly repeated: string, readonly partialText: string) {
    super(repeated.length > LONGEST ? `模型把同一段内容“${repeated.trim().slice(0, 30)}…”反复写了多遍，已停止。原稿每段只转录一次，写完本页就结束。`
      : `模型反复输出“${repeated.repeat(Math.ceil(8 / repeated.length)).slice(0, 8)}…”，已停止。图中的点列、符号序列、碱基序列等是图，应作为题图裁取，不逐字转录。`);
    let start = partialText.length;
    while (start >= repeated.length && partialText.slice(start - repeated.length, start) === repeated) start -= repeated.length;
    this.written = partialText.slice(0, start);
  }
}
