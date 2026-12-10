import { isChineseFontFamily, type ChalkLeeDocument } from "@chalklee/format";
import { patchAgentDesign } from "../agent/design";
import { AGENT_OPTION_LAYOUTS, type AgentOptionLayout } from "../agent/editing";
import { chalkLeeColumnLayout } from "../document/columnLayout";
import { chalkLeeDocumentFontFamilies, parseChalkLeeChineseFontChoice, parseChalkLeeLatinFontChoice } from "../document/bodyFonts";

/**
 * The teacher's 转换要求 (the instructions they used to give AI when turning papers into LaTeX), as ChalkLee AI reads
 * them for a converted paper: rules the program applies across the whole paper, edits found by reading it, each checked
 * before it is taken, and what is not done, with why. Only the form changes: punctuation, spaces, where a formula starts
 * and ends, and how a formula is written; or words the teacher asked to leave out. The words, numbers and formulas of
 * the original stay, so a conversion still matches its original after it is tidied.
 */
export interface RequirementPlan {
  /** Text outside formulas, the whole paper: punctuation for punctuation, such as “。” → “．”. */
  replacements?: Array<{ find: string; replace: string }>;
  /** Half-width punctuation in Chinese sentences becomes full-width; English and formulas stay as they are. */
  fullWidthPunctuation?: boolean;
  /** One LaTeX command for another that writes the same thing, such as \frac → \dfrac. */
  formulaCommands?: Array<{ find: string; replace: string }>;
  /** A space between a number and its unit inside a formula: 5\mathrm{cm} → 5\ \mathrm{cm}. */
  unitSpacing?: boolean;
  /** What only reading each paragraph can do, for the pass that suggests edits; absent when the rules cover it all. */
  instructions?: string;
  /** Paper, body text and option layout for the whole paper; ChalkLee settings, so nothing in the text changes. */
  layout?: RequirementLayout;
  /** Answers ChalkLee AI writes where the original has none, and analyses too when asked; marked as its own. */
  fillAnswers?: { analysis: boolean };
  /** Requirements left alone, each with the reason the teacher reads. */
  notDone?: Array<{ requirement: string; reason: string }>;
}

export interface RequirementLayout {
  pageSize?: "A4" | "A3" | "Letter";
  orientation?: "portrait" | "landscape";
  chineseFont?: string;
  latinFont?: string;
  fontSizePt?: number;
  lineHeight?: number;
  optionLayout?: Exclude<AgentOptionLayout, "auto">;
}

/** One change in one paragraph or heading: `before` appears once in its text as `requirementParagraphs` writes it. */
export interface RequirementEdit { id: string; before: string; after: string }

/** What tidying did, as the conversion record keeps it. */
export interface RequirementOutcome {
  changed: number;
  /** Questions ChalkLee AI wrote an answer or analysis for, each marked “答案（AI）”. */
  answered?: number;
  notDone: Array<{ requirement: string; reason: string }>;
  /** Edits not taken because they would have changed the content, or no longer matched. */
  rejected: number;
}

export const REQUIREMENTS_MAX_LENGTH = 4000;

/** Commands that write the same thing; a formula may only trade one for another of its own group. */
const COMMAND_GROUPS: readonly (readonly string[])[] = [
  ["\\frac", "\\dfrac", "\\tfrac"],
  ["\\le", "\\leq", "\\leqslant"],
  ["\\ge", "\\geq", "\\geqslant"],
  ["\\ne", "\\neq"],
  ["\\vec", "\\overrightarrow"],
  ["\\bm", "\\boldsymbol"],
  ["\\text", "\\mathrm", "\\textrm"],
  ["\\emptyset", "\\varnothing"],
  ["\\overarc", "\\overparen", "\\wideparen"]
];
const commandGroup = (command: string) => COMMAND_GROUPS.find(group => group.includes(command));

const HAN = /\p{Script=Han}/u;
/** Chinese text and its full-width punctuation. */
const isChinese = (char: string | undefined) => !!char && (HAN.test(char) || /[　-〿！-／：-＠［-｀｛-･—…“”‘’]/.test(char));
const isLatin = (char: string | undefined) => !!char && /[A-Za-z]/.test(char);
const isDigit = (char: string | undefined) => !!char && /\d/.test(char);
/** Stands for a formula, a blank or a picture among a paragraph's characters. */
const OBJECT = "￼";

