import { CHALKLEE_SCHEMA_VERSION, chalkLeeDesignWithoutVariables, chalkLeeDesignHeadingLevelRules, chalkLeeDesignNumberRules, chalkLeeDesignTableRules, chalkLeeSchemaErrors, validateChalkLeeDesign } from "@chalklee/format";
import { partStyleGroup, samePartStyle, type PartStyle } from "../../shared/document/savedPartStyle";
import { CHALKLEE_SOLUTION_PRESETS } from "../../shared/document/solutionPresets";
import { LocalStyleLibrary } from "./boxStyles";

function only(value: object | undefined, keys: string[]) {
  return value === undefined || (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key)));
}

/** Reuse the file format's checks for every field that can be copied into a document. */
export function validPart(style: PartStyle): boolean {
  if (!style || typeof style.for !== "string" || typeof style.css !== "string") return false;
  const { for: target, css, category, colours, preset, ...look } = style;
  if (target === "headings") return only(style, ["for", "css", "levels"]) && css === "" && Array.isArray(style.levels) &&
    style.levels.length === 6 && style.levels.every((item, index) => item?.for === `h${index + 1}` && validPart(item));
  const paragraph = /^role\.(subtitle|byline|lead|key|note|quote)$/.test(target);
  const heading = /^h[1-6]$/.test(target), number = /^number\.([1-9]|1\d|20)$/.test(target);
  if (!heading && !paragraph && !number && !["solutions", "tables", "subNumbers"].includes(target)) return false;
  if (colours !== undefined && (!heading || typeof colours !== "string" || !/^(?:--design-(?:primary|secondary|soft):\s*#[\da-f]{6};\s*){1,3}$/i.test(colours))) return false;
  if (target === "solutions" && !css) {
    if (!CHALKLEE_SOLUTION_PRESETS.some(item => item.id === preset)) return false;
  } else if (preset !== undefined) return false;
  if (!only(category, number ? ["numberStyle", "brackets", "words"] : target === "solutions" ? ["solutionFill", "solutionSpacePt"] : [])) return false;
  if (!only(look, heading || paragraph ? ["look"] : number ? ["numbering", "questionNumbering"] : target === "tables" ? ["tableStyle"] : target === "subNumbers" ? ["questionNumbering"] : [])) return false;
  if (!only(look.numbering, ["numberLook", "color", "labelColor"]) ||
    !only(look.questionNumbering, target === "subNumbers" ? ["subLook", "subColor", "subStyle", "subFontWeight"] : target === "number.1" ? ["style", "color", "frame", "fontWeight"] : [])) return false;
  const time = "2026-01-01T00:00:00Z";
  if (chalkLeeSchemaErrors({
    schemaVersion: CHALKLEE_SCHEMA_VERSION, id: "style", metadata: { title: "样式", createdAt: time, updatedAt: time }, content: { type: "doc", content: [] },
    appearance: { designedLooks: [{ for: paragraph ? "h1" : target, css, ...look }], styles: { version: 1, paragraphs: {}, categories: { "1": { ...category, ...look.numbering } } } }
  }).length) return false;
  if (!css) return true;
  if (paragraph) return false;
  validateChalkLeeDesign(css);
  if (heading) return chalkLeeDesignHeadingLevelRules(css, Number(target[1])).replace(/^(@\w+ \w+) (.*)$/gm, "$1 { $2 }") === css;
  if (target === "tables") return chalkLeeDesignTableRules(css).own === css;
  if (target === "solutions") {
    // Root declarations can only change solution variables. Other rules must name the answer or analysis region.
    const rest = chalkLeeDesignWithoutVariables(css, "--design-solution-");
    return !css.includes("/*") && rest.split("}").every(rule => !rule.trim() ||
      rule.split("{")[0].split(",").every(selector => /data-chalklee-region=["'](?:answer|analysis)["']/.test(selector)));
  }
  return chalkLeeDesignNumberRules(css, target === "subNumbers" ? target : Number(target.slice(7))).own === css;
}

export class PartStyleLibrary extends LocalStyleLibrary<PartStyle> {
  constructor(file: string) {
    super(file, style => {
      try { if (validPart(style)) return null; } catch { /* An invalid design must not reach the renderer. */ }
      return "样式内容不完整或不正确。";
    }, partStyleGroup, samePartStyle);
  }
}
