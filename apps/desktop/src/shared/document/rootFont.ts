import { chalkLeeFontShorthandParts, chalkLeeResolvedFontFaces } from "@chalklee/format";

/**
 * What a document CSS's :root says of the body text. A template or ChalkLee AI may write it there, the `font`
 * shorthand included; 正文 shows it and, once a teacher picks a value of their own, takes that part of it off.
 */
const ROOT_RULE = /:root\s*\{([^}]*)\}/g;
const declaration = (property: string) => new RegExp(`(^|;)\\s*${property}\\s*:[^;]*`, "gi");
const valueOf = (match: string) => match.replace(/^;?\s*[\w-]+\s*:/, "").replace(/!important/i, "").trim();

/** The last value :root gives a property, as written. */
function rootDeclared(css: string, property: string): string | null {
  let value: string | null = null;
  for (const [, body] of css.matchAll(ROOT_RULE)) for (const match of body.matchAll(declaration(property))) value = valueOf(match[0]);
  return value;
}

/** What :root sets of font-family, font-size or line-height, read from a `font` shorthand where it has no longhand. */
export function chalkLeeRootValue(css: string, property: "font-family" | "font-size" | "line-height"): string | null {
  const own = rootDeclared(css, property);
  if (own != null) return own;
  const shorthand = rootDeclared(css, "font");
  const parts = shorthand == null ? null : chalkLeeFontShorthandParts(shorthand);
  if (!shorthand || !parts) return null;
  return property === "font-size" ? parts.size : property === "line-height" ? parts.lineHeight : shorthand.slice(parts.familyStart).trim();
}

/** The faces :root sets the page in, its variables read for what they hold; null when it sets none. */
export function chalkLeeRootFontFaces(css: string): string[] | null {
  const value = chalkLeeRootValue(css, "font-family");
  if (value == null) return null;
  const variables = new Map<string, string>();
  for (const [, body] of css.matchAll(ROOT_RULE)) for (const match of body.matchAll(/(?:^|;)\s*(--[\w-]+)\s*:([^;]*)/g)) variables.set(match[1], match[2].trim());
  return chalkLeeResolvedFontFaces(value, variables);
}

const STYLE_WORD = /^(?:italic|oblique)$/i;
const WEIGHT_WORD = /^(?:bold|bolder|lighter|[1-9]00)$/i;

/** The CSS with each :root `font` shorthand written out as the longhands :root allows, so each can be taken off alone. */
export function chalkLeeRootFontLonghands(css: string): string {
  return css.replace(ROOT_RULE, (rule, body: string) => {
    if (rootDeclared(`:root {${body}}`, "font") == null) return rule;
    return `:root {${body.replace(declaration("font"), (match: string, start: string) => {
      const value = valueOf(match), parts = chalkLeeFontShorthandParts(value);
      if (!parts) return match;
      // Inline styles on the paper give way only to an important declaration, so each longhand stays one.
      const important = /!important/i.test(match) ? " !important" : "";
      const longhands = [
        ...parts.before.filter(word => STYLE_WORD.test(word)).map(word => `font-style: ${word}`),
        ...parts.before.filter(word => WEIGHT_WORD.test(word)).map(word => `font-weight: ${word}`),
        `font-size: ${parts.size}`,
        ...(parts.lineHeight ? [`line-height: ${parts.lineHeight}`] : []),
        `font-family: ${value.slice(parts.familyStart).trim()}`
      ];
      return `${start} ${longhands.map(longhand => longhand + important).join("; ")}`;
    })}}`;
  });
}

/** The CSS without what :root says of a property, the `font` shorthand written out first so its other parts stay. */
export function chalkLeeWithoutRootProperty(css: string, property: string): string {
  return chalkLeeRootFontLonghands(css).replace(ROOT_RULE, (_rule, body: string) =>
    `:root {${body.replace(declaration(property), "$1").replace(/^\s*;/, "").replace(/;\s*;/g, ";")}}`);
}
