/** A corner's letter with what stands after it, as in A₁ or P′. */
export interface Letter { base: string; sub: string; prime: string }

const SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉";
const plain = (digits: string) => [...digits].map(digit => { const at = SUBSCRIPTS.indexOf(digit); return at < 0 ? digit : String(at); }).join("");

/** The letters in what was typed: ABC, ABCD-A1B1C1D1, A'B'C'. */
export function lettersOf(names: string): Letter[] {
  return [...names.matchAll(/([A-Za-zΑ-Ωα-ω])([0-9₀-₉]*)(['′’"″]*)/g)].map(([, base, sub, prime]) => ({ base, sub: plain(sub), prime: prime.replace(/["″]/g, "′′").replace(/['’]/g, "′") }));
}

/** As the teacher typed it, with small digits. */
export const tidyNames = (names: string) => names.replace(/([A-Za-zΑ-Ωα-ω])([0-9]+)/g, (_, base: string, digits: string) => base + [...digits].map(digit => SUBSCRIPTS[Number(digit)]).join("")).replace(/['’]/g, "′").slice(0, 40);

/** Letters for a new figure: the usual ones, or the next that no figure on the page has. */
export function freshNames(usual: string, taken: readonly string[]): string {
  const used = new Set(taken.flatMap(names => lettersOf(names).map(({ base }) => base))), letters = lettersOf(usual), bases = [...new Set(letters.map(({ base }) => base))];
  if (!bases.some(base => used.has(base))) return usual;
  const free = [..."ABCDEFGHJKLMNPQRSTUVWXYZ"].filter(letter => !used.has(letter));
  if (free.length < bases.length) return usual;
  // Letters that follow each other read best: DEF rather than DEG.
  const start = Math.max(0, free.findIndex((_, i) => i + bases.length <= free.length && free[i + bases.length - 1].charCodeAt(0) - free[i].charCodeAt(0) === bases.length - 1));
  return usual.replace(/[A-Za-z]/g, letter => free[start + bases.indexOf(letter)] ?? letter);
}
