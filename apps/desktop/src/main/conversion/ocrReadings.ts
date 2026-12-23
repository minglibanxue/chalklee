/** One printed character or sign of a reading, with where it is written. */
export interface ReadingToken { value: string; start: number; end: number }

const SIGNS: Record<string, string> = {
  times: "×", div: "÷", square: "□", Box: "□", bigcirc: "○", equiv: "≡", leq: "≤", le: "≤", leqslant: "≤", geq: "≥", ge: "≥", geqslant: "≥", neq: "≠", ne: "≠",
  triangle: "△", angle: "∠", pm: "±", cdot: "·", checkmark: "√", sqrt: "√", approx: "≈", circ: "°", perp: "⊥", parallel: "∥", pi: "π", alpha: "α", beta: "β",
  uparrow: "↑", downarrow: "↓", leftarrow: "←", gets: "←", rightarrow: "→", to: "→", longrightarrow: "→", rightleftharpoons: "⇌",
  gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", eta: "η", theta: "θ", vartheta: "θ", lambda: "λ", mu: "μ", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ",
  psi: "ψ", omega: "ω", Delta: "Δ", Sigma: "Σ", Phi: "Φ", Omega: "Ω", infty: "∞", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", cup: "∪", cap: "∩", emptyset: "∅", varnothing: "∅",
  sim: "∽", propto: "∝", ell: "ℓ", degree: "°", forall: "∀", exists: "∃"
};
/** What a reading can get wrong. A mark of another kind is only a way of writing, and is not changed or taken out. */
const MEANS = /[\p{L}\p{N}+\-−×÷=<>≤≥≠≡≈±□○△∠√°]/u;
/** Written differently from one reading to the next, and no part of what is said. */
const UNSAID = /^[\s${}_^&~*#|"'“”‘’`,，.．。;；:：、()（）!！?？[\]【】<>《》·…~～—–]$/;

/** What a reading says, without what each reading writes its own way: spacing, punctuation and how a formula is set. */
export function readingTokens(text: string): ReadingToken[] {
  const tokens: ReadingToken[] = [];
  const add = (value: string, start: number, end: number) => { for (const char of value.normalize("NFKC")) if (!UNSAID.test(char)) tokens.push({ value: char, start, end }); };
  for (const found of text.matchAll(/\\(?:begin|end)\s*\{[^}]*\}(?:\s*\{[clr|\s]+\})?|\\p?b?mod(?![a-zA-Z])|\\([a-zA-Z]+)|\\[^a-zA-Z]|<\/?[a-z][^<>]{0,40}>|[\s\S]/gu)) {
    const start = found.index!, end = start + found[0].length;
    if (/^\\p?b?mod$/.test(found[0])) add("mod", start, end);
    else if (found[1]) { if (SIGNS[found[1]]) tokens.push({ value: SIGNS[found[1]], start, end }); }
    else if (/^[<>＜＞]$/.test(found[0])) tokens.push({ value: found[0].normalize("NFKC"), start, end });
    // One character can stand for several, such as Ⅱ for II.
    else if ([...found[0]].length === 1 && !UNSAID.test(found[0])) add(found[0], start, end);
  }
  return tokens;
}

export interface ReadingDifference { from: number; to: number; otherFrom: number; otherTo: number }

/** Where two readings part, as spans of their tokens; undefined when they are not readings of the same words. */
export function readingDifferences(one: readonly ReadingToken[], other: readonly ReadingToken[]): ReadingDifference[] | undefined {
  const n = one.length, m = other.length;
  if (n * m > 6_000_000) return undefined;
  const width = m + 1, common = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    common[i * width + j] = one[i].value === other[j].value ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
  if (common[0] < Math.max(n, m) * .6) return undefined;
  const found: ReadingDifference[] = [];
  for (let i = 0, j = 0; i < n || j < m;) {
    if (i < n && j < m && one[i].value === other[j].value) { i++; j++; continue; }
    const from = i, otherFrom = j;
    while ((i < n || j < m) && !(i < n && j < m && one[i].value === other[j].value && common[i * width + j] === common[(i + 1) * width + j + 1] + 1)) {
      if (j >= m || i < n && common[(i + 1) * width + j] >= common[i * width + j + 1]) i++; else j++;
    }
    found.push({ from, to: i, otherFrom, otherTo: j });
  }
  return found;
}

