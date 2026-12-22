import { fontSwitch, type Font } from "./label";
import { readCommand, readGroup, skipSpace } from "./read";
import { FUNCTION_NAMES, SYMBOLS } from "./symbols";

const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ", LOWERED = "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₙ", PLAIN = "0123456789+-=()n";
const HAN = /[⺀-鿿豈-﫿︰-﹏！-｠￠-￦①-⓿]|[\u{20000}-\u{2ffff}]/u;
const FONT: Font = { size: 10, bold: false, italic: false, han: "song", color: [0, 0, 0] };
/** Commands that say how what follows them looks, and nothing about what it says. */
const isSwitch = (name: string) => fontSwitch(name, FONT, 10) !== undefined || ["selectfont", "centering", "rmfamily", "normalfont", "displaystyle", "textstyle"].includes(name);
const SPACES = new Set(["quad", "qquad", "enspace", ",", "thinspace", ":", ">", ";", " "]);

/** Raised or lowered as characters where there are such, and as `^` or `_` otherwise. */
function script(mark: "^" | "_", body: string): string {
  if (mark === "^" && (body === "°" || body === "∘")) return "°";
  if (mark === "^" && /^′+$/.test(body)) return body;
  const all = mark === "^" ? RAISED : LOWERED, chars = [...body.replaceAll("−", "-")].map(char => all[PLAIN.indexOf(char)] ?? "");
  return body && chars.every(Boolean) ? chars.join("") : `${mark}${[...body].length > 1 && !/^[A-Za-z0-9]+$/.test(body) ? `(${body})` : body}`;
}

/** What a label says as a teacher would type it: `$A_1$` as A₁ and `$\sqrt{3}$` as √3. Lines are apart where it breaks. */
export function labelWords(source: string): string {
  const read = (text: string): string => {
    let out = "", at = 0;
    const argument = () => {
      const group = readGroup(text, at, "{");
      if (group) { at = group.end; return read(group.body); }
      at = skipSpace(text, at);
      const command = readCommand(text, at), end = command ? command.end : at + 1, token = text.slice(at, end);
      at = end;
      return read(token);
    };
    while (at < text.length) {
      const c = text[at];
      if (c === "$") { at++; continue; }
      if (c === "~") { out += " "; at++; continue; }
      if (c === "}") { at++; continue; }
      if (c === "{") { const group = readGroup(text, at, "{")!; out += read(group.body); at = group.end; continue; }
      if (c === "^" || c === "_") { at++; out += script(c, argument()); continue; }
      if (c !== "\\") { out += c === "'" ? "′" : c; at++; continue; }
      const { name, end } = readCommand(text, at)!;
      at = /^[A-Za-z]/.test(name) ? skipSpace(text, end) : end;
      if (name === "\\" || name === "newline" || name === "par") { out += "\n"; at = readGroup(text, at, "[")?.end ?? at; }
      else if (SPACES.has(name)) out += " ";
      else if (name === "!" || name === "left" || name === "right" || isSwitch(name)) continue;
      else if (name === "fontsize" || name === "color") { argument(); if (name === "fontsize") argument(); }
      else if (name === "textcolor") { argument(); out += argument(); }
      else if (name === "textcircled") { const body = argument(), n = Number(body); out += n >= 1 && n <= 20 ? String.fromCharCode(0x245f + n) : body; }
      else if (name === "circ") out += "°";
      else if (name === "prime") out += "′";
      else if (name === "frac" || name === "dfrac" || name === "tfrac") { const [top, bottom] = [argument(), argument()].map(part => /^[\w√.]+$/.test(part) ? part : `(${part})`); out += `${top}/${bottom}`; }
      else if (name === "sqrt") { readGroup(text, at, "["); const body = argument(); out += /^(?:\d+|[A-Za-z])$/.test(body) ? `√${body}` : `√(${body})`; }
      else if (SYMBOLS.has(name)) out += SYMBOLS.get(name)!.char;
      else if (FUNCTION_NAMES.has(name)) out += `${name}${/^[A-Za-z\d\\α-ω]/.test(text.slice(at)) ? " " : ""}`;
      else if (!/^[A-Za-z]/.test(name)) out += name;
    }
    return out;
  };
  return read(source).split("\n").map(line => line.replace(/\s+/g, " ").trim()).join("\n").trim();
}

/** How the labels of a drawing are written, for new ones to look the same. */
export interface LabelHabits { upright: boolean; chemical: boolean }

