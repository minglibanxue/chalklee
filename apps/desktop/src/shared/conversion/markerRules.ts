/**
 * The markers a teacher's originals print, kept per workspace: what opens a question ("例1．"), an answer, an analysis
 * ("【点拨】"), and lines that look numbered but are not questions. A teacher writes a marker as it is printed and
 * says what it opens; the number in it stands for any number, so "例1．" also finds "例12．". Converting by rules
 * reads an original with these markers on top of the built-in reading, without a model.
 */

import { compileSplitRules, hasMarkedLine, isConfiguredNonQuestion, opensUnnumberedQuestion, questionStartAt, type SplitRules } from "./splitRules";
import { wordAnalysisLabel, wordAnswerLabel } from "./wordSource";

export type MarkerKind = "question" | "answer" | "analysis" | "ignore";
export type MarkerNumber = "none" | "arabic" | "chinese" | "letter";

export interface MarkerRule {
  id: string;
  kind: MarkerKind;
  /** Printed before the number, or the whole marker when it has none. */
  prefix: string;
  number: MarkerNumber;
  /** Printed after the number. */
  suffix: string;
}

export interface MarkerRuleSet {
  version: 1;
  rules: MarkerRule[];
}

export const MARKER_KINDS: readonly MarkerKind[] = ["question", "answer", "analysis", "ignore"];
export const MARKER_KIND_LABELS: Record<MarkerKind, string> = { question: "题目", answer: "答案", analysis: "解析", ignore: "不是题目" };

const MAX_RULES = 32;
const MAX_TEXT = 20;
const NUMBER_SAMPLES: Record<MarkerNumber, string> = { none: "", arabic: "1", chinese: "一", letter: "A" };
const NUMBER_PATTERNS: Record<MarkerNumber, string> = { none: "", arabic: "(\\d{1,3})", chinese: "([一二三四五六七八九十]{1,3})", letter: "([A-Za-z])" };
/** Full- and half-width forms of one mark are the same mark: a paper set in one font prints both. */
const SAME_MARK: Record<string, string> = {
  ".": "[.．]", "．": "[.．]", ":": "[:：]", "：": "[:：]", ",": "[,，]", "，": "[,，]",
  "(": "[(（]", "（": "[(（]", ")": "[)）]", "）": "[)）]", "[": "[[【]", "【": "[[【]", "]": "[\\]】]", "】": "[\\]】]"
};
/** `1. 例1`、`（一）练习3`: a list number or an item number may stand before a question marker. */
const LEADING_NUMBER = "(?:[（(]?[ \\t]*(?:\\d{1,3}|[一二三四五六七八九十]{1,3})[ \\t]*[）).．、][ \\t]*)?";

/** Printed text as a pattern: spaces may or may not be printed, and either width of a mark matches. */
const literal = (text: string) => [...text].map(character => /\s/.test(character) ? "[ \\t]*"
  : SAME_MARK[character] ?? (/[\\^$.*+?()[\]{}|/#-]/.test(character) ? `\\x${character.charCodeAt(0).toString(16).padStart(2, "0")}` : character)).join("");

/** What one marker matches, at the start of a line. */
export function markerPattern(rule: MarkerRule): string {
  const leading = rule.kind === "question" && rule.number !== "none" ? LEADING_NUMBER : "";
  const source = `^[ \\t]*${leading}${literal(rule.prefix)}${rule.number === "none" ? "" : "[ \\t]*"}${NUMBER_PATTERNS[rule.number]}${rule.suffix ? "[ \\t]*" : ""}${literal(rule.suffix)}`;
  return rule.number === "letter" ? `/${source}/i` : source;
}

/** The marker as a teacher reads it, e.g. `例1．`. */
export const markerExample = (rule: MarkerRule) => `${rule.prefix}${NUMBER_SAMPLES[rule.number]}${rule.suffix}`;

/** The markers as the lists the source readers and the organizer match. */
export function compileMarkerRules(set: MarkerRuleSet): SplitRules {
  const of = (kind: MarkerKind) => set.rules.filter(rule => rule.kind === kind).map(markerPattern);
  return { version: 1, questionPrefixes: of("question"), answerMarkers: of("answer"), analysisMarkers: of("analysis"), nonQuestionPatterns: of("ignore") };
}

const LETTER_MARKER = /^([A-Za-z])[ \t]*([.．、:：)）])/;
const MARKED_ARABIC = /^([^\d\s]{1,8}?)[ \t]*(\d{1,3})[ \t]*([.．、:：)）\]】题]{0,2})/;
const MARKED_CHINESE = /^([^\s一二三四五六七八九十]{0,8}?)[ \t]*([一二三四五六七八九十]{1,3})[ \t]*([、.．:：)）\]】题]{0,2})/;
const BARE_ARABIC = /^(\d{1,3})[ \t]*([.．、:：)）])(?!\d)/;

let generated = 0;
const freshId = () => `marker_${Date.now().toString(36)}${(++generated).toString(36)}`;