const said = (tokens: readonly ReadingToken[], from: number, to: number) => tokens.slice(from, to).map(token => token.value).join("");

/** Whether a text's formulas are whole: their dollars, braces and \left … \right in pairs. */
export function wholeFormulas(text: string): boolean {
  if ((text.match(/(?<!\\)\$/g)?.length ?? 0) % 2) return false;
  for (const formula of text.match(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g) ?? []) {
    let depth = 0;
    for (const brace of formula.match(/(?<!\\)[{}]/g) ?? []) { depth += brace === "{" ? 1 : -1; if (depth < 0) return false; }
    if (depth || (formula.match(/\\left(?![a-zA-Z])/g)?.length ?? 0) !== (formula.match(/\\right(?![a-zA-Z])/g)?.length ?? 0)) return false;
  }
  return !/\\(?:times|div)\b/.test(text.replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$/g, ""));
}

/** Two Chinese words of one length, such as 捉 and 提: alike in print, and told apart by the sentence as well. */
export interface AlikeWords { first: string; second: string; before: string; after: string }

/** The value of a sum in whole and decimal numbers, by its parts; undefined for anything else. */
function sumValue(parts: readonly string[]): number | undefined {
  let at = 0;
  const unit = (): number => {
    const part = parts[at++];
    if (part === "(") { const value = sum(); return parts[at++] === ")" ? value : NaN; }
    return part !== undefined && /^\d/.test(part) ? Number(part) : NaN;
  };
  const product = (): number => {
    let value = unit();
    while (parts[at] === "*" || parts[at] === "/") value = parts[at++] === "*" ? value * unit() : value / unit();
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (parts[at] === "+" || parts[at] === "-") value = parts[at++] === "+" ? value + product() : value - product();
    return value;
  };
  const value = parts.length ? sum() : NaN;
  return at === parts.length && Number.isFinite(value) ? value : undefined;
}

const SUM = /(?:\\(?:times|div|left|right)(?![a-zA-Z])|\\[,;: ]|[\d\s.+\-−×÷=()（）[\]$])+/g;

/** Whether the equation around a place in a text holds; undefined where what stands there is no plain sum. */
export function equationHolds(text: string, at: number): boolean | undefined {
  const found = [...text.matchAll(SUM)].find(item => item.index <= at && at <= item.index + item[0].length);
  if (!found) return undefined;
  const plain = found[0].replace(/\\(?:left|right)|\$/g, " ").replace(/\\times|×/g, "*").replace(/\\div|÷/g, "/").replace(/−/g, "-").replace(/[（[]/g, "(").replace(/[）\]]/g, ")")
    .replace(/(?<=\d)(?:\\[,;: ]| )(?=\d{3}(?!\d))/g, "");
  const sides = plain.split("=").map(side => side.match(/\d+(?:\.\d+)?|[-+*/()]/g) ?? []);
  if (sides.length < 2) return undefined;
  // A part's "(2)" or a question's "5." may stand before the first side, and the bracket of a unit after the last.
  let first: number | undefined;
  for (let from = 0; from < sides[0].length && first === undefined; from++) {
    first = sumValue(sides[0].slice(from));
    if (first !== undefined || /^\d{1,2}$/.test(sides[0][from])) continue;
    if (sides[0][from] !== "(" || !/^\d{1,2}$/.test(sides[0][from + 1] ?? "") || sides[0][from + 2] !== ")") break;
    from += 2;
  }
  const last = sides.at(-1)!, end = [last, ...last.at(-1) === "(" ? [last.slice(0, -1)] : []].map(sumValue).find(value => value !== undefined);
  const values = [first, ...sides.slice(1, -1).map(sumValue), end];
  return values.some(value => value === undefined) ? undefined : values.every(value => Math.abs(value! - first!) < 1e-6);
}

/** What is taken for what in small print. */
const ALIKE: Record<string, string> = { "+": "÷×", "÷": "+×-", "×": "+÷", "-": "÷", "0": "689", "1": "47", "2": "7", "3": "589", "4": "19", "5": "368", "6": "0589", "7": "12", "8": "03569", "9": "03468" };

/**
 * The equations in a text that do not come out, and would with one sign or digit that looks like the one read, other
 * than a sign the print confirms. Books have mistakes of their own, so this only says where to look at the print again.
 */