/** A letter that names something, such as A, x or A₁, or a few that name a line or a shape. */
const NAME = /^(?:[A-Za-z]|[A-Z]{2,4})(?:[′'\d₀-₉]|_\w)*$/;
const UNIT = "(?:[kcdmμµn]?m[²³]?|[kmμµ]?g|m?s|min|h|[kM]?N|[kM]?Pa|[kM]?J|[kM]?W|[kMGm]?Hz|[mkμµ]?A|[mk]?V|[kM]?Ω|m?L|m?mol|K|℃|°C|T|C|eV|rad)";
const UNITS = `${UNIT}(?:[/·⋅]${UNIT}(?:⁻[¹²³])?)*`;
/** An amount with its unit, or a unit no letter could be meant by. */
const QUANTITY = new RegExp(`^(?:[-−]?\\d[\\d.,\\s~～×-]*${UNITS}|cm|mm|km|kg|min|k?m/(?:s|h|min)|(?:k?g|mol)/(?:L|m³)|N/(?:m|kg|C)|J/(?:mol|kg))$`);
/** What an axis shows and its unit, such as t/s or v/(m/s). */
const AXIS = new RegExp(`^([A-Za-z][\\d₀-₉]*)/(\\(?)(${UNITS}(?:⁻[¹²³])?)(\\)?)$`);
const COMPOUND = /^\d*(?:(?:[A-Z][a-z]?|\((?:[A-Z][a-z]?\d*)+\))\d*)+(?:[\d⁰-⁹]*[+\-⁺⁻])?$/;
const ELEMENTS = new Set("H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Ti Cr Mn Fe Co Ni Cu Zn Br Ag Sn I Ba Pt Au Hg Pb".split(" "));
const SIGNS = /[=<>≤≥≠≈±×÷√∠△⊥∥∞^_²³¹⁰⁴-⁹⁺⁻ⁿ₀-₉ₙα-ωΑ-Ωϕ]|[A-Za-z0-9)][+\-−*]|^[+\-−](?:\d|$)|^\d+[a-z]$/;
const FUNCTION = /(?<![A-Za-z])(sin|cos|tan|ln|lg|log)(?=[a-zA-Z\d(α-ω]|\s+\S)/g;

export function labelHabits(labels: readonly string[]): LabelHabits {
  const names = labels.filter(label => NAME.test(labelWords(label)));
  return { upright: names.filter(label => !label.includes("$")).length > names.length / 2, chemical: labels.some(label => /\\ce(?![A-Za-z])/.test(label)) };
}

/** Whether this is a substance of several elements with numbers, as H2O is and AB1 is not. */
function compound(text: string): boolean {
  const elements = text.match(/[A-Z][a-z]?/g) ?? [];
  return COMPOUND.test(text) && /[A-Za-z)]\d/.test(text) && elements.length > 1 && elements.every(name => ELEMENTS.has(name));
}

/** Whether words that are neither names nor units are among the letters, which a formula would run together. */
const wordy = (text: string) => (text.match(/[A-Za-z]{2,}/g) ?? []).some(word => !FUNCTION_NAMES.has(word) && !/^[A-Z]{2,4}$/.test(word) && !/^[a-z]{2}$/.test(word));

function formula(text: string, stacked: boolean): string {
  let out = text.replace(/[\\{}]/g, "").replace(/[%#&$]/g, "\\$&").replaceAll("′", "'").replaceAll("−", "-");
  out = out.replace(/([_^])(?:\(([^()]*)\)|([A-Za-z]+|\d+))/g, (_, mark: string, inside?: string, short?: string) => `${mark}{${inside ?? short}}`);
  // A number right after a letter is its index.
  out = out.replace(/([A-Za-z]'*)(\d+)/g, (whole, letter: string, digits: string, at: number) => out.lastIndexOf("{", at) > out.lastIndexOf("}", at) ? whole : `${letter}_{${digits}}`);
  out = out.replace(/√(?:\(([^()]*)\)|(\d+|[A-Za-z]))/g, (_, inside?: string, short?: string) => `\\sqrt{${inside ?? short}}`);
  if (stacked) out = out.replace(/(\((?:[^()]*)\)|(?:\\sqrt\{[^{}]*\}|[\w.])+)\/(\((?:[^()]*)\)|(?:\\sqrt\{[^{}]*\}|[\w.])+)/g, (_, top: string, bottom: string) =>
    `\\frac{${[top, bottom].map(part => part.replace(/^\(([\s\S]*)\)$/, "$1")).join("}{")}}`);
  return out.replace(/[A-Za-z]{2,}/g, (word, at: number) => FUNCTION_NAMES.has(word) && out[at - 1] !== "\\" ? `\\${word}${out[at + word.length] === " " ? "" : " "}` : word);
}

/** The commands around a label that say how it looks, and what is inside them. */
function wrapped(source: string): { before: string; inside: string; after: string } {
  let before = "", inside = source.trim(), after = "";
  for (;;) {
    const command = readCommand(inside, 0);
    if (!command) return { before, inside, after };
    let at = command.end;
    if (isSwitch(command.name)) { before += inside.slice(0, at = skipSpace(inside, at)); inside = inside.slice(at); continue; }
    if (command.name === "fontsize") for (let i = 0; i < 2; i++) at = readGroup(inside, at, "{")?.end ?? at;
    else if (command.name === "textcolor") at = readGroup(inside, at, "{")?.end ?? at;
    if (command.name === "fontsize") { before += inside.slice(0, at = skipSpace(inside, at)); inside = inside.slice(at); continue; }
    const group = /^(?:textbf|textit|emph|textsf|textrm|text|mbox|underline|textcolor)$/.test(command.name) ? readGroup(inside, at, "{") : undefined;
    if (!group || group.end !== inside.length) return { before, inside, after };
    before += `${inside.slice(0, at)}{`;
    after = `}${after}`;
    inside = group.body.trim();
  }
}

/**
 * A label that says what a teacher typed, written as TikZ has it. Letters are set as the drawing sets them; `like` is the
 * label it takes the place of, whose size and kind it keeps.
 */
export function labelSource(words: string, habits: LabelHabits, like = ""): string {
  const { before, inside, after } = wrapped(like), old = inside.split(/(\\\\(?:\[[^\]]*\])?)/);
  const lines = words.replace(/\r\n?/g, "\n").trim().split("\n").map((line, i) => {
    const text = line.trim(), was = (old[2 * i] ?? "").trim();
    // What was not changed stays as it was written.
    return was && labelWords(was) === text ? was : lineSource(text, habits, was);
  });
  // A command such as \large ends where the letters do.
  const apart = /\\[A-Za-z]+$/.test(before) && /^[A-Za-z]/.test(lines[0]) ? " " : "";
  return before + apart + lines.map((line, i) => i ? `${old[2 * i - 1] ?? "\\\\"}${line}` : line).join("") + after;
}

function lineSource(line: string, habits: LabelHabits, was: string): string {
  const kind = /^\\ce(?![A-Za-z])/.test(was) ? "chemical" : /^\$\\mathrm\{[^{}]*\}\$$/.test(was) ? "roman" : /^\$[^$]*\$$/.test(was) ? "formula" : was ? "plain" : null;
  const plain = (text: string) => text.replaceAll("\\", "").replace(/[%#&${}_]/g, "\\$&").replaceAll("−", "$-$");
  if (HAN.test(line) || !line) return plain(line);
  const text = line.replace(FUNCTION, "$1 ").replace(/\s+/g, " "), bare = [...text].map(char => LOWERED.includes(char) ? PLAIN[LOWERED.indexOf(char)] : char).join("");
  if ((kind === "chemical" || habits.chemical && kind === null) && COMPOUND.test(bare)) return `\\ce{${bare.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/g, raised => `^{${[...raised].map(char => PLAIN[RAISED.indexOf(char)]).join("")}}`)}}`;
  if (kind !== "formula" && compound(bare)) return bare.replace(/([A-Za-z)])(\d+)/g, (_, letter: string, digits: string) => letter + [...digits].map(digit => LOWERED[Number(digit)]).join(""));
  if (QUANTITY.test(text) && kind !== "formula") return plain(text);
  const axis = AXIS.exec(text);
  if (axis) return `$${formula(axis[1], false)}/${axis[2]}\\mathrm{${formula(axis[3], false)}}${axis[4]}$`;
  if (kind !== "formula" && wordy(text)) return plain(line);
  if (kind === "roman" && !SIGNS.test(text)) return `$\\mathrm{${formula(text, false)}}$`;
  if (kind === "formula" || SIGNS.test(text) || line.search(FUNCTION) >= 0 || NAME.test(text) && kind === null && !habits.upright) return `$${formula(text, was.includes("frac"))}$`;
  return plain(line);
}
