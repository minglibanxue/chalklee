/** What of a line is compared: not spaces, punctuation, marks and places of figures, which are written in other ways. */
const lettersOf = (line: string) => [...line.replace(/\{fig_\w+\}/g, "").replace(/\\[a-zA-Z]+/g, "").normalize("NFKC").replace(/[^\p{L}\d×÷=<>]/gu, "")];
/** A question's number, which its words are written without. */
const NUMBER = /^\s*(?:#+\s*)?(?:[（(]\s*\d+\s*[）)]|\d+\s*[.．、])/;
/** So many characters the same on both sides make it the same place, or fewer up to the end of a line. */
const AROUND = 3, LEAST = 4, MOST = 6, END = "\n";

/** The lines of words in blocks as they were written. */
export function writtenLines(value: unknown): string[] {
  if (typeof value === "string") return value.split("\n");
  return value && typeof value === "object" ? Object.values(value).flatMap(writtenLines) : [];
}

function windowsOf(lines: readonly string[]): string[][] {
  const size = AROUND * 2 + 1, ends = Array<string>(AROUND).fill(END);
  return lines.flatMap(line => {
    const all = [...ends, ...lettersOf(line.replace(NUMBER, "")), ...ends];
    return Array.from({ length: all.length - size + 1 }, (_, at) => all.slice(at, at + size));
  }).filter(window => window[AROUND] !== END && window.filter(letter => letter !== END).length >= LEAST);
}

/**
 * Where one character was written otherwise than OCR read it, with the same words around it: "并答一问" for "并答一答".
 * Either can be the wrong one. What both have somewhere is no difference.
 */
export function differentCharacters(read: readonly string[], written: readonly string[]): { read: string; written: string }[] {
  const text = (window: string[]) => window.filter(letter => letter !== END).join("");
  const place = (window: string[]) => window.map((letter, at) => at === AROUND ? " " : letter).join("");
  const from = windowsOf(read), to = windowsOf(written), readAs = new Set(from.map(window => window.join(""))), writtenAs = new Set(to.map(window => window.join("")));
  const others = new Map(to.filter(window => !readAs.has(window.join(""))).map(window => [place(window), window]));
  const found: { read: string; written: string }[] = [];
  for (const window of from) {
    const other = writtenAs.has(window.join("")) ? undefined : others.get(place(window));
    if (!other) continue;
    others.delete(place(window));
    found.push({ read: text(window), written: text(other) });
  }
  return found.slice(0, MOST);
}

/** The least share of a line's words found in what was written for the line to be in it, in other words or another order. */
const FOUND = .35;

/** The numbered lines OCR read that are not in what was written: what a question asks, left out over the picture it asks about. */
export function missingQuestions(read: readonly string[], written: readonly string[]): string[] {
  const inThrees = (line: string) => { const all = lettersOf(line.replace(NUMBER, "")); return Array.from({ length: Math.max(0, all.length - 2) }, (_, at) => all.slice(at, at + 3).join("")); };
  const all = new Set(written.flatMap(inThrees));
  return read.filter(line => {
    if (!NUMBER.test(line) || (line.match(/\p{Script=Han}/gu)?.length ?? 0) < LEAST) return false;
    const parts = inThrees(line);
    return parts.filter(part => all.has(part)).length < parts.length * FOUND;
  }).map(line => line.trim().slice(0, 40)).slice(0, MOST);
}