type Inline = { type: string; text?: string; marks?: unknown[]; attrs?: Record<string, any> };
type TextBlock = { type: "paragraph" | "heading"; attrs: { id: string }; content?: Inline[] };

function eachTextBlock(document: ChalkLeeDocument, visit: (block: TextBlock) => void) {
  const walk = (node: any) => {
    if (node?.type === "paragraph" || node?.type === "heading") { visit(node); return; }
    if (Array.isArray(node?.content)) node.content.forEach(walk);
  };
  document.content.content.forEach(walk);
}

function eachFormula(document: ChalkLeeDocument, visit: (node: { attrs: { latex: string } }) => void) {
  const walk = (node: any) => {
    if ((node?.type === "mathInline" || node?.type === "blockMath") && typeof node.attrs?.latex === "string") visit(node);
    if (Array.isArray(node?.content)) node.content.forEach(walk);
  };
  document.content.content.forEach(walk);
}

const PUNCTUATION_ONLY = /^[\p{P}\p{S}\s]+$/u;

/** Keeps only the rules that change the form alone; the rest of the reply is dropped. */
export function parseRequirementPlan(value: unknown): RequirementPlan {
  const plan: RequirementPlan = {};
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const pairs = (list: unknown) => Array.isArray(list) ? list.filter((item): item is { find: string; replace: string } =>
    !!item && typeof item.find === "string" && typeof item.replace === "string" && !!item.find && item.find !== item.replace) : [];
  // Half-width marks also stand in English and numbers, so they change only through fullWidthPunctuation, which reads the sentence.
  const replacements = pairs(raw.replacements).filter(({ find, replace }) => find.length <= 4 && replace.length <= 4
    && PUNCTUATION_ONLY.test(find) && (!replace || PUNCTUATION_ONLY.test(replace)) && !/[\x00-\x7f]/.test(find));
  if (replacements.length) plan.replacements = replacements.slice(0, 20);
  if (raw.fullWidthPunctuation === true) plan.fullWidthPunctuation = true;
  const commands = pairs(raw.formulaCommands).filter(({ find, replace }) => {
    const group = commandGroup(find);
    return !!group && group.includes(replace);
  });
  if (commands.length) plan.formulaCommands = commands.slice(0, 20);
  if (raw.unitSpacing === true) plan.unitSpacing = true;
  const layout = parseLayout(raw.layout);
  if (layout) plan.layout = layout;
  if (raw.fillAnswers && typeof raw.fillAnswers === "object") plan.fillAnswers = { analysis: (raw.fillAnswers as { analysis?: unknown }).analysis === true };
  if (typeof raw.instructions === "string" && raw.instructions.trim()) plan.instructions = raw.instructions.trim().slice(0, 2000);
  const notDone = Array.isArray(raw.notDone) ? raw.notDone.filter((item): item is { requirement: string; reason: string } =>
    !!item && typeof item.requirement === "string" && typeof item.reason === "string" && !!item.requirement.trim() && !!item.reason.trim()) : [];
  if (notDone.length) plan.notDone = notDone.slice(0, 20).map(item => ({ requirement: item.requirement.trim().slice(0, 200), reason: item.reason.trim().slice(0, 300) }));
  return plan;
}

function parseLayout(value: unknown): RequirementLayout | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>, layout: RequirementLayout = {};
  if (raw.pageSize === "A4" || raw.pageSize === "A3" || raw.pageSize === "Letter") layout.pageSize = raw.pageSize;
  if (raw.orientation === "portrait" || raw.orientation === "landscape") layout.orientation = raw.orientation;
  if (typeof raw.chineseFont === "string" && raw.chineseFont.trim() && raw.chineseFont.trim().length <= 80) layout.chineseFont = raw.chineseFont.trim();
  if (typeof raw.latinFont === "string" && raw.latinFont.trim() && raw.latinFont.trim().length <= 80) layout.latinFont = raw.latinFont.trim();
  if (typeof raw.fontSizePt === "number" && raw.fontSizePt >= 7 && raw.fontSizePt <= 24) layout.fontSizePt = Math.round(raw.fontSizePt * 2) / 2;
  if (typeof raw.lineHeight === "number" && raw.lineHeight >= 1 && raw.lineHeight <= 3) layout.lineHeight = Math.round(raw.lineHeight * 100) / 100;
  if (typeof raw.optionLayout === "string" && raw.optionLayout !== "auto" && (AGENT_OPTION_LAYOUTS as readonly string[]).includes(raw.optionLayout)) layout.optionLayout = raw.optionLayout as RequirementLayout["optionLayout"];
  return Object.keys(layout).length ? layout : undefined;
}