/**
 * A marker from how the teacher wrote it: the number in it stands for any number, the text around it is kept. A
 * marker without a number, such as `【点拨】`, is kept whole.
 */
export function markerRuleFromExample(kind: MarkerKind, example: string, id = freshId()): MarkerRule | undefined {
  const text = example.trim().slice(0, MAX_TEXT);
  if (!text) return undefined;
  const letter = kind !== "question" ? undefined : text.match(LETTER_MARKER);
  if (letter && letter[0].length === text.length) return { id, kind, prefix: "", number: "letter", suffix: letter[2] };
  const bare = text.match(BARE_ARABIC);
  if (bare && bare[0].length === text.length) return { id, kind, prefix: "", number: "arabic", suffix: bare[2] };
  for (const [pattern, number] of [[MARKED_ARABIC, "arabic"], [MARKED_CHINESE, "chinese"]] as const) {
    const found = text.match(pattern);
    if (found && found[0].length === text.length) return { id, kind, prefix: found[1], number, suffix: found[3] ?? "" };
  }
  // A number alone opens every numbered line; it says nothing the built-in reading does not.
  if (/^\d+$/.test(text)) return undefined;
  return { id, kind, prefix: text, number: "none", suffix: "" };
}

/** The markers a workspace starts with: worked examples and practice, which the built-in reading leaves as text. */
export function defaultMarkerRules(): MarkerRuleSet {
  const rules = (["例1", "例题1", "练习1", "变式1", "第1题"] as const).map((example, index) => markerRuleFromExample("question", example, `default_${index + 1}`)!);
  return { version: 1, rules };
}

/** A saved list as it can be trusted: a marker that does not make sense is left out. */
export function normalizeMarkerRules(raw: unknown): MarkerRuleSet {
  const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : undefined;
  if (!value || !Array.isArray(value.rules)) return defaultMarkerRules();
  const rules: MarkerRule[] = [];
  for (const [index, item] of value.rules.entries()) {
    if (!item || typeof item !== "object" || rules.length >= MAX_RULES) continue;
    const rule = item as Record<string, unknown>;
    const kind = MARKER_KINDS.includes(rule.kind as MarkerKind) ? rule.kind as MarkerKind : undefined;
    const number = typeof rule.number === "string" && rule.number in NUMBER_PATTERNS ? rule.number as MarkerNumber : undefined;
    const prefix = typeof rule.prefix === "string" ? rule.prefix.slice(0, MAX_TEXT) : "", suffix = typeof rule.suffix === "string" ? rule.suffix.slice(0, MAX_TEXT) : "";
    if (!kind || !number || (number === "none" && !prefix.trim())) continue;
    rules.push({ id: typeof rule.id === "string" && rule.id ? rule.id.slice(0, 40) : `marker_${index + 1}`, kind, prefix, number, suffix });
  }
  return { version: 1, rules };
}

export type MarkerPreviewKind = "question" | "answer" | "analysis" | "option" | "ignore" | "body";
export interface MarkerPreviewLine { text: string; kind: MarkerPreviewKind; /** The question's printed label. */ label?: string }

const PREVIEW_OPTION = /^\s*[A-H][.．、:：)）]/;

/**
 * How a conversion by these rules reads the lines of an original: which open a question, its answer or its analysis,
 * and which stay text. Answers and analyses belong to the question before them.
 */
export function previewMarkerRules(set: MarkerRuleSet, lines: readonly string[]): MarkerPreviewLine[] {
  const compiled = compileSplitRules(compileMarkerRules(set));
  let inQuestion = false, region: "stem" | "solution" = "stem", options = false;
  return lines.flatMap((raw, index): MarkerPreviewLine[] => {
    const text = raw.trim();
    if (!text) return [];
    if (isConfiguredNonQuestion(text, compiled)) return [{ text, kind: "ignore" }];
    const label = questionStartAt(text, compiled);
    if (label) { inQuestion = true; region = "stem"; options = false; return [{ text, kind: "question", label }]; }
    // A question whose number the rules cannot read, after one with its options or solution: converted unnumbered.
    const next = lines.slice(index + 1).find(line => line.trim())?.trim();
    if (inQuestion && (region === "solution" || options) && opensUnnumberedQuestion(text, next)) { region = "stem"; options = false; return [{ text, kind: "question", label: "" }]; }
    if (inQuestion && (hasMarkedLine(text, compiled.answerMarkers) || wordAnswerLabel.test(text))) { region = "solution"; return [{ text, kind: "answer" }]; }
    if (inQuestion && (hasMarkedLine(text, compiled.analysisMarkers) || wordAnalysisLabel.test(text))) { region = "solution"; return [{ text, kind: "analysis" }]; }
    if (inQuestion && region === "stem" && PREVIEW_OPTION.test(text)) { options = true; return [{ text, kind: "option" }]; }
    return [{ text, kind: "body" }];
  });
}
