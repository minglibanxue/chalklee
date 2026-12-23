import type { ChalkLeeBlockNode } from "@chalklee/format";
import { importQuestionAnchors } from "../../shared/conversion/questionAnchors";
import type { ImportUnit } from "../../shared/conversion/types";
import { wordSourceEntries } from "../../shared/conversion/wordSource";

type Inline = { type: string; text?: string; [key: string]: unknown };
type Span = { label: string; from: number; to: number };

/** A letter opening an option as the rules read one: "A." "B．" "C、". */
const MARKER = /([A-H])[^\S\r\n]*[.．、]/y;
/** One character standing for a formula, a picture or another inline node that is not text. */
const OBJECT = "￼";

/** Parentheses the words leave open, formulas aside: "…分析(观众的评分用$x$表示, 共分为4组:" leaves one. */
function openParentheses(text: string): number {
  let depth = 0;
  for (const char of text.replace(/\$[^$]*\$/g, "")) {
    if (char === "(" || char === "（") depth++;
    else if ((char === ")" || char === "）") && depth) depth--;
  }
  return depth;
}

/**
 * Letters listing what the words before them name, inside a parenthesis those words opened and closed only after the
 * letters ("共分为4组: A. 90≤x≤100, … D. x<70), 下面给出了部分信息"): part of the sentence, not options to choose from.
 */
export function lettersInParenthesis(before: string, letters: string): boolean {
  const open = openParentheses(before);
  return open > 0 && openParentheses(before + letters) < open;
}

/** The paragraph's inline content as one string: text as written, a line break as "\n", any other node as one character. */
const flatten = (content: Inline[]) => content.map(node => node.type === "text" ? String(node.text ?? "") : node.type === "hardBreak" ? "\n" : OBJECT).join("");
const said = (text: string) => !!text.replace(/\s/g, "");

/** The inline nodes between two places of the flattened string, text nodes cut where a place falls inside them. */
function sliceInlines(content: Inline[], from: number, to: number): Inline[] {
  const result: Inline[] = [];
  let at = 0;
  for (const node of content) {
    const length = node.type === "text" ? String(node.text ?? "").length : 1, end = at + length;
    if (end > from && at < to) result.push(node.type === "text" ? { ...node, text: String(node.text).slice(Math.max(0, from - at), Math.min(length, to - at)) } : node);
    at = end;
  }
  // What parts one option from the next is only space, or a line break before the next letter.
  while (result.length) {
    const last = result.at(-1)!;
    if (last.type === "hardBreak") { result.pop(); continue; }
    if (last.type !== "text") break;
    const text = String(last.text).trimEnd();
    if (text) { result[result.length - 1] = { ...last, text }; break; }
    result.pop();
  }
  return result.filter(node => node.type !== "text" || node.text);
}

/**
 * Where a paragraph prints options one after another ("A. 1  B. 2  C. 3  D. 4"): each letter where the paragraph or a
 * word starts, after a space or a formula. Only a run read without doubt counts: every letter in the paragraph follows
 * the one before from `first`, with nothing else that reads as a letter, and each option says something. The run opens
 * the paragraph, or, in a question's own line (`numbered`), follows its words from A ("1. 下列正确的是 A. … B. …").
 */
export function optionRun(content: Inline[], first: string, numbered = false): { stem?: number; options: Span[] } | undefined {
  const text = flatten(content);
  const start = text.search(/\S/);
  if (start < 0) return undefined;
  const markers: Span[] = [];
  for (let at = start; at < text.length; at++) {
    if (at > start && !/\s/.test(text[at - 1]) && text[at - 1] !== OBJECT) continue;
    MARKER.lastIndex = at;
    const match = MARKER.exec(text);
    if (match) markers.push({ label: match[1], from: at, to: at + match[0].length });
  }
  if (markers.length < 2 || markers[0].label !== first || markers.some((marker, index) => marker.label.charCodeAt(0) !== first.charCodeAt(0) + index)) return undefined;
  const options = markers.map((marker, index) => ({ label: marker.label, from: marker.from, to: markers[index + 1]?.from ?? text.length }));
  if (!options.every((option, index) => said(text.slice(markers[index].to, option.to)))) return undefined;
  if (markers[0].from === start) return { options };
  // Before the options, the question's number and its words: a number alone ("41. A. on B. in") is left as it was.
  const stem = text.slice(start, markers[0].from), number = importQuestionAnchors(stem).find(anchor => anchor.index === 0);
  if (lettersInParenthesis(stem, text.slice(markers[0].from))) return undefined;
  return numbered && first === "A" && number && /[.．、]/.test(number[0]) && said(stem.slice(number[0].length)) ? { stem: markers[0].from, options } : undefined;
}

