import { readGroup } from "./read";

const ARROWS: [string, string][] = [["<=>", "\\rightleftharpoons"], ["<->", "\\leftrightarrow"], ["->", "\\rightarrow"], ["<-", "\\leftarrow"], ["=", "="]];

/** Turns what `\ce{…}` holds, such as `2H2O`, `SO4^2-` or `A ->[heat] B`, into a formula to be set upright. */
export function chemistry(source: string): string {
  let out = "", at = 0;
  /** Whether a number here is an index, which it is right after an element or a closing bracket. */
  let indexed = false;
  const text = source.trim();
  while (at < text.length) {
    const rest = text.slice(at), arrow = ARROWS.find(([sign]) => rest.startsWith(sign));
    const space = /^\s+/.exec(rest)?.[0].length ?? 0;
    if (space) {
      const next = text.slice(at + space), alone = /^([v^])(?=\s|$)/.exec(next);
      // On their own these stand for a solid that settles and a gas that escapes.
      if (alone) { out += alone[1] === "v" ? "{\\downarrow}" : "{\\uparrow}"; at += space + 1; }
      // Signs and arrows keep their own distance, so only a number before an element needs some.
      else { out += /[-+<>=]$/.test(out) || /^([+=<]|->)/.test(next) || /(rightarrow|harpoons|\})\s*$/.test(out) && !indexed ? " " : "\\ "; at += space; }
      indexed = false;
    } else if (arrow) {
      at += arrow[0].length;
      const above = readGroup(text, at, "["), below = above && text[above.end] === "[" ? readGroup(text, above.end, "[") : undefined;
      if (above && text[at] === "[" && arrow[0] === "->") { out += `\\xrightarrow[${below ? chemistry(below.body) : ""}]{${chemistry(above.body)}}`; at = (below ?? above).end; }
      else out += `${arrow[1]} `;
      indexed = false;
    } else if (rest[0] === "^" || rest[0] === "_") {
      const group = readGroup(text, at + 1, "{"), short = group ? undefined : /^.(\d*[+-]|\d+|[A-Za-z])/.exec(rest)?.[1] ?? "";
      out += `${rest[0]}{${(group?.body ?? short!).replaceAll("-", "{-}").replaceAll("+", "{+}")}}`;
      at = group ? group.end : at + 1 + short!.length;
    } else if (/\d/.test(rest[0])) {
      const digits = /^\d+/.exec(rest)![0];
      out += indexed ? `_{${digits}}` : /^\d+[A-Z([]/.test(rest) ? `${digits}\\,` : digits;
      at += digits.length;
    } else if (/[+-]/.test(rest[0]) && indexed && !/^[+-][A-Za-z0-9(]/.test(rest)) { out += `^{{${rest[0]}}}`; at++; indexed = false; }
    else if (rest[0] === "$") {
      const end = text.indexOf("$", at + 1), close = end < 0 ? text.length : end;
      out += text.slice(at + 1, close);
      at = close + 1;
    } else if (rest[0] === "{" || rest[0] === "\\") {
      const group = readGroup(text, at, "{"), length = group ? group.end - at : /^\\(?:[A-Za-z]+\s*|[\s\S]?)/.exec(rest)![0].length;
      out += group ? `{${chemistry(group.body)}}` : rest.slice(0, length);
      at += length;
      indexed = false;
    } else {
      const char = [...rest][0];
      out += char === "." || char === "*" ? "{\\cdot}" : char;
      at += char.length;
      indexed = /[A-Za-z)\]]/.test(char);
    }
  }
  return out;
}
