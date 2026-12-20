import postcss, { type Declaration } from "postcss";
import selectorParser from "postcss-selector-parser";
import { chalkLeeCssVariables, type ChalkLeeCssVariables } from "./fontFamilies";

const SIDES = ["top", "right", "bottom", "left"] as const;
const flat = (value: string) => value.replace(/\s+/g, " ").replace(/\s*>\s*/g, " > ").trim();

/**
 * A value with the sheet's own variables filled in, or their fallbacks. One it never declares and gives no fallback
 * stays, and so do the paper's own (`--chalklee-…`), which only the paper knows.
 */
export function chalkLeeCssValue(value: string, variables: ChalkLeeCssVariables, depth = 0): string {
  const at = value.search(/var\(/i);
  if (at < 0 || depth > 12) return value;
  let end = at + 4, open = 1, comma = -1;
  for (; end < value.length && open; end++) {
    if (value[end] === "(") open++;
    else if (value[end] === ")") open--;
    else if (value[end] === "," && open === 1 && comma < 0) comma = end;
  }
  if (open) return value;
  const name = value.slice(at + 4, comma < 0 ? end - 1 : comma).trim(), fallback = comma < 0 ? null : value.slice(comma + 1, end - 1).trim();
  const filled = variables.get(name) ?? (name.startsWith("--chalklee-") ? null : fallback);
  const rest = chalkLeeCssValue(value.slice(end), variables, depth + 1);
  return value.slice(0, at) + (filled === null ? value.slice(at, end) : chalkLeeCssValue(filled, variables, depth + 1)) + rest;
}

/** The words of a value, a function's arguments kept together. */
const words = (value: string) => value.match(/(?:[^\s(]+\([^)]*\)|[^\s(]+)+/g) ?? [];

/**
 * What a document's or a box style's CSS declares for an element, for a reader with no page to draw it on, such as
 * Word export. `selectors` are the ways the element is written, as `h2` or `h2 > .chalklee-heading-text`; a rule that
 * says more than that is for some of them only and is left out. Later declarations win, `!important` ones first;
 * margins, paddings and borders are told side by side, and variables are filled in.
 */
export function chalkLeeCssDeclarations(css: string | undefined, selectors: readonly string[]): Map<string, string> {
  const found = new Map<string, { value: string; important: boolean }>();
  if (!css?.trim()) return new Map();
  let sheet;
  try { sheet = postcss.parse(css); } catch { return new Map(); }
  const variables = chalkLeeCssVariables(sheet), wanted = new Set(selectors.map(flat));
  const set = (property: string, value: string, important: boolean) => {
    const before = found.get(property);
    if (before?.important && !important) return;
    found.delete(property);
    found.set(property, { value, important });
  };
  const declare = (node: Declaration) => {
    const property = node.prop.toLowerCase(), important = Boolean(node.important), value = chalkLeeCssValue(node.value, variables).trim();
    if (property === "margin" || property === "padding") {
      const [top, right = top, bottom = top, left = right] = words(value);
      for (const [index, side] of SIDES.entries()) set(`${property}-${side}`, [top, right, bottom, left][index] ?? "0", important);
    } else if (property === "border") for (const side of SIDES) set(`border-${side}`, value, important);
    else if (property === "background" || property === "background-color") set("background", value, important);
    else set(property, value, important);
  };
  sheet.walkRules(rule => {
    if (rule.parent?.type === "atrule" && /^screen$/i.test((rule.parent as { params?: string }).params?.trim() ?? "")) return;
    if (!rule.selectors.some(selector => wanted.has(flat(selector)))) return;
    rule.each(node => { if (node.type === "decl") declare(node); });
  });
  return new Map([...found].map(([property, { value }]) => [property, value]));
}

const PLACING = /^(text-align|display|width|justify-(content|self|items)|margin(-left|-right|-inline(-start|-end)?)?)$/i;
/** What the lines of a paper take their alignment from, as opposed to headings, tables, options and decorations. */
const LINES = new Set(["data-node-id", "data-chalklee-question", "data-chalklee-question-group", "data-chalklee-region", "data-chalklee-box"]);

/**
 * Whether the CSS may decide where pictures stand across their line: rules that place pictures, and rules that align
 * the lines they stand in. Pictures with no alignment of their own follow it.
 */
export function chalkLeeCssPlacesPictures(css: string | undefined): boolean {
  if (!css || !/data-chalklee-image|text-align/i.test(css)) return false;
  let places = false;
  try {
    postcss.parse(css).walkRules(rule => {
      let pictures = false, lines = false;
      selectorParser(root => root.each(selector => {
        if (selector.nodes.some(node => node.type === "pseudo" && node.value.startsWith("::"))) return;
        if (/\[data-chalklee-image\]/.test(String(selector))) { pictures = true; return; }
        const last = selector.nodes.slice(selector.nodes.findLastIndex(node => node.type === "combinator") + 1);
        const heading = last.some(node => node.type === "tag" && !/^(p|div|section|article|body)$/i.test(node.value));
        if (!heading && last.some(node => node.type === "tag" || node.type === "universal" || node.type === "attribute" && LINES.has(node.attribute) || node.type === "pseudo" && node.value === ":root")) lines = true;
      })).processSync(rule.selector);
      if (pictures || lines) rule.each(node => { if (node.type === "decl" && (pictures ? PLACING : /^text-align$/i).test(node.prop)) places = true; });
      return places ? false : undefined;
    });
  } catch { return false; }
  return places;
}