/** The letter after the last option a paragraph prints, when it is a line of options: "C" after "A. 甲  B. 乙" or "B. 乙". */
function nextLabel(content: Inline[], run?: { options: Span[] }): string | undefined {
  const opening = flatten(content).match(/^\s*([A-H])[^\S\r\n]*[.．、]/)?.[1];
  const last = run?.options.at(-1)?.label ?? (opening && (optionRun(content, opening)?.options.at(-1)?.label ?? opening));
  return last && last < "H" ? String.fromCharCode(last.charCodeAt(0) + 1) : undefined;
}

/**
 * Options printed on one line, as papers often set short ones, each become a paragraph of their own, as if printed one
 * per line: the rules then take each for an option, where the whole line used to stay in the stem. A run from A, or one
 * carrying on the letters of the option line just before it ("C. … D. …" under "A. … B. …"), outside answers and
 * analyses. The paragraph's first part keeps its reference; each option after it has a reference of its own under it
 * ("source_12_choice_B"), so a PDF line's place on the page still finds it.
 */
export function splitOptionRuns(units: ImportUnit[]): ImportUnit[] {
  // A PDF's option lines may run on over a page break.
  let expected: string | undefined;
  return units.map(unit => {
    const roles = new Map(wordSourceEntries(unit.blocks, unit.sourceRoles, unit.sourceQuestionNumbers).map(entry => [entry.ref, entry.role]));
    const added: Record<string, NonNullable<ImportUnit["sourceRoles"]>[string]> = {};
    const groups = { ...unit.exerciseParts }, numbers = { ...unit.sourceQuestionNumbers };
    let changed = false;
    const blocks = unit.blocks.flatMap((block): ChalkLeeBlockNode[] => {
      if (block.type !== "paragraph") { if (block.type !== "image") expected = undefined; return [block]; }
      const content = ((block as { content?: Inline[] }).content ?? []) as Inline[];
      if (!said(flatten(content))) return [block];
      const id = String(block.attrs?.id ?? "");
      const run = id && roles.get(id) === "body" ? optionRun(content, "A", true) ?? (expected ? optionRun(content, expected) : undefined) : undefined;
      expected = nextLabel(content, run);
      if (!run) return [block];
      changed = true;
      const parts = [...run.stem ? [{ label: "", from: 0, to: run.stem }] : [], ...run.options];
      return parts.map((part, index) => {
        const ref = index ? `${id}_choice_${part.label}` : id;
        if (index && unit.sourceRoles?.[id]) added[ref] = unit.sourceRoles[id];
        if (index && unit.exerciseParts?.[id]) {
          groups[ref] = { prompt: unit.exerciseParts[id].prompt };
          if (unit.sourceQuestionNumbers?.[id]) numbers[ref] = unit.sourceQuestionNumbers[id];
        }
        return { ...block, attrs: { ...block.attrs, id: ref }, content: sliceInlines(content, part.from, part.to) } as ChalkLeeBlockNode;
      });
    });
    if (!changed) return unit;
    return { ...unit, blocks, ...(unit.exerciseParts ? { exerciseParts: groups, sourceQuestionNumbers: numbers } : {}),
      ...(unit.sourceRoles ? { sourceRoles: { ...unit.sourceRoles, ...added } } : {}) };
  });
}
