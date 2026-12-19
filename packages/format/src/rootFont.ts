import postcss, { type Declaration, type Root } from "postcss";
import { chalkLeeFontShorthandParts, chalkLeeResolvedFontFaces } from "./fontFamilies";

/**
 * What a document CSS's :root says of the body text. A template or ChalkLee AI may write it there, the `font`
 * shorthand included; 正文 shows it and, once a teacher picks a value of their own, takes that part of it off.
 * :root is the paper itself, whose own style sets the body text, so only an important declaration takes effect, and
 * of those the last one, a `font` shorthand included, as the cascade reads them.
 */
function parsed(css: string): Root | null {
  try { return postcss.parse(css); } catch { return null; }
}

/** The declarations of the :root rules, in the order the cascade reads them. */
function rootDeclarations(sheet: Root | null): Declaration[] {
  const declarations: Declaration[] = [];
  sheet?.walkRules(rule => {
    if (rule.selector.trim() !== ":root") return;
    rule.each(node => { if (node.type === "decl") declarations.push(node); });
  });
  return declarations;
}

/** What :root sets of font-family, font-size, line-height or color, the first three read from a `font` shorthand declared after any longhand. */
export function chalkLeeRootValue(css: string, property: "font-family" | "font-size" | "line-height" | "color"): string | null {
  let value: string | null = null;
  for (const declaration of rootDeclarations(parsed(css))) {
    if (!declaration.important) continue;
    const name = declaration.prop.toLowerCase();
    if (name === property) value = declaration.value.trim();
    else if (name === "font" && property !== "color") {
      const parts = chalkLeeFontShorthandParts(declaration.value.trim());
      if (parts) value = property === "font-size" ? parts.size : property === "line-height" ? parts.lineHeight : declaration.value.trim().slice(parts.familyStart).trim();
    }
  }
  return value;
}

/** The faces :root sets the page in, its variables read for what they hold; null when it sets none. */
export function chalkLeeRootFontFaces(css: string): string[] | null {
  const value = chalkLeeRootValue(css, "font-family");
  if (value == null) return null;
  const variables = new Map<string, string>();
  for (const declaration of rootDeclarations(parsed(css))) if (declaration.prop.startsWith("--")) variables.set(declaration.prop, declaration.value.trim());
  return chalkLeeResolvedFontFaces(value, variables);
}

const STYLE_WORD = /^(?:italic|oblique)$/i;
const WEIGHT_WORD = /^(?:bold|bolder|lighter|[1-9]00)$/i;

/** :root with each `font` shorthand written out as the longhands :root allows, so each can be taken off alone. */
function writeOutShorthands(sheet: Root) {
  for (const declaration of rootDeclarations(sheet)) {
    if (declaration.prop.toLowerCase() !== "font") continue;
    const value = declaration.value.trim(), parts = chalkLeeFontShorthandParts(value);
    if (!parts) continue;
    // Inline styles on the paper give way only to an important declaration, so each longhand stays one.
    const important = declaration.important;
    declaration.replaceWith([
      ...parts.before.filter(word => STYLE_WORD.test(word)).map(word => postcss.decl({ prop: "font-style", value: word, important })),
      ...parts.before.filter(word => WEIGHT_WORD.test(word)).map(word => postcss.decl({ prop: "font-weight", value: word, important })),
      postcss.decl({ prop: "font-size", value: parts.size, important }),
      ...(parts.lineHeight ? [postcss.decl({ prop: "line-height", value: parts.lineHeight, important })] : []),
      postcss.decl({ prop: "font-family", value: value.slice(parts.familyStart).trim(), important })
    ]);
  }
}

/** The CSS with each :root `font` shorthand written out as the longhands :root allows, so each can be taken off alone. */
export function chalkLeeRootFontLonghands(css: string): string {
  const sheet = parsed(css);
  if (!sheet || !rootDeclarations(sheet).some(declaration => declaration.prop.toLowerCase() === "font")) return css;
  writeOutShorthands(sheet);
  return sheet.toString();
}

/** The CSS without what :root says of a property, the `font` shorthand written out first so its other parts stay. */
export function chalkLeeWithoutRootProperty(css: string, property: string): string {
  const sheet = parsed(css);
  if (!sheet) return css;
  writeOutShorthands(sheet);
  const name = property.toLowerCase();
  for (const declaration of rootDeclarations(sheet)) if (declaration.prop.toLowerCase() === name) declaration.remove();
  return sheet.toString();
}