/** Sets the paper, body text and option layout asked for; returns how many settings changed. */
export function applyRequirementLayout(document: ChalkLeeDocument, layout: RequirementLayout | undefined): number {
  if (!layout) return 0;
  let changed = 0;
  const page = document.appearance.page;
  if (layout.pageSize && page.size !== layout.pageSize || layout.orientation && page.orientation !== layout.orientation) {
    const paper = { ...(layout.pageSize ? { size: layout.pageSize } : {}), ...(layout.orientation ? { orientation: layout.orientation } : {}) };
    // Columns taken from the original keep their width on the new paper: an A3 exam in three is one column on A4.
    const columns = chalkLeeColumnLayout(page);
    const fits = chalkLeeColumnLayout({ ...page, ...paper, columnCount: 1 });
    const columnCount = columns.count > 1 ? { columnCount: Math.max(1, Math.min(fits.maxCount, Math.round((fits.widthPt + columns.gapPt) / (columns.widthPt + columns.gapPt)))) } : {};
    try {
      document.appearance = patchAgentDesign(document, { page: { ...paper, ...columnCount } }).appearance;
      changed++;
    } catch { /* A paper whose margins do not fit the new size keeps its own. */ }
  }
  const body = document.appearance.body;
  if (layout.chineseFont || layout.latinFont) {
    const nextFonts = chalkLeeDocumentFontFamilies(body.fontFamilies, {
      ...(layout.chineseFont ? { chinese: parseChalkLeeChineseFontChoice(layout.chineseFont) } : {}),
      // “全部用宋体” sets the Chinese text; letters keep the Latin face, as in Word.
      ...(layout.latinFont && !isChineseFontFamily(layout.latinFont) ? { latin: parseChalkLeeLatinFontChoice(layout.latinFont) } : {})
    });
    if (JSON.stringify(nextFonts) !== JSON.stringify(body.fontFamilies)) { body.fontFamilies = nextFonts; changed++; }
  }
  if (layout.fontSizePt && body.fontSizePt !== layout.fontSizePt) { body.fontSizePt = layout.fontSizePt; changed++; }
  if (layout.lineHeight && body.lineHeight !== layout.lineHeight) { body.lineHeight = layout.lineHeight; changed++; }
  if (layout.optionLayout) {
    const walk = (node: any) => {
      if (node?.type === "optionGroup" && node.content?.length && node.attrs?.layout !== layout.optionLayout) { node.attrs = { ...node.attrs, layout: layout.optionLayout }; changed++; }
      node?.content?.forEach(walk);
    };
    document.content.content.forEach(walk);
  }
  return changed;
}

const FULL_WIDTH: Record<string, string> = { ",": "，", ":": "：", ";": "；", "?": "？", "!": "！" };

/**
 * Half-width punctuation in a Chinese sentence becomes full-width. A mark between Chinese takes the Chinese form; one
 * beside English words stays; between formulas or numbers the paragraph decides. Numbers such as 1,000 and 8:30 and
 * decimals keep theirs. Returns how many marks changed.
 */
