/**
 * The find bar's regular expressions, read the same way in a ChalkLee document and a Markdown note. A letter, digit or
 * mark matches its full-width form as well, as in a plain search: 第\d+章 finds 第１章, and （ is the bracket itself,
 * never the start of a group. A match stays within one paragraph: only \n, written out, crosses a line.
 */
const ANY_SPACE = "\\t\\v\\f \\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u3000\\ufeff";
const DIGITS = "0-9０-９";
/** What \d, \w and \s stand for, as the inside of a class; the capital is anything else on the line. */
const CLASSES: Readonly<Record<string, string>> = { d: DIGITS, w: `A-Za-z${DIGITS}_Ａ-Ｚａ-ｚ＿`, s: ANY_SPACE };
const CONTROLS: Readonly<Record<string, string>> = { t: "\t", v: "\v", f: "\f", n: "\n", r: "\r" };
const WIDTH = 0xfee0;

const isHalf = (code: number) => code >= 0x21 && code <= 0x7e;
const isFull = (code: number) => isHalf(code - WIDTH);
/** The other width of a character that has one. */
const otherWidth = (code: number) => isHalf(code) ? code + WIDTH : isFull(code) ? code - WIDTH : null;
/** A character as it is written inside a class. */
const inClass = (code: number) => {
  const character = String.fromCodePoint(code);
  if (code < 0x20) return `\\x${code.toString(16).padStart(2, "0")}`;
  return /[\^$\\.*+?()[\]{}|/-]/.test(character) ? `\\${character}` : character;
};
const bothWidths = (code: number) => { const other = otherWidth(code); return inClass(code) + (other === null ? "" : inClass(other)); };
const outsideClass = (code: number) => otherWidth(code) === null ? code < 0x20 ? inClass(code) : String.fromCodePoint(code) : `[${bothWidths(code)}]`;
const notOnLine = (positive: string) => `(?:(?!${positive}).)`;

/** One character, or a set of them (\d), read at `at`; `raw` is anything else a backslash starts (\b, \1). */
type Atom = { end: number } & ({ code: number } | { set: string; not: boolean } | { raw: string });

function atomAt(source: string, at: number): Atom {
  const code = source.codePointAt(at)!;
  const end = at + String.fromCodePoint(code).length;
  if (source[at] !== "\\" || end >= source.length) return source[at] === "\\" ? { raw: "\\", end } : { code, end };
  const letter = source[end], rest = source.slice(at);
  if (CLASSES[letter.toLowerCase()]) return { set: CLASSES[letter.toLowerCase()], not: letter !== letter.toLowerCase(), end: end + 1 };
  const property = /^\\[pP]\{[^}]*\}/.exec(rest)?.[0];
  if (property) return { set: property, not: false, end: at + property.length };
  const hex = /^\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|u\{([0-9a-f]{1,6})\})/i.exec(rest);
  const point = hex ? Number.parseInt(hex[1] ?? hex[2] ?? hex[3], 16) : null;
  if (hex && point! <= 0x10ffff) return { code: point!, end: at + hex[0].length };
  if (CONTROLS[letter]) return { code: CONTROLS[letter].charCodeAt(0), end: end + 1 };
  const named = /^\\(?:k<[^>]*>|[1-9]\d*|[A-Za-z0-9])/.exec(rest)?.[0];
  if (named) return { raw: named, end: at + named.length };
  // Any mark after a backslash is the mark itself: \（ and \、 as well as \(.
  const literal = source.codePointAt(end)!;
  return { code: literal, end: end + String.fromCodePoint(literal).length };
}

/** A [...] class from its bracket on, or null where it is never closed. */
function classAt(source: string, start: number): { text: string; end: number } | null {
  let at = start + 1;
  const negated = source[at] === "^";
  if (negated) at += 1;
  let inside = "";
  const others: string[] = [];
  while (at < source.length && source[at] !== "]") {
    const first = atomAt(source, at);
    at = first.end;
    if ("set" in first) { if (first.not) others.push(notOnLine(`[${first.set}]`)); else inside += first.set; continue; }
    if ("raw" in first) { inside += first.raw; continue; }
    const last = source[at] === "-" && at + 1 < source.length && source[at + 1] !== "]" ? atomAt(source, at + 1) : null;
    if (!last || !("code" in last)) { inside += bothWidths(first.code); continue; }
    at = last.end;
    inside += `${inClass(first.code)}-${inClass(last.code)}`;
    const from = otherWidth(first.code), to = otherWidth(last.code);
    if (from !== null && to !== null && from <= to) inside += `${inClass(from)}-${inClass(to)}`;
  }
  if (at >= source.length) return null;
  const choices = [...inside || !others.length ? [`[${inside}]`] : [], ...others];
  const text = choices.length > 1 ? `(?:${choices.join("|")})` : choices[0];
  return { text: negated ? notOnLine(text) : text, end: at + 1 };
}

/** The teacher's expression written out for `RegExp` with the flags below, or null where it is not a whole one yet. */
export function findPatternSource(source: string): string | null {
  let pattern = "", at = 0;
  while (at < source.length) {
    const character = source[at], rest = source.slice(at);
    if (character === "[") {
      const found = classAt(source, at);
      if (!found) return null;
      pattern += found.text;
      at = found.end;
      continue;
    }
    const group = /^\((?:\?(?:[:=!]|<[=!]|<[^>]*>))?/.exec(rest)?.[0];
    const operator = group ?? /^(?:[.*+?)|^$]|\{\d+(?:,\d*)?\})/.exec(rest)?.[0];
    if (operator) { pattern += operator; at += operator.length; continue; }
    const atom = atomAt(source, at);
    pattern += "raw" in atom ? atom.raw : "set" in atom ? atom.not ? notOnLine(`[${atom.set}]`) : `[${atom.set}]` : outsideClass(atom.code);
    at = atom.end;
  }
  try { new RegExp(pattern, "u"); } catch { return null; }
  return pattern;
}

/** Finds the expression in one paragraph's text, with where each of its groups is; null where it cannot be read. */
export function findPattern(source: string): RegExp | null {
  const pattern = findPatternSource(source);
  return pattern === null ? null : new RegExp(pattern, "dgiu");
}

/**
 * What a match is replaced by, in order: words, or the number of the group whose content goes there, 0 for the whole
 * match. $1 is the first group, $& the match and $$ a dollar sign; anything else is written as it is.
 */
export function findReplacementParts(replacement: string, groups: number): Array<string | number> {
  const parts: Array<string | number> = [];
  const add = (text: string) => {
    if (typeof parts.at(-1) === "string") parts[parts.length - 1] += text;
    else if (text) parts.push(text);
  };
  let at = 0;
  for (const found of replacement.matchAll(/\$(?:([$&])|(\d+))/g)) {
    add(replacement.slice(at, found.index));
    at = found.index + found[0].length;
    if (found[1] === "$") add("$");
    else if (found[1]) parts.push(0);
    else {
      // $12 is the twelfth group, or the first one and a 2 where there are fewer.
      let length = found[2].length;
      while (length > 0 && !(Number(found[2].slice(0, length)) >= 1 && Number(found[2].slice(0, length)) <= groups)) length -= 1;
      if (length) { parts.push(Number(found[2].slice(0, length))); add(found[2].slice(length)); } else add(found[0]);
    }
  }
  add(replacement.slice(at));
  return parts;
}
