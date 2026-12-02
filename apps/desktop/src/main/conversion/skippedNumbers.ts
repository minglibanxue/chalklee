/** A run of questions left out is this long: one number can be missing in print, and more are another section's. */
const FEWEST = 2, MOST = 12;

/**
 * Numbers that the questions skip and that are printed by themselves in the words between them, which are in no
 * question: "draws you. 17" and the like between questions 15 and 21. Blanks read without the lines under their numbers
 * look like numbers in a text, and a text to complete can be left as plain paragraphs with nothing missing from it.
 * `entries` are in the order of the original, `placed` has the lines of each numbered question, and `loose` those in none.
 */
export function skippedNumbers(entries: readonly { ref: string; text: string }[], placed: ReadonlyMap<number, readonly string[]>, loose: ReadonlySet<string>): { from: number; to: number; ref: string; text: string }[] {
  const position = new Map(entries.map((entry, index) => [entry.ref, index]));
  const numbers = [...placed.keys()].sort((a, b) => a - b);
  return numbers.slice(1).flatMap((next, index) => {
    const before = numbers[index], count = next - before - 1;
    if (count < FEWEST || count > MOST) return [];
    const at = (number: number) => placed.get(number)!.flatMap(ref => position.get(ref) ?? []);
    const start = Math.max(-1, ...at(before)), ends = at(next).filter(place => place > start);
    if (start < 0 || !ends.length) return [];
    const between = entries.slice(start + 1, Math.min(...ends)).filter(entry => loose.has(entry.ref));
    let line = 0, from = 0, first: (typeof between)[number] | undefined;
    for (let number = before + 1; number < next; number++) {
      // By itself: no part of a year, a price, a time or another number, nor counting what comes after it.
      const alone = new RegExp(`(?<![\\w$￥¥%.,:/~～–—-])${number}(?![\\w%]|[.,:/]\\d|\\s*[~～–—-]\\s*\\d|\\s*(?:[年月日岁元分题个只米]|percent|years?\\b|minutes?\\b|hours?\\b))`, "g");
      for (; line < between.length; line++, from = 0) {
        alone.lastIndex = from;
        const found = alone.exec(between[line].text);
        if (found) { first ??= between[line]; from = found.index + found[0].length; break; }
      }
      if (line === between.length) return [];
    }
    return [{ from: before + 1, to: next - 1, ref: first!.ref, text: first!.text }];
  });
}