function fullWidthBlock(block: TextBlock): number {
  const content = block.content ?? [];
  // The paragraph's characters, each pointing back to its text node.
  const chars: Array<{ char: string; node?: number; at?: number }> = [];
  content.forEach((node, index) => {
    if (node.type === "text" && typeof node.text === "string") [...node.text].forEach((char, at) => chars.push({ char, node: index, at }));
    else if (node.type === "hardBreak") chars.push({ char: "\n" });
    else chars.push({ char: OBJECT });
  });
  const text = chars.map(entry => entry.char);
  const han = text.filter(char => HAN.test(char)).length, latin = text.filter(char => isLatin(char)).length;
  const chineseParagraph = han > 0 && han >= latin;
  const near = (index: number, step: 1 | -1) => {
    for (let at = index + step; at >= 0 && at < text.length; at += step) if (!/[ \t ]/.test(text[at])) return text[at] === "\n" ? undefined : text[at];
    return undefined;
  };
  const chineseAt = (start: number, end: number) => {
    const before = near(start, -1), after = near(end, 1);
    if (isChinese(before) || isChinese(after)) return true;
    // Between words it is English; beside a unit such as “cm” in a Chinese sentence it is not.
    if (isLatin(before) && isLatin(after)) return false;
    return chineseParagraph;
  };
  const replace = new Map<number, string>();
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (chars[index].node === undefined) continue;
    if (FULL_WIDTH[char]) {
      const before = near(index, -1), after = near(index, 1);
      if (isDigit(before) && isDigit(after)) continue;
      if (chineseAt(index, index)) replace.set(index, FULL_WIDTH[char]);
    } else if (char === ".") {
      // A full stop ends a Chinese sentence; dots in numbers, abbreviations and ellipses stay.
      // After a formula it ends the sentence only in a Chinese paragraph; after a number it may be a list's “1.”.
      const before = text[index - 1], after = near(index, 1);
      const ends = HAN.test(before ?? "") || near(index, -1) === OBJECT && chineseParagraph;
      if (ends && text[index + 1] !== "." && !isLatin(after) && !isDigit(after)) replace.set(index, "。");
    }
  }
  // Brackets and quotes change in pairs, so a paragraph never ends up with “（1)”.
  const open: number[] = [];
  for (let index = 0; index < text.length; index++) {
    if (chars[index].node === undefined) continue;
    if (text[index] === "(") open.push(index);
    else if (text[index] === ")" && open.length) {
      const start = open.pop()!;
      const inside = text.slice(start + 1, index);
      const english = inside.some(isLatin) && !inside.some(char => HAN.test(char));
      if (inside.some(char => HAN.test(char)) || !english && chineseAt(start, index)) { replace.set(start, "（"); replace.set(index, "）"); }
    }
  }
  const quotes = text.flatMap((char, index) => char === "\"" && chars[index].node !== undefined ? [index] : []);
  for (let pair = 0; pair + 1 < quotes.length; pair += 2) {
    const [start, end] = [quotes[pair], quotes[pair + 1]];
    if (text.slice(start + 1, end).some(char => HAN.test(char))) { replace.set(start, "“"); replace.set(end, "”"); }
  }
  if (!replace.size) return 0;
  // Spaces that stood beside a half-width mark go with it; full-width marks carry their own room. Inside brackets they
  // stay: “（　）” is where the answer goes.
  const drop = new Set<number>();
  for (const [index, mark] of replace) {
    if (mark !== "）" && mark !== "”") for (let at = index - 1; at >= 0 && text[at] === " " && chars[at].node !== undefined; at--) drop.add(at);
    if (mark !== "（" && mark !== "“") for (let at = index + 1; at < text.length && text[at] === " " && chars[at].node !== undefined; at++) drop.add(at);
  }
  const rebuilt = new Map<number, string[]>();
  chars.forEach((entry, index) => {
    if (entry.node === undefined) return;
    const list = rebuilt.get(entry.node) ?? [];
    if (!drop.has(index)) list.push(replace.get(index) ?? entry.char);
    rebuilt.set(entry.node, list);
  });
  block.content = content.flatMap((node, index) => {
    if (!rebuilt.has(index)) return [node];
    const value = rebuilt.get(index)!.join("");
    return value ? [{ ...node, text: value }] : [];
  });
  if (!block.content.length) delete block.content;
  return [...replace.keys()].length;
}

const UNIT = String.raw`(?:km|cm|mm|dm|nm|μm|\\mu\s*m|m|kg|mg|g|t|ms|min|s|h|mL|L|kJ|J|kW|W|mV|kV|V|mA|A|MPa|kPa|Pa|Hz|mol|N|Ω|\\Omega|℃|°C|cal|kcal)`;
const UNIT_AFTER_NUMBER = new RegExp(String.raw`(\d)\s*(?:\\[,;:!]|\\ |~)?\s*(\\(?:mathrm|text|textrm|rm)\s*\{\s*${UNIT}(?=\s*\}|\s|/|\^|·|\\cdot))`, "g");