export function doubtfulSums(text: string, confirmed: ReadonlySet<number> = new Set()): { start: number; end: number; /** Whether a sign may be wrong. */ sign: boolean }[] {
  const found: { start: number; end: number; sign: boolean }[] = [];
  // Several equations in a row, "(7) … = … (8) … = …", are looked at one by one.
  const spans = [...text.matchAll(SUM)].flatMap(span => {
    const cuts = [0, ...[...span[0].matchAll(/(?<=[\s$])[(（]\d{1,2}[)）](?=[\s$])/g)].flatMap(mark => [mark.index, mark.index + mark[0].length]), span[0].length];
    return cuts.slice(1).map((end, at) => ({ 0: span[0].slice(cuts[at], end), index: span.index + cuts[at] }));
  });
  for (const span of spans) {
    if (!span[0].includes("=") || span[0].length > 300 || equationHolds(span[0], 0) !== false) continue;
    // "3 □ 3 = 8" is only the end of an equation, and so is anything with a letter or a blank next to it.
    if (/[a-zA-Z}□○△_\\]$/.test(text.slice(0, span.index).trimEnd()) || /^[a-zA-Z{□○△_^\\]/.test(text.slice(span.index + span[0].length).replace(/^\(?(?:cm|dm|mm|km|kg|m|g)\b/, "").trimStart())) continue;
    const sign = (value: string) => value === "\\times" ? "×" : value === "\\div" ? "÷" : value === "−" ? "-" : value;
    const wrong = [...span[0].matchAll(/\\(?:times|div)(?![a-zA-Z])|[×÷+\-−\d]/g)].filter(token => !confirmed.has(span.index + token.index) && [...ALIKE[sign(token[0])]].some(other =>
      equationHolds(`${span[0].slice(0, token.index)}${other}${span[0].slice(token.index + token[0].length)}`, 0)));
    if (!wrong.length) continue;
    const lead = span[0].match(/^[\s$]*/)![0].length, tail = span[0].match(/[\s$(（[]*$/)![0].length;
    found.push({ start: span.index + lead, end: span.index + span[0].length - tail, sign: wrong.some(token => !/\d/.test(token[0])) });
  }
  return found;
}

/** Whether two readings can be of the same equation: all but a few signs and digits are the same. */
export function sameSum(one: string, other: string): boolean {
  const differences = readingDifferences(readingTokens(one), readingTokens(other));
  // A digit changed next to one like it, "269" and "299", counts as two.
  return !!differences && differences.reduce((sum, item) => sum + Math.max(item.to - item.from, item.otherTo - item.otherFrom), 0) <= 6;
}

/**
 * The text with the digits of an equation as they were copied again from the print; undefined unless it comes out and
 * nothing but digits is another. A model copying a wrong sign tends to put the book's mistake right.
 */
export function copiedSum(text: string, { start, end }: { start: number; end: number }, copied: string): string | undefined {
  const own = readingTokens(text.slice(start, end)), other = readingTokens(copied), differences = readingDifferences(own, other);
  if (equationHolds(copied.trim(), 0) !== true || !differences?.length || !sameSum(text.slice(start, end), copied)) return undefined;
  if (differences.some(({ from, to, otherFrom, otherTo }) => !/^\d*$/.test(said(own, from, to) + said(other, otherFrom, otherTo)))) return undefined;
  const whole = `${text.slice(0, start)}${copied}${text.slice(end)}`, settled = settleReading(text, whole, whole);
  return settled.open.length || settled.text === text ? undefined : settled.text;
}

/** The text with a sign as it is printed, written the way its place needs; undefined where that breaks a formula. */
export function withSign(text: string, { start, end }: { start: number; end: number }, sign: string): string | undefined {
  const written = inFormula(text, start) ? FORMULA_SIGNS[sign] ?? sign : sign;
  // A command and a letter right after it, "\\times" and "b", would be another command.
  const changed = `${text.slice(0, start)}${/^[a-zA-Z]/.test(text.slice(end)) ? written : written.trimEnd()}${text.slice(end)}`;
  return wholeFormulas(changed) || !wholeFormulas(text) ? changed : undefined;
}

/** Where what another reading has after an opening quote or bracket goes in a text that has only an empty pair, “”, there. */
export function insideEmptyPair(text: string, at: number, ahead: string): number | undefined {
  const pair = text.slice(at).match(/^\s*[“"‘（(《【](?=\s*[”"’）)》】])/)?.[0];
  return pair && /[“"‘（(《【]\s*$/.test(ahead) ? at + pair.length : undefined;
}

const FORMULA_SIGNS: Record<string, string> = { "×": "\\times ", "÷": "\\div ", "○": "\\bigcirc ", "□": "\\square " };
/** Whether a place in a text is inside a formula. */
export const inFormula = (text: string, at: number) => (text.slice(0, at).replace(/\$\$/g, "$").match(/(?<!\\)\$/g)?.length ?? 0) % 2 === 1;

export interface SettledReading { text: string; /** With what is said just before and after. */ open: { first: string; second: string; before: string; after: string }[]; /** Changes of look-alike characters made. */ alike: AlikeWords[]; /** The second reading, whole: it is the third's word for word. */ whole?: true }

/**
 * Settles where two readings of the same print part by a third: what two of them say is taken. Where all three differ
 * the first stays, and the place is given back. A change that would break a formula is not made and is given back too.
 * Two readings by one model make the same mistakes: with `oneModel` they do not outvote the first on a sign, and put
 * nothing in. A model writes numbers with a line under them once more after a formula, each time it is asked.
 */
export function settleReading(first: string, second: string, third: string, keep: (words: AlikeWords) => boolean = () => false, oneModel = false): SettledReading {
  const alike: AlikeWords[] = [];
  const a = readingTokens(first), b = readingTokens(second), c = readingTokens(third);
  const differences = readingDifferences(a, b), open: SettledReading["open"] = [];
  if (!differences?.length) return { text: first, open, alike };
  const against = readingDifferences(a, c);
  let text = first, kept = false;
  for (const { from, to, otherFrom, otherTo } of [...differences].reverse()) {
    const mine = said(a, from, to), theirs = said(b, otherFrom, otherTo), place = { first: mine, second: theirs, before: said(a, Math.max(0, from - 6), from), after: said(a, to, to + 6) };
    if (!MEANS.test(mine + theirs)) continue;
    // A blurred "=" looks like "≈" to a third look as well. A sum that comes out exactly has "=".
    if (from < to && (mine === "=" && theirs === "≈" || mine === "≈" && theirs === "=")) {
      const exact = `${text.slice(0, a[from].start)}=${text.slice(a[to - 1].end)}`;
      if (equationHolds(exact, a[from].start)) { text = exact; continue; }
    }
    // The third reading's words at the same place: what it has instead of this span, with the rest of the span as read.
    const near = against?.filter(item => item.from <= to && item.to >= from) ?? [];
    if (against && !near.length) continue;
    const start = Math.min(from, ...near.map(item => item.from)), end = Math.max(to, ...near.map(item => item.to));
    let own = "", at = start;
    for (const item of near) { own += said(a, at, item.from) + said(c, item.otherFrom, item.otherTo); at = item.to; }
    own += said(a, at, end);
    const asFirst = said(a, start, end), asSecond = said(a, start, from) + theirs + said(a, to, end);
    if (!against || own !== asSecond) { if (!against || own !== asFirst) open.unshift(place); continue; }
    if (oneModel && (!mine || /[+\-−×÷=<>≤≥≠≡≈±√]/.test(mine + theirs))) { open.unshift(place); kept = true; continue; }
    // A model smooths "即可以" to "即可" as it copies, so its vote does not take words out.
    if (!theirs && /^[\u3400-\u9fff]+$/.test(mine)) { open.unshift(place); kept = true; continue; }
    if (mine.length === theirs.length && /^[\u3400-\u9fff]{1,3}$/.test(mine) && /^[\u3400-\u9fff]{1,3}$/.test(theirs)) {
      const words = { first: mine, second: theirs, before: said(a, Math.max(0, from - 16), from), after: said(a, to, to + 16) };
      alike.unshift(words);
      if (keep(words)) { open.unshift(place); continue; }
    }
    let cutFrom = from < to ? a[from].start : from ? a[from - 1].end : 0;
    let replacement = otherFrom < otherTo ? second.slice(b[otherFrom].start, b[otherTo - 1].end) : "";
    if (from === to && replacement) {
      const ahead = second.slice(0, b[otherFrom].start), behind = second.slice(b[otherTo - 1].end);
      const between = insideEmptyPair(text, cutFrom, ahead);
      if (between !== undefined) cutFrom = between;
      // "(mod 2)" is put back with its brackets, and after the blank it stands behind, not into the formula before that.
      else if (/[（(]\s*$/.test(ahead) && /^\s*[)）]/.test(behind) && wholeFormulas(replacement)) replacement = `(${replacement})`;
      const blank = text.slice(cutFrom, from < a.length ? a[from].start : text.length).match(/^[\s$]*_{3,}/)?.[0];
      if (blank && /(?:\\?_\s*){3,}[\s$]*[（(]?\s*$/.test(ahead.slice(otherFrom ? b[otherFrom - 1].end : 0)) && !inFormula(text, cutFrom + blank.length)) {
        cutFrom += blank.length;
        replacement = ` ${replacement}`;
      }
      // A command goes on to the first letter after it.
      if (/\\[a-zA-Z]+$/.test(text.slice(0, cutFrom)) && /^[a-zA-Z]/.test(replacement)) replacement = ` ${replacement}`;
    }
    const cutTo = from < to ? a[to - 1].end : cutFrom;
    // A part's number, "(2)", comes with its brackets in place of what was read there without any.
    if (from < to && /^\d{1,2}$/.test(replacement) && /[（(]\s*$/.test(second.slice(0, b[otherFrom].start)) && /^\s*[)）]/.test(second.slice(b[otherTo - 1].end))
      && !/[（(]\s*\$?\s*$/.test(text.slice(0, cutFrom))) replacement = `(${replacement})`;
    replacement = replacement.replace(/[＋－＝＜＞]/g, sign => sign.normalize("NFKC"));
    if (inFormula(text, cutFrom)) replacement = replacement.replace(/[×÷○□]/g, sign => FORMULA_SIGNS[sign]);
    let changed = text.slice(0, cutFrom) + replacement + text.slice(cutTo);
    // Words alone are no formula, as where "$\\uparrow$" was read for "个三".
    const ahead = text.slice(0, cutFrom), behind = text.slice(cutTo);
    if (/^[\u3400-\u9fff\s]+$/.test(replacement) && /(?<![\\$])\$\s*$/.test(ahead) && /^\s*\$(?!\$)/.test(behind) && (ahead.match(/(?<!\\)\$/g)?.length ?? 0) % 2 === 1)
      changed = ahead.replace(/\$\s*$/, "") + replacement + behind.replace(/^\s*\$/, "");
    // A question's number stands after the full stop before it, with one of its own: "…相对. 9. 由于", not "…相对9. 由于".
    if (from === to && cutFrom === cutTo && /^\d{1,2}$/.test(replacement) && /^\s*[.．、](?!\d)/.test(second.slice(b[otherTo - 1].end)) && !/[\d$]$/.test(second.slice(0, b[otherFrom].start))) {
      const gap = text.slice(cutFrom, from < a.length ? a[from].start : text.length), dollars = gap.match(/(?<!\\)\$/g)?.length ?? 0, stops = "[\\s.。．;；,，]*";
      const lead = gap.match(new RegExp(inFormula(text, cutFrom) ? `^${stops}\\$${stops}` : `^${stops}`))?.[0];
      if (lead !== undefined && dollars < 3) changed = `${text.slice(0, cutFrom)}${lead.trimEnd()} ${replacement}. ${text.slice(cutFrom + lead.length).trimStart()}`;
    }
    // A sum that comes out right is not made wrong by a sign that looks like another.
    if (/^[+\-−×÷]$/.test(mine) && /^[+\-−×÷]$/.test(theirs) && equationHolds(text, cutFrom) && equationHolds(changed, cutFrom) === false) { open.unshift(place); kept = true; continue; }
    if (wholeFormulas(changed) || !wholeFormulas(text)) text = changed; else open.unshift(place);
  }
  // Words read into a formula cannot be changed inside it. Where the other two agree throughout, the second is taken.
  if (open.length && !kept && !alike.length && wholeFormulas(second) && readingDifferences(b, c)?.length === 0) return { text: second, open: [], alike, whole: true };
  return { text, open, alike };
}

const NUMBER = /\d{1,3}(?:[ \u2009\u00a0~]|\\[,;: ]|\{,\})\d{3}(?:(?:[ \u2009\u00a0~]|\\[,;: ]|\{,\})\d{3})*(?!\d)|\d+/g;
/** The same digit five times over, which readings lose count of: "11111111". */
export const hasLongRun = (text: string): boolean => [...text.matchAll(NUMBER)].some(([number]) => /(\d)\1{4}/.test(number.replace(/\D/g, "")));

/**
 * Takes the long numbers from a reading that keeps them in threes as printed, "11 111 111": a digit too many or too few
 * shows there. The other numbers only tell which is which. Undefined where a long number has no counterpart of its own
 * between the same neighbours, or its groups are not whole.
 */
export function numbersInThrees(text: string, grouped: string): string | undefined {
  const digits = (number: string) => number.replace(/\D/g, "");
  const own = [...text.matchAll(NUMBER)], read = [...grouped.matchAll(NUMBER)], printed = read.map(([number]) => number);
  // With as many numbers in both, each is the other's; otherwise those alike show where the rest belong.
  const paired = own.length === printed.length && own.every(([number], index) => digits(number) === digits(printed[index]) || digits(number).length >= 5);
  const n = own.length, m = printed.length, width = m + 1, common = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    common[i * width + j] = digits(own[i][0]) === digits(printed[j]) ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
  const changes: { at: number; length: number; value: string }[] = [];
  for (let i = 0, j = 0; i < n || j < m;) {
    if (i < n && j < m && digits(own[i][0]) === digits(printed[j])) { i++; j++; continue; }
    const mine: RegExpMatchArray[] = [], theirs: string[] = [], firstRead = j;
    if (paired) { mine.push(own[i++]); theirs.push(printed[j++]); }
    else while ((i < n || j < m) && !(i < n && j < m && digits(own[i][0]) === digits(printed[j]))) {
      if (j >= m || i < n && common[(i + 1) * width + j] >= common[i * width + j + 1]) mine.push(own[i++]); else theirs.push(printed[j++]);
    }
    const long = (number: string) => digits(number).length >= 5;
    if (!mine.some(([number]) => long(number)) && !theirs.some(long)) continue;
    const whole = (number: string) => { const groups = number.split(/\D+/); return digits(number).length <= 4 || groups.length > 1 && groups.slice(1).every(group => group.length === 3); };
    if (mine.length === 1 && theirs.length > 1) {
      // "6 371 896 = 637 189 593 628 104" read as one number, its sign left out.
      const from = read[firstRead].index!, last = read[firstRead + theirs.length - 1], sum = grouped.slice(from, last.index! + last[0].length);
      const length = theirs.reduce((total, number) => total + digits(number).length, 0), read1 = digits(mine[0][0]).length;
      if (!/^\d+(?:\s*[+\-−=×÷]\s*\d+)+$/.test(sum.replace(NUMBER, digits)) || !theirs.every(whole) || Math.abs(length - read1) > Math.max(3, length * .2)) return undefined;
      const inFormula = ((text.slice(0, mine[0].index).match(/(?<!\\)\$/g)?.length ?? 0) - 2 * (text.slice(0, mine[0].index).match(/\$\$/g)?.length ?? 0)) % 2 !== 0 || (text.slice(0, mine[0].index).match(/\$\$/g)?.length ?? 0) % 2 !== 0;
      const value = sum.replace(NUMBER, number => digits(number)).replace(/−/g, "-").replace(/\s+/g, " ");
      changes.push({ at: mine[0].index!, length: mine[0][0].length, value: inFormula ? value.replace(/×/g, "\\times").replace(/÷/g, "\\div") : value });
      continue;
    }
    if (mine.length !== theirs.length) return undefined;
    for (const [index, number] of mine.entries()) {
      if (!long(number[0]) && !long(theirs[index])) continue;
      if (!whole(theirs[index])) return undefined;
      changes.push({ at: number.index!, length: number[0].length, value: digits(theirs[index]) });
    }
  }
  return changes.reverse().reduce((changed, { at, length, value }) => changed.slice(0, at) + value + changed.slice(at + length), text);
}

/** Whether a reading sets a number apart from the digit after it, "10. 3" or "10. $3", or runs them together as "10.3". */
export function numberSetApart(text: string, number: string, digit: string): boolean | undefined {
  const apart = new RegExp(`(?<![\\d.．])${number}\\s*[.．](?:\\s*\\$+\\s*|\\s+)${digit}`).test(text), together = new RegExp(`(?<![\\d.．])${number}[.．]${digit}`).test(text);
  return apart === together ? undefined : apart;
}
