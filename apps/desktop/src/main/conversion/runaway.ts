/** The last characters a reply repeats before it is taken for one that would only go on repeating them. */
const RUNAWAY = 800, LONGEST = 12;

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
  return undefined;
}

/** A reply stopped for repeating itself; what it wrote before it began to, for correcting it. */
export class RunawayReplyError extends Error {
  readonly written: string;
  constructor(readonly repeated: string, readonly partialText: string) {
    super(`模型反复输出“${repeated.repeat(Math.ceil(8 / repeated.length)).slice(0, 8)}…”，已停止。图中的点列、符号序列、碱基序列等是图，应作为题图裁取，不逐字转录。`);
    const tail = partialText.length - RUNAWAY;
    let start = Math.max(0, tail);
    while (start >= repeated.length && partialText.slice(start - repeated.length, start) === repeated) start -= repeated.length;
    this.written = partialText.slice(0, start);
  }
}