/** Applies the program's rules to every paragraph and formula; returns how many places changed. */
export function applyRequirementRules(document: ChalkLeeDocument, plan: RequirementPlan): number {
  let changed = 0;
  eachTextBlock(document, block => {
    if (plan.fullWidthPunctuation) changed += fullWidthBlock(block);
    for (const { find, replace } of plan.replacements ?? []) for (const node of block.content ?? []) {
      if (node.type !== "text" || !node.text?.includes(find)) continue;
      changed += node.text.split(find).length - 1;
      node.text = node.text.split(find).join(replace);
    }
    if (block.content) {
      block.content = block.content.filter(node => node.type !== "text" || node.text);
      if (!block.content.length) delete block.content;
    }
  });
  eachFormula(document, node => {
    let latex = node.attrs.latex;
    for (const { find, replace } of plan.formulaCommands ?? []) latex = latex.replace(new RegExp(`${find.replace(/\\/g, "\\\\")}(?![A-Za-z])`, "g"), () => replace);
    if (plan.unitSpacing) latex = latex.replace(UNIT_AFTER_NUMBER, "$1\\ $2");
    if (latex !== node.attrs.latex) { node.attrs.latex = latex; changed++; }
  });
  return changed;
}

/** How a paragraph reads for an edit: text as it is, formulas as $LaTeX$, other things as tokens no edit may touch. */
const TOKENS: Record<string, string> = { blank: "[[填空]]", imageInline: "[[图片]]", hardBreak: "[[换行]]" };
function segments(block: TextBlock) {
  let offset = 0;
  return (block.content ?? []).map(node => {
    const text = node.type === "text" ? node.text ?? "" : node.type === "mathInline" ? `$${node.attrs?.latex ?? ""}$` : TOKENS[node.type] ?? "[[内容]]";
    const segment = { node, text, start: offset, end: offset + text.length, kind: node.type === "text" ? "text" as const : node.type === "mathInline" ? "math" as const : "other" as const };
    offset += text.length;
    return segment;
  });
}
const blockText = (block: TextBlock) => segments(block).map(segment => segment.text).join("");

/** The paragraphs and headings that have words, for the pass that reads them. */
export function requirementParagraphs(document: ChalkLeeDocument): Array<{ id: string; text: string }> {
  const result: Array<{ id: string; text: string }> = [];
  eachTextBlock(document, block => {
    const text = blockText(block);
    if (block.attrs?.id && /[\p{L}\p{N}]/u.test(text)) result.push({ id: block.attrs.id, text });
  });
  return result;
}

const SYMBOLS: Record<string, string> = {
  "\\times": "×", "\\div": "÷", "\\le": "≤", "\\ge": "≥", "\\ne": "≠", "\\pm": "±", "\\mp": "∓", "\\cdot": "·", "\\circ": "°", "\\pi": "π",
  "\\angle": "∠", "\\triangle": "△", "\\perp": "⊥", "\\parallel": "∥", "\\infty": "∞", "\\sqrt": "√", "\\%": "%", "\\in": "∈", "\\cup": "∪", "\\cap": "∩",
  "\\alpha": "α", "\\beta": "β", "\\gamma": "γ", "\\theta": "θ", "\\lambda": "λ", "\\mu": "μ", "\\rho": "ρ", "\\omega": "ω", "\\Omega": "Ω", "\\Delta": "Δ", "\\sim": "∼",
  "\\rightarrow": "→", "\\to": "→", "\\Rightarrow": "⇒", "\\Leftrightarrow": "⇔", "\\because": "∵", "\\therefore": "∴", "\\cong": "≌", "\\approx": "≈",
  "\\backsim": "∽", "\\odot": "⊙", "\\delta": "δ", "\\sigma": "σ", "\\varphi": "φ",
  "\\notin": "∉", "\\subseteq": "⊆", "\\subset": "⊂", "\\supseteq": "⊇", "\\supset": "⊃", "\\varnothing": "∅", "\\emptyset": "∅", "\\mid": "|"
};

/**
 * What an edit must leave as it was: the words, numbers, symbols and formulas, read without spaces, width, the
 * dollar signs, font wrappers and the choice between equivalent commands. “长为5cm” and “长为 $5\ \mathrm{cm}$”
 * read the same; “5” and “6” do not.
 */
