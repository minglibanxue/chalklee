import { chalkLeeSvgIssues } from "./graphic";
import type { ChalkLeeSvgLabel } from "./types";

export type ChalkLeeSvgMathBox = { size: number; width: number; above: number; below: number; color: string };
/** Offsets in the original XML. The element is the index among text nodes, or among groups for a formula. */
export type ChalkLeeSvgTextRun = { from: number; to: number; text: string; element: number; math?: ChalkLeeSvgMathBox };

export function chalkLeeSvgLabelValue(label: ChalkLeeSvgLabel): string {
  return typeof label === "string" ? label : label.latex;
}

export function isChalkLeeSvgText(value: unknown): value is ChalkLeeSvgLabel[] {
  return Array.isArray(value) && value.length > 0 && value.every(item => typeof item === "string" ||
    item && typeof item === "object" && typeof item.latex === "string" && Object.keys(item).length === 1);
}

export function sameSvgLabelKinds(a: readonly ChalkLeeSvgLabel[], b: readonly ChalkLeeSvgLabel[]): boolean {
  return a.length === b.length && a.every((item, index) => typeof item === typeof b[index]);
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s: string) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, (entity, name: string) => {
  if (name[0] !== "#") return entities[name];
  const code = name[1] === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : entity;
});

const escape = (s: string) => s.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function formula(tag: string, element: number, from: number): ChalkLeeSvgTextRun | undefined {
  const match = /^<g data-chalklee-math="([^"]+)" data-chalklee-box="([-\d+.eE ]+) (#[\da-fA-F]{6}(?:[\da-fA-F]{2})?)">$/.exec(tag);
  if (!match) return;
  const values = match[2].trim().split(/\s+/).map(Number);
  if (values.length !== 4 || !values.every(v => Number.isFinite(v) && Math.abs(v) <= 1e9)) return;
  const [size, width, above, below] = values;
  if (size <= 0 || width < 0 || above + below < 0) return;
  return { from, to: from, text: unescape(match[1]), element, math: { size, width, above, below, color: match[3] } };
}

/**
 * Static drawings with directly positioned text or spans. Work on the source string so Node, the
 * editor and print agree on run indices. Never put a drawing's markup in the editor DOM. The nth
 * <text> also identifies the label's position, even if some earlier text was in a definition.
 */
export function chalkLeeSvgTextRuns(svg: string): ChalkLeeSvgTextRun[] {
  if (!(svg.includes("<text") || svg.includes("data-chalklee-math=")) ||
    /<[!?]|<(?:style|animate\w*|set)\b/.test(svg) || chalkLeeSvgIssues(svg).length) return [];
  const result: ChalkLeeSvgTextRun[] = [];
  const tags: string[] = [];
  let cursor = 0, element = -1, group = -1, definitions = 0;
  let equation: { run: ChalkLeeSvgTextRun; depth: number } | undefined;
  const definition = /^(?:defs|mask|clipPath|pattern|symbol|marker)$/;
  const tag = /<\/?([\w:.-]+)(?:[^>"'<]|"[^"]*"|'[^']*')*>/y;
  while (cursor < svg.length) {
    const at = svg.indexOf("<", cursor);
    if (at < 0) break;
    const parent = tags.at(-1);
    if (!definitions && !equation && at > cursor && (parent === "text" || parent === "tspan")) {
      const text = unescape(svg.slice(cursor, at));
      if (text.trim()) result.push({ from: cursor, to: at, text, element });
    }
    tag.lastIndex = at;
    const match = tag.exec(svg);
    if (!match) return [];
    const name = match[1];
    if (svg[at + 1] === "/") {
      if (tags.pop() !== name) return [];
      if (definition.test(name)) definitions--;
      if (equation && tags.length === equation.depth) {
        result.push({ ...equation.run, to: tag.lastIndex });
        equation = undefined;
      }
    } else {
      if (name === "text") element++;
      if (name === "g") {
        group++;
        if (!definitions && !equation && match[0].startsWith("<g data-chalklee-math=")) {
          const run = formula(match[0], group, at);
          if (run) equation = { run, depth: tags.length };
        }
      }
      if (name === "tspan" && parent !== "text" && parent !== "tspan") return [];
      if (!match[0].endsWith("/>")) {
        if (definition.test(name)) definitions++;
        tags.push(name);
      }
    }
    cursor = tag.lastIndex;
  }
  return tags.length ? [] : result;
}

export function chalkLeeSvgText(svg: string): ChalkLeeSvgLabel[] {
  return chalkLeeSvgTextRuns(svg).map(run => run.math ? { latex: run.text } : run.text);
}

/** Apply edits at the original offsets. Only a trusted typesetter can supply markup, never a document label. */
export function chalkLeeSvgWithText(svg: string, labels: readonly ChalkLeeSvgLabel[],
  typeset?: (latex: string, box: ChalkLeeSvgMathBox) => string | undefined): string {
  const runs = chalkLeeSvgTextRuns(svg);
  if (!isChalkLeeSvgText(labels) || labels.length !== runs.length ||
    runs.some((run, i) => !!run.math !== (typeof labels[i] === "object"))) throw new Error("图中文字与原图不匹配，请核对图片。");
  let cursor = 0, result = "";
  for (const [i, run] of runs.entries()) {
    const value = chalkLeeSvgLabelValue(labels[i]);
    if (run.text === value) continue;
    result += svg.slice(cursor, run.from);
    if (run.math) {
      const { size, color } = run.math;
      if (value) result += typeset?.(value, run.math) ??
        '<text font-size="' + size + '" fill="' + color + '">' + escape(value) + "</text>";
    } else result += escape(value);
    cursor = run.to;
  }
  return result + svg.slice(cursor);
}
