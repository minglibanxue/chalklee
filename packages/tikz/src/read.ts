import { TikzError } from "./error";

/** Blanks out comments, keeping every line where it is so errors can name it. */
export function stripComments(source: string): string {
  return source.replace(/\r\n?/g, "\n").replace(/(\\[\s\S])|%[^\n]*/g, (_, escaped?: string) => escaped ?? "");
}

export function skipSpace(text: string, at: number): number {
  while (at < text.length && /\s/.test(text[at])) at++;
  return at;
}

const CLOSING: Record<string, string> = { "{": "}", "[": "]", "(": ")" };

/**
 * The end of the group opening at `at`, just past its closing bracket. Braces protect everything inside them,
 * as they do in TeX, so `[-{Latex[length=2mm]}]` and `({sin(30)},1)` read as one group each.
 */
export function groupEnd(text: string, at: number): number {
  const open = text[at], close = CLOSING[open];
  let depth = 0, braces = 0;
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") { i++; continue; }
    if (open !== "{" && c === "{") braces++;
    else if (open !== "{" && c === "}") { if (--braces < 0) break; }
    else if (braces) continue;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return i + 1;
  }
  throw new TikzError(`“${open}”没有对应的“${close}”。`);
}

export interface Group { body: string; end: number }

/** The group at `at` after any space, or nothing when something else is there. */
export function readGroup(text: string, at: number, open: "{" | "[" | "("): Group | undefined {
  const start = skipSpace(text, at);
  if (text[start] !== open) return undefined;
  const end = groupEnd(text, start);
  return { body: text.slice(start + 1, end - 1), end };
}

export function readCommand(text: string, at: number): { name: string; end: number } | undefined {
  if (text[at] !== "\\") return undefined;
  const name = /^[A-Za-z]+/.exec(text.slice(at + 1, at + 65))?.[0] ?? text[at + 1] ?? "";
  return { name, end: at + 1 + name.length };
}

/** Splits at `separator` outside every brace, and outside brackets and parentheses too when `nested`. */
export function splitTop(text: string, separator: string, nested = false): string[] {
  const parts: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") { i++; continue; }
    if (c === "{" || nested && (c === "[" || c === "(")) depth++;
    else if (c === "}" || nested && (c === "]" || c === ")")) depth--;
    else if (!depth && text.startsWith(separator, i)) { parts.push(text.slice(from, i)); from = i + separator.length; i = from - 1; }
  }
  parts.push(text.slice(from));
  return parts;
}

/** Removes braces that enclose the whole text, however many there are. */
export function unbrace(text: string): string {
  let value = text.trim();
  while (value[0] === "{" && groupEnd(value, 0) === value.length) value = value.slice(1, -1).trim();
  return value;
}

export interface Option { key: string; value?: string }

export function parseOptions(text: string): Option[] {
  return splitTop(text, ",").map(part => part.trim()).filter(Boolean).map(part => {
    const [key, ...rest] = splitTop(part, "=");
    return rest.length ? { key: key.trim().replace(/\s+/g, " "), value: unbrace(rest.join("=")) } : { key: part.replace(/\s+/g, " ") };
  });
}