export function requirementContent(text: string): string {
  // Escaped symbols read as themselves: 15\% is 15%.
  let value = text.replace(/\\([%$&#_{}])/g, "$1").replace(/\$/g, "");
  for (let round = 0; round < 4; round++) value = value.replace(/\\(?:mathrm|text|textrm|mathit|textit|mathsf|operatorname|rm|it)\s*\{([^{}]*)\}/g, "$1");
  value = value.replace(/\\(?:rm|it)(?![A-Za-z])/g, "").replace(/\\(?:left|right|displaystyle)(?![A-Za-z])/g, "")
    .replace(/\\(?:quad|qquad)(?![A-Za-z])|\\[ ,;:!]|~/g, "");
  value = value.replace(/\\[A-Za-z]+/g, command => {
    const canonical = commandGroup(command)?.[0] ?? command;
    return SYMBOLS[canonical] ?? canonical;
  });
  return value.normalize("NFKC").replace(/[{}^_\s]/g, "").replace(/。/g, ".").replace(/[“”„]/g, "\"").replace(/[‘’]/g, "'").replace(/−/g, "-");
}

/**
 * Words the teacher asked to leave out, such as a printed score: one stretch in brackets, like “（5分）”, or the whole
 * paragraph. A single word such as “不” can never go, since that would turn the question round.
 */
function leavesOutPart(paragraph: string, before: string, after: string): boolean {
  if (after.length >= before.length) return false;
  let head = 0;
  while (head < after.length && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  if (head + tail !== after.length) return false;
  const removed = before.slice(head, before.length - tail).trim();
  if (paragraph.replace(before, after).replace(/\s/g, "") === "") return true;
  return /^[（(【[][^（(【[）)】\]]*[）)】\]][。．，,；;：:\s]*$/u.test(removed);
}

function parseEdited(after: string): Array<{ kind: "text" | "math"; value: string }> | null {
  const parts: Array<{ kind: "text" | "math"; value: string }> = [];
  let rest = after;
  while (rest) {
    const start = rest.indexOf("$");
    if (start < 0) { parts.push({ kind: "text", value: rest }); break; }
    if (start) parts.push({ kind: "text", value: rest.slice(0, start) });
    const end = rest.indexOf("$", start + 1);
    if (end < 0) return null;
    const latex = rest.slice(start + 1, end).trim();
    if (!latex) return null;
    parts.push({ kind: "math", value: latex });
    rest = rest.slice(end + 1);
  }
  return parts;
}

const balanced = (latex: string) => {
  let depth = 0;
  for (let index = 0; index < latex.length; index++) {
    if (latex[index] === "\\") { index++; continue; }
    if (latex[index] === "{") depth++;
    else if (latex[index] === "}" && --depth < 0) return false;
  }
  return depth === 0;
};

/** A number that counts questions, pages or years (“2024年”, “第3题”) is not mathematics, whatever an edit made of it. */
const COUNTED = /^(?:年|月|日|号|题|小题|页|章|节|课|单元|届|级|班|分(?!钟))/;
function unwrapCounts(content: Inline[], created: ReadonlySet<Inline>): Inline[] {
  return content.map((node, index) => {
    if (!created.has(node) || !/^\d+$/.test(node.attrs?.latex ?? "")) return node;
    const next = content[index + 1], previous = content[index - 1];
    const counted = next?.type === "text" && COUNTED.test(next.text ?? "") || previous?.type === "text" && /第\s*$/.test(previous.text ?? "");
    return counted ? { type: "text", text: node.attrs!.latex, ...(next?.type === "text" && next.marks ? { marks: next.marks } : previous?.marks ? { marks: previous.marks } : {}) } : node;
  });
}

/** Spaces between a formula and Chinese go: the paper leaves room around every formula by itself. */
function tidyFormulaSpaces(content: Inline[]) {
  content.forEach((node, index) => {
    if (node.type !== "text" || !node.text) return;
    if (content[index - 1]?.type === "mathInline" && isChinese(node.text.trimStart()[0])) node.text = node.text.trimStart();
    if (content[index + 1]?.type === "mathInline" && isChinese(node.text.trimEnd().at(-1))) node.text = node.text.trimEnd();
  });
}

/**
 * Takes each edit that only changes the form, or only leaves out words; the others are rejected and the paragraph stays
 * as it was. A formula is edited whole, things other than text and formulas are never touched, and the new text keeps
 * the formatting of the text it replaces.
 */
export function applyRequirementEdits(document: ChalkLeeDocument, edits: readonly RequirementEdit[], validLatex: (latex: string) => boolean = balanced): { applied: number; rejected: number } {
  const blocks = new Map<string, TextBlock>();
  eachTextBlock(document, block => { if (block.attrs?.id) blocks.set(block.attrs.id, block); });
  let applied = 0, rejected = 0;
  const emptied = new Set<TextBlock>();
  for (const edit of edits) {
    const block = blocks.get(edit?.id);
    if (!block || typeof edit.before !== "string" || typeof edit.after !== "string" || !edit.before || edit.before === edit.after) { rejected++; continue; }
    const parts = segments(block), text = parts.map(part => part.text).join("");
    const start = text.indexOf(edit.before);
    if (start < 0 || text.indexOf(edit.before, start + 1) >= 0) { rejected++; continue; }
    const end = start + edit.before.length;
    const covered = parts.filter(part => part.end > start && part.start < end);
    const textMarks = covered.filter(part => part.kind === "text").map(part => JSON.stringify(part.node.marks ?? []));
    const parsed = parseEdited(edit.after);
    const keepsContent = requirementContent(edit.before) === requirementContent(edit.after) || leavesOutPart(text, edit.before, edit.after);
    if (!parsed || !keepsContent || covered.some(part => part.kind === "other" || part.kind === "math" && (part.start < start || part.end > end))
      || new Set(textMarks).size > 1 || parsed.some(part => part.kind === "math" && !validLatex(part.value))) { rejected++; continue; }
    const marks = covered.find(part => part.kind === "text")?.node.marks;
    const first = covered[0], last = covered[covered.length - 1];
    const prefix = first.kind === "text" ? first.text.slice(0, start - first.start) : "";
    const suffix = last.kind === "text" ? last.text.slice(end - last.start) : "";
    const textNode = (value: string): Inline[] => value ? [{ type: "text", text: value, ...(marks?.length ? { marks: structuredClone(marks) } : {}) }] : [];
    const kept = new Set(covered.filter(part => part.kind === "math").map(part => part.node.attrs?.latex));
    const created = new Set<Inline>();
    const replacement: Inline[] = [
      ...(first.kind === "text" && prefix ? [{ ...first.node, text: prefix }] : []),
      ...parsed.flatMap(part => {
        if (part.kind !== "math") return textNode(part.value);
        const node = { type: "mathInline", attrs: { latex: part.value } };
        if (!kept.has(part.value)) created.add(node);
        return [node];
      }),
      ...(last.kind === "text" && suffix ? [{ ...last.node, text: suffix }] : [])
    ];
    const content = block.content ?? [];
    const from = content.indexOf(first.node), to = content.indexOf(last.node);
    // Copies, so a paragraph whose edit comes to nothing is left exactly as it was.
    const spaced = [...content.slice(0, from), ...replacement, ...content.slice(to + 1)].map(node => node.type === "text" ? { ...node } : node);
    tidyFormulaSpaces(spaced);
    const next = unwrapCounts(spaced.filter(node => node.type !== "text" || node.text), created);
    // Neighbouring text with the same formatting reads as one run again.
    const merged: Inline[] = [];
    for (const node of next) {
      const previous = merged[merged.length - 1];
      if (node.type === "text" && previous?.type === "text" && JSON.stringify(previous.marks ?? []) === JSON.stringify(node.marks ?? [])) merged[merged.length - 1] = { ...previous, text: `${previous.text}${node.text}` };
      else merged.push(node);
    }
    const result = merged.filter(node => node.type !== "text" || node.text);
    if (JSON.stringify(result) === JSON.stringify(content)) continue;
    block.content = result;
    if (!block.content.length) { delete block.content; emptied.add(block); }
    applied++;
  }
  // A paragraph left out whole goes, unless it was all its place had.
  if (emptied.size) {
    const walk = (node: any) => {
      if (!Array.isArray(node?.content)) return;
      const kept = node.content.filter((child: any) => !emptied.has(child) || child.content);
      node.content = kept.length ? kept : node.content.slice(0, 1);
      node.content.forEach(walk);
    };
    walk(document.content);
  }
  return { applied, rejected };
}
